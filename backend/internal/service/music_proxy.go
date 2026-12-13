package service

import (
        "context"
        "encoding/json"
        "fmt"
        "io"
        "log/slog"
        "net/http"
        "net/url"
        "strings"
        "sync"
        "time"

        "ming-blog/backend/internal/repo"
)

// ---------- 服务端音乐代理（硬性约束：网易云 Cookie 只在本层出现，绝不出服务端） ----------
//
// 架构：前端仅消费 /api/music/* 的渲染数据（曲目行 / 直链 URL / 歌词文本），
// 对第三方 API（musicapi.mingqwq.top）的全部请求由本层在服务端完成并携带 Cookie。

// musicAPIBase 第三方音乐 API（网易生态社区 API，服务端调用）。
const musicAPIBase = "https://musicapi.mingqwq.top"

// songURLTTL 直链缓存有效期（播放地址带时效签名）。
const songURLTTL = 8 * time.Minute

// MusicProxySvc 音乐播放逻辑服务端代理接口（前端只做渲染）。
type MusicProxySvc interface {
        // PlaylistTracks 拉取歌单曲目（后台导入用）
        PlaylistTracks(ctx context.Context, playlistID string, max int) ([]MusicTrack, error)
        // SongURL 解析单曲播放直链（双端点抢答 + 二轮重试；缓存 8 分钟）
        SongURL(ctx context.Context, songID int64) (string, error)
        // Lyric 拉取歌词（yrc 逐字 / lrc 行级 / tlyric 翻译）
        Lyric(ctx context.Context, songID int64) (*LyricView, error)
        // LoginStatus 检测 Cookie 登录状态（昵称 / VIP）
        LoginStatus(ctx context.Context) (*NeteaseLoginStatus, error)
        // UserPlaylists 拉取登录账号的歌单列表
        UserPlaylists(ctx context.Context, uid string, limit int) ([]NeteasePlaylistView, error)
        // Search 搜索单曲
        Search(ctx context.Context, keyword string, limit int) ([]NeteaseSearchSongView, error)
        // QRKey 生成扫码登录 unikey
        QRKey(ctx context.Context) (string, error)
        // QRImage 生成二维码图（data URL）
        QRImage(ctx context.Context, key string) (string, error)
        // QRCheck 轮询扫码状态；803 成功时服务端直接把 Cookie 规范化落库（cookie 不出服务端）
        QRCheck(ctx context.Context, key string) (int, string, error)
}

// LyricView 歌词输出（前端 lib/lyric.ts 解析渲染）。
type LyricView struct {
        YRC    string `json:"yrc"`
        LRC    string `json:"lrc"`
        TLyric string `json:"tlyric"`
}

// NeteaseLoginStatus 登录状态（后台展示用，无 Cookie）。
type NeteaseLoginStatus struct {
        LoggedIn bool   `json:"loggedIn"`
        Nickname string `json:"nickname"`
        VIPType  int    `json:"vipType"`
        UserID   int64  `json:"userId,omitempty"`
        Avatar   string `json:"avatar,omitempty"`
}

// NeteasePlaylistView 用户歌单行。
type NeteasePlaylistView struct {
        ID    int64  `json:"id"`
        Name  string `json:"name"`
        Cover string `json:"cover"`
        Count int    `json:"count"`
        Mine  bool   `json:"mine"`
}

// NeteaseSearchSongView 搜索结果行。
type NeteaseSearchSongView struct {
        ID       int64  `json:"id"`
        Name     string `json:"name"`
        Artist   string `json:"artist"`
        Album    string `json:"album"`
        Cover    string `json:"cover"`
        Duration int    `json:"duration"`
}

type musicProxyService struct {
        repo repo.MusicRepo
        // 直链缓存：songID → { url, exp }
        urlCache sync.Map
        client   *http.Client
}

// NewMusicProxyService 构造（复用音乐配置仓储读 Cookie —— 服务端持有）。
func NewMusicProxyService(r repo.MusicRepo) MusicProxySvc {
        return &musicProxyService{
                repo: r,
                client: &http.Client{
                        Timeout: 50 * time.Second, // 单请求上限；直链冷启动可达数十秒
                },
        }
}

