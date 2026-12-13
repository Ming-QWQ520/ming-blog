package service

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"io"
	"log/slog"
	"net/http"
	"strings"
	"sync"
	"time"

	"ming-blog/backend/internal/crypto"
	"ming-blog/backend/internal/errs"
	"ming-blog/backend/internal/model"
	"ming-blog/backend/internal/repo"
)

// ---------- 会话令牌 ----------

// SessionClaims 管理员会话载荷（存于 HttpOnly Cookie）。
type SessionClaims struct {
	UID      string `json:"uid"`
	Username string `json:"username"`
	PV       string `json:"pv"` // 密码版本号：改密后旧会话全部失效
	Exp      int64  `json:"exp"`
}

// Session 校验通过后的会话信息。
type Session struct {
	UID      string
	Username string
}

// GithubIdentity GitHub 评论身份（存于独立 HttpOnly Cookie）。
type GithubIdentity struct {
	Login  string `json:"login"`
	Name   string `json:"name"`
	Avatar string `json:"avatar"`
}

const (
	sessionTTL = 7 * 24 * time.Hour
	ghStateTTL = 10 * time.Minute
	ghSessTTL  = 7 * 24 * time.Hour
)

// ---------- 登录失败限流（IP + 用户名，滑动窗口） ----------

// loginLimiter 与原实现语义一致：
// 只读检查不计数（正确密码不会被误伤），仅验证失败才记账。
type loginLimiter struct {
	mu     sync.Mutex
	hits   map[string][]time.Time
	window time.Duration
	max    int
}

func newLoginLimiter(window time.Duration, max int) *loginLimiter {
	return &loginLimiter{hits: make(map[string][]time.Time), window: window, max: max}
}

func (l *loginLimiter) pruneLocked(key string, now time.Time) []time.Time {
	arr := l.hits[key][:0]
	for _, t := range l.hits[key] {
		if now.Sub(t) < l.window {
			arr = append(arr, t)
		}
	}
	l.hits[key] = arr
	return arr
}

func (l *loginLimiter) Blocked(key string) bool {
	l.mu.Lock()
	defer l.mu.Unlock()
	return len(l.pruneLocked(key, time.Now())) >= l.max
}

func (l *loginLimiter) Hit(key string) {
	l.mu.Lock()
	defer l.mu.Unlock()
	l.hits[key] = append(l.pruneLocked(key, time.Now()), time.Now())
	if len(l.hits) > 10000 {
		now := time.Now()
		for k, v := range l.hits {
			allExpired := true
			for _, t := range v {
				if now.Sub(t) < l.window {
					allExpired = false
					break
				}
			}
			if allExpired {
				delete(l.hits, k)
			}
		}
	}
}

func (l *loginLimiter) Reset(key string) {
	l.mu.Lock()
	defer l.mu.Unlock()
	delete(l.hits, key)
}

// ---------- AuthSvc ----------

// AuthSvc 认证业务接口。
type AuthSvc interface {
	Login(ctx context.Context, username, password, ip string) (string, string, error)
	Verify(ctx context.Context, token string) (*Session, error)
	ChangeCredentials(ctx context.Context, token, oldPassword, newUsername, newPassword string) (string, string, error)
	SetupAdmin(ctx context.Context, username, password string) (string, string, error)
	UserCount(ctx context.Context) (int64, error)
	AdminUsername(ctx context.Context) (string, error)

	GithubStart(ctx context.Context) (clientID string, err error)
	GithubStateCookie(ctx context.Context, state, redirect string) string
	GithubCallback(ctx context.Context, code, stateParam, stateCookie string) (sessionToken, redirect string, err error)
	GithubMe(ctx context.Context, token string) *GithubIdentity
}

type authService struct {
	users    repo.UserRepo
	settings SettingSvc
	secret   string
	limiter  *loginLimiter
	gh       *githubClient
}

// NewAuthService 构造（依赖注入）。
func NewAuthService(users repo.UserRepo, settings SettingSvc, secret string) AuthSvc {
	return &authService{
		users:    users,
		settings: settings,
		secret:   secret,
		limiter:  newLoginLimiter(10*time.Minute, 8),
		gh:       &githubClient{},
	}
}

// Login 登录：CSRF 由中间件保证；此处做失败限流 + 密码校验 + 签发会话。
func (s *authService) Login(ctx context.Context, username, password, ip string) (string, string, error) {
	username = strings.TrimSpace(username)
	if username == "" || password == "" {
		return "", "", errs.BadRequest("请输入用户名和密码")
	}
	failKey := "login:" + ip + ":" + strings.ToLower(username)
	if s.limiter.Blocked(failKey) {
		return "", "", errs.TooManyRequests("尝试次数过多，请 10 分钟后再试")
	}

	user, err := s.users.FindByUsername(ctx, username)
	if errors.Is(err, repo.ErrNotFound) {
		s.limiter.Hit(failKey)
		return "", "", errs.Unauthorized("用户名或密码错误")
	}
	if err != nil {
		return "", "", err
	}
	if !crypto.VerifyPassword(password, user.PasswordHash) {
		s.limiter.Hit(failKey)
		return "", "", errs.Unauthorized("用户名或密码错误")
	}

	s.limiter.Reset(failKey)
	token := s.signSession(user)
	return token, user.Username, nil
}

