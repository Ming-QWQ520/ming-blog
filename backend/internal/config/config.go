// Package config 加载后端运行配置（全部来自环境变量，提供安全默认值）。
package config

import (
        "log/slog"
        "os"
        "path/filepath"
        "strings"

        "ming-blog/backend/internal/crypto"
)

// Config 后端运行配置。
type Config struct {
        Port       string // 监听端口
        DataDir    string // 运行时数据目录（SQLite / 文章 Markdown / 上传图片 / 签名密钥）
        DBPath     string // SQLite 数据库文件路径
        PostsDir   string // 文章 Markdown 目录（正文唯一真实来源）
        UploadsDir string // 图片上传目录

        Secret string // HMAC 签名密钥（会话 / OAuth state）

        NextURL          string // Next 服务内网地址（ISR 刷新 Webhook 回调目标）
        RevalidateSecret string // 与 Next 约定的 Webhook 密钥（双方环境变量需一致）

        CookieSecure string // 会话 Cookie Secure 模式：auto（跟随 X-Forwarded-Proto）/ on / off
        Env          string // dev / prod

        MusicAPIBase string // 第三方音乐 API 基址（服务端代理专用；默认 https://musicapi.mingqwq.top）

        FrontendUpstream string // 可选：Next 前端内网地址（如 http://127.0.0.1:3001）；设置后 Go 作为统一入口，非 /api 请求全部反代给 Next（单容器部署用，替代 Nginx 角色）
}

func env(key, def string) string {
        if v := strings.TrimSpace(os.Getenv(key)); v != "" {
                return v
        }
        return def
}

// Load 读取环境变量并推导目录布局。
func Load() *Config {
        dataDir := env("DATA_DIR", "./data")
        cfg := &Config{
                Port:             env("PORT", "8080"),
                DataDir:          dataDir,
                DBPath:           env("DB_PATH", filepath.Join(dataDir, "ming.db")),
                PostsDir:         filepath.Join(dataDir, "posts"),
                UploadsDir:       filepath.Join(dataDir, "uploads"),
                NextURL:          env("NEXT_INTERNAL_URL", "http://127.0.0.1:3000"),
                RevalidateSecret: env("REVALIDATE_SECRET", ""),
                CookieSecure:     env("COOKIE_SECURE", "auto"),
                Env:              env("APP_ENV", "dev"),
                MusicAPIBase:     env("MUSIC_API_BASE", "https://musicapi.mingqwq.top"),
                FrontendUpstream: env("FRONTEND_UPSTREAM", ""),
        }
        cfg.Secret = crypto.LoadOrCreateSecret(os.Getenv("AUTH_SECRET"), dataDir)
        return cfg
}

// SetupDirs 创建数据目录（幂等）。
func (c *Config) SetupDirs() error {
        for _, dir := range []string{c.DataDir, c.PostsDir, c.UploadsDir} {
                if err := os.MkdirAll(dir, 0o755); err != nil {
                        return err
                }
        }
        return nil
}

// Log 用 slog 输出启动配置（不输出敏感值）。
func (c *Config) Log() {
        slog.Info("backend config",
                "port", c.Port,
                "dataDir", c.DataDir,
                "dbPath", c.DBPath,
                "postsDir", c.PostsDir,
                "nextURL", c.NextURL,
                "revalidateSecret", c.RevalidateSecret != "",
                "musicAPIBase", c.MusicAPIBase,
                "env", c.Env,
                "frontendUpstream", c.FrontendUpstream,
        )
}
