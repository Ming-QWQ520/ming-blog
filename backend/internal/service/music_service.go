package service

import (
        "context"
        "encoding/json"
        "log/slog"
        "strings"
        "time"

        "ming-blog/backend/internal/errs"
        "ming-blog/backend/internal/repo"
)

// ---------- 网易云 Cookie 规范化（与原实现语义一致） ----------

// cookieAttrKeys 粘贴整段 Set-Cookie 响应头堆时需要剔除的属性片段。
var cookieAttrKeys = map[string]bool{
        "max-age": true, "expires": true, "path": true, "domain": true, "secure": true,
        "httponly": true, "samesite": true, "comment": true, "version": true, "priority": true,
}

type normalizedCookie struct {
        Cookie    string
        HasMusicU bool
}

// normalizeCookieInput 规范化用户粘贴的 Cookie：
//   - 兼容完整 Set-Cookie 响应头堆（NAME=VALUE; Max-Age=…; Expires=…; Path=/，多行/多条）；
//   - 去重（同名键保留第一次出现，键名大小写不敏感）；
//   - 识别登录凭证 MUSIC_U。
func normalizeCookieInput(raw string) normalizedCookie {
        text := strings.TrimSpace(raw)
        if idx := strings.Index(strings.ToLower(text), "cookie:"); idx == 0 {
                text = strings.TrimSpace(text[len("cookie:"):])
        }
        if text == "" {
                return normalizedCookie{}
        }
        seen := make(map[string]string)
        order := []string{}
        for _, piece := range splitCookie(text) {
                seg := strings.TrimSpace(piece)
                if seg == "" || !strings.Contains(seg, "=") {
                        continue
                }
                eq := strings.Index(seg, "=")
                key := strings.TrimSpace(seg[:eq])
                val := strings.TrimSpace(seg[eq+1:])
                if key == "" || val == "" {
                        continue
                }
                if cookieAttrKeys[strings.ToLower(key)] {
                        continue
                }
                lower := strings.ToLower(key)
                if _, dup := seen[lower]; dup {
                        continue
                }
                seen[lower] = key + "=" + val
                order = append(order, lower)
        }
        pairs := make([]string, 0, len(order))
        for _, k := range order {
                pairs = append(pairs, seen[k])
        }
        _, hasMusicU := seen["music_u"]
        return normalizedCookie{Cookie: strings.Join(pairs, "; "), HasMusicU: hasMusicU}
}

func splitCookie(text string) []string {
        out := []string{}
        cur := strings.Builder{}
        for _, r := range text {
                if r == ';' || r == '\n' {
                        out = append(out, cur.String())
                        cur.Reset()
                        continue
                }
                cur.WriteRune(r)
        }
        out = append(out, cur.String())
        return out
}

// ---------- 音乐配置 ----------

// MusicTrack 曲目行（SQLite music_config.tracks JSON）。
// 无 url 字段 —— 播放直链由后端 /api/music/song 实时解析（服务端代理，Cookie 不出服务端）。
type MusicTrack struct {
        ID     int    `json:"id"`
        Name   string `json:"name"`
        Artist string `json:"artist"`
        Cover  string `json:"cover"`
}

// MusicConfigView 输出给前端的音乐配置（公开）。
// 硬性约束：不含 Cookie 值 —— Cookie 只存服务端，前端仅拿渲染数据与状态标记。
type MusicConfigView struct {
        HasCookie  bool         `json:"hasCookie"`
        HasMusicU  bool         `json:"hasMusicU"`
        PlaylistID string       `json:"playlistId"`
        Tracks     []MusicTrack `json:"tracks"`
        UpdatedAt  time.Time    `json:"updatedAt"`
}

// MusicConfigInput 保存入参（指针 = 可选更新）。
type MusicConfigInput struct {
        Cookie     *string `json:"cookie"`
        PlaylistID *string `json:"playlistId"`
        Tracks     []MusicTrack
}

// MusicSvc 音乐配置业务接口（简单 CRUD：存网易云 Cookie / 歌单 ID / 曲目）。
type MusicSvc interface {
        Get(ctx context.Context) (*MusicConfigView, error)
        Save(ctx context.Context, in *MusicConfigInput) (*MusicConfigView, error)
}

type musicService struct {
        repo repo.MusicRepo
}

// NewMusicService 构造。
func NewMusicService(repo repo.MusicRepo) MusicSvc { return &musicService{repo: repo} }

// Get 读取音乐配置（公开：仅渲染数据，Cookie 不出服务端）。
func (s *musicService) Get(ctx context.Context) (*MusicConfigView, error) {
        cfg, err := s.repo.Get(ctx)
        if err != nil {
                return nil, err
        }
        nc := normalizeCookieInput(cfg.Cookie)
        return &MusicConfigView{
                HasCookie:  nc.Cookie != "",
                HasMusicU:  nc.HasMusicU,
                PlaylistID: cfg.PlaylistID,
                Tracks:     decodeTracks(cfg.Tracks),
                UpdatedAt:  cfg.UpdatedAt,
        }, nil
}

// Save 保存音乐配置：Cookie 规范化后落库；曲目 JSON 校验后整体覆盖。
func (s *musicService) Save(ctx context.Context, in *MusicConfigInput) (*MusicConfigView, error) {
        cfg, err := s.repo.Get(ctx)
        if err != nil {
                return nil, err
        }

        if in.Cookie != nil {
                nc := normalizeCookieInput(*in.Cookie)
                cfg.Cookie = nc.Cookie
        }
        if in.PlaylistID != nil {
                cfg.PlaylistID = strings.TrimSpace(*in.PlaylistID)
        }
        if in.Tracks != nil {
                if len(in.Tracks) > 60 {
                        in.Tracks = in.Tracks[:60] // 与原实现一致：限量导入前 60 首
                }
                data, err := json.Marshal(in.Tracks)
                if err != nil {
                        return nil, errs.BadRequest("曲目数据格式错误")
                }
                cfg.Tracks = string(data)
        }

        cfg.UpdatedAt = time.Now()
        if err := s.repo.Save(ctx, cfg); err != nil {
                return nil, err
        }
        slog.Info("音乐配置已更新", "hasCookie", cfg.Cookie != "", "playlist", cfg.PlaylistID)
        return s.Get(ctx)
}

// decodeTracks 解析曲目 JSON（损坏时返回空列表）；封面统一升级 https
//（http 直链在 https 站点下会被浏览器 / CSP 拦截，历史导入数据可能仍是 http）。
func decodeTracks(raw string) []MusicTrack {
        out := []MusicTrack{}
        if strings.TrimSpace(raw) == "" {
                return out
        }
        if err := json.Unmarshal([]byte(raw), &out); err != nil {
                slog.Warn("音乐曲目 JSON 解析失败", "err", err)
                return []MusicTrack{}
        }
        for i := range out {
                out[i].Cover = httpsCover(out[i].Cover)
        }
        return out
}

// httpsCover 封面 URL 升级 https；非 http(s) 开头的异常值直接消空。
func httpsCover(u string) string {
        u = strings.TrimSpace(u)
        if u == "" {
                return ""
        }
        if strings.HasPrefix(u, "https://") {
                return u
        }
        if strings.HasPrefix(u, "http://") {
                return "https://" + u[len("http://"):]
        }
        return ""
}