// cookie 服务端读取 Cookie（每次现读：扫码登录成功后即时生效）。
func (s *musicProxyService) cookie(ctx context.Context) string {
        cfg, err := s.repo.Get(ctx)
        if err != nil {
                return ""
        }
        return normalizeCookieInput(cfg.Cookie).Cookie
}

// apiGet 第三方 GET（cookie 走 query —— 与第三方 API 约定一致；仅服务端持有）。
func (s *musicProxyService) apiGet(ctx context.Context, path, cookie string, params map[string]string, timeout time.Duration) (map[string]any, error) {
        q := url.Values{}
        for k, v := range params {
                q.Set(k, v)
        }
        if cookie != "" {
                q.Set("cookie", cookie)
        }
        q.Set("timestamp", fmt.Sprintf("%d", time.Now().UnixMilli()))

        reqCtx, cancel := context.WithTimeout(ctx, timeout)
        defer cancel()
        req, err := http.NewRequestWithContext(reqCtx, http.MethodGet, musicAPIBase+path+"?"+q.Encode(), nil)
        if err != nil {
                return nil, err
        }
        req.Header.Set("Referer", "https://music.163.com/")
        req.Header.Set("Accept", "application/json")

        resp, err := s.client.Do(req)
        if err != nil {
                return nil, err
        }
        defer func() { _ = resp.Body.Close() }()
        body, err := io.ReadAll(io.LimitReader(resp.Body, 4<<20)) // 上限 4MB
        if err != nil {
                return nil, err
        }
        var parsed map[string]any
        if err := json.Unmarshal(body, &parsed); err != nil {
                return nil, fmt.Errorf("第三方响应非 JSON（%s）: %w", path, err)
        }
        return unwrapJSON(parsed), nil
}

// unwrapJSON 解包 api-enhanced 的 data 层（data 为对象时展开，保留 code/message/cookie）。
func unwrapJSON(json map[string]any) map[string]any {
        if json == nil {
                return map[string]any{}
        }
        data, ok := json["data"].(map[string]any)
        if !ok {
                return json
        }
        out := make(map[string]any, len(data)+4)
        for k, v := range data {
                out[k] = v
        }
        for _, k := range []string{"code", "message", "msg", "cookie"} {
                if v, exists := json[k]; exists {
                        if _, dup := out[k]; !dup {
                                out[k] = v
                        }
                }
        }
        return out
}

// ---------- 歌单 ----------

// PlaylistTracks 服务端拉歌单曲目并转本站曲目行（与前端 toTrackRows 语义一致）。
func (s *musicProxyService) PlaylistTracks(ctx context.Context, playlistID string, max int) ([]MusicTrack, error) {
        if max <= 0 || max > 100 {
                max = 60
        }
        json, err := s.apiGet(ctx, "/playlist/detail", s.cookie(ctx), map[string]string{
                "id": playlistID,
                "n":  fmt.Sprintf("%d", max),
        }, 30*time.Second)
        if err != nil {
                return nil, err
        }
        list := extractTracks(json)
        if len(list) == 0 {
                return []MusicTrack{}, nil
        }
        rows := []MusicTrack{}
        for _, t := range list {
                if len(rows) >= max {
                        break
                }
                id := jsonInt(t["id"])
                name := strings.TrimSpace(jsonString(t["name"]))
                if id == 0 || name == "" {
                        continue
                }
                rows = append(rows, MusicTrack{
                        ID:     int(id),
                        Name:   clipStr(name, 80),
                        Artist: clipStr(artistOf(t), 80),
                        Cover:  httpsCover(coverOf(t)),
                })
        }
        return rows, nil
}

// extractTracks 兼容 playlist.tracks / result.tracks 两种返回位置。
func extractTracks(json map[string]any) []map[string]any {
        for _, key := range []string{"playlist", "result"} {
                if obj, ok := json[key].(map[string]any); ok {
                        if list, ok := obj["tracks"].([]any); ok {
                                return toMapSlice(list)
                        }
                }
        }
        if list, ok := json["tracks"].([]any); ok {
                return toMapSlice(list)
        }
        return nil
}

func toMapSlice(list []any) []map[string]any {
        out := make([]map[string]any, 0, len(list))
        for _, item := range list {
                if m, ok := item.(map[string]any); ok {
                        out = append(out, m)
                }
        }
        return out
}