// Verify 校验会话令牌：HMAC 签名 + 过期 + 数据库核对 uid 与 pv。
func (s *authService) Verify(ctx context.Context, token string) (*Session, error) {
	claims, err := s.verifySession(ctx, token)
	if err != nil {
		return nil, err
	}
	return &Session{UID: claims.UID, Username: claims.Username}, nil
}

func (s *authService) signSession(u *model.User) string {
	return crypto.SignObject(s.secret, SessionClaims{
		UID:      u.ID,
		Username: u.Username,
		PV:       crypto.PasswordVersion(u.PasswordHash),
	}, sessionTTL)
}

func (s *authService) verifySession(ctx context.Context, token string) (*SessionClaims, error) {
	var claims SessionClaims
	if token == "" || !crypto.VerifyObject(s.secret, token, &claims) {
		return nil, errs.Unauthorized("未登录")
	}
	if claims.UID == "" || claims.PV == "" {
		return nil, errs.Unauthorized("未登录")
	}
	user, err := s.users.FindByID(ctx, claims.UID)
	if err != nil || crypto.PasswordVersion(user.PasswordHash) != claims.PV {
		return nil, errs.Unauthorized("未登录")
	}
	return &claims, nil
}

// ChangeCredentials 修改用户名 / 密码（需验证旧密码）；签发携带新 pv 的会话。
func (s *authService) ChangeCredentials(ctx context.Context, token, oldPassword, newUsername, newPassword string) (string, string, error) {
	session, err := s.Verify(ctx, token)
	if err != nil {
		return "", "", err
	}
	if oldPassword == "" {
		return "", "", errs.BadRequest("请输入当前密码")
	}
	if newUsername == "" && newPassword == "" {
		return "", "", errs.BadRequest("没有需要修改的内容")
	}
	if newPassword != "" && len(newPassword) < 6 {
		return "", "", errs.BadRequest("新密码至少 6 位")
	}

	user, err := s.users.FindByID(ctx, session.UID)
	if err != nil {
		return "", "", errs.Unauthorized("用户不存在")
	}
	if !crypto.VerifyPassword(oldPassword, user.PasswordHash) {
		return "", "", errs.Unauthorized("当前密码错误")
	}

	newUsername = strings.TrimSpace(newUsername)
	if newUsername != "" && newUsername != user.Username {
		if exists, err := s.users.FindByUsername(ctx, newUsername); err == nil && exists != nil {
			return "", "", errs.BadRequest("用户名已被占用")
		}
	}
	if newUsername != "" {
		user.Username = newUsername
	}
	if newPassword != "" {
		user.PasswordHash = crypto.HashPassword(newPassword)
	}
	if err := s.users.Update(ctx, user); err != nil {
		return "", "", err
	}
	return s.signSession(user), user.Username, nil
}

// SetupAdmin 用户表为空时的管理员初始化（前台后台引导创建第一个账号）。
func (s *authService) SetupAdmin(ctx context.Context, username, password string) (string, string, error) {
	username = strings.TrimSpace(username)
	if username == "" || password == "" {
		return "", "", errs.BadRequest("请输入用户名和密码")
	}
	if len(password) < 6 {
		return "", "", errs.BadRequest("密码至少 6 位")
	}
	n, err := s.users.Count(ctx)
	if err != nil {
		return "", "", err
	}
	if n > 0 {
		return "", "", errs.Forbidden("管理员已存在")
	}
	if exists, err := s.users.FindByUsername(ctx, username); err == nil && exists != nil {
		return "", "", errs.BadRequest("用户名已被占用")
	}
	user := &model.User{
		ID:           crypto.NewID(),
		Username:     username,
		PasswordHash: crypto.HashPassword(password),
	}
	if err := s.users.Create(ctx, user); err != nil {
		return "", "", err
	}
	slog.Info("管理员初始化完成", "username", username)
	return s.signSession(user), user.Username, nil
}

// UserCount 用户数量（前台判断是否进入初始化流程）。
func (s *authService) UserCount(ctx context.Context) (int64, error) { return s.users.Count(ctx) }

// AdminUsername 站长用户名（评论防冒名保留名）。
func (s *authService) AdminUsername(ctx context.Context) (string, error) {
	u, err := s.users.FindFirst(ctx)
	if err != nil {
		return "", nil // 无用户时为空
	}
	return u.Username, nil
}

