package handler

import (
	"crypto/rand"
	"encoding/hex"
	"io"
	"net/http"
	"net/url"
	"strings"
	"time"

	"github.com/labstack/echo/v4"

	"ming-blog/backend/internal/errs"
	"ming-blog/backend/internal/middleware"
)

// ---------- DTO（前后端契约，字段与 src/types/index.ts 一一对应） ----------

type loginRequest struct {
	Username string `json:"username"`
	Password string `json:"password"`
}

type credentialsRequest struct {
	OldPassword string `json:"oldPassword"`
	Username    string `json:"username"`
	NewPassword string `json:"newPassword"`
}

// setupRequest 用户表为空时的管理员初始化。
type setupRequest struct {
	Username string `json:"username"`
	Password string `json:"password"`
}

// ---------- 登录 / 会话 ----------

// Login 登录：成功后写 HttpOnly + SameSite=Lax 会话 Cookie。
func (h *Handlers) Login(c echo.Context) error {
	var req loginRequest
	if err := c.Bind(&req); err != nil {
		return fail(c, errs.BadRequest("参数错误"))
	}
	token, username, err := h.Auth.Login(c.Request().Context(), req.Username, req.Password, middleware.ClientIP(c))
	if err != nil {
		return fail(c, err)
	}
	middleware.SetSessionCookie(c, middleware.AdminCookieName, token, int(7*24*time.Hour/time.Second),
		middleware.CookieSecureEnabled(c, h.SecureCookie))
	return okMsg(c, "登录成功", map[string]string{"username": username})
}

// Logout 退出登录：清除会话 Cookie。
func (h *Handlers) Logout(c echo.Context) error {
	middleware.ClearSessionCookie(c, middleware.AdminCookieName, middleware.CookieSecureEnabled(c, h.SecureCookie))
	return okMsg(c, "已退出登录", nil)
}

// Verify 校验会话有效性。
func (h *Handlers) Verify(c echo.Context) error {
	sess := h.session(c)
	return ok(c, map[string]string{"username": sess.Username})
}

// UserCount 用户数量（=0 时后台进入初始化流程）。
func (h *Handlers) UserCount(c echo.Context) error {
	n, err := h.Auth.UserCount(c.Request().Context())
	if err != nil {
		return fail(c, err)
	}
	return ok(c, map[string]int64{"count": n})
}

// SetupAdmin 初始化第一个管理员（仅用户表为空时可用）。
func (h *Handlers) SetupAdmin(c echo.Context) error {
	var req setupRequest
	if err := c.Bind(&req); err != nil {
		return fail(c, errs.BadRequest("参数错误"))
	}
	token, username, err := h.Auth.SetupAdmin(c.Request().Context(), req.Username, req.Password)
	if err != nil {
		return fail(c, err)
	}
	middleware.SetSessionCookie(c, middleware.AdminCookieName, token, int(7*24*time.Hour/time.Second),
		middleware.CookieSecureEnabled(c, h.SecureCookie))
	return okMsg(c, "创建成功", map[string]string{"username": username})
}

// ChangeCredentials 修改用户名 / 密码（需旧密码验证；改后旧会话全部失效）。
func (h *Handlers) ChangeCredentials(c echo.Context) error {
	var req credentialsRequest
	if err := c.Bind(&req); err != nil {
		return fail(c, errs.BadRequest("参数错误"))
	}
	token := adminToken(c)
	newToken, username, err := h.Auth.ChangeCredentials(c.Request().Context(), token, req.OldPassword, req.Username, req.NewPassword)
	if err != nil {
		return fail(c, err)
	}
	// 签发携带新 pv 的会话，保持登录态
	middleware.SetSessionCookie(c, middleware.AdminCookieName, newToken, int(7*24*time.Hour/time.Second),
		middleware.CookieSecureEnabled(c, h.SecureCookie))
	return okMsg(c, "修改成功，请使用新凭证重新登录", map[string]string{"username": username})
}

// adminToken 从会话 Cookie 取原始令牌（ChangeCredentials 需要重签）。
func adminToken(c echo.Context) string {
	cookie, err := c.Cookie(middleware.AdminCookieName)
	if err != nil {
		return ""
	}
	return cookie.Value
}

// ---------- GitHub OAuth（评论身份） ----------

