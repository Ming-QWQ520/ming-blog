package handler

import (
	"strings"

	"github.com/labstack/echo/v4"

	"ming-blog/backend/internal/errs"
	"ming-blog/backend/internal/middleware"
	"ming-blog/backend/internal/service"
)

// ---------- 评论 ----------

// ListComments 文章评论列表（公开）。
func (h *Handlers) ListComments(c echo.Context) error {
	list, err := h.Comment.List(c.Request().Context(), c.QueryParam("articleId"))
	if err != nil {
		return fail(c, err)
	}
	return ok(c, list)
}

// PostComment 发表评论：GitHub 身份（cookie）或游客；IP 频控在路由层。
func (h *Handlers) PostComment(c echo.Context) error {
	var body struct {
		ArticleID string `json:"articleId"`
		Author    string `json:"author"`
		Email     string `json:"email"`
		Website   string `json:"website"`
		Content   string `json:"content"`
	}
	if err := c.Bind(&body); err != nil {
		return fail(c, errs.BadRequest("参数错误"))
	}
	gh := middleware.GhIdentityFrom(c, h.Auth)
	created, err := h.Comment.Post(c.Request().Context(), &service.CommentInput{
		ArticleID: body.ArticleID,
		Author:    body.Author,
		Email:     body.Email,
		Website:   body.Website,
		Content:   body.Content,
	}, gh)
	if err != nil {
		return fail(c, err)
	}
	return okMsg(c, "评论已发表", created)
}

// AdminListComments 后台评论列表（含邮箱与文章标题，需登录）。
func (h *Handlers) AdminListComments(c echo.Context) error {
	list, err := h.Comment.AdminList(c.Request().Context())
	if err != nil {
		return fail(c, err)
	}
	return ok(c, list)
}

// DeleteComment 删除评论（需登录）。
func (h *Handlers) DeleteComment(c echo.Context) error {
	var body struct {
		ID string `json:"id"`
	}
	if err := c.Bind(&body); err != nil || body.ID == "" {
		return fail(c, errs.BadRequest("参数错误"))
	}
	if err := h.Comment.Delete(c.Request().Context(), body.ID); err != nil {
		return fail(c, err)
	}
	return okMsg(c, "评论已删除", nil)
}

// ---------- 站点设置 ----------

// GetSettings 公开站点设置（no-store：保存后前台立即拿到最新值）。
func (h *Handlers) GetSettings(c echo.Context) error {
	values, err := h.Setting.Public(c.Request().Context())
	if err != nil {
		return fail(c, err)
	}
	c.Response().Header().Set("Cache-Control", "no-store")
	return ok(c, values)
}

// SaveSettings 批量保存站点设置（需登录）。
func (h *Handlers) SaveSettings(c echo.Context) error {
	var body map[string]string
	if err := c.Bind(&body); err != nil {
		return fail(c, errs.BadRequest("参数错误"))
	}
	if err := h.Setting.Save(c.Request().Context(), body); err != nil {
		return fail(c, err)
	}
	return okMsg(c, "保存成功", nil)
}

// ---------- 后台端点 ----------

// GetAdminRoute 当前后台端点（需登录；公开接口不返回该值，避免泄露）。
func (h *Handlers) GetAdminRoute(c echo.Context) error {
	return ok(c, map[string]string{"path": h.Setting.AdminPath(c.Request().Context())})
}

// SaveAdminRoute 修改后台端点（需登录）。
func (h *Handlers) SaveAdminRoute(c echo.Context) error {
	var body struct {
		Path string `json:"path"`
	}
	if err := c.Bind(&body); err != nil {
		return fail(c, errs.BadRequest("参数错误"))
	}
	if err := h.Setting.SaveAdminPath(c.Request().Context(), body.Path); err != nil {
		return fail(c, err)
	}
	return okMsg(c, "后台端点已更新", map[string]string{"path": h.Setting.AdminPath(c.Request().Context())})
}

// MatchAdminRoute 判断某路径是否为后台端点（公开，限流；只返回布尔值不泄露端点本身）。
func (h *Handlers) MatchAdminRoute(c echo.Context) error {
	path := strings.Trim(strings.TrimSpace(c.QueryParam("path")), "/")
	match := false
	if path != "" && !strings.Contains(path, "/") {
		match = path == h.Setting.AdminPath(c.Request().Context())
	}
	c.Response().Header().Set("Cache-Control", "no-store")
	return ok(c, map[string]bool{"match": match})
}

// ---------- GitHub OAuth 配置 ----------

// GetGithubConfig 读取 OAuth 配置（需登录；secret 打码只返回是否已设置与回调地址）。
func (h *Handlers) GetGithubConfig(c echo.Context) error {
	cfg, err := h.Setting.GithubConfig(c.Request().Context())
	if err != nil {
		return fail(c, err)
	}
	return ok(c, map[string]any{
		"clientId":    cfg.ClientID,
		"hasSecret":   cfg.ClientSecret != "",
		"callbackUrl": requestOrigin(c) + "/api/auth/github/callback",
	})
}

// SaveGithubConfig 保存 OAuth 配置（需登录；secret 为空保留旧值）。
func (h *Handlers) SaveGithubConfig(c echo.Context) error {
	var body struct {
		ClientID     string `json:"clientId"`
		ClientSecret string `json:"clientSecret"`
	}
	if err := c.Bind(&body); err != nil {
		return fail(c, errs.BadRequest("参数错误"))
	}
	if err := h.Setting.SaveGithubConfig(c.Request().Context(), body.ClientID, body.ClientSecret); err != nil {
		return fail(c, err)
	}
	return okMsg(c, "保存成功", nil)
}

// ---------- 账号状态（后台初始化流程用） ----------
