'use client'

/**
 * 照片墙（/photos）— 全面借鉴 yysuni.com/pictures 的四视图相册（黑白皮肤）：
 * - 时间轴（默认）：按月分组，左侧节点竖线串联；卡片 = 图片 + 日期 + 照片介绍
 * - 瀑布流：列数随宽度 1/2/3/4，轮转分布保持时间顺序；卡片 = 图 + 配文 + 短日期
 * - 摄影墙：定高行式排布（按图片宽高比贪心装满一行）
 * - 散落：黄金角螺旋散布 + 自由拖拽（本地记忆位置，可一键复位）
 * - 工具栏：视图切换 / 照片夹筛选 / 年份筛选 / 排序（最新优先 ⇄ 最早优先）/ 计数
 * - 灯箱：黑底毛玻璃全屏，键盘 ←/→/ESC 翻页，底部缩略图条，展示照片介绍与日期
 * - 数据来自后台设置 photos_data：[{ id, name, photos: [{ id, url, desc, at }] }]
 *   （desc = 照片介绍；at = 拍摄/收录时间 ISO，时间轴与年份筛选的依据）
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowDownWideNarrow,
  ArrowUpNarrowWide,
  CalendarDays,
  Columns3,
  Images,
  Locate,
  Rows3,
  Sparkles,
  X,
} from 'lucide-react'

// ============ 类型与解析 ============

interface WallPhoto {
  id: string
  url: string
  desc: string
  at: string // ISO 时间；空 = 未记录
  album: string
}

interface PhotoAlbum {
  id: string
  name: string
  photos: { id: string; url: string; desc?: string; at?: string }[]
}

export type GalleryViewMode = 'timeline' | 'masonry' | 'justified' | 'scatter'

const VIEW_MODES: Array<{ id: GalleryViewMode; label: string; icon: typeof CalendarDays }> = [
  { id: 'timeline', label: '时间轴', icon: CalendarDays },
  { id: 'masonry', label: '瀑布流', icon: Columns3 },
  { id: 'justified', label: '摄影墙', icon: Rows3 },
  { id: 'scatter', label: '散落', icon: Sparkles },
]

const VIEW_STORAGE_KEY = 'bw-photos-view'

function parseAlbums(raw: string | undefined): PhotoAlbum[] {
  try {
    const arr = JSON.parse(raw || '[]')
    if (!Array.isArray(arr)) return []
    return arr
      .map((a) => ({
        id: String(a?.id ?? ''),
        name: String(a?.name ?? '').slice(0, 24) || '未命名照片夹',
        photos: (Array.isArray(a?.photos) ? a.photos : [])
          .map((p: unknown) => {
            const row = (p ?? {}) as Record<string, unknown>
            return {
              id: String(row.id ?? ''),
              url: String(row.url ?? ''),
              desc: String(row.desc ?? '').slice(0, 200),
              at: String(row.at ?? ''),
            }
          })
          .filter((p) => p.id && p.url),
      }))
      .filter((a) => a.id)
  } catch {
    return []
  }
}

// ============ 日期工具 ============

const pad2 = (n: number) => String(n).padStart(2, '0')

function photoTime(at: string): Date | null {
  if (!at) return null
  const d = new Date(at)
  return Number.isNaN(d.getTime()) ? null : d
}

/** 月份分组键："2025 年 12 月"；无时间 → "未记录时间"（置底） */
function monthKey(at: string): string {
  const d = photoTime(at)
  if (!d) return '未记录时间'
  return `${d.getFullYear()} 年 ${pad2(d.getMonth() + 1)} 月`
}

/** 卡片日期："12月03日 · 10:05" */
function dayTime(at: string): string {
  const d = photoTime(at)
  if (!d) return ''
  return `${pad2(d.getMonth() + 1)}月${pad2(d.getDate())}日 · ${pad2(d.getHours())}:${pad2(d.getMinutes())}`
}

/** 短日期："2025.12.03" */
function shortDate(at: string): string {
  const d = photoTime(at)
  if (!d) return ''
  return `${d.getFullYear()}.${pad2(d.getMonth() + 1)}.${pad2(d.getDate())}`
}

