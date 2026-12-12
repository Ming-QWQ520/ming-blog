import { notFound, redirect } from 'next/navigation'
import type { Metadata } from 'next'
import { apiFetchSafe } from '@/lib/api-client'
import type { AdminRouteMatch, ArticleMeta, SiteSettings } from '@/types'
import BlogApp, { type ClientView } from '@/components/blog/blog-app'

/**
 * 全站唯一页面入口（可选兜底路由）：
 * - /                    首页
 * - /posts/<id|slug>     文章（支持自定义链接名；不存在或未发布 → 真 404）
 * - /article/<id|slug>   旧版文章端点，301 跳转到 /posts/，老分享链接不断
 * - /about               关于页（后台可关，关闭后 → 真 404）
 * - /archive             归档页（日 / 周 / 月 / 年 / 分类 时间线）
 * - /<后台端点>           后台（默认 admin，可在后台修改；未知路径 → 真 404）
 *
 * 数据获取（架构铁律）：SSR 通过 apiFetch 走 INTERNAL_API_URL 内网直连 Go 后端，
 * 不再直接访问数据库（Prisma 已移除）。
 */

// 文章元数据：id 或 slug 均可命中（Go /api/articles/:id/meta）
async function findArticle(key: string): Promise<ArticleMeta | null> {
  return apiFetchSafe<ArticleMeta>(
    `/api/articles/${encodeURIComponent(key)}/meta`,
    {},
    null as unknown as ArticleMeta,
  )
}

// 文章页 SEO 元信息：优先自定义网页标题（pageTitle），其次文章标题
export async function generateMetadata({
  params,
}: {
  params: Promise<{ slug?: string[] }>
}): Promise<Metadata> {
  const { slug } = await params
  const seg = slug ?? []
  if (seg.length === 2 && (seg[0] === 'posts' || seg[0] === 'article')) {
    try {
      const article = await findArticle(seg[1])
      if (article && article.published) {
        const title = (article.pageTitle || '').trim() || article.title
        return {
          title,
          description: article.summary || undefined,
        }
      }
    } catch {
      /* Go 后端不可用时使用默认元信息 */
    }
  }
  return {}
}

export default async function CatchAllPage({
  params,
}: {
  params: Promise<{ slug?: string[] }>
}) {
  const { slug } = await params
  const seg = slug ?? []

  if (seg.length === 0) {
    return <BlogApp initialView={{ type: 'home' }} />
  }

  // 旧版端点 /article/<key> 301 到 /posts/<key>，已分享出去的老链接不受影响
  if (seg.length === 2 && seg[0] === 'article') {
    redirect(`/posts/${seg[1]}`)
  }

  if (seg.length === 2 && seg[0] === 'posts') {
    const id = seg[1]
    const article = await findArticle(id)
    if (!article || !article.published) notFound()
    const view: ClientView = { type: 'article', id }
    return <BlogApp initialView={view} />
  }

  if (seg.length === 1) {
    // 后台端点判定：公开 match 接口（只返回布尔值，不泄露端点本身）
    const m = await apiFetchSafe<AdminRouteMatch>(
      `/api/admin-route/match?path=${encodeURIComponent(seg[0])}`,
      {},
      { match: false },
    )
    if (m.match) {
      return <BlogApp initialView={{ type: 'admin' }} />
    }
    if (seg[0] === 'archive') {
      // 归档页：日 / 周 / 月 / 年 / 分类 时间线视图
      return <BlogApp initialView={{ type: 'archive' }} />
    }
    // 照片墙 / 关于页开关（后台可关，关闭时路由直接 404）
    const settings = await apiFetchSafe<SiteSettings>('/api/settings', {}, {})
    if (seg[0] === 'photos' && (settings.photos_enabled || 'on') !== 'off') {
      return <BlogApp initialView={{ type: 'photos' }} />
    }
    if (seg[0] === 'about' && (settings.about_enabled || 'on') !== 'off') {
      return <BlogApp initialView={{ type: 'about' }} />
    }
  }

  notFound()
}
