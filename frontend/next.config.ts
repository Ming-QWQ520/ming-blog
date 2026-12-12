import type { NextConfig } from "next";

/**
 * 全站安全响应头（Go 后端另有基础安全头，Nginx 反代层可再收敛一层）：
 * - nosniff：禁止 MIME 嗅探（配合上传白名单防多态文件执行）
 * - frame-ancestors / X-Frame-Options：禁第三方 iframe 嵌套（防点击劫持）
 * - Referrer-Policy：跨站请求只带 origin，防凭据泄露到第三方
 * - CSP：默认 self；img/media 允许 https 外链（头像 / 封面 / 音频直链兜底）；
 *   connect-src 放行第三方音乐 API（硬性约束：前端直连，Go 不做音乐代理）
 */
const CSP = [
  "default-src 'self'",
  "img-src 'self' data: blob: https:",
  "media-src 'self' blob: https:",
  "script-src 'self' 'unsafe-inline' 'unsafe-eval' blob:",
  "style-src 'self' 'unsafe-inline'",
  "font-src 'self' data:",
  "connect-src 'self' https://musicapi.mingqwq.top https://music.163.com",
  "frame-ancestors 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
].join('; ')

const securityHeaders = [
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'X-Frame-Options', value: 'SAMEORIGIN' },
  { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
  {
    key: 'Permissions-Policy',
    value: 'camera=(), microphone=(), geolocation=(), interest-cohort=()',
  },
  { key: 'Content-Security-Policy', value: CSP },
  { key: 'X-DNS-Prefetch-Control', value: 'off' },
]

const nextConfig: NextConfig = {
  output: "standalone",
  // 本地开发允许的访问来源（IP 直连 Next 16 会视为跨域并拦截 HMR / 字体等开发资源，导致水合失败）
  allowedDevOrigins: ["localhost", "127.0.0.1"],
  poweredByHeader: false,
  typescript: {
    ignoreBuildErrors: true,
  },
  reactStrictMode: false,
  async headers() {
    return [
      {
        source: '/:path*',
        headers: securityHeaders,
      },
    ]
  },
  /**
   * 本地开发反代（生产由 Nginx 承担，见 deploy/nginx.conf）：
   * 设置 DEV_API_PROXY=http://127.0.0.1:8080 后，浏览器 /api/* 请求由 Next 转发到 Go，
   * 与「同域反代 /api/* → Go」的生产架构行为一致，前端代码零改动。
   */
  async rewrites() {
    const target = process.env.DEV_API_PROXY
    if (!target) return []
    // 数组形式（afterFiles）：全部 /api/* 转发 Go，优先级高于 [[...slug]] 兜底路由；
    // ISR Webhook 已置于 /webhooks/revalidate（不在 /api 下），不受本代理影响
    return [{ source: '/api/:path*', destination: `${target}/api/:path*` }]
  },
};

export default nextConfig;
