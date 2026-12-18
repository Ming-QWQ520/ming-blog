// Package errs 定义统一业务错误。
// 所有 Service 层返回的错误都应是 *BizError（或普通 error，最终在响应层被包装为 500），
// Handler / 路由层不做错误翻译 —— 统一由 resp.Fail 与自定义 HTTPErrorHandler 映射为
// { code, message, data } 响应结构。
package errs

import "net/http"

// BizError 业务错误：code 为业务码（与响应体 code 一致），HTTPStatus 为 HTTP 状态码。
type BizError struct {
	Code       int    `json:"code"`
	Message    string `json:"message"`
	HTTPStatus int    `json:"-"`
}

func (e *BizError) Error() string { return e.Message }

func New(code int, message string, httpStatus int) *BizError {
	return &BizError{Code: code, Message: message, HTTPStatus: httpStatus}
}

func BadRequest(msg string) *BizError      { return New(400, msg, http.StatusBadRequest) }
func Unauthorized(msg string) *BizError    { return New(401, msg, http.StatusUnauthorized) }
func Forbidden(msg string) *BizError       { return New(403, msg, http.StatusForbidden) }
func NotFound(msg string) *BizError        { return New(404, msg, http.StatusNotFound) }
func TooManyRequests(msg string) *BizError { return New(429, msg, http.StatusTooManyRequests) }
func Internal(msg string) *BizError        { return New(500, msg, http.StatusInternalServerError) }
func BadGateway(msg string) *BizError      { return New(502, msg, http.StatusBadGateway) }

// From 将任意 error 归一化为 *BizError（非业务错误按 500 处理）。
func From(err error) *BizError {
	if err == nil {
		return Internal("服务器内部错误")
	}
	if be, ok := err.(*BizError); ok {
		return be
	}
	return Internal("服务器内部错误")
}