// ---------- GitHub OAuth ----------

// GithubStart 返回 client_id（未配置时前台提示）。
func (s *authService) GithubStart(ctx context.Context) (string, error) {
	cfg, err := s.settings.GithubConfig(ctx)
	if err != nil {
		return "", err
	}
	if cfg.ClientID == "" {
		return "", errs.BadRequest("not_configured")
	}
	return cfg.ClientID, nil
}

// GithubStateCookie 生成签名 state（绑定 redirect 路径，10 分钟有效）。
func (s *authService) GithubStateCookie(_ context.Context, state, redirect string) string {
	return crypto.SignObject(s.secret, map[string]string{
		"state":    state,
		"redirect": redirect,
	}, ghStateTTL)
}

type ghStatePayload struct {
	State    string `json:"state"`
	Redirect string `json:"redirect"`
}

// GithubCallback 回调处理：校验 state → 换 access_token → 拉用户 → 签发身份会话。
func (s *authService) GithubCallback(ctx context.Context, code, stateParam, stateCookie string) (string, string, error) {
	var payload ghStatePayload
	if stateCookie == "" || stateParam == "" || !crypto.VerifyObject(s.secret, stateCookie, &payload) {
		return "", "", errs.BadRequest("state_mismatch")
	}
	if payload.State != stateParam {
		return "", "", errs.BadRequest("state_mismatch")
	}

	cfg, err := s.settings.GithubConfig(ctx)
	if err != nil || cfg.ClientID == "" || cfg.ClientSecret == "" {
		return "", "", errs.BadRequest("not_configured")
	}

	user, err := s.gh.exchangeUser(ctx, code, cfg.ClientID, cfg.ClientSecret)
	if err != nil {
		slog.Warn("GitHub OAuth 换取用户失败", "err", err)
		return "", "", errs.BadRequest("github_failed")
	}

	ident := GithubIdentity{Login: user.Login, Name: user.Name, Avatar: user.Avatar}
	token := crypto.SignObject(s.secret, ident, ghSessTTL)
	return token, payload.Redirect, nil
}

// GithubMe 解析 GitHub 身份会话（未登录返回 nil）。
func (s *authService) GithubMe(_ context.Context, token string) *GithubIdentity {
	if token == "" {
		return nil
	}
	var ident GithubIdentity
	if !crypto.VerifyObject(s.secret, token, &ident) || ident.Login == "" {
		return nil
	}
	return &ident
}

// ---------- GitHub HTTP 客户端 ----------

type ghUser struct {
	Login  string `json:"login"`
	Name   string `json:"name"`
	Avatar string `json:"avatar_url"`
}

type githubClient struct{}

type ghTokenResp struct {
	AccessToken string `json:"access_token"`
	Error       string `json:"error"`
	ErrorDesc   string `json:"error_description"`
}

// exchangeUser 用授权码换取用户信息（8 秒超时）。
func (g *githubClient) exchangeUser(ctx context.Context, code, clientID, clientSecret string) (*ghUser, error) {
	ctx, cancel := context.WithTimeout(ctx, 8*time.Second)
	defer cancel()

	body, _ := json.Marshal(map[string]string{
		"client_id": clientID, "client_secret": clientSecret, "code": code,
	})
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, "https://github.com/login/oauth/access_token", bytes.NewReader(body))
	if err != nil {
		return nil, err
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Accept", "application/json")

	var tr ghTokenResp
	if err := doJSON(http.DefaultClient, req, &tr); err != nil {
		return nil, err
	}
	if tr.AccessToken == "" {
		return nil, errors.New("no access_token: " + tr.Error)
	}

	req2, err := http.NewRequestWithContext(ctx, http.MethodGet, "https://api.github.com/user", nil)
	if err != nil {
		return nil, err
	}
	req2.Header.Set("Authorization", "Bearer "+tr.AccessToken)
	req2.Header.Set("Accept", "application/vnd.github+json")
	req2.Header.Set("User-Agent", "ming-blog")

	var u ghUser
	if err := doJSON(http.DefaultClient, req2, &u); err != nil {
		return nil, err
	}
	if u.Login == "" {
		return nil, errors.New("no login")
	}
	if len(u.Name) > 60 {
		u.Name = u.Name[:60]
	}
	if len(u.Avatar) > 500 {
		u.Avatar = u.Avatar[:500]
	}
	return &u, nil
}

func doJSON(client *http.Client, req *http.Request, out any) error {
	resp, err := client.Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	data, err := io.ReadAll(io.LimitReader(resp.Body, 1<<20))
	if err != nil {
		return err
	}
	return json.Unmarshal(data, out)
}