func artistOf(track map[string]any) string {
        for _, key := range []string{"ar", "artists"} {
                if list, ok := track[key].([]any); ok {
                        names := []string{}
                        for _, item := range list {
                                if m, ok := item.(map[string]any); ok {
                                        if n := strings.TrimSpace(jsonString(m["name"])); n != "" {
                                                names = append(names, n)
                                        }
                                }
                        }
                        if len(names) > 0 {
                                return strings.Join(names, " / ")
                        }
                }
        }
        return ""
}

func coverOf(track map[string]any) string {
        if al, ok := track["al"].(map[string]any); ok {
                if u := jsonString(al["picUrl"]); u != "" {
                        return u
                }
        }
        if album, ok := track["album"].(map[string]any); ok {
                if u := jsonString(album["picUrl"]); u != "" {
                        return u
                }
        }
        return ""
}

// ---------- 播放直链 ----------

type cachedSongURL struct {
        url string
        exp time.Time
}

// SongURL 解析单曲直链：/song/url/v1 与 /song/url 双端点并发抢答（冷启动时第三方
// 需先去网易取直链，耗时可达数十秒；首轮超时后其后端已缓存，二轮快速重试通常命中）。
// Cookie 含 MUSIC_U 时 VIP 曲目返回完整曲目（Cookie 只在服务端使用）。
func (s *musicProxyService) SongURL(ctx context.Context, songID int64) (string, error) {
        key := fmt.Sprintf("%d", songID)
        if cached, ok := s.urlCache.Load(key); ok {
                if c := cached.(cachedSongURL); time.Now().Before(c.exp) {
                        return c.url, nil
                }
        }

        cookie := s.cookie(ctx)
        attempt := func(path string, level string, timeout time.Duration) (string, error) {
                params := map[string]string{"id": key}
                if level != "" {
                        params["level"] = level
                }
                json, err := s.apiGet(ctx, path, cookie, params, timeout)
                if err != nil {
                        return "", err
                }
                return extractSongLink(json), nil
        }

        // 首轮：双端点并发抢答
        type result struct {
                link string
                err  error
        }
        ch := make(chan result, 2)
        for _, p := range []struct {
                path   string
                level  string
                hasLvl bool
        }{{"/song/url/v1", "exhigh", true}, {"/song/url", "", false}} {
                go func(p struct {
                        path   string
                        level  string
                        hasLvl bool
                }) {
                        lvl := ""
                        if p.hasLvl {
                                lvl = p.level
                        }
                        link, err := attempt(p.path, lvl, 45*time.Second)
                        ch <- result{link, err}
                }(p)
        }
        var firstErr error
        for i := 0; i < 2; i++ {
                if r := <-ch; r.err == nil && r.link != "" {
                        s.urlCache.Store(key, cachedSongURL{url: r.link, exp: time.Now().Add(songURLTTL)})
                        return r.link, nil
                } else if r.err != nil && firstErr == nil {
                        firstErr = r.err
                } else if r.err == nil && r.link == "" && firstErr == nil {
                        firstErr = fmt.Errorf("第三方未返回直链")
                }
        }

        // 二轮：第三方后端大概率已取到直链并缓存，快速重试
        for _, p := range []struct {
                path string
                lvl  string
        }{{"/song/url/v1", "exhigh"}, {"/song/url", ""}} {
                link, err := attempt(p.path, p.lvl, 15*time.Second)
                if err == nil && link != "" {
                        s.urlCache.Store(key, cachedSongURL{url: link, exp: time.Now().Add(songURLTTL)})
                        return link, nil
                }
                if err != nil && firstErr == nil {
                        firstErr = err
                }
        }
        slog.Warn("直链解析失败", "songId", songID, "err", firstErr)
        if firstErr != nil {
                return "", firstErr
        }
        return "", fmt.Errorf("未能解析直链")
}

// extractSongLink 提取 data[0].url 并升级 https（http 直链会被 https 页面混合内容拦截）。
func extractSongLink(json map[string]any) string {
        list, ok := json["data"].([]any)
        if !ok || len(list) == 0 {
                return ""
        }
        m, ok := list[0].(map[string]any)
        if !ok {
                return ""
        }
        link := strings.TrimSpace(jsonString(m["url"]))
        if strings.HasPrefix(link, "https://") {
                return link
        }
        if strings.HasPrefix(link, "http://") {
                return "https://" + strings.TrimPrefix(link, "http://")
        }
        return ""
}

// ---------- 歌词 ----------

