'use client'

/**
 * 归档页（借鉴 yysuni.com/blog/archive 的排列功能）：
 * - 顶部「日 / 周 / 月 / 年 / 分类」五种聚合视图胶囊切换（默认按月）
 * - 分组卡片（本站黑白直角描边风）：组头为时间单位 + 「N 篇文章」计数
 * - 组内时间线：日期 + 圆点 + 竖虚线串联 + 标题（悬停滑线）+ 右侧标签
 * - 数据：客户端分页拉全量已发布文章（每页 50，自动翻页）
 */
import { useEffect, useMemo, useState } from 'react'
import { apiFetch } from '@/lib/api-client'
import type { ArticleList } from '@/types'
import { Archive } from 'lucide-react'

interface ArchiveItem {
  id: string
  title: string
  slug: string | null
  category: string
  tags: string
  createdAt: string
}

type Mode = 'day' | 'week' | 'month' | 'year' | 'category'

const MODES: { key: Mode; label: string }[] = [
  { key: 'day', label: '日' },
  { key: 'week', label: '周' },
  { key: 'month', label: '月' },
  { key: 'year', label: '年' },
  { key: 'category', label: '分类' },
]

interface Entry {
  id: string
  title: string
  href: string
  tags: string[]
  dateLabel: string
  at: number
}

interface Group {
  key: string
  label: string
  sub: string
  entries: Entry[]
}

const p2 = (n: number) => String(n).padStart(2, '0')

// 周视图：周一为一周起点；ISO 周数（含跨年周归属）
function mondayOf(d: Date): Date {
  const m = new Date(d.getFullYear(), d.getMonth(), d.getDate())
  m.setDate(m.getDate() - ((m.getDay() + 6) % 7))
  return m
}
function isoWeekOf(d: Date): { year: number; week: number } {
  const t = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()))
  t.setUTCDate(t.getUTCDate() - ((t.getUTCDay() + 6) % 7) + 3) // 本 ISO 周的周四
  const firstThursday = new Date(Date.UTC(t.getUTCFullYear(), 0, 4))
  firstThursday.setUTCDate(firstThursday.getUTCDate() - ((firstThursday.getUTCDay() + 6) % 7) + 3)
  return { year: t.getUTCFullYear(), week: 1 + Math.round((t.getTime() - firstThursday.getTime()) / (7 * 86400000)) }
}
const rangeLabel = (from: Date) => {
  const to = new Date(from)
  to.setDate(to.getDate() + 6)
  return `${p2(from.getMonth() + 1)}.${p2(from.getDate())} – ${p2(to.getMonth() + 1)}.${p2(to.getDate())}`
}

function buildGroups(articles: ArchiveItem[], mode: Mode): Group[] {
  const map = new Map<string, Group>()
  for (const a of articles) {
    const d = new Date(a.createdAt)
    const y = d.getFullYear()
    const mo = d.getMonth() + 1
    const tags = (a.tags || '').split(',').map((t) => t.trim()).filter(Boolean)
    const entry: Entry = { id: a.id, title: a.title, href: a.slug || a.id, tags, at: d.getTime(), dateLabel: '' }
    let g: Group | undefined

    if (mode === 'day') {
      const key = `${y}-${p2(mo)}-${p2(d.getDate())}`
      entry.dateLabel = `${p2(d.getHours())}:${p2(d.getMinutes())}`
      g = { key, label: `${y} 年 ${mo} 月 ${d.getDate()} 日`, sub: '', entries: [] }
    } else if (mode === 'week') {
      const monday = mondayOf(d)
      const { year, week } = isoWeekOf(d)
      const key = monday.getTime().toString()
      entry.dateLabel = `${p2(mo)}-${p2(d.getDate())}`
      g = { key, label: `${year} 年 第 ${week} 周`, sub: rangeLabel(monday), entries: [] }
    } else if (mode === 'month') {
      const key = `${y}-${p2(mo)}`
      entry.dateLabel = `${p2(mo)}-${p2(d.getDate())}`
      g = { key, label: `${y} 年 ${mo} 月`, sub: '', entries: [] }
    } else if (mode === 'year') {
      const key = `${y}`
      entry.dateLabel = `${p2(mo)}-${p2(d.getDate())}`
      g = { key, label: `${y} 年`, sub: '', entries: [] }
    } else {
      const cat = a.category || '未分类'
      entry.dateLabel = `${y}-${p2(mo)}-${p2(d.getDate())}`
      g = { key: cat, label: cat, sub: '', entries: [] }
    }

    const found = map.get(g.key)
    if (found) found.entries.push(entry)
    else map.set(g.key, { ...g, entries: [entry] })
  }

  const groups = Array.from(map.values())
  // 组间按组内最新文章倒序；组内条目倒序（接口本身 desc，翻页聚合后仍需按组内排序）
  for (const g of groups) g.entries.sort((a, b) => b.at - a.at)
  groups.sort((a, b) => (b.entries[0]?.at ?? 0) - (a.entries[0]?.at ?? 0))
  return groups
}

