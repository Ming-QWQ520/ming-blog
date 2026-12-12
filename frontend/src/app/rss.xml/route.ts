import { NextRequest, NextResponse } from 'next/server'
import { apiFetchSafe } from '@/lib/api-client'
import type { ArticleMeta, ArticleList, SiteSettings } from '@/types'

/** XML 转义（RSS 2.0 文本节点安全） */
function esc(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;')
}

/**
 * RSS 订阅源：/rss.xml
 * 聚合全部已发布文章（最多 50 篇），站点标题/描述来自 Go 后端「基础信息」设置。
 * 站点地址取反向代理转发头（x-forwarded-proto / x-forwarded-host），缺省回退请求 origin，
 * 保证本地与线上部署都能产出可跳转的绝对链接。
 *
 * 数据获取：SSR 经 apiFetch 内网直连 Go（正文关键词摘要仅需元数据 + summary）。
 */
export async function GET(req: NextRequest) {
  const xfProto = req.headers.get('x-forwarded-proto')?.split(',')[0].trim()
  const xfHost = req.headers.get('x-forwarded-host')?.split(',')[0].trim()
  const origin =
    xfProto && xfHost ? `${xfProto}://${xfHost}` : req.nextUrl.origin.replace(/\/$/, '')

  let siteTitle = 'MING·志'
  let siteDesc = ''
  let articles: ArticleMeta[] = []

  try {
    const settings = await apiFetchSafe<SiteSettings>('/api/settings', {}, {})
    siteTitle = (settings.site_title || siteTitle).trim()
    siteDesc = (settings.site_subtitle || settings.author_bio || '').trim()

    const data = await apiFetchSafe<ArticleList>('/api/articles?size=50', {}, { list: [], total: 0, page: 1, size: 50 })
    articles = data.list.filter((a) => a.published)
  } catch {
    // Go 后端不可用：返回仅含频道信息的合法 RSS，订阅器不至于报错
  }

  const items = articles
    .map((a) => {
      const link = `${origin}/posts/${a.slug || a.id}`
      const excerpt =
        a.summary.trim() ||
        a.title // 摘要留空：RSS 只含标题（正文在 Go 端 Markdown 文件中，RSS 不拉正文）
      return `    <item>
      <title>${esc(a.title)}</title>
      <link>${esc(link)}</link>
      <guid isPermaLink="true">${esc(link)}</guid>
      <pubDate>${new Date(a.createdAt).toUTCString()}</pubDate>
      <category>${esc(a.category)}</category>
      <description>${esc(excerpt)}</description>
    </item>`
    })
    .join('\n')

  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">
  <channel>
    <title>${esc(siteTitle)}</title>
    <link>${esc(origin)}</link>
    <description>${esc(siteDesc || siteTitle)}</description>
    <language>zh-CN</language>
    <generator>MING Blog (Next.js + Go)</generator>
    <atom:link href="${esc(`${origin}/rss.xml`)}" rel="self" type="application/rss+xml" />
${items}
  </channel>
</rss>`

  return new NextResponse(xml, {
    status: 200,
    headers: {
      'Content-Type': 'application/rss+xml; charset=utf-8',
      'Cache-Control': 'no-store',
    },
  })
}
