package handler

import (
        "regexp"
        "strings"

        "github.com/labstack/echo/v4"

        "ming-blog/backend/internal/errs"
)

// ---------- 图片上传（白名单后缀 + 魔数校验 + UUID 重命名；频控在路由层） ----------

// ListUploads 图片列表（公开）。
func (h *Handlers) ListUploads(c echo.Context) error {
        files, err := h.Upload.List(c.Request().Context())
        if err != nil {
                return fail(c, err)
        }
        return ok(c, files)
}

// SaveUpload 上传图片（需登录）。
func (h *Handlers) SaveUpload(c echo.Context) error {
        fh, err := c.FormFile("file")
        if err != nil {
                return fail(c, errs.BadRequest("未收到文件"))
        }
        file, err := h.Upload.Save(c.Request().Context(), fh)
        if err != nil {
                return fail(c, err)
        }
        return okMsg(c, "上传成功", file)
}

// ServeUpload 读取图片文件（公开；UUID 白名单 + resolve 前缀校验双层防路径穿越）。
func (h *Handlers) ServeUpload(c echo.Context) error {
        f, contentType, err := h.Upload.Open(c.Request().Context(), c.Param("file"))
        if err != nil {
                return fail(c, err)
        }
        defer f.Close()
        c.Response().Header().Set("Cache-Control", "public, max-age=31536000, immutable")
        c.Response().Header().Set("X-Content-Type-Options", "nosniff")
        if contentType != "" {
                c.Response().Header().Set("Content-Type", contentType)
        }
        return c.Stream(200, contentType, f)
}

// DeleteUpload 删除图片（需登录）。
func (h *Handlers) DeleteUpload(c echo.Context) error {
        if err := h.Upload.Delete(c.Request().Context(), c.Param("file")); err != nil {
                return fail(c, err)
        }
        return okMsg(c, "已删除", nil)
}

// ---------- Markdown 文件解析上传（编辑器导入 .md） ----------

// UploadMd 上传 .md 文本文件，返回解析出的标题与内容（需登录）。
func (h *Handlers) UploadMd(c echo.Context) error {
        fh, err := c.FormFile("file")
        if err != nil {
                return fail(c, errs.BadRequest("请选择 .md 文件"))
        }
        name := fh.Filename
        lower := strings.ToLower(name)
        if !strings.HasSuffix(lower, ".md") && !strings.HasSuffix(lower, ".markdown") {
                return fail(c, errs.BadRequest("仅支持 .md / .markdown 文件"))
        }
        if fh.Size > 2*1024*1024 {
                return fail(c, errs.BadRequest("文件大小不能超过 2MB"))
        }

        src, err := fh.Open()
        if err != nil {
                return fail(c, errs.BadRequest("文件读取失败"))
        }
        defer src.Close()
        buf := make([]byte, 0, 2*1024*1024)
        tmp := make([]byte, 32*1024)
        for {
                n, rerr := src.Read(tmp)
                if n > 0 {
                        buf = append(buf, tmp[:n]...)
                        if len(buf) > 2*1024*1024 {
                                return fail(c, errs.BadRequest("文件大小不能超过 2MB"))
                        }
                }
                if rerr != nil {
                        break
                }
        }
        content := stripMarkdownHTML(string(buf))
        title := mdTitleRe.ReplaceAllString(name, "")
        if strings.TrimSpace(title) == "" {
                title = "未命名文章"
        }
        return okMsg(c, "解析成功", map[string]any{
                "title": title, "content": content, "chars": len([]rune(content)),
        })
}

// stripMarkdownHTML 剥离内联 HTML，防止存储型 XSS（Markdown 渲染层同样不渲染 raw HTML）。
var (
        scriptRe  = regexp.MustCompile(`(?is)<script[\s\S]*?</script>`)
        styleRe   = regexp.MustCompile(`(?is)<style[\s\S]*?</style>`)
        tagRe     = regexp.MustCompile(`<[^>]+(>|$)`)
        schemeRe  = regexp.MustCompile(`(?i)(javascript|data)\s*:`)
        mdTitleRe = regexp.MustCompile(`(?i)\.(md|markdown)$`)
)

func stripMarkdownHTML(text string) string {
        text = scriptRe.ReplaceAllString(text, "")
        text = styleRe.ReplaceAllString(text, "")
        text = tagRe.ReplaceAllString(text, "")
        text = schemeRe.ReplaceAllString(text, "")
        return text
}
