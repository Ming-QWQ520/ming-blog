package handler

import (
	"strconv"
	"strings"

	"github.com/labstack/echo/v4"

	"ming-blog/backend/internal/errs"
	"ming-blog/backend/internal/service"
)

// ============================================================
// 音乐模块（播放逻辑后端化）：
// - 公开端点：配置（渲染数据）/ 直链 / 歌词 —— 全部由服务端携 Cookie 调第三方 API，
//   Cookie 绝不出现在任何响应或前端代码中；
// - 管理端点：歌单导入 / 登录状态 / 用户歌单 / 搜索 / 扫码登录（RequireAdmin）。
// ============================================================

// MusicSongView 单曲直链（audio.src 直接使用，直链本身带时效签名、不含 Cookie）。
type MusicSongView struct {
	URL string `json:"url"`
}

// GetMusicConfig 音乐配置（公开）：歌单曲目渲染数据 + 登录态标记，无 Cookie。
func (h *Handlers) GetMusicConfig(c echo.Context) error {
	cfg, err := h.Music.Get(c.Request().Context())
	if err != nil {
		return fail(c, err)
	}
	c.Response().Header().Set("Cache-Control", "no-store")
	return ok(c, cfg)
}

// SaveMusicConfig 保存音乐配置（需登录）：Cookie 规范化后落库（仅服务端）/ 歌单 ID / 曲目 JSON。
func (h *Handlers) SaveMusicConfig(c echo.Context) error {
	var body struct {
		Cookie     *string               `json:"cookie"`
		PlaylistID *string               `json:"playlistId"`
		Tracks     *[]service.MusicTrack `json:"tracks"`
	}
	if err := c.Bind(&body); err != nil {
		return fail(c, errs.BadRequest("参数错误"))
	}
	in := &service.MusicConfigInput{Cookie: body.Cookie, PlaylistID: body.PlaylistID}
	if body.Tracks != nil {
		in.Tracks = *body.Tracks
	}
	cfg, err := h.Music.Save(c.Request().Context(), in)
	if err != nil {
		return fail(c, err)
	}
	return okMsg(c, "保存成功", cfg)
}

// MusicSongURL 解析单曲直链（公开）：服务端双端点抢答 + 8 分钟缓存；前端 audio.src 直接使用。
func (h *Handlers) MusicSongURL(c echo.Context) error {
	id, err := strconv.ParseInt(strings.TrimSpace(c.QueryParam("id")), 10, 64)
	if err != nil || id <= 0 {
		return fail(c, errs.BadRequest("歌曲 ID 无效"))
	}
	link, err := h.MusicProxy.SongURL(c.Request().Context(), id)
	if err != nil {
		return fail(c, errs.BadGateway("直链解析失败，请稍后重试"))
	}
	return ok(c, &MusicSongView{URL: link})
}

// MusicLyric 歌词（公开）：yrc 逐字 / lrc 行级 / tlyric 翻译。
func (h *Handlers) MusicLyric(c echo.Context) error {
	id, err := strconv.ParseInt(strings.TrimSpace(c.QueryParam("id")), 10, 64)
	if err != nil || id <= 0 {
		return fail(c, errs.BadRequest("歌曲 ID 无效"))
	}
	lyric, err := h.MusicProxy.Lyric(c.Request().Context(), id)
	if err != nil {
		return fail(c, errs.BadGateway("歌词拉取失败，请稍后重试"))
	}
	return ok(c, lyric)
}

// MusicPlaylistTracks 拉取歌单曲目（管理端：后台导入歌单）。
func (h *Handlers) MusicPlaylistTracks(c echo.Context) error {
	playlistID := strings.TrimSpace(c.QueryParam("id"))
	if playlistID == "" {
		return fail(c, errs.BadRequest("歌单 ID 不能为空"))
	}
	max := 60
	if v := strings.TrimSpace(c.QueryParam("max")); v != "" {
		if n, err := strconv.Atoi(v); err == nil && n > 0 && n <= 100 {
			max = n
		}
	}
	rows, err := h.MusicProxy.PlaylistTracks(c.Request().Context(), playlistID, max)
	if err != nil {
		return fail(c, errs.BadGateway("歌单拉取失败：歌单不存在、为空或网络异常"))
	}
	return ok(c, map[string]any{"tracks": rows})
}

// MusicLoginStatus 网易云登录状态（管理端：昵称 / VIP 检测）。
func (h *Handlers) MusicLoginStatus(c echo.Context) error {
	st, err := h.MusicProxy.LoginStatus(c.Request().Context())
	if err != nil {
		return fail(c, errs.BadGateway("登录状态检测失败"))
	}
	return ok(c, st)
}

// MusicUserPlaylists 用户歌单列表（管理端：「我的歌单」一键导入）。
func (h *Handlers) MusicUserPlaylists(c echo.Context) error {
	uid := strings.TrimSpace(c.QueryParam("uid"))
	if uid == "" {
		return fail(c, errs.BadRequest("uid 不能为空"))
	}
	list, err := h.MusicProxy.UserPlaylists(c.Request().Context(), uid, 100)
	if err != nil {
		return fail(c, errs.BadGateway("歌单列表拉取失败"))
	}
	return ok(c, map[string]any{"playlists": list})
}

// MusicSearch 搜索单曲（管理端：手动加歌）。
func (h *Handlers) MusicSearch(c echo.Context) error {
	kw := strings.TrimSpace(c.QueryParam("kw"))
	if kw == "" {
		return fail(c, errs.BadRequest("关键词不能为空"))
	}
	limit := 30
	if v := strings.TrimSpace(c.QueryParam("limit")); v != "" {
		if n, err := strconv.Atoi(v); err == nil && n > 0 && n <= 50 {
			limit = n
		}
	}
	songs, err := h.MusicProxy.Search(c.Request().Context(), kw, limit)
	if err != nil {
		return fail(c, errs.BadGateway("搜索失败"))
	}
	return ok(c, map[string]any{"songs": songs})
}

// MusicQRKey 生成扫码登录 unikey（管理端）。
func (h *Handlers) MusicQRKey(c echo.Context) error {
	key, err := h.MusicProxy.QRKey(c.Request().Context())
	if err != nil {
		return fail(c, errs.BadGateway("扫码 key 生成失败"))
	}
	return ok(c, map[string]string{"unikey": key})
}

// MusicQRImage 生成二维码（管理端）。
func (h *Handlers) MusicQRImage(c echo.Context) error {
	key := strings.TrimSpace(c.QueryParam("key"))
	if key == "" {
		return fail(c, errs.BadRequest("key 不能为空"))
	}
	img, err := h.MusicProxy.QRImage(c.Request().Context(), key)
	if err != nil {
		return fail(c, errs.BadGateway("二维码生成失败"))
	}
	return ok(c, map[string]string{"qrimg": img})
}

// MusicQRCheck 轮询扫码状态（管理端）：803 成功时 Cookie 已在服务端落库，
// 响应仅含 code/message —— Cookie 绝不出服务端。
func (h *Handlers) MusicQRCheck(c echo.Context) error {
	key := strings.TrimSpace(c.QueryParam("key"))
	if key == "" {
		return fail(c, errs.BadRequest("key 不能为空"))
	}
	code, message, err := h.MusicProxy.QRCheck(c.Request().Context(), key)
	if err != nil {
		return fail(c, errs.BadGateway("扫码状态查询失败"))
	}
	return ok(c, map[string]any{"code": code, "message": message})
}
