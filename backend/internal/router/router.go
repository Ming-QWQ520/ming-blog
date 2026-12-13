// Package router 路由注册：API 分组 / 中间件挂载 / 依赖注入入口。
package router

import (
        "net/http"
        "time"

        "github.com/labstack/echo/v4"

        "ming-blog/backend/internal/config"
        "ming-blog/backend/internal/errs"
        "ming-blog/backend/internal/handler"
        "ming-blog/backend/internal/middleware"
        "ming-blog/backend/internal/resp"
)

// New 构建 Echo 实例并完成全部路由与中间件挂载。
func New(h *handler.Handlers, cfg *config.Config) *echo.Echo {
        e := echo.New()
        e.HideBanner = true
        e.HidePort = true

        // 全局 HTTP 错误处理：把 error（含 *errs.BizError）统一映射为 { code, message, data }
        e.HTTPErrorHandler = func(err error, c echo.Context) {
                if c.Response().Committed {
                        return
                }
                _ = resp.Fail(c, err)
        }

        // 全局中间件：日志 → 恢复 panic → 安全响应头
        e.Use(middleware.Logger())
        e.Use(middleware.Recover())
        e.Use(middleware.SecureHeaders())

        api := e.Group("/api")
        // CSRF：非安全方法校验 Origin/Referer（无头/服务器间请求放行）
        api.Use(middleware.CSRF())

        // ---------- 健康 ----------
        api.GET("/health", h.Health)

        // ---------- 认证 ----------
        auth := api.Group("/auth")
        auth.POST("/login", h.Login) // 失败限流在 Service 内（正确密码不计失败）
        auth.POST("/logout", h.Logout)
        auth.GET("/verify", h.Verify, middleware.RequireAdmin(h.Auth))
        auth.GET("/user-count", h.UserCount)
        auth.POST("/setup", h.SetupAdmin)
        auth.PUT("/credentials", h.ChangeCredentials, middleware.RequireAdmin(h.Auth))

        // GitHub OAuth（评论身份）
        gh := auth.Group("/github")
        gh.GET("", h.GithubAuthorize)
        gh.GET("/callback", h.GithubCallback)
        gh.GET("/me", h.GithubMe)
        gh.POST("/logout", h.GithubLogout)

        // ---------- 文章 ----------
        articles := api.Group("/articles")
        articles.GET("", h.ListArticles, middleware.WithOptionalAuth(h.Auth))
        articles.GET("/random", h.RandomArticle)
        articles.POST("", h.CreateArticle, middleware.RequireAdmin(h.Auth))
        articles.GET("/:id", h.GetArticle, middleware.WithOptionalAuth(h.Auth))
        articles.GET("/:id/meta", h.GetArticleMeta)
        articles.PUT("/:id", h.UpdateArticle, middleware.RequireAdmin(h.Auth))
        articles.DELETE("/:id", h.DeleteArticle, middleware.RequireAdmin(h.Auth))
        // 点赞：同 IP 每分钟 8 次（原实现语义）
        articles.GET("/:id/like", h.GetArticleLikes)
        articles.POST("/:id/like", h.LikeArticle, middleware.RateLimit("like", time.Minute, 8))

        // ---------- 评论 ----------
        api.GET("/comments", h.ListComments)
        // 发表：同 IP 每分钟 5 条（原实现语义）
        api.POST("/comments", h.PostComment, middleware.RateLimit("cpost", time.Minute, 5))
        api.GET("/comments/admin", h.AdminListComments, middleware.RequireAdmin(h.Auth))
        api.DELETE("/comments", h.DeleteComment, middleware.RequireAdmin(h.Auth))

        // ---------- 站点设置 ----------
        api.GET("/settings", h.GetSettings)
        api.PUT("/settings", h.SaveSettings, middleware.RequireAdmin(h.Auth))

        // ---------- 后台端点 ----------
        api.GET("/admin-route", h.GetAdminRoute, middleware.RequireAdmin(h.Auth))
        api.PUT("/admin-route", h.SaveAdminRoute, middleware.RequireAdmin(h.Auth))
        // 端点存在性预言机：限流拖慢暴力枚举（原实现语义）
        api.GET("/admin-route/match", h.MatchAdminRoute, middleware.RateLimit("amatch", time.Minute, 30))

        // ---------- GitHub OAuth 配置 ----------
        api.GET("/github-config", h.GetGithubConfig, middleware.RequireAdmin(h.Auth))
        api.PUT("/github-config", h.SaveGithubConfig, middleware.RequireAdmin(h.Auth))

        // ---------- 音乐（全部第三方 API 代理；Cookie 只存服务端，绝不下发前端） ----------
        music := api.Group("/music")
        music.GET("/config", h.GetMusicConfig)
        music.PUT("/config", h.SaveMusicConfig, middleware.RequireAdmin(h.Auth))
        // 前台播放 / 歌词（公开，限流）：<audio> 指向 /api/music/stream/:id，Go 解析直链后 302
        music.GET("/lyric", h.MusicLyric, middleware.RateLimit("mlyric", time.Minute, 60))
        music.GET("/stream/:id", h.MusicStream, middleware.RateLimit("mstream", time.Minute, 90))
        // 登录状态与账号歌单（后台配置用，需登录）
        music.GET("/login-status", h.MusicLoginStatus, middleware.RequireAdmin(h.Auth))
        music.GET("/user-playlists", h.MusicUserPlaylists, middleware.RequireAdmin(h.Auth))
        music.GET("/playlist", h.MusicPlaylist, middleware.RequireAdmin(h.Auth))
        music.GET("/search", h.MusicSearch, middleware.RequireAdmin(h.Auth),
                middleware.RateLimit("msearch", time.Minute, 30))
        // 扫码登录：key 生成 / 二维码 / 轮询（803 时 Go 直接落库 Cookie）
        music.GET("/qr/key", h.MusicQrKey, middleware.RequireAdmin(h.Auth))
        music.GET("/qr/create", h.MusicQrCreate, middleware.RequireAdmin(h.Auth))
        music.GET("/qr/check", h.MusicQrCheck, middleware.RequireAdmin(h.Auth),
                middleware.RateLimit("mqr", time.Minute, 120))

        // ---------- 图片上传 ----------
        api.GET("/uploads", h.ListUploads)
        api.POST("/uploads", h.SaveUpload, middleware.RequireAdmin(h.Auth),
                middleware.RateLimit("upload", time.Minute, 10))
        api.GET("/uploads/:file", h.ServeUpload)
        api.DELETE("/uploads/:file", h.DeleteUpload, middleware.RequireAdmin(h.Auth))

        // ---------- Markdown 解析上传 ----------
        api.POST("/upload-md", h.UploadMd, middleware.RequireAdmin(h.Auth))

        // 未知 API 路径 → 404 统一结构
        e.Any("/api/*", func(c echo.Context) error {
                return errs.NotFound("接口不存在")
        })

        if proxy := middleware.FrontProxy(cfg.FrontendUpstream); proxy != nil {
                // ---------- 统一入口模式（单容器部署，替代 Nginx） ----------
                // 除 /api/*（上面已注册）外的全部请求（含 / 首页、/_next 静态资源、/posts、后台端点页面）
                // 反向代理给 Next 前端。兜底路由注册在最后，优先级最低，不影响任何 API 路由。
                e.Any("/*", func(c echo.Context) error { return nil }, proxy)
        } else {
                // 常规模式（Nginx / Docker Compose 部署）：根路径返回服务标识（前端由 Next 提供，仅探活）
                e.GET("/", func(c echo.Context) error {
                        return c.JSON(http.StatusOK, map[string]string{"service": "ming-blog-backend", "status": "ok"})
                })
        }

        return e
}
