package middleware

import (
	"bufio"
	"errors"
	"log/slog"
	"net"
	"net/http"
	"runtime"
	"strings"
	"sync"
	"time"

	"github.com/labstack/echo/v4"

	"ming-blog/backend/internal/errs"
	"ming-blog/backend/internal/resp"
)

// statusRecorder 捕获真实写出的响应状态码。
// 实现必要的透传接口，保证经 ReverseProxy（统一入口模式）代理的流式响应正常工作：
//   - http.Flusher：流式响应 / SSE 需要实时刷新（缺失会导致 httputil 反代 panic）；
//   - http.Hijacker：如未来代理 WebSocket 升级连接。
type statusRecorder struct {
	http.ResponseWriter
	status int
}

func (w *statusRecorder) WriteHeader(code int) {
	w.status = code
	w.ResponseWriter.WriteHeader(code)
}

// Flush 透传刷新（底层 writer 支持 Flusher 时）。
func (w *statusRecorder) Flush() {
	if f, ok := w.ResponseWriter.(http.Flusher); ok {
		f.Flush()
	}
}

// Hijack 透传连接劫持（底层 writer 支持时；WebSocket 升级用）。
func (w *statusRecorder) Hijack() (net.Conn, *bufio.ReadWriter, error) {
	if h, ok := w.ResponseWriter.(http.Hijacker); ok {
		return h.Hijack()
	}
	return nil, nil, errors.New("hijacker not supported")
}

// Logger 请求日志（slog 结构化输出）。
// 成功响应取真实写出状态码；Handler 返回 error 时，真实状态码由全局错误处理器
// 在中间件返回之后写出，此时按业务错误推断记录。
func Logger() echo.MiddlewareFunc {
	return func(next echo.HandlerFunc) echo.HandlerFunc {
		return func(c echo.Context) error {
			start := time.Now()
			rec := &statusRecorder{ResponseWriter: c.Response().Writer, status: http.StatusOK}
			c.Response().Writer = rec
			err := next(c)

			status := rec.status
			if err != nil {
				status = errs.From(err).HTTPStatus
			}
			req := c.Request()
			level := slog.LevelInfo
			if err != nil {
				level = slog.LevelWarn
			}
			slog.Log(c.Request().Context(), level, "http",
				"method", req.Method,
				"path", req.URL.Path,
				"status", status,
				"dur", time.Since(start).String(),
				"ip", ClientIP(c),
			)
			return err
		}
	}
}

// Recover 恢复 panic：记录堆栈并返回 500 统一结构（而非 Echo 默认纯文本）。
func Recover() echo.MiddlewareFunc {
	return func(next echo.HandlerFunc) echo.HandlerFunc {
		return func(c echo.Context) (err error) {
			defer func() {
				if r := recover(); r != nil {
					if e, ok := r.(error); ok {
						err = e
					} else {
						buf := make([]byte, 4096)
						n := runtime.Stack(buf, false)
						slog.Error("panic recovered", "value", r, "stack", string(buf[:n]))
						err = errs.Internal("服务器内部错误")
					}
					if !c.Response().Committed {
						_ = resp.Fail(c, err)
					}
				}
			}()
			return next(c)
		}
	}
}

// RateLimit 基于 IP 的滑动窗口限流（通用中间件）。
// window 内超过 max 次返回 429 统一结构。
func RateLimit(key string, window time.Duration, max int) echo.MiddlewareFunc {
	limiter := newWindowLimiter(window, max)
	return func(next echo.HandlerFunc) echo.HandlerFunc {
		return func(c echo.Context) error {
			if limiter.blocked(key + ":" + ClientIP(c)) {
				return c.JSON(http.StatusTooManyRequests, resp.Envelope{
					Code: 429, Message: "请求过于频繁", Data: nil,
				})
			}
			return next(c)
		}
	}
}

// windowLimiter 进程内滑动窗口（个人博客单实例足够；重启清零可接受）。
type windowLimiter struct {
	mu     sync.Mutex
	hits   map[string][]time.Time
	window time.Duration
	max    int
}

func newWindowLimiter(window time.Duration, max int) *windowLimiter {
	return &windowLimiter{hits: make(map[string][]time.Time), window: window, max: max}
}

func (l *windowLimiter) blocked(key string) bool {
	l.mu.Lock()
	defer l.mu.Unlock()
	now := time.Now()
	arr := l.hits[key][:0]
	for _, t := range l.hits[key] {
		if now.Sub(t) < l.window {
			arr = append(arr, t)
		}
	}
	l.hits[key] = arr
	if len(arr) >= l.max {
		return true
	}
	l.hits[key] = append(arr, now)
	if len(l.hits) > 10000 {
		for k, v := range l.hits {
			expired := true
			for _, t := range v {
				if now.Sub(t) < l.window {
					expired = false
					break
				}
			}
			if expired {
				delete(l.hits, k)
			}
		}
	}
	return false
}

// ClientIP 提取客户端真实 IP：XFF 链尾（单一可信反代追加的真实 IP）→ x-real-ip → RealIP。
// 与原实现一致，避免攻击者伪造 XFF 首部绕过限流。
func ClientIP(c echo.Context) string {
	req := c.Request()
	if xff := req.Header.Get("X-Forwarded-For"); xff != "" {
		parts := strings.Split(xff, ",")
		if last := strings.TrimSpace(parts[len(parts)-1]); last != "" {
			return last
		}
	}
	if rip := strings.TrimSpace(req.Header.Get("X-Real-IP")); rip != "" {
		return rip
	}
	return c.RealIP()
}
