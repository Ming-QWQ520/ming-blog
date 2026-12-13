// 前端反向代理（单容器统一入口模式）：
//
// 部署平台只有一个对外端口时（如 :3000），由 Go 承担 Nginx 的角色：
//   - /api/*            → Go 自身处理（本服务）
//   - 其余全部请求       → 反向代理给 Next 前端内网上游（FRONTEND_UPSTREAM，如 :3001）
//
// 代理行为与 deploy/nginx.conf 对齐：
//   - 追加 X-Forwarded-For（链尾追加，保留既有链）；
//   - 设置 X-Forwarded-Host 为外部原始 Host（Go CSRF 的 externalHost 优先读它，
//     保证 Origin 校验在「同域反代」下依旧成立）；
//   - 透传 X-Forwarded-Proto（未带时按本请求协议推导）。
package middleware

import (
	"net"
	"net/http"
	"net/http/httputil"
	"net/url"
	"strings"

	"github.com/labstack/echo/v4"
)

// FrontProxy 构建 Next 前端反向代理。upstream 形如 http://127.0.0.1:3001。
func FrontProxy(upstream string) echo.MiddlewareFunc {
	target, err := url.Parse(strings.TrimRight(upstream, "/"))
	if err != nil || target.Scheme == "" || target.Host == "" {
		return nil // 配置非法时不启用（由 router 决定兜底行为）
	}

	rp := httputil.NewSingleHostReverseProxy(target)

	// 上游不可达 / 上游 5xx：返回结构化 502（避免 Next 未就绪期间白屏）
	rp.ErrorHandler = func(w http.ResponseWriter, r *http.Request, err error) {
		w.Header().Set("Content-Type", "application/json; charset=utf-8")
		w.WriteHeader(http.StatusBadGateway)
		_, _ = w.Write([]byte(`{"code":502,"message":"前端服务暂不可用，请稍后重试","data":null}`))
	}

	originalDirector := rp.Director
	rp.Director = func(req *http.Request) {
		originalDirector(req)
		req.Host = target.Host // 内网上游 Host

		// X-Forwarded-For：链尾追加真实 IP
		if clientIP, _, err := net.SplitHostPort(req.RemoteAddr); err == nil {
			prior := req.Header.Get("X-Forwarded-For")
			if prior == "" {
				req.Header.Set("X-Forwarded-For", clientIP)
			} else {
				req.Header.Set("X-Forwarded-For", prior+", "+clientIP)
			}
		}

		// X-Forwarded-Host / X-Forwarded-Proto 在 Echo 包装层设置（需要 echo.Context 的外部请求信息），
		// Director 里仅做协议缺省推导。
		if req.Header.Get("X-Forwarded-Proto") == "" {
			if req.TLS != nil {
				req.Header.Set("X-Forwarded-Proto", "https")
			} else {
				req.Header.Set("X-Forwarded-Proto", "http")
			}
		}
	}

	return func(next echo.HandlerFunc) echo.HandlerFunc {
		return func(c echo.Context) error {
			req := c.Request()
			// X-Forwarded-Host：外部原始 Host（供下游 Next 与回环 Go CSRF 判断同源）
			if req.Header.Get("X-Forwarded-Host") == "" {
				req.Header.Set("X-Forwarded-Host", req.Host)
			}
			rp.ServeHTTP(c.Response(), req)
			return nil
		}
	}
}
