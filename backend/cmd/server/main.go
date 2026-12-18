// ming-blog Go 后端服务入口。
//
// 依赖注入（铁律：接口注入，Handler → Service 接口 → Repo 接口）：
//
//      cmd/server (本文件)
//        └─ Echo 路由 (internal/router)
//            └─ handler.Handlers（依赖 service.XxxSvc 接口）
//                └─ service 实现（依赖 repo.XxxRepo 接口）
//                    └─ GORM 仓储实现（SQLite）
package main

import (
        "context"
        "errors"
        "log/slog"
        "net/http"
        "os"
        "os/signal"
        "syscall"
        "time"

        "github.com/glebarez/sqlite"
        "gorm.io/gorm"
        "gorm.io/gorm/logger"

        "ming-blog/backend/internal/config"
        "ming-blog/backend/internal/handler"
        "ming-blog/backend/internal/model"
        "ming-blog/backend/internal/repo"
        "ming-blog/backend/internal/router"
        "ming-blog/backend/internal/service"
)

func main() {
        cfg := config.Load()

        slog.SetDefault(slog.New(slog.NewTextHandler(os.Stdout, &slog.HandlerOptions{
                Level: slog.LevelInfo,
        })))
        cfg.Log()

        if err := cfg.SetupDirs(); err != nil {
                slog.Error("创建数据目录失败", "err", err)
                os.Exit(1)
        }

        // ---------- SQLite（GORM） ----------
        db, err := gorm.Open(sqlite.Open(cfg.DBPath+"?_busy_timeout=5000&_pragma=journal_mode(WAL)"), &gorm.Config{
                Logger: logger.Default.LogMode(logger.Warn),
        })
        if err != nil {
                slog.Error("打开 SQLite 失败", "path", cfg.DBPath, "err", err)
                os.Exit(1)
        }
        sqlDB, err := db.DB()
        if err != nil {
                slog.Error("获取数据库句柄失败", "err", err)
                os.Exit(1)
        }
        sqlDB.SetMaxOpenConns(1) // SQLite 单写者：串行化避免 SQLITE_BUSY
        sqlDB.SetMaxIdleConns(1)
        sqlDB.SetConnMaxLifetime(time.Hour)

        if err := db.AutoMigrate(model.AllModels()...); err != nil {
                slog.Error("数据库迁移失败", "err", err)
                os.Exit(1)
        }

        // ---------- 依赖注入（接口 → 实现） ----------
        userRepo := repo.NewUserRepo(db)
        articleRepo := repo.NewArticleRepo(db)
        commentRepo := repo.NewCommentRepo(db)
        settingRepo := repo.NewSettingRepo(db)
        musicRepo := repo.NewMusicRepo(db)

        revalidator := service.NewNextRevalidator(cfg.NextURL, cfg.RevalidateSecret)
        settingSvc := service.NewSettingService(settingRepo)
        authSvc := service.NewAuthService(userRepo, settingSvc, cfg.Secret)
        articleSvc := service.NewArticleService(articleRepo, cfg.PostsDir, revalidator)
        commentSvc := service.NewCommentService(commentRepo, articleRepo, authSvc, settingSvc)
        musicSvc := service.NewMusicService(musicRepo)
        musicProxySvc := service.NewMusicProxyService(musicRepo)
        uploadSvc := service.NewUploadService(cfg.UploadsDir)

        h := handler.New(authSvc, articleSvc, commentSvc, settingSvc, musicSvc, musicProxySvc, uploadSvc, cfg.CookieSecure)

        // ---------- 启动对账：以 Markdown 文件为真实来源同步 SQLite 索引 ----------
        ctx, cancel := context.WithTimeout(context.Background(), 60*time.Second)
        if n, err := articleSvc.SyncFromFiles(ctx); err != nil {
                slog.Warn("文章索引对账失败（服务继续启动）", "err", err)
        } else {
                slog.Info("文章索引对账完成", "articles", n)
        }
        cancel()

        e := router.New(h, cfg)

        // ---------- 优雅停机 ----------
        go func() {
                slog.Info("后端监听中", "addr", ":"+cfg.Port)
                if err := e.Start(":" + cfg.Port); err != nil && !errors.Is(err, http.ErrServerClosed) {
                        slog.Error("服务启动失败", "err", err)
                        os.Exit(1)
                }
        }()

        quit := make(chan os.Signal, 1)
        signal.Notify(quit, syscall.SIGINT, syscall.SIGTERM)
        <-quit
        slog.Info("收到退出信号，正在停机…")

        shutdownCtx, shutdownCancel := context.WithTimeout(context.Background(), 10*time.Second)
        defer shutdownCancel()
        if err := e.Shutdown(shutdownCtx); err != nil {
                slog.Error("停机超时", "err", err)
        }
        _ = sqlDB.Close()
        slog.Info("已退出")
}