// Lyric 服务端拉歌词：yrc 逐字优先（前端有 yrc 强制 yrc，无则回退 lrc 逐行）。
func (s *musicProxyService) Lyric(ctx context.Context, songID int64) (*LyricView, error) {
        json, err := s.apiGet(ctx, "/lyric/new", s.cookie(ctx), map[string]string{
                "id": fmt.Sprintf("%d", songID),
        }, 20*time.Second)
        if err != nil {
                return nil, err
        }
        out := &LyricView{}
        for key, field := range map[string]*string{"lrc": &out.LRC, "tlyric": &out.TLyric, "yrc": &out.YRC} {
                if obj, ok := json[key].(map[string]any); ok {
                        *field = jsonString(obj["lyric"])
                }
        }
        return out, nil
}

// ---------- 登录状态 / 用户歌单 / 搜索 ----------

// LoginStatus 检测 Cookie 登录状态（vipType > 0 即 VIP）。
func (s *musicProxyService) LoginStatus(ctx context.Context) (*NeteaseLoginStatus, error) {
        json, err := s.apiGet(ctx, "/login/status", s.cookie(ctx), nil, 20*time.Second)
        if err != nil {
                return nil, err
        }
        account, _ := json["account"].(map[string]any)
        profile, _ := json["profile"].(map[string]any)
        uid := jsonInt64(jsonMapValue(account, "id"))
        nickname := strings.TrimSpace(jsonString(jsonMapValue(profile, "nickname")))
        loggedIn := uid != 0 && nickname != ""
        out := &NeteaseLoginStatus{
                LoggedIn: loggedIn,
                Nickname: nickname,
                VIPType:  int(jsonInt(jsonMapValue(account, "vipType"))),
                UserID:   uid,
        }
        if avatar := jsonString(jsonMapValue(profile, "avatarUrl")); avatar != "" {
                out.Avatar = httpsCover(avatar)
        }
        if out.UserID == 0 {
                if pid := jsonInt64(jsonMapValue(profile, "userId")); pid != 0 {
                        out.UserID = pid
                }
        }
        return out, nil
}

// UserPlaylists 拉取用户歌单（创建在前、收藏在后）。
func (s *musicProxyService) UserPlaylists(ctx context.Context, uid string, limit int) ([]NeteasePlaylistView, error) {
        if limit <= 0 || limit > 200 {
                limit = 100
        }
        json, err := s.apiGet(ctx, "/user/playlist", s.cookie(ctx), map[string]string{
                "uid":   uid,
                "limit": fmt.Sprintf("%d", limit),
        }, 25*time.Second)
        if err != nil {
                return nil, err
        }
        list, _ := json["playlist"].([]any)
        uidNum := jsonInt64(uid)
        out := []NeteasePlaylistView{}
        for _, item := range list {
                m, ok := item.(map[string]any)
                if !ok {
                        continue
                }
                id := jsonInt64(m["id"])
                name := strings.TrimSpace(jsonString(m["name"]))
                if id == 0 || name == "" {
                        continue
                }
                out = append(out, NeteasePlaylistView{
                        ID:    id,
                        Name:  clipStr(name, 60),
                        Cover: httpsCover(jsonString(m["coverImgUrl"])),
                        Count: int(jsonInt(m["trackCount"])),
                        Mine:  jsonInt64(m["userId"]) == uidNum || m["subscribed"] == false,
                })
        }
        return out, nil
}