/** 完整日期（灯箱）："2025-12-03 10:05" */
function fullDate(at: string): string {
  const d = photoTime(at)
  if (!d) return ''
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`
}

function photoYear(at: string): string | null {
  const d = photoTime(at)
  return d ? String(d.getFullYear()) : null
}

// ============ 散落模式（黄金角螺旋 + 自由拖拽，本地记忆） ============

const OFFSET_KEY = 'bw-photo-offsets'

function idHash(id: string): number {
  let h = 0
  for (let i = 0; i < id.length; i++) {
    h = (h << 5) - h + id.charCodeAt(i)
    h = h & h
  }
  return Math.abs(h)
}

function readOffsets(): Record<string, { x: number; y: number }> {
  try {
    const obj = JSON.parse(localStorage.getItem(OFFSET_KEY) || '{}')
    return obj && typeof obj === 'object' ? (obj as Record<string, { x: number; y: number }>) : {}
  } catch {
    return {}
  }
}

function saveOffset(id: string, off: { x: number; y: number }) {
  try {
    const all = readOffsets()
    all[id] = off
    localStorage.setItem(OFFSET_KEY, JSON.stringify(all))
  } catch {
    /* 隐私模式忽略 */
  }
}

function buildPlacements(list: WallPhoto[], width: number, height: number) {
  const rx = Math.max(40, width / 2 - 145)
  const ry = Math.max(30, height / 2 - 125)
  const goldenAngle = Math.PI * (3 - Math.sqrt(5))
  const n = Math.max(1, list.length)
  return list.map((p, i) => {
    const t = (i + 0.5) / n
    const spread = 0.35 + 0.65 * Math.pow(t, 0.75)
    const angle = i * goldenAngle
    const hash = idHash(p.id)
    return {
      x: spread * rx * Math.cos(angle) + ((hash % 24) - 12),
      y: spread * ry * Math.sin(angle) + (((hash >> 3) % 24) - 12),
      rotation: ((hash >> 6) % 60) - 30,
    }
  })
}

// ============ 缩略比测量（摄影墙行式排布用） ============

function useRatios() {
  const [ratios, setRatios] = useState<Record<string, number>>({})
  const onLoad = useCallback((id: string) => (e: React.SyntheticEvent<HTMLImageElement>) => {
    const img = e.currentTarget
    if (img.naturalWidth > 0) {
      const r = img.naturalWidth / img.naturalHeight
      setRatios((prev) => (Math.abs((prev[id] ?? 0) - r) > 0.01 ? { ...prev, [id]: r } : prev))
    }
  }, [])
  return { ratios, onLoad }
}

// ============ 灯箱（黑底全屏 + 缩略图条 + 键盘翻页，借鉴 yysuni picture-lightbox） ============

function PictureLightbox({
  items,
  active,
  onClose,
  onChange,
}: {
  items: WallPhoto[]
  active: number | null
  onClose: () => void
  onChange: (i: number) => void
}) {
  const stripRef = useRef<HTMLDivElement | null>(null)
  const open = active !== null && items[active] !== undefined
  const cur = open ? items[active as number] : null

  useEffect(() => {
    if (!open) return
    const prevOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
      else if (e.key === 'ArrowLeft' && active !== null) onChange((active - 1 + items.length) % items.length)
      else if (e.key === 'ArrowRight' && active !== null) onChange((active + 1) % items.length)
    }
    window.addEventListener('keydown', onKey)
    return () => {
      document.body.style.overflow = prevOverflow
      window.removeEventListener('keydown', onKey)
    }
  }, [open, active, items.length, onClose, onChange])

  useEffect(() => {
    if (!open || !stripRef.current) return
    stripRef.current
      .querySelector<HTMLElement>(`[data-thumb="${active}"]`)
      ?.scrollIntoView({ behavior: 'smooth', inline: 'center', block: 'nearest' })
  }, [open, active])

  if (!open || !cur) return null
  const prev = () => active !== null && onChange((active - 1 + items.length) % items.length)
  const next = () => active !== null && onChange((active + 1) % items.length)

  return (
    <div className="photo-lb" onClick={onClose} role="dialog" aria-label="照片查看">
      {/* 顶栏：计数 + 照片夹 + 关闭 */}
      <div className="photo-lb-bar" onClick={(e) => e.stopPropagation()}>
        <span className="photo-lb-count">{(active as number) + 1} / {items.length}</span>
        {cur.album && <span className="photo-lb-album">{cur.album}</span>}
        <button onClick={onClose} className="photo-lb-close" aria-label="关闭（ESC）" title="关闭（ESC）">
          <X size={16} aria-hidden />
        </button>
      </div>

      {/* 大图 + 左右翻页 */}
      <button onClick={prev} className="photo-lb-nav photo-lb-nav--left" aria-label="上一张" title="上一张（←）">
        <span aria-hidden>‹</span>
      </button>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={cur.url} alt={cur.desc || cur.album} className="photo-lb-img" draggable={false} onClick={(e) => e.stopPropagation()} />
      <button onClick={next} className="photo-lb-nav photo-lb-nav--right" aria-label="下一张" title="下一张（→）">
        <span aria-hidden>›</span>
      </button>

      {/* 配文（照片介绍）+ 日期 */}
      <div className="photo-lb-caption" onClick={(e) => e.stopPropagation()}>
        {cur.desc && <p className="photo-lb-desc">{cur.desc}</p>}
        <p className="photo-lb-date">{fullDate(cur.at) || '未记录时间'}{cur.album ? ` · ${cur.album}` : ''}</p>
      </div>

      {/* 缩略图条 */}
      <div className="photo-lb-strip-wrap" onClick={(e) => e.stopPropagation()}>
        <div ref={stripRef} className="photo-lb-strip">
          {items.map((it, i) => (
            <button
              key={it.id}
              data-thumb={i}
              onClick={() => onChange(i)}
              className={`photo-lb-thumb ${i === active ? 'photo-lb-thumb--active' : ''}`}
              aria-label={`查看第 ${i + 1} 张`}
              aria-current={i === active}
            >
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={it.url} alt="" loading="lazy" draggable={false} />
            </button>
          ))}
        </div>
      </div>
    </div>
  )
}

// ============ 主组件 ============

export default function PhotoView({ settings }: { settings: Record<string, string> }) {
  const albums = useMemo(() => parseAlbums(settings.photos_data), [settings.photos_data])
  const [tab, setTab] = useState('all')
  const [viewMode, setViewMode] = useState<GalleryViewMode>('timeline')
  const [sortDesc, setSortDesc] = useState(true)
  const [year, setYear] = useState('all')
  const [active, setActive] = useState<number | null>(null)
  const { ratios, onLoad } = useRatios()

  // 视图偏好持久化
  useEffect(() => {
    try {
      const saved = localStorage.getItem(VIEW_STORAGE_KEY) as GalleryViewMode | null
      if (saved && VIEW_MODES.some((m) => m.id === saved)) setViewMode(saved)
    } catch {
      /* ignore */
    }
  }, [])
  const changeView = (m: GalleryViewMode) => {
    setViewMode(m)
    setActive(null)
    try {
      localStorage.setItem(VIEW_STORAGE_KEY, m)
    } catch {
      /* ignore */
    }
  }

  // 当前照片夹 + 年份过滤 + 排序
  const flat = useMemo<WallPhoto[]>(() => {
    const scoped =
      tab === 'all'
        ? albums.flatMap((a) => a.photos.map((p) => ({ ...p, album: a.name })))
        : (albums.find((a) => a.id === tab)?.photos ?? []).map((p) => ({ ...p, album: albums.find((a) => a.id === tab)?.name ?? '' }))
    const list = scoped
      .filter((p) => year === 'all' || photoYear(p.at || '') === year)
      .map((p) => ({ id: p.id, url: p.url, desc: p.desc || '', at: p.at || '', album: p.album || '' }))
    return list.sort((a, b) => {
      const ta = photoTime(a.at)?.getTime() ?? 0
      const tb = photoTime(b.at)?.getTime() ?? 0
      if (ta === tb) return 0
      return sortDesc ? tb - ta : ta - tb
    })
  }, [albums, tab, year, sortDesc])

  const years = useMemo(() => {
    const set = new Set<string>()
    albums.forEach((a) => a.photos.forEach((p) => {
      const y = photoYear(p.at || '')
      if (y) set.add(y)
    }))
    return Array.from(set).sort((a, b) => Number(b) - Number(a))
  }, [albums])

  const total = albums.reduce((n, a) => n + a.photos.length, 0)

  return (
    <div className="bw-photo-page max-w-6xl mx-auto px-6 py-12 md:py-14">
      {/* 页头 */}
      <div className="flex flex-wrap items-baseline gap-x-5 gap-y-2 mb-1">
        <h1 className="text-3xl md:text-4xl font-black tracking-tight">照片墙</h1>
        <p className="bw-label">PICTURES · {total} PHOTOS{albums.length > 0 ? ` · ${albums.length} ALBUMS` : ''}</p>
      </div>
      <p className="bw-label normal-case mb-7">记录快门落下的一刻 —— 点击照片可查看大图与配文</p>

      {/* 工具栏：视图切换 + 照片夹 / 年份筛选 + 排序 + 计数（借鉴 yysuni pictures 顶栏） */}
      <div className="flex flex-wrap items-center justify-between gap-3 mb-8">
        <div className="photo-mode-switch" role="tablist" aria-label="视图模式">
          {VIEW_MODES.map((m) => {
            const Icon = m.icon
            return (
              <button
                key={m.id}
                type="button"
                role="tab"
                aria-selected={viewMode === m.id}
                onClick={() => changeView(m.id)}
                className={`bw-invert photo-mode ${viewMode === m.id ? 'photo-mode--active' : ''}`}
              >
                <Icon size={14} aria-hidden />
                <span>{m.label}</span>
              </button>
            )
          })}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {albums.length > 1 && (
            <span className="flex flex-wrap items-center gap-1.5">
              <button
                onClick={() => { setTab('all'); setActive(null) }}
                aria-pressed={tab === 'all'}
                className={`bw-invert photo-chip ${tab === 'all' ? 'photo-chip--active' : ''}`}
              >
                全部照片夹
              </button>
              {albums.map((a) => (
                <button
                  key={a.id}
                  onClick={() => { setTab(a.id); setActive(null) }}
                  aria-pressed={tab === a.id}
                  className={`bw-invert photo-chip ${tab === a.id ? 'photo-chip--active' : ''}`}
                >
                  {a.name}
                  <span className="opacity-50 ml-1">{a.photos.length}</span>
                </button>
              ))}
            </span>
          )}
          {years.length > 1 && (
            <span className="flex flex-wrap items-center gap-1.5">
              <button
                onClick={() => { setYear('all'); setActive(null) }}
                aria-pressed={year === 'all'}
                className={`bw-invert photo-chip ${year === 'all' ? 'photo-chip--active' : ''}`}
              >
                全部年份
              </button>
              {years.map((y) => (
                <button
                  key={y}
                  onClick={() => { setYear(y); setActive(null) }}
                  aria-pressed={year === y}
                  className={`bw-invert photo-chip photo-chip--num ${year === y ? 'photo-chip--active' : ''}`}
                >
                  {y}
                </button>
              ))}
            </span>
          )}
          <span className="bw-label tabular-nums shrink-0">共 {flat.length} 张</span>
          {viewMode !== 'scatter' && (
            <button
              onClick={() => setSortDesc((v) => !v)}
              className="bw-invert photo-chip photo-chip--sort"
              aria-label={sortDesc ? '当前最新优先，点击切换为最早优先' : '当前最早优先，点击切换为最新优先'}
            >
              {sortDesc ? <ArrowDownWideNarrow size={13} aria-hidden /> : <ArrowUpNarrowWide size={13} aria-hidden />}
              <span>{sortDesc ? '最新优先' : '最早优先'}</span>
            </button>
          )}
        </div>
      </div>

      {/* 内容区 */}
      {flat.length === 0 ? (
        <div className="border border-dashed border-input py-24 flex flex-col items-center justify-center gap-4 text-center px-6">
          <span className="border border-foreground w-14 h-14 flex items-center justify-center">
            <Images size={22} aria-hidden />
          </span>
          <p className="font-bold">照片墙还没有照片</p>
          <p className="bw-label normal-case">请前往后台「照片墙」创建照片夹并上传照片</p>
        </div>
      ) : (
        <>
          {viewMode === 'timeline' && <TimelineView items={flat} onOpen={setActive} />}
          {viewMode === 'masonry' && <MasonryView items={flat} onOpen={setActive} />}
          {viewMode === 'justified' && <JustifiedView items={flat} ratios={ratios} onRatio={onLoad} onOpen={setActive} />}
          {viewMode === 'scatter' && <ScatterView items={flat} onOpen={setActive} />}
        </>
      )}

      {/* 灯箱 */}
      <PictureLightbox items={flat} active={active} onClose={() => setActive(null)} onChange={setActive} />
    </div>
  )
}

// ============ 时间轴视图（默认，借鉴 yysuni timeline-view） ============

function TimelineView({ items, onOpen }: { items: WallPhoto[]; onOpen: (i: number) => void }) {
  const groups = useMemo(() => {
    const list: Array<{ label: string; entries: Array<{ photo: WallPhoto; idx: number }> }> = []
    const map = new Map<string, Array<{ photo: WallPhoto; idx: number }>>()
    items.forEach((photo, idx) => {
      const key = monthKey(photo.at)
      let arr = map.get(key)
      if (!arr) {
        arr = []
        map.set(key, arr)
        list.push({ label: key, entries: arr })
      }
      arr.push({ photo, idx })
    })
    // 「未记录时间」组置底
    list.sort((a, b) => (a.label === '未记录时间' ? 1 : b.label === '未记录时间' ? -1 : 0))
    return list
  }, [items])

  let seq = 0
  return (
    <div className="mx-auto max-w-4xl space-y-10">
      {groups.map((g) => (
        <section key={g.label} className="space-y-5">
          {/* 月标题 + 分隔线 + 计数 */}
          <div className="flex items-center gap-3">
            <h2 className="text-lg font-bold tracking-tight tabular-nums">{g.label}</h2>
            <span className="h-px flex-1 bg-foreground/15" aria-hidden />
            <span className="bw-label">{g.entries.length} 条记录</span>
          </div>
          {/* 竖线 + 节点 + 卡片 */}
          <div className="photo-timeline ml-2 space-y-5 sm:ml-3">
            {g.entries.map(({ photo, idx }) => {
              const i = seq++
              return (
                <article key={photo.id} className="photo-card photo-card--timeline" style={{ '--photo-delay': `${Math.min(i * 45, 640)}ms` } as React.CSSProperties}>
                  <span className="photo-timeline-node" aria-hidden />
                  <div className="flex flex-col gap-4 p-4 sm:p-5 md:flex-row md:items-center md:gap-6">
                    {/* 图片（md 起定宽居左） */}
                    <div className="photo-card-media photo-card-media--w72 shrink-0" onClick={() => onOpen(idx)} role="button" tabIndex={0} onKeyDown={(e) => e.key === 'Enter' && onOpen(idx)} aria-label={`查看 ${photo.desc || '照片'}`}>
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src={photo.url} alt={photo.desc || photo.album} loading="lazy" draggable={false} />
                    </div>
                    {/* 文案：日期 + 介绍 */}
                    <div className="min-w-0 flex-1 flex flex-col justify-between gap-3">
                      <p className="photo-date">
                        <CalendarDays size={13} aria-hidden />
                        <span className="tabular-nums">{dayTime(photo.at) || '未记录时间'}</span>
                      </p>
                      {photo.desc ? (
                        <p className="photo-desc">{photo.desc}</p>
                      ) : (
                        <p className="photo-desc photo-desc--empty">没有写下文字，让画面自己说话。</p>
                      )}
                    </div>
                  </div>
                </article>
              )
            })}
          </div>
        </section>
      ))}
    </div>
  )
}

// ============ 瀑布流视图（借鉴 yysuni masonry-gallery） ============

function useColumnCount() {
  const [columns, setColumns] = useState(3)
  useEffect(() => {
    const update = () => {
      const w = window.innerWidth
      setColumns(w >= 1280 ? 4 : w >= 1024 ? 3 : w >= 640 ? 2 : 1)
    }
    update()
    window.addEventListener('resize', update)
    return () => window.removeEventListener('resize', update)
  }, [])
  return columns
}

function MasonryView({ items, onOpen }: { items: WallPhoto[]; onOpen: (i: number) => void }) {
  const columnCount = useColumnCount()
  // 轮转分布：保持从左到右的时间顺序
  const columns = useMemo(() => {
    const cols: Array<Array<{ item: WallPhoto; idx: number }>> = Array.from({ length: columnCount }, () => [])
    items.forEach((item, idx) => cols[idx % columnCount].push({ item, idx }))
    return cols
  }, [items, columnCount])

  return (
    <div className="flex items-start gap-5">
      {columns.map((col, ci) => (
        <div key={ci} className="flex min-w-0 flex-1 flex-col gap-5">
          {col.map(({ item, idx }) => (
            <article
              key={item.id}
              className="photo-card photo-card--masonry"
              style={{ '--photo-delay': `${Math.min(idx * 40, 640)}ms` } as React.CSSProperties}
            >
              <div className="photo-card-media" onClick={() => onOpen(idx)} role="button" tabIndex={0} onKeyDown={(e) => e.key === 'Enter' && onOpen(idx)} aria-label={`查看 ${item.desc || '照片'}`}>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={item.url} alt={item.desc || item.album} loading="lazy" draggable={false} />
                <span className="photo-card-veil" aria-hidden />
              </div>
              {(item.desc || item.at) && (
                <div className="photo-card-foot" onClick={() => onOpen(idx)}>
                  {item.desc && <p className="photo-desc photo-desc--clamp2">{item.desc}</p>}
                  {shortDate(item.at) && (
                    <p className="photo-date photo-date--short">
                      <span className="tabular-nums">{shortDate(item.at)}</span>
                    </p>
                  )}
                </div>
              )}
            </article>
          ))}
        </div>
      ))}
    </div>
  )
}

// ============ 摄影墙视图（定高行式排布，按宽高比贪心装行） ============

function JustifiedView({
  items,
  ratios,
  onRatio,
  onOpen,
}: {
  items: WallPhoto[]
  ratios: Record<string, number>
  onRatio: (id: string) => (e: React.SyntheticEvent<HTMLImageElement>) => void
  onOpen: (i: number) => void
}) {
  const wrapRef = useRef<HTMLDivElement | null>(null)
  const [width, setWidth] = useState(0)

  useEffect(() => {
    const el = wrapRef.current
    if (!el) return
    const measure = () => setWidth(el.clientWidth)
    measure()
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  const gap = 10
  const targetH = 230

  // 行式装包：按比例累计至超过行宽，再以行宽反算行高（末行不满则按目标高收尾）
  const rows = useMemo(() => {
    if (width <= 0) return []
    const ratioOf = (p: WallPhoto) => Math.min(3, Math.max(0.5, ratios[p.id] ?? 4 / 3))
    const rows: Array<Array<{ item: WallPhoto; idx: number; w: number; h: number }>> = []
    let cur: Array<{ item: WallPhoto; idx: number; w: number; h: number }> = []
    let sumRatio = 0
    items.forEach((item, idx) => {
      const r = ratioOf(item)
      cur.push({ item, idx, w: r, h: targetH })
      sumRatio += r
      const gaps = gap * (cur.length - 1)
      if (sumRatio * targetH >= width - gaps) {
        const h = (width - gaps) / sumRatio
        rows.push(cur.map((c) => ({ ...c, w: c.w * h, h })))
        cur = []
        sumRatio = 0
      }
    })
    if (cur.length > 0) {
      rows.push(cur.map((c) => ({ ...c, w: c.w * targetH, h: targetH })))
    }
    return rows
  }, [items, ratios, width, gap, targetH])

  return (
    <div ref={wrapRef} className="space-y-2.5">
      {rows.map((row, ri) => (
        <div key={ri} className="flex gap-2.5 justify-center" style={{ height: row[0]?.h ?? targetH }}>
          {row.map(({ item, idx, w }) => (
            <div
              key={item.id}
              className="photo-just-cell photo-card-media"
              style={{ width: Math.max(60, Math.round(w)) }}
              onClick={() => onOpen(idx)}
              role="button"
              tabIndex={0}
              onKeyDown={(e) => e.key === 'Enter' && onOpen(idx)}
              aria-label={`查看 ${item.desc || '照片'}`}
              title={item.desc || ''}
            >
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={item.url}
                alt={item.desc || item.album}
                loading="lazy"
                draggable={false}
                onLoad={onRatio(item.id)}
              />
              <span className="photo-card-veil" aria-hidden />
            </div>
          ))}
        </div>
      ))}
    </div>
  )
}

// ============ 散落视图（黄金角螺旋 + 拖拽，保留原有玩法） ============

type DragState = {
  pointerId: number
  startX: number
  startY: number
  baseX: number
  baseY: number
  downTime: number
  moved: boolean
}

let globalZ = 20

function ScatterView({ items, onOpen }: { items: WallPhoto[]; onOpen: (i: number) => void }) {
  const [offsets, setOffsets] = useState<Record<string, { x: number; y: number }>>({})
  const [zMap, setZMap] = useState<Record<string, number>>({})
  const [dragId, setDragId] = useState<string | null>(null)
  const [scatterRatios, setScatterRatios] = useState<Record<string, number>>({})
  const stageRef = useRef<HTMLDivElement | null>(null)
  const [stage, setStage] = useState({ w: 0, h: 0 })
  const dragState = useRef<DragState | null>(null)
  const dragIdRef = useRef<string | null>(null)
  const latestOffsetRef = useRef<{ id: string; x: number; y: number } | null>(null)

  useEffect(() => {
    setOffsets(readOffsets())
  }, [])
  useEffect(() => {
    const el = stageRef.current
    if (!el) return
    const measure = () => setStage({ w: el.clientWidth, h: el.clientHeight })
    measure()
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  const placements = useMemo(() => buildPlacements(items, stage.w || 1200, stage.h || 640), [items, stage.w, stage.h])
  const baseWidth = stage.w > 0 && stage.w < 640 ? 150 : 200

  const resetPlacements = () => {
    try {
      localStorage.removeItem(OFFSET_KEY)
    } catch {
      /* 忽略 */
    }
    setOffsets({})
  }

  const clampOffset = useCallback(
    (x: number, y: number, idx: number): { x: number; y: number } => {
      if (!stage.w || !stage.h) return { x, y }
      const pos = placements[idx]
      const margin = 24
      const halfW = baseWidth / 2
      const halfH = baseWidth / 2 + 40
      const cx = stage.w / 2 + (pos?.x ?? 0)
      const cy = stage.h / 2 + (pos?.y ?? 0)
      return {
        x: Math.min(stage.w - cx - halfW + margin, Math.max(-(cx - halfW - margin), x)),
        y: Math.min(stage.h - cy - halfH + margin, Math.max(-(cy - halfH - margin), y)),
      }
    },
    [stage.w, stage.h, placements, baseWidth],
  )

  const onPointerDown = (id: string) => (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return
    globalZ += 1
    setZMap((prev) => ({ ...prev, [id]: globalZ }))
    dragIdRef.current = id
    dragState.current = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      baseX: offsets[id]?.x ?? 0,
      baseY: offsets[id]?.y ?? 0,
      downTime: performance.now(),
      moved: false,
    }
    setDragId(id)
    try {
      e.currentTarget.setPointerCapture(e.pointerId)
    } catch {
      /* 忽略 */
    }
  }

  const onPointerMove = (id: string, idx: number) => (e: React.PointerEvent<HTMLDivElement>) => {
    const st = dragState.current
    if (!st || st.pointerId !== e.pointerId || dragIdRef.current !== id) return
    const dx = e.clientX - st.startX
    const dy = e.clientY - st.startY
    if (!st.moved && Math.hypot(dx, dy) > 6) st.moved = true
    if (!st.moved) return
    const next = clampOffset(st.baseX + dx, st.baseY + dy, idx)
    latestOffsetRef.current = { id, x: next.x, y: next.y }
    setOffsets((prev) => ({ ...prev, [id]: next }))
  }

  const onPointerUp = (id: string, idx: number) => (e: React.PointerEvent<HTMLDivElement>) => {
    const st = dragState.current
    if (!st || dragIdRef.current !== id) return
    const dt = performance.now() - st.downTime
    dragState.current = null
    dragIdRef.current = null
    setDragId(null)
    try {
      e.currentTarget.releasePointerCapture?.(st.pointerId)
    } catch {
      /* 忽略 */
    }
    if (!st.moved && dt <= 250) {
      onOpen(idx)
      return
    }
    const latest = latestOffsetRef.current
    if (latest && latest.id === id) saveOffset(id, { x: latest.x, y: latest.y })
  }

  return (
    <div className="space-y-3">
      <div className="flex justify-end">
        <button onClick={resetPlacements} className="bw-invert border border-foreground px-3 py-1.5 text-xs font-mono flex items-center gap-1.5" title="清除本地拖拽摆放，恢复螺旋散布">
          <Locate size={12} aria-hidden />
          重置摆放
        </button>
      </div>
      <div ref={stageRef} className="photo-stage border border-foreground bg-muted/40 h-[calc(100vh-400px)] min-h-[460px]" role="region" aria-label="照片散落舞台">
        {stage.w > 0 &&
          items.map((p, i) => {
            const pos = placements[i]
            const off = offsets[p.id] ?? { x: 0, y: 0 }
            const w = baseWidth
            const ratio = Math.min(1.5, Math.max(2 / 3, scatterRatios[p.id] ?? 1))
            const h = Math.round(w / ratio)
            return (
              <div
                key={p.id}
                className={`photo-float ${dragId === p.id ? 'photo-float--drag' : ''}`}
                style={{
                  left: `calc(50% + ${pos.x + off.x}px)`,
                  top: `calc(50% + ${pos.y + off.y}px)`,
                  width: w,
                  height: h,
                  transform: `translate(-50%, -50%) rotate(${pos.rotation}deg)`,
                  zIndex: zMap[p.id] ?? 10 + i,
                  ['--photo-delay' as string]: `${Math.min(i * 120, 1200)}ms`,
                }}
                onPointerDown={onPointerDown(p.id)}
                onPointerMove={onPointerMove(p.id, i)}
                onPointerUp={onPointerUp(p.id, i)}
                onPointerCancel={onPointerUp(p.id, i)}
                title={`${p.desc || p.album} · 拖拽摆放，点击放大`}
              >
                <div className="photo-float-inner">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={p.url}
                    alt={p.desc || p.album}
                    draggable={false}
                    loading="lazy"
                    className="w-full h-full object-cover block"
                    onLoad={(e) => {
                      const img = e.currentTarget
                      if (img.naturalWidth > 0) {
                        const r = img.naturalWidth / img.naturalHeight
                        setScatterRatios((prev) => (Math.abs((prev[p.id] ?? 0) - r) > 0.01 ? { ...prev, [p.id]: r } : prev))
                      }
                    }}
                  />
                </div>
              </div>
            )
          })}
      </div>
      <p className="bw-label normal-case text-center">散落模式：照片按排序螺旋散布，可自由拖拽（仅本地生效）；点击照片查看大图</p>
    </div>
  )
}
