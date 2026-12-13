package handler

import (
	"strconv"
	"strings"

	"github.com/labstack/echo/v4"

	"ming-blog/backend/internal/errs"
	"ming-blog/backend/internal/middleware"
	"ming-blog/backend/internal/service"
)

// ---------- DTO ----------

// articleInput 文章创建/更新入参（指针字段可选更新，语义与原实现一致）。
type articleInput struct {
	Title     *string `json:"title"`
	PageTitle *string `json:"pageTitle"`
	Slug      *string `json:"slug"`
	Summary   *string `json:"summary"`
	Content   *string `json:"content"`
	Category  *string `json:"category"`
	Tags      *string `json:"tags"`
	Published *bool   `json:"published"`
}

func (a *articleInput) toService() service.ArticleInput {
	return service.ArticleInput{
		Title: a.Title, PageTitle: a.PageTitle, Slug: a.Slug, Summary: a.Summary,
		Content: a.Content, Category: a.Category, Tags: a.Tags, Published: a.Published,
	}
}

// ---------- Handler ----------

// ListArticles 文章列表（公开仅已发布；管理员会话可见草稿）。
func (h *Handlers) ListArticles(c echo.Context) error {
	q := c.QueryParams()
	page, _ := strconv.Atoi(q.Get("page"))
	size, _ := strconv.Atoi(q.Get("size"))
	if page < 1 {
		page = 1
	}
	if size < 1 {
		size = 20
	}
	if size > 50 {
		size = 50 // 与原实现一致
	}

	includeDrafts := middleware.SessionFromContext(c) != nil
	res, err := h.Article.List(c.Request().Context(), service.ArticleQuery{
		Page:          page,
		Size:          size,
		Keyword:       strings.TrimSpace(q.Get("keyword")),
		Category:      strings.TrimSpace(q.Get("category")),
		Tag:           strings.TrimSpace(q.Get("tag")),
		IncludeDrafts: includeDrafts,
	})
	if err != nil {
		return fail(c, err)
	}
	return ok(c, res)
}

// GetArticle 文章详情（id 或 slug；草稿仅站长可见）。
func (h *Handlers) GetArticle(c echo.Context) error {
	includeDrafts := middleware.SessionFromContext(c) != nil
	article, err := h.Article.Get(c.Request().Context(), c.Param("id"), includeDrafts)
	if err != nil {
		return fail(c, err)
	}
	return ok(c, article)
}

// GetArticleMeta 仅元数据（SSR 判定 / SEO；不返回正文）。
func (h *Handlers) GetArticleMeta(c echo.Context) error {
	meta, err := h.Article.GetMeta(c.Request().Context(), c.Param("id"))
	if err != nil {
		return fail(c, err)
	}
	return ok(c, meta)
}

// RandomArticle 随机文章（右键菜单同款）。
func (h *Handlers) RandomArticle(c echo.Context) error {
	a, err := h.Article.Random(c.Request().Context())
	if err != nil {
		return fail(c, err)
	}
	return ok(c, a)
}

// CreateArticle 新建文章（需登录）。
func (h *Handlers) CreateArticle(c echo.Context) error {
	var in articleInput
	if err := c.Bind(&in); err != nil {
		return fail(c, errs.BadRequest("参数错误"))
	}
	meta, err := h.Article.Create(c.Request().Context(), in.toService())
	if err != nil {
		return fail(c, err)
	}
	return okMsg(c, "创建成功", meta)
}

// UpdateArticle 更新文章（需登录）。
func (h *Handlers) UpdateArticle(c echo.Context) error {
	var in articleInput
	if err := c.Bind(&in); err != nil {
		return fail(c, errs.BadRequest("参数错误"))
	}
	meta, err := h.Article.Update(c.Request().Context(), c.Param("id"), in.toService())
	if err != nil {
		return fail(c, err)
	}
	return okMsg(c, "更新成功", meta)
}

// DeleteArticle 删除文章（需登录）。
func (h *Handlers) DeleteArticle(c echo.Context) error {
	if err := h.Article.Delete(c.Request().Context(), c.Param("id")); err != nil {
		return fail(c, err)
	}
	return okMsg(c, "删除成功", nil)
}

// GetArticleLikes 查询点赞数。
func (h *Handlers) GetArticleLikes(c echo.Context) error {
	meta, err := h.Article.GetMeta(c.Request().Context(), c.Param("id"))
	if err != nil {
		return fail(c, err)
	}
	return ok(c, map[string]int{"likes": meta.Likes})
}

// LikeArticle 点赞 +1（同 IP 频控在路由层由 middleware.RateLimit 承担）。
func (h *Handlers) LikeArticle(c echo.Context) error {
	meta, err := h.Article.Like(c.Request().Context(), c.Param("id"))
	if err != nil {
		return fail(c, err)
	}
	return ok(c, map[string]int{"likes": meta.Likes})
}