// Search 搜索单曲（后台加歌用）。
func (s *musicProxyService) Search(ctx context.Context, keyword string, limit int) ([]NeteaseSearchSongView, error) {
        kw := strings.TrimSpace(keyword)
        if kw == "" {
                return []NeteaseSearchSongView{}, nil
        }
        if limit <= 0 || limit > 50 {
                limit = 30
        }
        json, err := s.apiGet(ctx, "/search", s.cookie(ctx), map[string]string{
                "keywords": kw,
                "limit":    fmt.Sprintf("%d", limit),
        }, 20*time.Second)
        if err != nil {
                return nil, err
        }
        result, _ := json["result"].(map[string]any)
        songs, _ := result["songs"].([]any)
        out := []NeteaseSearchSongView{}
        for _, item := range songs {
                m, ok := item.(map[string]any)
                if !ok {
                        continue
                }
                id := jsonInt64(m["id"])
                name := strings.TrimSpace(jsonString(m["name"]))
                if id == 0 || name == "" {
                        continue
                }
                row := NeteaseSearchSongView{
                        ID:       id,
                        Name:     clipStr(name, 80),
                        Duration: int(jsonInt(m["duration"]) / 1000),
                }
                if artists, ok := m["artists"].([]any); ok {
                        names := []string{}
                        for _, a := range artists {
                                if am, ok := a.(map[string]any); ok {
                                        if n := strings.TrimSpace(jsonString(am["name"])); n != "" {
                                                names = append(names, n)
                                        }
                                }
                        }
                        row.Artist = clipStr(strings.Join(names, " / "), 80)
                }
                if album, ok := m["album"].(map[string]any); ok {
                        row.Album = clipStr(jsonString(album["name"]), 40)
                        row.Cover = httpsCover(jsonString(album["picUrl"]))
                }
                out = append(out, row)
        }
        return out, nil
}

// ---------- 扫码登录（Cookie 只落库，绝不出服务端） ----------

// QRKey 生成 unikey。
func (s *musicProxyService) QRKey(ctx context.Context) (string, error) {
        json, err := s.apiGet(ctx, "/login/qr/key", "", nil, 20*time.Second)
        if err != nil {
                return "", err
        }
        key := strings.TrimSpace(jsonString(json["unikey"]))
        if key == "" {
                return "", fmt.Errorf("生成扫码 key 失败")
        }
        return key, nil
}

// QRImage 生成二维码（data URL 或图片直链）。
func (s *musicProxyService) QRImage(ctx context.Context, key string) (string, error) {
        json, err := s.apiGet(ctx, "/login/qr/create", "", map[string]string{
                "key":   key,
                "qrimg": "true",
        }, 20*time.Second)
        if err != nil {
                return "", err
        }
        img := strings.TrimSpace(jsonString(json["qrimg"]))
        if strings.HasPrefix(img, "data:image") || strings.HasPrefix(img, "http") {
                return img, nil
        }
        return "", fmt.Errorf("二维码生成失败")
}

// QRCheck 轮询扫码状态（800 过期 / 802 待确认 / 803 成功）。
// 803 时第三方返回完整 Cookie —— 本方法在服务端直接规范化落库，调用方只拿 code/message。
func (s *musicProxyService) QRCheck(ctx context.Context, key string) (int, string, error) {
        json, err := s.apiGet(ctx, "/login/qr/check", "", map[string]string{"key": key}, 20*time.Second)
        if err != nil {
                return 0, "", err
        }
        code := int(jsonInt(json["code"]))
        message := jsonString(json["message"])
        if message == "" {
                message = jsonString(json["msg"])
        }
        if code == 803 {
                cookie := jsonString(json["cookie"])
                if strings.Contains(cookie, "=") {
                        if err := s.saveCookie(ctx, cookie); err != nil {
                                slog.Error("扫码 Cookie 落库失败", "err", err)
                                return 803, "登录成功，但 Cookie 保存失败，请重试", nil
                        }
                        slog.Info("网易云扫码登录成功，Cookie 已在服务端更新")
                        message = "登录成功"
                }
        }
        return code, message, nil
}

// saveCookie 规范化 Cookie 后落库（服务端唯一持久化路径）。
func (s *musicProxyService) saveCookie(ctx context.Context, raw string) error {
        cfg, err := s.repo.Get(ctx)
        if err != nil {
                return err
        }
        cfg.Cookie = normalizeCookieInput(raw).Cookie
        cfg.UpdatedAt = time.Now()
        return s.repo.Save(ctx, cfg)
}

// ---------- JSON 取值辅助 ----------

func jsonString(v any) string {
        if s, ok := v.(string); ok {
                return s
        }
        return ""
}

func jsonInt(v any) int64 {
        switch n := v.(type) {
        case float64:
                return int64(n)
        case int64:
                return n
        case int:
                return int64(n)
        case json.Number:
                i, _ := n.Int64()
                return i
        }
        return 0
}

func jsonInt64(v any) int64 { return jsonInt(v) }

func jsonMapValue(m map[string]any, key string) any {
        if m == nil {
                return nil
        }
        return m[key]
}

func clipStr(s string, n int) string {
        runes := []rune(s)
        if len(runes) <= n {
                return s
        }
        return string(runes[:n])
}
