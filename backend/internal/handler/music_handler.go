package handler

import (
	"net/http"
	"strconv"
	"strings"

	"github.com/labstack/echo/v4"

	"ming-blog/backend/internal/errs"
	"ming-blog/backend/internal/service"
)

// ---------- 音乐（全部第三方 API 代理；Cookie 只存在服务端） ----------
//
// 硬性约束「音乐播放逻辑在后端，前端只做渲染」：
//   - 浏览器不直连任何第三方音乐 API（CSP 也不再放行）；
//   - 网易云 Cookie 由 Go 独占持有，任何响应体不出现 Cookie 字段；
//   - 前台播放：<audio src="/api/music/stream/:id"> —— Go 解析直链后 302 到网易 CDN。

// GetMusicConfig 音乐配置（公开）：歌单 ID / 曲目 / 是否含登录态（MUSIC_U）。
// 绝不输出 Cookie。
func (h *Handlers) GetMusicConfig(c echo.Context) error {
	cfg, err := h.Music.Get(c.Request().Context())
	if err != nil {
		return fail(c, err)
	}
	c.Response().Header().Set("Cache-Control", "no-store")
	return ok(c, cfg)
}

// SaveMusicConfig 保存音乐配置（需登录）：Cookie 规范化 / 歌单 ID / 曲目 JSON。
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

// MusicPlaylist 拉取歌单曲目（需登录；后台导入预览用）。
func (h *Handlers) MusicPlaylist(c echo.Context) error {
	n, _ := strconv.Atoi(c.QueryParam("n"))
	rows, code, err := h.Music.PlaylistTracks(c.Request().Context(), c.QueryParam("id"), n)
	if err != nil {
		return fail(c, err)
	}
	return ok(c, map[string]any{"rows": rows, "neteaseCode": code})
}

// MusicSearch 搜索单曲（需登录；后台添加单曲用）。
func (h *Handlers) MusicSearch(c echo.Context) error {
	limit, _ := strconv.Atoi(c.QueryParam("limit"))
	songs, err := h.Music.SearchSongs(c.Request().Context(), c.QueryParam("keywords"), limit)
	if err != nil {
		return fail(c, err)
	}
	return ok(c, songs)
}

// MusicLyric 歌词（公开；前台播放器渲染逐字/逐行歌词用）。
func (h *Handlers) MusicLyric(c echo.Context) error {
	id, err := strconv.ParseInt(strings.TrimSpace(c.QueryParam("id")), 10, 64)
	if err != nil || id <= 0 {
		return fail(c, errs.BadRequest("曲目 ID 非法"))
	}
	bundle, err := h.Music.Lyric(c.Request().Context(), id)
	if err != nil {
		return fail(c, err)
	}
	return ok(c, bundle)
}

// MusicStream 播放直链入口（公开；<audio> 直接指向本端点）。
// Go 携 Cookie 解析直链（含 VIP 曲目）后 302 重定向到网易 CDN；解析失败重定向外链兜底。
func (h *Handlers) MusicStream(c echo.Context) error {
	id, err := strconv.ParseInt(strings.TrimSpace(c.Param("id")), 10, 64)
	if err != nil || id <= 0 {
		return fail(c, errs.BadRequest("曲目 ID 非法"))
	}
	link, err := h.Music.ResolveStreamURL(c.Request().Context(), id)
	if err != nil {
		return fail(c, err)
	}
	return c.Redirect(http.StatusFound, link)
}

// MusicLoginStatus 网易云登录状态（需登录；后台展示昵称 / VIP）。
func (h *Handlers) MusicLoginStatus(c echo.Context) error {
	st, err := h.Music.LoginStatus(c.Request().Context())
	if err != nil {
		return fail(c, err)
	}
	return ok(c, st)
}

// MusicUserPlaylists 登录账号的歌单列表（需登录；「我的歌单」一键导入用）。
func (h *Handlers) MusicUserPlaylists(c echo.Context) error {
	limit, _ := strconv.Atoi(c.QueryParam("limit"))
	list, err := h.Music.UserPlaylists(c.Request().Context(), c.QueryParam("uid"), limit)
	if err != nil {
		return fail(c, err)
	}
	return ok(c, list)
}

// MusicQrKey 生成扫码 unikey（需登录）。
func (h *Handlers) MusicQrKey(c echo.Context) error {
	key, err := h.Music.QrKey(c.Request().Context())
	if err != nil {
		return fail(c, err)
	}
	return ok(c, map[string]string{"unikey": key})
}

// MusicQrCreate 生成二维码图片（需登录）。
func (h *Handlers) MusicQrCreate(c echo.Context) error {
	img, err := h.Music.QrCreate(c.Request().Context(), c.QueryParam("key"))
	if err != nil {
		return fail(c, err)
	}
	return ok(c, map[string]string{"qrimg": img})
}

// MusicQrCheck 轮询扫码状态（需登录；803 时 Cookie 由服务端直接落库，响应不含 Cookie）。
func (h *Handlers) MusicQrCheck(c echo.Context) error {
	r, err := h.Music.QrCheck(c.Request().Context(), c.QueryParam("key"))
	if err != nil {
		return fail(c, err)
	}
	return ok(c, r)
}
