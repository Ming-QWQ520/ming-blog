package middleware

import (
	"net/http"
	"net/url"

	"github.com/labstack/echo/v4"

	"ming-blog/backend/internal/errs"
)

// CSRF 跨站请求防护（与原实现 sameOrigin 语义一致）：
//   - 安全方法（GET/HEAD/OPTIONS）直接放行；
//   - 浏览器跨站 POST/PUT/DELETE 必带 Origin（或 Referer）—— 与请求 Host 不符即拒绝；
//   - 无 Origin/Referer（curl、SSR 服务器间调用）放行；
//   - 反向代理场景优先比对 X-Forwarded-Host，保证同域反代下行为正确。
func CSRF() echo.MiddlewareFunc {
	return func(next echo.HandlerFunc) echo.HandlerFunc {
		return func(c echo.Context) error {
			req := c.Request()
			switch req.Method {
			case http.MethodGet, http.MethodHead, http.MethodOptions:
				return next(c)
			}

			if origin := firstHeaderPart(req.Header.Get("Origin")); origin != "" {
				if !hostMatches(c, origin) {
					return errs.Forbidden("跨站请求被拒绝")
				}
				return next(c)
			}
			if referer := req.Header.Get("Referer"); referer != "" {
				u, err := url.Parse(referer)
				if err != nil || u.Host == "" {
					return errs.Forbidden("跨站请求被拒绝")
				}
				if !hostMatches(c, u.Scheme+"://"+u.Host) {
					return errs.Forbidden("跨站请求被拒绝")
				}
			}
			return next(c)
		}
	}
}

// hostMatches 判断 origin（scheme://host）的 host 是否与当前请求的外部 Host 一致。
func hostMatches(c echo.Context, origin string) bool {
	u, err := url.Parse(origin)
	if err != nil || u.Host == "" {
		return false
	}
	return u.Host == externalHost(c)
}

// externalHost 请求的外部域名：X-Forwarded-Host（反代）优先，其次 Host。
func externalHost(c echo.Context) string {
	if fh := firstHeaderPart(c.Request().Header.Get("X-Forwarded-Host")); fh != "" {
		return fh
	}
	return c.Request().Host
}
