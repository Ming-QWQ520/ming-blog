// Package resp 定义统一响应结构与映射逻辑。
// 全部 API 返回 { code, message, data }：code=0 表示成功，非 0 与 HTTP 状态码同义。
package resp

import (
	"net/http"

	"github.com/labstack/echo/v4"

	"ming-blog/backend/internal/errs"
)

// Envelope 统一响应结构。
type Envelope struct {
	Code    int    `json:"code"`
	Message string `json:"message"`
	Data    any    `json:"data"`
}

// OK 成功响应（code=0）。
func OK(c echo.Context, data any) error {
	return c.JSON(http.StatusOK, Envelope{Code: 0, Message: "ok", Data: data})
}

// OKWithMessage 成功响应 + 自定义提示（如「创建成功」「保存成功」）。
func OKWithMessage(c echo.Context, message string, data any) error {
	return c.JSON(http.StatusOK, Envelope{Code: 0, Message: message, Data: data})
}

// Fail 失败响应：把 error 归一化为 *BizError 后输出统一结构。
func Fail(c echo.Context, err error) error {
	be := errs.From(err)
	return c.JSON(be.HTTPStatus, Envelope{Code: be.Code, Message: be.Message, Data: nil})
}

// NoContent 部分端点（如静态文件）直接透传结果。
// —— 仅供特殊场景使用，JSON API 一律走 OK / Fail。
