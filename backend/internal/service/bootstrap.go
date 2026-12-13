package service

import (
        "context"
        "log/slog"
        "os"
        "path/filepath"
        "strings"
        "time"

        "ming-blog/backend/internal/crypto"
        "ming-blog/backend/internal/model"
        "ming-blog/backend/internal/repo"
)

// 首启引导（幂等）：
//   1. 环境变量 FIRST_LOGIN=0（忘记密码自救）：清空管理员表，本次启动视为「第一次登录」，
//      访问后台即进入创建管理员流程；处理成功后写入标记文件（.first-login-done），
//      后续启动即使环境变量仍为 0 也不会再次清空（等效于启动后自动变回 1）。
//   2. 用户表为空（全新部署）：自动创建管理员 ming / 123456 并在日志中醒目打印，
//      登录后台后请立即在「账号」分组修改凭证。
//   3. 站点设置缺失时种入默认展示值（不覆盖已有值；不种示例文章）。

const (
        // firstLoginEnvName 首登标记环境变量名（设为 0 触发一次管理员重置）。
        firstLoginEnvName = "FIRST_LOGIN"
        // firstLoginMarker 标记文件：记录最近一次首登重置时间（写回「1」的等价物）。
        firstLoginMarker = ".first-login-done"
)

// BootstrapResult 引导结果（供启动日志汇总）。
type BootstrapResult struct {
        AdminCreated  bool   // 本次创建的默认管理员
        AdminReset    bool   // 本次执行了首登重置（管理员已清空）
        SeededKeys    int    // 本次种入的设置键数量
        AdminUsername string // 当前管理员用户名（空 = 无）
}

// Bootstrap 首启引导（幂等，可安全重复执行）。
func Bootstrap(ctx context.Context, users repo.UserRepo, settings SettingSvc, settingRepo repo.SettingRepo, dataDir string) (*BootstrapResult, error) {
        res := &BootstrapResult{}

        // ---------- 1. FIRST_LOGIN=0：忘记密码自救 ----------
        if v := strings.TrimSpace(os.Getenv(firstLoginEnvName)); v == "0" {
                marker := filepath.Join(dataDir, firstLoginMarker)
                if _, err := os.Stat(marker); err != nil {
                        // 清空管理员表：下一次访问 /admin 即为「第一次登录」（创建管理员流程）
                        if err := users.DeleteAll(ctx); err != nil {
                                return nil, err
                        }
                        _ = os.WriteFile(marker, []byte(time.Now().Format(time.RFC3339)+"\n"), 0o600)
                        res.AdminReset = true
                        slog.Warn("首登模式已触发：FIRST_LOGIN=0，管理员账号已清空",
                                "hint", "访问后台端点即可重新创建管理员；本次处理后该变量自动失效（标记文件已写入）")
                } else {
                        slog.Info("检测到 FIRST_LOGIN=0，但本数据目录已执行过首登重置（自动等效回写为 1），跳过清空")
                }
        }

        // ---------- 2. 用户表为空：自动建号 ----------
        count, err := users.Count(ctx)
        if err != nil {
                return nil, err
        }
        if count == 0 {
                username := strings.TrimSpace(os.Getenv("ADMIN_USERNAME"))
                if username == "" {
                        username = "ming"
                }
                password := os.Getenv("ADMIN_PASSWORD")
                if password == "" {
                        password = "123456"
                }
                u := &model.User{
                        ID:           crypto.NewID(),
                        Username:     username,
                        PasswordHash: crypto.HashPassword(password),
                }
                if err := users.Create(ctx, u); err != nil {
                        return nil, err
                }
                res.AdminCreated = true
                res.AdminUsername = username
                slog.Info("========================================")
                slog.Info("首次启动：默认管理员已自动创建")
                slog.Info("  后台入口：/<后台端点>（默认 /admin）")
                slog.Info("  用户名：  " + username)
                slog.Info("  密码：    " + password)
                slog.Info("  请登录后台后在「账号」分组立即修改密码！")
                slog.Info("========================================")
        } else if u, err := users.FindFirst(ctx); err == nil {
                res.AdminUsername = u.Username
        }

        // ---------- 3. 设置种子（仅缺失键；不覆盖已有值） ----------
        defaults := map[string]string{
                "site_title":         "MING·志",
                "site_subtitle":      "黑白之间 · 记录所思",
                "site_established":   time.Now().Format("2006-01-02"),
                "backtop_enabled":    "on",
                "photos_enabled":     "on",
                "about_enabled":      "on",
                "comments_enabled":   "on",
                "like_enabled":       "on",
                "toc_enabled":        "on",
                "progress_enabled":   "on",
                "music_enabled":      "on",
                "music_display":      "standalone",
                "quotes_enabled":     "on",
                "footer_powered_enabled": "on",
        }
        for k, v := range defaults {
                if cur, err := settingRepo.GetMany(ctx, []string{k}); err == nil && cur[k] == "" {
                        if err := settingRepo.Upsert(ctx, k, v); err == nil {
                                res.SeededKeys++
                        }
                }
        }
        return res, nil
}
