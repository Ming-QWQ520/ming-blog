// Package middleware Echo 中间件：鉴权 / CSRF / 请求日志 / 限流 / 恢复 panic / 安全响应头。
package middleware

import (
	"net/http"
	"strings"

	"github.com/labstack/echo/v4"

	"ming-blog/backend/internal/errs"
	"ming-blog/backend/internal/service"
)

// 会话 Cookie 名称（HttpOnly + SameSite=Lax；HTTPS 部署自动追加 Secure）。
const (
	AdminCookieName = "ming_admin"
	GhStateCookie   = "bw-gh-state"
	GhSessionCookie = "bw-gh-session"
)

// SessionFrom 读取并校验管理员会话 Cookie，返回会话（无效返回 nil）。
func SessionFrom(c echo.Context, auth service.AuthSvc) *service.Session {
	token, err := c.Cookie(AdminCookieName)
	if err != nil || token.Value == "" {
		return nil
	}
	sess, verr := auth.Verify(c.Request().Context(), token.Value)
	if verr != nil {
		return nil
	}
	return sess
}

// GhIdentityFrom 读取 GitHub 身份 Cookie。
func GhIdentityFrom(c echo.Context, auth service.AuthSvc) *service.GithubIdentity {
	token, err := c.Cookie(GhSessionCookie)
	if err != nil || token.Value == "" {
		return nil
	}
	return auth.GithubMe(c.Request().Context(), token.Value)
}

// RequireAdmin 强制鉴权：未登录返回 401 统一结构；通过后把会话写入 context。
func RequireAdmin(auth service.AuthSvc) echo.MiddlewareFunc {
	return func(next echo.HandlerFunc) echo.HandlerFunc {
		return func(c echo.Context) error {
			sess := SessionFrom(c, auth)
			if sess == nil {
				return errs.Unauthorized("未登录")
			}
			c.Set(string(sessionKey), sess)
			return next(c)
		}
	}
}

// OptionalAuth 尽力解析会话（文章列表对管理员开放草稿可见性）。
// 校验结果存入 context key。
type ctxKey string

const sessionKey ctxKey = "session"

// WithOptionalAuth 解析会话并写入 context。
func WithOptionalAuth(auth service.AuthSvc) echo.MiddlewareFunc {
	return func(next echo.HandlerFunc) echo.HandlerFunc {
		return func(c echo.Context) error {
			if sess := SessionFrom(c, auth); sess != nil {
				c.Set(string(sessionKey), sess)
			}
			return next(c)
		}
	}
}

// SessionFromContext 读取 WithOptionalAuth 的解析结果。
func SessionFromContext(c echo.Context) *service.Session {
	if v, ok := c.Get(string(sessionKey)).(*service.Session); ok {
		return v
	}
	return nil
}

// sessionCookie 构造 Set-Cookie。
func sessionCookie(name, value string, maxAge int, secure bool) *http.Cookie {
	return &http.Cookie{
		Name:     name,
		Value:    value,
		Path:     "/",
		HttpOnly: true,
		SameSite: http.SameSiteLaxMode, // 硬性约束：SameSite=Lax，同域无需 CORS
		Secure:   secure,
		MaxAge:   maxAge,
	}
}

// SetSessionCookie 写管理员会话 / GitHub 会话 Cookie。
func SetSessionCookie(c echo.Context, name, value string, ttl int, secure bool) {
	c.SetCookie(sessionCookie(name, value, ttl, secure))
}

// ClearSessionCookie 清除 Cookie。
func ClearSessionCookie(c echo.Context, name string, secure bool) {
	c.SetCookie(sessionCookie(name, "", -1, secure))
}

// CookieSecureEnabled 依据配置与环境判定是否追加 Secure。
// auto：请求经 HTTPS 反代（X-Forwarded-Proto=https）时开启；on/off 强制指定。
func CookieSecureEnabled(c echo.Context, mode string) bool {
	switch strings.ToLower(mode) {
	case "on":
		return true
	case "off":
		return false
	default: // auto
		return strings.EqualFold(firstForwardedProto(c), "https")
	}
}

func firstForwardedProto(c echo.Context) string {
	return firstHeaderPart(c.Request().Header.Get("X-Forwarded-Proto"))
}

func firstHeaderPart(v string) string {
	if v == "" {
		return ""
	}
	if idx := strings.IndexByte(v, ','); idx >= 0 {
		v = v[:idx]
	}
	return strings.TrimSpace(v)
}
