// Package handler HTTP 处理层：参数解析 → 调用 Service 接口 → 统一响应。
// Handler 不写业务逻辑、不直接访问数据库；依赖全部为 service 层接口（注入）。
package handler

import (
        "net/http"

        "github.com/labstack/echo/v4"

        "ming-blog/backend/internal/middleware"
        "ming-blog/backend/internal/resp"
        "ming-blog/backend/internal/service"
)

// Handlers 全部业务 Handler 的依赖容器（在 cmd/server/main.go 完成注入）。
type Handlers struct {
        Auth         service.AuthSvc
        Article      service.ArticleSvc
        Comment      service.CommentSvc
        Setting      service.SettingSvc
        Music        service.MusicSvc
        MusicProxy   service.MusicProxySvc
        Upload       service.UploadSvc
        SecureCookie string // COOKIE_SECURE 模式：auto / on / off
}

// New 构造。
func New(auth service.AuthSvc, article service.ArticleSvc, comment service.CommentSvc,
        setting service.SettingSvc, music service.MusicSvc, musicProxy service.MusicProxySvc,
        upload service.UploadSvc, secureCookie string) *Handlers {
        return &Handlers{
                Auth: auth, Article: article, Comment: comment,
                Setting: setting, Music: music, MusicProxy: musicProxy, Upload: upload,
                SecureCookie: secureCookie,
        }
}

// ok 便捷成功响应。
func ok(c echo.Context, data any) error { return resp.OK(c, data) }

// okMsg 带提示的成功响应。
func okMsg(c echo.Context, msg string, data any) error { return resp.OKWithMessage(c, msg, data) }

// fail 统一失败映射。
func fail(c echo.Context, err error) error { return resp.Fail(c, err) }

// session 读取当前管理员会话（RequireAdmin 中间件已保证存在）。
func (h *Handlers) session(c echo.Context) *service.Session {
        return middleware.SessionFromContext(c)
}

// Health 健康检查（供 Docker/systemd 探活）。
func (h *Handlers) Health(c echo.Context) error {
        return c.JSON(http.StatusOK, map[string]string{"status": "ok"})
}