// GithubAuthorize 第一步：跳转 GitHub 授权页（写 state cookie）。
// 未配置应用 → 带提示参数回来源页；?redirect=/posts/xxx 指定登录后回到的站内路径。
func (h *Handlers) GithubAuthorize(c echo.Context) error {
	origin := requestOrigin(c)
	back := safeRedirect(c.QueryParam("redirect"))

	clientID, err := h.Auth.GithubStart(c.Request().Context())
	if err != nil {
		// not_configured：回来源页带 gh_error 参数，评论区据此提示
		return c.Redirect(http.StatusFound, origin+withParam(back, "gh_error", "not_configured"))
	}

	state := randomState()
	authorizeURL := "https://github.com/login/oauth/authorize" +
		"?client_id=" + url.QueryEscape(clientID) +
		"&redirect_uri=" + url.QueryEscape(origin+"/api/auth/github/callback") +
		"&scope=read:user" +
		"&state=" + url.QueryEscape(state)

	secure := middleware.CookieSecureEnabled(c, h.SecureCookie)
	stateToken := h.Auth.GithubStateCookie(c.Request().Context(), state, back)
	middleware.SetSessionCookie(c, middleware.GhStateCookie, stateToken, 10*60, secure)
	return c.Redirect(http.StatusFound, authorizeURL)
}

// GithubCallback 回调：校验 state → 换用户 → 写身份会话 Cookie → 回站内路径。
func (h *Handlers) GithubCallback(c echo.Context) error {
	origin := requestOrigin(c)
	stateCookie := ""
	if ck, err := c.Cookie(middleware.GhStateCookie); err == nil {
		stateCookie = ck.Value
	}

	failTo := func(reason string) error {
		return c.Redirect(http.StatusFound, origin+withParam(safeRedirect(c.QueryParam("redirect")), "gh_error", reason))
	}

	// 用户在 GitHub 点击取消等
	if ghErr := c.QueryParam("error"); ghErr != "" {
		reason := "github_failed"
		if ghErr == "access_denied" {
			reason = "denied"
		}
		return failTo(reason)
	}
	code := c.QueryParam("code")
	if code == "" {
		return failTo("no_code")
	}

	token, redirect, err := h.Auth.GithubCallback(c.Request().Context(), code, c.QueryParam("state"), stateCookie)
	if err != nil {
		be := errs.From(err)
		return failTo(be.Message) // message 即失败原因码（state_mismatch / not_configured / github_failed）
	}

	secure := middleware.CookieSecureEnabled(c, h.SecureCookie)
	middleware.SetSessionCookie(c, middleware.GhSessionCookie, token, 7*24*3600, secure)
	middleware.ClearSessionCookie(c, middleware.GhStateCookie, secure)
	return c.Redirect(http.StatusFound, origin+safeRedirect(redirect))
}

// GithubMe 当前 GitHub 身份（未登录返回 null）。
func (h *Handlers) GithubMe(c echo.Context) error {
	ident := middleware.GhIdentityFrom(c, h.Auth)
	if ident == nil {
		return ok(c, nil)
	}
	return ok(c, ident)
}

// GithubLogout 退出 GitHub 登录。
func (h *Handlers) GithubLogout(c echo.Context) error {
	secure := middleware.CookieSecureEnabled(c, h.SecureCookie)
	middleware.ClearSessionCookie(c, middleware.GhSessionCookie, secure)
	middleware.ClearSessionCookie(c, middleware.GhStateCookie, secure)
	return okMsg(c, "已退出 GitHub 登录", nil)
}

// ---------- 工具 ----------

// requestOrigin 请求的真实外部 origin（反代透传头优先，否则 Host）。
func requestOrigin(c echo.Context) string {
	host := ""
	if fh := firstPart(c.Request().Header.Get("X-Forwarded-Host")); fh != "" {
		host = fh
	} else {
		host = c.Request().Host
	}
	proto := firstPart(c.Request().Header.Get("X-Forwarded-Proto"))
	if proto == "" {
		if host == "localhost" || host == "127.0.0.1" || host == "[::1]" ||
			isLocalhostHost(c.Request().Host) {
			proto = "http"
		} else {
			proto = "https"
		}
	}
	return proto + "://" + host
}

func isLocalhostHost(host string) bool {
	for _, l := range []string{"localhost:", "127.0.0.1:", "[::1]:"} {
		if len(host) >= len(l) && host[:len(l)] == l {
			return true
		}
	}
	return host == "localhost" || host == "127.0.0.1" || host == "[::1]"
}

func firstPart(v string) string {
	if v == "" {
		return ""
	}
	if idx := strings.IndexByte(v, ','); idx >= 0 {
		v = v[:idx]
	}
	return strings.TrimSpace(v)
}

// safeRedirect 只允许站内相对路径（防开放重定向）。
func safeRedirect(raw string) string {
	p := raw
	if p == "" {
		p = "/"
	}
	if !strings.HasPrefix(p, "/") || strings.HasPrefix(p, "//") || strings.ContainsRune(p, '\\') {
		return "/"
	}
	return p
}

// withParam 向站内相对路径追加查询参数。
func withParam(path, key, value string) string {
	sep := "?"
	if strings.ContainsRune(path, '?') {
		sep = "&"
	}
	return path + sep + key + "=" + url.QueryEscape(value)
}

func randomState() string {
	b := make([]byte, 16)
	_, _ = io.ReadFull(rand.Reader, b)
	return hex.EncodeToString(b)
}
