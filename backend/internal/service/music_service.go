package service

import (
        "context"
        "encoding/json"
        "fmt"
        "log/slog"
        "net/http"
        "net/url"
        "strconv"
        "strings"
        "sync"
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

// ---------- 数据结构 ----------

// MusicTrack 曲目行（SQLite music_config.tracks JSON）。
// 无 url 字段 —— 播放直链由 Go 实时解析（/api/music/stream/:id），前端不接触解析逻辑。
type MusicTrack struct {
        ID     int    `json:"id"`
        Name   string `json:"name"`
        Artist string `json:"artist"`
        Cover  string `json:"cover"`
}

// MusicConfigView 输出给前端的音乐配置。
// 硬性约束：绝不包含 Cookie 字段 —— 网易云 Cookie 只存在于服务端（SQLite），
// 任何公开接口都不得把它下发到浏览器。
type MusicConfigView struct {
        HasCookie  bool         `json:"hasCookie"` // 是否已保存 Cookie（仅布尔标记，内容绝不下发）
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

// LoginStatus 网易云登录状态（无 Cookie）。
type LoginStatus struct {
        LoggedIn bool   `json:"loggedIn"`
        Nickname string `json:"nickname"`
        VipType  int    `json:"vipType"`
        UserID   int64  `json:"userId,omitempty"`
        Avatar   string `json:"avatar,omitempty"`
}

// NeteasePlaylist 用户歌单列表行。
type NeteasePlaylist struct {
        ID    int    `json:"id"`
        Name  string `json:"name"`
        Cover string `json:"cover"`
        Count int    `json:"count"`
        Mine  bool   `json:"mine"`
}

// NeteaseSong 搜索结果行。
type NeteaseSong struct {
        ID       int    `json:"id"`
        Name     string `json:"name"`
        Artist   string `json:"artist"`
        Album    string `json:"album"`
        Cover    string `json:"cover"`
        Duration int    `json:"duration"` // 秒
}

// LyricBundle 歌词（yrc 逐字优先，lrc 行级回退；翻译可选）。
type LyricBundle struct {
        Yrc    string `json:"yrc"`
        Lrc    string `json:"lrc"`
        Tlyric string `json:"tlyric"`
}

// QrCheckResult 扫码轮询结果（绝不携带 Cookie —— 803 时 Go 已落库）。
type QrCheckResult struct {
        Code    int    `json:"code"`
        Message string `json:"message"`
        Saved   bool   `json:"saved"`
}

// MusicSvc 音乐业务接口：配置 CRUD + 全部第三方 API 代理。
// 播放逻辑全部在服务端：前端只拿 stream/lyric 等代理端点做渲染，Cookie 永不出服务端。
type MusicSvc interface {
        Get(ctx context.Context) (*MusicConfigView, error)
        Save(ctx context.Context, in *MusicConfigInput) (*MusicConfigView, error)

        // 第三方 API 代理（浏览器禁止直连音乐 API）
        PlaylistTracks(ctx context.Context, playlistID string, n int) (rows []MusicTrack, neteaseCode int, err error)
        SearchSongs(ctx context.Context, keyword string, limit int) ([]NeteaseSong, error)
        Lyric(ctx context.Context, songID int64) (*LyricBundle, error)
        LoginStatus(ctx context.Context) (*LoginStatus, error)
        UserPlaylists(ctx context.Context, uid string, limit int) ([]NeteasePlaylist, error)
        ResolveStreamURL(ctx context.Context, songID int64) (string, error)
        QrKey(ctx context.Context) (string, error)
        QrCreate(ctx context.Context, key string) (string, error)
        QrCheck(ctx context.Context, key string) (*QrCheckResult, error)
}

type musicService struct {
        repo repo.MusicRepo
        base string // 第三方音乐 API 基址（MUSIC_API_BASE，默认 https://musicapi.mingqwq.top）
        hc   *http.Client

        // 直链解析缓存：曲目 ID → {直链, 过期时间}（与原前端 TTL 语义一致：8 分钟）
        mu    sync.Mutex
        cache map[int64]urlCacheEntry
}

type urlCacheEntry struct {
        url string
        exp time.Time
}

const streamCacheTTL = 8 * time.Minute

// NewMusicService 构造（base 为第三方音乐 API 基址）。
func NewMusicService(repo repo.MusicRepo, apiBase string) MusicSvc {
        base := strings.TrimRight(strings.TrimSpace(apiBase), "/")
        if base == "" {
                base = "https://musicapi.mingqwq.top"
        }
        return &musicService{
                repo: repo,
                base: base,
                hc: &http.Client{
                        Timeout: 50 * time.Second, // 直链解析冷启动可达数十秒，放宽总超时（单请求另有分级超时）
                },
                cache: make(map[int64]urlCacheEntry),
        }
}

// ---------- 配置 CRUD ----------

// Get 读取音乐配置（公开；只输出曲目/歌单/是否含登录态，Cookie 绝不下发）。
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
                // Cookie 变更后直链缓存全部失效（登录态可能变化，VIP 直链需要重解析）
                s.mu.Lock()
                s.cache = make(map[int64]urlCacheEntry)
                s.mu.Unlock()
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

// ---------- 第三方 API 客户端（Cookie 只在服务端携带） ----------

// cookie 读取库中 Cookie（规范化后）。调用方拿不到原始明文之外的任何泄露途径。
func (s *musicService) storedCookie(ctx context.Context) string {
        cfg, err := s.repo.Get(ctx)
        if err != nil {
                return ""
        }
        return normalizeCookieInput(cfg.Cookie).Cookie
}

// apiGet 调第三方 API：cookie 以 query 参数携带（与该服务约定一致），带时间戳防缓存。
func (s *musicService) apiGet(ctx context.Context, path string, params map[string]string, withCookie bool, timeout time.Duration) (map[string]any, error) {
        qs := url.Values{}
        for k, v := range params {
                qs.Set(k, v)
        }
        if withCookie {
                if ck := s.storedCookie(ctx); ck != "" {
                        qs.Set("cookie", ck)
                }
        }
        qs.Set("timestamp", strconv.FormatInt(time.Now().UnixMilli(), 10))

        cctx, cancel := context.WithTimeout(ctx, timeout)
        defer cancel()
        req, err := http.NewRequestWithContext(cctx, http.MethodGet, s.base+path+"?"+qs.Encode(), nil)
        if err != nil {
                return nil, err
        }
        req.Header.Set("Referer", "https://music.163.com/")
        req.Header.Set("Accept", "application/json")
        req.Header.Set("User-Agent", "Mozilla/5.0 (ming-blog)")

        resp, err := s.hc.Do(req)
        if err != nil {
                return nil, err
        }
        defer resp.Body.Close()
        dec := json.NewDecoder(resp.Body)
        var raw map[string]any
        if err := dec.Decode(&raw); err != nil {
                return nil, err
        }
        return unwrap(raw), nil
}

// unwrap 解包 api-enhanced 的 data 层（data 为对象时展开，保留 code/message/cookie）。
func unwrap(raw map[string]any) map[string]any {
        if raw == nil {
                return map[string]any{}
        }
        data, ok := raw["data"].(map[string]any)
        if !ok {
                return raw
        }
        out := map[string]any{}
        for k, v := range data {
                out[k] = v
        }
        for _, k := range []string{"code", "message", "msg", "cookie"} {
                if v, ok := raw[k]; ok {
                        if _, exists := out[k]; !exists {
                                out[k] = v
                        }
                }
        }
        return out
}

func anyMap(v any) map[string]any {
        m, _ := v.(map[string]any)
        return m
}

func anyArr(v any) []any {
        a, _ := v.([]any)
        return a
}

func anyStr(v any) string {
        s, _ := v.(string)
        return s
}

func anyInt(v any) int {
        f, _ := v.(float64)
        return int(f)
}

// ---------- 歌单导入 ----------

// neteaseTrackRow 第三方歌单曲目行（仅取所需字段）。
type neteaseTrackRow struct {
        ID     int
        Name   string
        Artist string
        Cover  string
}

func parseNeteaseTracks(list []any, max int) []MusicTrack {
        out := []MusicTrack{}
        for i, item := range list {
                if i >= max {
                        break
                }
                t := anyMap(item)
                id := anyInt(t["id"])
                name := anyStr(t["name"])
                if id == 0 || name == "" {
                        continue
                }
                artists := []string{}
                for _, a := range anyArr(t["ar"]) {
                        if n := anyStr(anyMap(a)["name"]); n != "" {
                                artists = append(artists, n)
                        }
                }
                if len(artists) == 0 {
                        for _, a := range anyArr(t["artists"]) {
                                if n := anyStr(anyMap(a)["name"]); n != "" {
                                        artists = append(artists, n)
                                }
                        }
                }
                cover := anyStr(anyMap(t["al"])["picUrl"])
                if cover == "" {
                        cover = anyStr(anyMap(t["album"])["picUrl"])
                }
                row := MusicTrack{
                        ID:     id,
                        Name:   truncateRunes(name, 80),
                        Artist: truncateRunes(strings.Join(artists, " / "), 80),
                        Cover:  httpsCover(cover),
                }
                out = append(out, row)
        }
        return out
}

// PlaylistTracks 拉取歌单曲目（后台导入用）。返回曲目行 + 网易 code（用于错误提示）。
func (s *musicService) PlaylistTracks(ctx context.Context, playlistID string, n int) ([]MusicTrack, int, error) {
        playlistID = strings.TrimSpace(playlistID)
        if playlistID == "" {
                return nil, 0, errs.BadRequest("请填写歌单 ID")
        }
        if n <= 0 || n > 100 {
                n = 60
        }
        raw, err := s.apiGet(ctx, "/playlist/detail", map[string]string{
                "id": playlistID, "n": strconv.Itoa(n),
        }, true, 30*time.Second)
        if err != nil {
                return nil, 0, errs.BadGateway("音乐服务暂时不可用，请稍后重试")
        }
        code := 0
        if c, ok := raw["code"].(float64); ok {
                code = int(c)
        }
        list := anyArr(anyMap(raw["playlist"])["tracks"])
        if len(list) == 0 {
                list = anyArr(anyMap(raw["result"])["tracks"])
        }
        rows := parseNeteaseTracks(list, n)
        return rows, code, nil
}

// ---------- 搜索 ----------

// SearchSongs 搜索单曲（后台添加单曲用）。
func (s *musicService) SearchSongs(ctx context.Context, keyword string, limit int) ([]NeteaseSong, error) {
        keyword = strings.TrimSpace(keyword)
        if keyword == "" {
                return []NeteaseSong{}, nil
        }
        if limit <= 0 || limit > 50 {
                limit = 30
        }
        raw, err := s.apiGet(ctx, "/search", map[string]string{
                "keywords": keyword, "limit": strconv.Itoa(limit),
        }, true, 20*time.Second)
        if err != nil {
                return nil, errs.BadGateway("音乐服务暂时不可用，请稍后重试")
        }
        out := []NeteaseSong{}
        for _, item := range anyArr(anyMap(raw["result"])["songs"]) {
                sg := anyMap(item)
                id := anyInt(sg["id"])
                name := anyStr(sg["name"])
                if id == 0 || name == "" {
                        continue
                }
                artists := []string{}
                for _, a := range anyArr(sg["artists"]) {
                        if nm := anyStr(anyMap(a)["name"]); nm != "" {
                                artists = append(artists, nm)
                        }
                }
                out = append(out, NeteaseSong{
                        ID:       id,
                        Name:     truncateRunes(name, 80),
                        Artist:   truncateRunes(strings.Join(artists, " / "), 80),
                        Album:    truncateRunes(anyStr(anyMap(sg["album"])["name"]), 40),
                        Cover:    httpsCover(anyStr(anyMap(sg["album"])["picUrl"])),
                        Duration: anyInt(sg["duration"]) / 1000,
                })
        }
        return out, nil
}

// ---------- 歌词 ----------

// Lyric 拉取歌词（前台播放器用；yrc 逐字优先，lib/lyric.ts 负责解析与渲染）。
func (s *musicService) Lyric(ctx context.Context, songID int64) (*LyricBundle, error) {
        raw, err := s.apiGet(ctx, "/lyric/new", map[string]string{
                "id": strconv.FormatInt(songID, 10),
        }, true, 20*time.Second)
        if err != nil {
                return &LyricBundle{}, nil // 前台显示「暂无歌词」
        }
        return &LyricBundle{
                Yrc:    anyStr(anyMap(raw["yrc"])["lyric"]),
                Lrc:    anyStr(anyMap(raw["lrc"])["lyric"]),
                Tlyric: anyStr(anyMap(raw["tlyric"])["lyric"]),
        }, nil
}

// ---------- 登录状态 / 用户歌单 ----------

// LoginStatus 用库中 Cookie 检测网易云登录状态（vipType > 0 即 VIP 账号）。
func (s *musicService) LoginStatus(ctx context.Context) (*LoginStatus, error) {
        if s.storedCookie(ctx) == "" {
                return &LoginStatus{}, nil
        }
        raw, err := s.apiGet(ctx, "/login/status", nil, true, 20*time.Second)
        if err != nil {
                return &LoginStatus{}, nil
        }
        account := anyMap(raw["account"])
        profile := anyMap(raw["profile"])
        userID := int64(anyInt(account["id"]))
        nickname := anyStr(profile["nickname"])
        loggedIn := userID != 0 && nickname != ""
        uid := int64(anyInt(profile["userId"]))
        if uid == 0 {
                uid = userID
        }
        out := &LoginStatus{LoggedIn: loggedIn, VipType: anyInt(account["vipType"])}
        if loggedIn {
                out.Nickname = truncateRunes(nickname, 40)
                out.UserID = uid
                out.Avatar = httpsCover(anyStr(profile["avatarUrl"]))
        }
        return out, nil
}

// UserPlaylists 拉取指定用户的创建与收藏歌单（创建在前，收藏在后）。
func (s *musicService) UserPlaylists(ctx context.Context, uid string, limit int) ([]NeteasePlaylist, error) {
        uid = strings.TrimSpace(uid)
        if uid == "" {
                return []NeteasePlaylist{}, nil
        }
        if limit <= 0 || limit > 200 {
                limit = 100
        }
        raw, err := s.apiGet(ctx, "/user/playlist", map[string]string{
                "uid": uid, "limit": strconv.Itoa(limit),
        }, true, 25*time.Second)
        if err != nil {
                return nil, errs.BadGateway("音乐服务暂时不可用，请稍后重试")
        }
        creatorID, _ := strconv.ParseInt(uid, 10, 64)
        out := []NeteasePlaylist{}
        for _, item := range anyArr(raw["playlist"]) {
                p := anyMap(item)
                id := anyInt(p["id"])
                name := anyStr(p["name"])
                if id == 0 || name == "" {
                        continue
                }
                mine := int64(anyInt(p["userId"])) == creatorID
                if sub, ok := p["subscribed"].(bool); ok && !sub {
                        mine = true
                }
                out = append(out, NeteasePlaylist{
                        ID:    id,
                        Name:   truncateRunes(name, 60),
                        Cover:  httpsCover(anyStr(p["coverImgUrl"])),
                        Count:  anyInt(p["trackCount"]),
                        Mine:  mine,
                })
        }
        return out, nil
}

// ---------- 播放直链解析（流入口） ----------

// ResolveStreamURL 解析单曲播放直链（带 8 分钟内存缓存）。
// 双端点并发抢答（/song/url/v1?level=exhigh 与 /song/url）：该服务冷启动需先去网易拉直链，
// 耗时可达数十秒；并发抢答命中后缓存，后续即时返回。
// 全部失败回退网易外链（302 到真实音频，<audio> 不受 CORS 限制）。
func (s *musicService) ResolveStreamURL(ctx context.Context, songID int64) (string, error) {
        if songID <= 0 {
                return "", errs.BadRequest("曲目 ID 非法")
        }
        s.mu.Lock()
        if entry, ok := s.cache[songID]; ok && entry.exp.After(time.Now()) {
                s.mu.Unlock()
                return entry.url, nil
        }
        s.mu.Unlock()

        idStr := strconv.FormatInt(songID, 10)
        attempt := func(path string, level string, timeout time.Duration) (string, error) {
                params := map[string]string{"id": idStr}
                if level != "" {
                        params["level"] = level
                }
                raw, err := s.apiGet(ctx, path, params, true, timeout)
                if err != nil {
                        return "", err
                }
                link := ""
                for _, item := range anyArr(raw["data"]) {
                        if u := anyStr(anyMap(item)["url"]); u != "" {
                                link = u
                                break
                        }
                }
                // http 直链在 https 站点下被混合内容拦截，网易 CDN 均支持 https，统一升级
                if strings.HasPrefix(link, "http://") {
                        link = "https://" + strings.TrimPrefix(link, "http://")
                }
                if !strings.HasPrefix(link, "https://") {
                        return "", fmt.Errorf("no url")
                }
                return link, nil
        }

        type result struct{ url string }
        ch := make(chan result, 2)
        go func() {
                u, err := attempt("/song/url/v1", "exhigh", 45*time.Second)
                if err == nil {
                        ch <- result{u}
                } else {
                        ch <- result{}
                }
        }()
        go func() {
                u, err := attempt("/song/url", "", 45*time.Second)
                if err == nil {
                        ch <- result{u}
                } else {
                        ch <- result{}
                }
        }()

        var direct string
        for i := 0; i < 2; i++ {
                r := <-ch
                if r.url != "" && direct == "" {
                        direct = r.url
                        break
                }
        }

        if direct == "" {
                // 二轮串行重试（第三方后端大概率已缓存直链，通常立即命中）
                for _, p := range []struct {
                        path, level string
                }{{"/song/url/v1", "exhigh"}, {"/song/url", ""}} {
                        if u, err := attempt(p.path, p.level, 15*time.Second); err == nil {
                                direct = u
                                break
                        }
                }
        }

        if direct == "" {
                // 兜底：网易外链（302 → 真实音频；VIP 曲目会 302 到占位音频，触发前端 onError 跳曲）
                direct = "https://music.163.com/song/media/outer/url?id=" + idStr + ".mp3"
        }

        s.mu.Lock()
        s.cache[songID] = urlCacheEntry{url: direct, exp: time.Now().Add(streamCacheTTL)}
        if len(s.cache) > 500 { // 防御性清理：按过期时间剔除
                now := time.Now()
                for k, v := range s.cache {
                        if v.exp.Before(now) {
                                delete(s.cache, k)
                        }
                }
        }
        s.mu.Unlock()
        return direct, nil
}

// ---------- 扫码登录（803 时 Cookie 由 Go 直接落库，绝不下发前端） ----------

// QrKey 生成扫码登录 unikey。
func (s *musicService) QrKey(ctx context.Context) (string, error) {
        raw, err := s.apiGet(ctx, "/login/qr/key", nil, false, 15*time.Second)
        if err != nil {
                return "", errs.BadGateway("音乐服务暂时不可用，请稍后重试")
        }
        key := anyStr(raw["unikey"])
        if key == "" {
                return "", errs.BadGateway("二维码生成失败")
        }
        return key, nil
}

// QrCreate 生成二维码图片（base64 data URL）。
func (s *musicService) QrCreate(ctx context.Context, key string) (string, error) {
        if key == "" {
                return "", errs.BadRequest("参数错误")
        }
        raw, err := s.apiGet(ctx, "/login/qr/create", map[string]string{"key": key, "qrimg": "true"}, false, 15*time.Second)
        if err != nil {
                return "", errs.BadGateway("二维码生成失败")
        }
        img := anyStr(raw["qrimg"])
        if !strings.HasPrefix(img, "data:image") && !strings.HasPrefix(img, "http") {
                return "", errs.BadGateway("二维码生成失败")
        }
        return img, nil
}

// QrCheck 轮询扫码状态：800 过期 / 802 待确认 / 803 成功。
// 803 成功时第三方返回完整 Cookie —— 在本方法内立即规范化并落库；
// 响应体只回 {code, message, saved}，Cookie 任何情况下都不下发前端。
func (s *musicService) QrCheck(ctx context.Context, key string) (*QrCheckResult, error) {
        if key == "" {
                return nil, errs.BadRequest("参数错误")
        }
        raw, err := s.apiGet(ctx, "/login/qr/check", map[string]string{"key": key}, false, 15*time.Second)
        if err != nil {
                return &QrCheckResult{Code: 0, Message: "轮询失败，将继续重试"}, nil
        }
        code := anyInt(raw["code"])
        msg := anyStr(raw["message"])
        if msg == "" {
                msg = anyStr(raw["msg"])
        }
        out := &QrCheckResult{Code: code, Message: msg}
        if code == 803 {
                if cookie := anyStr(raw["cookie"]); strings.Contains(cookie, "=") {
                        _, err := s.Save(ctx, &MusicConfigInput{Cookie: &cookie})
                        if err == nil {
                                out.Saved = true
                                out.Message = "登录成功，Cookie 已保存到服务端"
                        } else {
                                out.Message = "登录成功，但 Cookie 保存失败：" + err.Error()
                        }
                }
        }
        return out, nil
}

// ---------- 工具 ----------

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