export default function ArchiveView({ onOpenArticle }: { onOpenArticle: (idOrSlug: string) => void }) {
  const [mode, setMode] = useState<Mode>('month')
  const [articles, setArticles] = useState<ArchiveItem[] | null>(null)
  const [error, setError] = useState(false)

  // 分页拉全量已发布文章
  useEffect(() => {
    let alive = true
    ;(async () => {
      const all: ArchiveItem[] = []
      let total = Infinity
      for (let page = 1; all.length < total && page <= 40; page += 1) {
        try {
          const d = await apiFetch<ArticleList>(`/api/articles?size=50&page=${page}`)
          total = d.total
          const list: ArchiveItem[] = d.list
          all.push(...list)
          if (list.length === 0) break
        } catch {
          if (alive) setError(true)
          break
        }
      }
      if (alive) setArticles(all)
    })()
    return () => {
      alive = false
    }
  }, [])

  const groups = useMemo(() => (articles ? buildGroups(articles, mode) : []), [articles, mode])

  return (
    <div className="max-w-4xl mx-auto px-6 py-14">
      {/* 页头 */}
      <div className="text-center mb-8">
        <h1 className="text-3xl md:text-4xl font-black tracking-tight inline-flex items-center gap-3">
          <Archive size={26} aria-hidden />
          归档
          {articles && <span className="bw-label ml-1">ARCHIVE · {articles.length} POSTS</span>}
        </h1>
      </div>

      {/* 视图切换：日 / 周 / 月 / 年 / 分类 */}
      <div className="flex justify-center">
        <div className="inline-flex border border-foreground bg-background overflow-hidden" role="tablist" aria-label="归档视图切换">
          {MODES.map((m) => (
            <button
              key={m.key}
              role="tab"
              aria-selected={mode === m.key}
              onClick={() => setMode(m.key)}
              className={`px-5 md:px-6 py-2 text-xs font-mono tracking-[0.3em] transition-colors ${
                mode === m.key ? 'bg-foreground text-background' : 'hover:bg-muted/70'
              }`}
            >
              {m.label}
            </button>
          ))}
        </div>
      </div>

      {/* 加载 / 出错 / 空态 */}
      {articles === null && !error && <p className="bw-label text-center mt-16">加载中…</p>}
      {error && <p className="font-mono text-sm text-muted-foreground text-center mt-16">归档加载失败，请刷新重试。</p>}
      {articles && articles.length === 0 && (
        <p className="py-16 text-center font-mono text-sm text-muted-foreground">这里还什么都没有。</p>
      )}

      {/* 分组时间线卡片 */}
      {groups.length > 0 && (
        <div className="mt-12 space-y-6">
          {groups.map((g) => (
            <section key={g.key} className="border border-foreground">
              <div className="px-5 md:px-8 pt-6 pb-3 flex items-baseline gap-3 flex-wrap">
                <h2 className="text-xl md:text-2xl font-black tracking-tight">{g.label}</h2>
                {g.sub && <span className="bw-label">{g.sub}</span>}
                <span className="bw-label ml-auto inline-flex items-center gap-2">
                  <span className="w-1.5 h-1.5 rounded-full bg-current opacity-70" aria-hidden />
                  {g.entries.length} 篇文章
                </span>
              </div>

              <div className="px-5 md:px-8 pb-1 pt-1">
                {g.entries.map((e) => (
                  <div key={e.id} className="archive-row grid grid-cols-[64px_18px_minmax(0,1fr)] gap-x-3 items-start">
                    <span className="font-mono text-xs text-muted-foreground pt-[7px] text-right tabular-nums whitespace-nowrap">
                      {e.dateLabel}
                    </span>
                    <span className="archive-node relative flex justify-center pt-[11px]" aria-hidden>
                      <span className="w-[7px] h-[7px] rounded-full bg-foreground/60 shrink-0" />
                    </span>
                    <div className="pb-6 min-w-0 flex items-baseline justify-between gap-x-5 gap-y-1 flex-wrap">
                      <button
                        onClick={() => onOpenArticle(e.href)}
                        className="hover-line w-fit max-w-full truncate text-[15px] md:text-base font-bold tracking-tight text-left"
                      >
                        {e.title}
                      </button>
                      {e.tags.length > 0 && (
                        <span className="font-mono text-xs text-muted-foreground inline-flex gap-2.5 flex-wrap">
                          {e.tags.map((t) => (
                            <span key={t}>#{t}</span>
                          ))}
                        </span>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </section>
          ))}
        </div>
      )}
    </div>
  )
}
