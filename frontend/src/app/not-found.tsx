'use client'

/**
 * 服务端 404 页：直接访问不存在的路径（无哈希路由）时由 Next 渲染
 * 客户端拉取站点设置，与后台「404 页面」分组的自定义内容保持一致
 */
import { useEffect, useState } from 'react'
import { apiFetchSafe } from '@/lib/api-client'
import type { SiteSettings } from '@/types'
import NotFoundView from '@/components/blog/not-found-view'

export default function NotFound() {
  const [s, setS] = useState<Record<string, string>>({})

  useEffect(() => {
    apiFetchSafe<SiteSettings>('/api/settings', {}, {})
      .then(setS)
      .catch(() => {})
  }, [])

  return (
    <main className="min-h-screen flex items-center justify-center px-6 bg-background text-foreground">
      <NotFoundView
        logo={s.notfound_logo}
        code={s.notfound_code}
        title={s.notfound_title}
        message={s.notfound_text}
        hint={s.notfound_hint}
        buttonText={s.notfound_button}
      />
    </main>
  )
}
