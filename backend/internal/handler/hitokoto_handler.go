package handler

import (
	"encoding/json"
	"fmt"
	"net/http"
	"time"

	"github.com/labstack/echo/v4"

	"ming-blog/backend/internal/errs"
)

// ============================================================
// 每日一言（数据源 hitokoto.cn，https://developer.hitokoto.cn/）：
// 公开代理端点 —— 前端 CSP 为 connect-src 'self'，浏览器不允许直连第三方，
// 因此由服务端代理 v1.hitokoto.cn，前端只请求同域 /api/hitokoto。
// 无登录态、无 Cookie 透传，纯只读公开数据；失败返回结构化 502，
// 前端捕获后回退到后台可编辑的本地语录库（settings.quotes）。
// ============================================================

// HitokotoView 一言渲染数据（前端展示用字段）。
type HitokotoView struct {
	Text    string `json:"text"`    // 一言文本
	From    string `json:"from"`    // 出处（作品 / 节目名）
	FromWho string `json:"fromWho"` // 作者
}

// hitokotoClient 一言代理专用 HTTP 客户端（短超时，不阻塞页面首屏）。
var hitokotoClient = &http.Client{Timeout: 6 * time.Second}

// GetHitokoto 每日一言（公开）：代理 hitokoto.cn 随机返回一条。
func (h *Handlers) GetHitokoto(c echo.Context) error {
	const api = "https://v1.hitokoto.cn/?encode=json&max_length=36&min_length=6"
	req, err := http.NewRequestWithContext(c.Request().Context(), http.MethodGet, api, nil)
	if err != nil {
		return fail(c, errs.Internal("一言请求构建失败"))
	}
	resp, err := hitokotoClient.Do(req)
	if err != nil {
		return fail(c, errs.BadGateway("一言服务暂时不可达"))
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return fail(c, errs.BadGateway(fmt.Sprintf("一言服务返回 %d", resp.StatusCode)))
	}
	var raw struct {
		Hitokoto string `json:"hitokoto"`
		From     string `json:"from"`
		FromWho  string `json:"from_who"`
	}
	if err := json.NewDecoder(resp.Body).Decode(&raw); err != nil || raw.Hitokoto == "" {
		return fail(c, errs.BadGateway("一言数据解析失败"))
	}
	c.Response().Header().Set("Cache-Control", "no-store")
	return ok(c, HitokotoView{Text: raw.Hitokoto, From: raw.From, FromWho: raw.FromWho})
}
