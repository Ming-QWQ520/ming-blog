'use client'

/**
 * 照片墙（/photos）— 整页样式对标 yysuni.com/pictures（黑白化重制）：
 * - 四视图切换（localStorage 记忆）：时间轴（默认）/ 瀑布流 / 摄影墙 / 散落
 * - 顶部工具栏：视图切换胶囊 + 照片夹筛选 + 年份筛选 + 数量与排序（最新/最早优先）
 * - 时间轴：按月份分组，左侧时间线 + 节点圆点 + 横向卡片（照片 + 配文 + 日期）
 * - 瀑布流：响应式多列，卡片 = 照片 + 底部配文与日期
 * - 摄影墙：等高行排布，hover 浮现配文遮罩
 * - 散落：全屏拍立得桌面（黄金角螺旋散布 + 自由拖拽 + 重新散落/复位控制条）
 * - 照片支持介绍（desc）与拍摄日期（date），后台照片夹编辑；点击任意照片 → 沉浸式查看器
 *   （左右切换 / ESC 关闭 / 缩略图条 / 配文面板）
 * - 数据来自后台设置 photos_data：[{ id, name, photos: [{ id, url, desc?, date? }] }]
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import {
  ArrowDownWideNarrow,
  ArrowUpNarrowWide,
  CalendarDays,
  Camera,
  ChevronLeft,
  ChevronRight,
  Columns3,
  Images,
  RotateCcw,
  Rows3,
  Shuffle,
  Sparkles,
  X,
} from 'lucide-react'

interface PhotoItem {
  id: string
  url: string
  /** 照片介绍（放大查看与卡片配文） */
  desc?: string
  /** 拍摄/记录日期（YYYY-MM-DD[ HH:mm]，时间轴分组依据） */
  date?: string
}

// 展示层照片：附带所属照片夹名（跨夹聚合时标注来源）
interface WallPhoto extends PhotoItem {
  album: string
}

interface PhotoAlbum {
  id: string
  name: string
  photos: PhotoItem[]
}

type ViewMode = 'timeline' | 'masonry' | 'justified' | 'scatter'

const VIEW_MODE_KEY = 'bw-photo-view-mode'
const VIEW_MODES: Array<{ key: ViewMode; label: string; icon: typeof CalendarDays }> = [
  { key: 'timeline', label: '时间轴', icon: CalendarDays },
  { key: 'masonry', label: '瀑布流', icon: Columns3 },
  { key: 'justified', label: '摄影墙', icon: Rows3 },
  { key: 'scatter', label: '散落', icon: Sparkles },
]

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
              desc: String(row.desc ?? '').slice(0, 500),
              date: String(row.date ?? '').slice(0, 20),
            }
          })
          .filter((p: PhotoItem) => p.id && p.url),
      }))
      .filter((a) => a.id)
  } catch {
    return []
  }
}

function parseDate(s: string | undefined): Date | null {
  const t = (s || '').trim()
  if (!t) return null
  const d = new Date(t.replace(' ', 'T'))
  return Number.isNaN(d.getTime()) ? null : d
}

function fmtDay(v?: string): string {
  const d = parseDate(v)
  if (!d) return ''
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${d.getFullYear()}.${m}.${day}`
}

function fmtFull(v?: string): string {
  const d = parseDate(v)
  if (!d) return ''
  const hh = String(d.getHours()).padStart(2, '0')
  const mm = String(d.getMinutes()).padStart(2, '0')
  return `${fmtDay(v)} ${hh}:${mm}`
}

// 时间轴日期（对标 yysuni）：「MM月DD日 · HH:mm」
function fmtDayTime(v?: string): string {
  const d = parseDate(v)
  if (!d) return ''
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  const hh = String(d.getHours()).padStart(2, '0')
  const mm = String(d.getMinutes()).padStart(2, '0')
  return `${m}月${day}日 · ${hh}:${mm}`
}

function monthKey(v?: string): string {
  const d = parseDate(v)
  if (!d) return '未分类'
  return `${d.getFullYear()} 年 ${String(d.getMonth() + 1).padStart(2, '0')} 月`
}

function yearOf(v?: string): string | null {
  const d = parseDate(v)
  return d ? String(d.getFullYear()) : null
}

// ============ 沉浸式查看器（Lightbox，黑白版） ============

function Lightbox({
  photos,
  index,
  onClose,
  onChange,
}: {
  photos: WallPhoto[]
  index: number
  onClose: () => void
  onChange: (i: number) => void
}) {
  const photo = photos[index]
  const stripRef = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    const prevOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
      else if (e.key === 'ArrowLeft') onChange((index - 1 + photos.length) % photos.length)
      else if (e.key === 'ArrowRight') onChange((index + 1) % photos.length)
    }
    window.addEventListener('keydown', onKey)
    return () => {
      document.body.style.overflow = prevOverflow
      window.removeEventListener('keydown', onKey)
    }
  }, [index, photos.length, onClose, onChange])

  // 活动缩略图居中
  useEffect(() => {
    if (!stripRef.current) return
    stripRef.current
      .querySelector(`[data-thumb="${index}"]`)
      ?.scrollIntoView({ behavior: 'smooth', inline: 'center', block: 'nearest' })
  }, [index])

  if (!photo) return null
  const prev = () => onChange((index - 1 + photos.length) % photos.length)
  const next = () => onChange((index + 1) % photos.length)

  return (
    <div className="pw-lightbox" role="dialog" aria-label="照片查看" onClick={onClose}>
      {/* 顶栏：计数 + 关闭 */}
      <div className="pw-lb-top" onClick={(e) => e.stopPropagation()}>
        <span className="pw-lb-count">
          {index + 1} / {photos.length}
        </span>
        {photo.album && <span className="pw-lb-chip">{photo.album}</span>}
        <button onClick={onClose} className="pw-lb-close" aria-label="关闭" title="关闭（ESC）">
          <X size={18} aria-hidden />
        </button>
      </div>

      {/* 主体：大图 + 配文面板 */}
      <div className="pw-lb-body" onClick={(e) => e.stopPropagation()}>
        {photos.length > 1 && (
          <button onClick={prev} className="pw-lb-arrow pw-lb-arrow--left" aria-label="上一张">
            <ChevronLeft size={22} aria-hidden />
          </button>
        )}
        <div className="pw-lb-stage">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img key={photo.url} src={photo.url} alt={photo.desc || photo.album} className="pw-lb-img" draggable={false} />
          {(photo.desc || photo.date) && (
            <div className="pw-lb-caption">
              {photo.date && (
                <p className="pw-lb-date">
                  <Camera size={12} aria-hidden /> {fmtFull(photo.date)}
                </p>
              )}
              {photo.desc ? (
                <p className="pw-lb-text">{photo.desc}</p>
              ) : (
                <p className="pw-lb-text pw-lb-text--empty">这张照片还没有配文。</p>
              )}
            </div>
          )}
        </div>
        {photos.length > 1 && (
          <button onClick={next} className="pw-lb-arrow pw-lb-arrow--right" aria-label="下一张">
            <ChevronRight size={22} aria-hidden />
          </button>
        )}
      </div>

      {/* 缩略图条 */}
      {photos.length > 1 && (
        <div className="pw-lb-strip-wrap" onClick={(e) => e.stopPropagation()}>
          <div ref={stripRef} className="pw-lb-strip">
            {photos.map((p, i) => (
              <button
                key={p.id}
                data-thumb={i}
                onClick={() => onChange(i)}
                className={`pw-lb-thumb ${i === index ? 'pw-lb-thumb--active' : ''}`}
                aria-label={`查看第 ${i + 1} 张`}
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={p.url} alt="" loading="lazy" draggable={false} />
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  )
}

// ============ 时间轴视图 ============

function TimelineView({ photos, onOpen }: { photos: WallPhoto[]; onOpen: (i: number) => void }) {
  const groups = useMemo(() => {
    const map = new Map<string, WallPhoto[]>()
    const order: string[] = []
    for (const p of photos) {
      const key = monthKey(p.date)
      if (!map.has(key)) {
        map.set(key, [])
        order.push(key)
      }
      map.get(key)!.push(p)
    }
    return order.map((k) => ({ label: k, items: map.get(k)! }))
  }, [photos])

  return (
    <div className="pw-timeline">
      {groups.map((g) => (
        <section key={g.label} className="pw-tl-group">
          <div className="pw-tl-head">
            <h2 className="pw-tl-title">{g.label}</h2>
            <span className="pw-tl-rule" aria-hidden />
            <span className="pw-tl-count">{g.items.length} 条记录</span>
          </div>
          <div className="pw-tl-list">
            {g.items.map((p, i) => {
              const idx = photos.indexOf(p)
              return (
                <article key={p.id} className="pw-tl-card" style={{ ['--pw-delay' as string]: `${Math.min(i * 70, 500)}ms` }}>
                  <span className="pw-tl-dot" aria-hidden />
                  <div className="pw-tl-card-inner">
                    <button className="pw-tl-media" onClick={() => onOpen(idx)} aria-label={`查看照片：${p.desc || p.album}`}>
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src={p.url} alt={p.desc || p.album} loading="lazy" draggable={false} />
                    </button>
                    <div className="pw-tl-info">
                      <p className="pw-tl-date">
                        <CalendarDays size={12} aria-hidden />
                        {fmtDayTime(p.date) || p.album}
                      </p>
                      {p.desc ? (
                        <p className="pw-tl-desc">{p.desc}</p>
                      ) : (
                        <p className="pw-tl-desc pw-tl-desc--empty">没有写下文字，让画面自己说话。</p>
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

// ============ 瀑布流视图 ============

function MasonryView({ photos, onOpen }: { photos: WallPhoto[]; onOpen: (i: number) => void }) {
  const [cols, setCols] = useState(3)
  useEffect(() => {
    const update = () => {
      const w = window.innerWidth
      setCols(w >= 1280 ? 4 : w >= 1024 ? 3 : w >= 640 ? 2 : 1)
    }
    update()
    window.addEventListener('resize', update)
    return () => window.removeEventListener('resize', update)
  }, [])

  const columns = useMemo(() => {
    const out: Array<Array<{ p: WallPhoto; i: number }>> = Array.from({ length: cols }, () => [])
    photos.forEach((p, i) => out[i % cols].push({ p, i }))
    return out
  }, [photos, cols])

  return (
    <div className="pw-masonry">
      {columns.map((col, ci) => (
        <div key={ci} className="pw-masonry-col">
          {col.map(({ p, i }) => (
            <article key={p.id} className="pw-card" style={{ ['--pw-delay' as string]: `${Math.min(i * 45, 400)}ms` }}>
              <button className="pw-card-media" onClick={() => onOpen(i)} aria-label={`查看照片：${p.desc || p.album}`}>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={p.url} alt={p.desc || p.album} loading="lazy" draggable={false} />
              </button>
              {(p.desc || p.date) && (
                <div className="pw-card-foot">
                  {p.desc && <p className="pw-card-desc">{p.desc}</p>}
                  {p.date && <p className="pw-card-date">{fmtDay(p.date)}</p>}
                </div>
              )}
            </article>
          ))}
        </div>
      ))}
    </div>
  )
}

// ============ 摄影墙（等高行） ============

function JustifiedView({ photos, onOpen }: { photos: WallPhoto[]; onOpen: (i: number) => void }) {
  const [ratios, setRatios] = useState<Record<string, number>>({})
  const onImgLoad = (id: string, e: React.SyntheticEvent<HTMLImageElement>) => {
    const { naturalWidth, naturalHeight } = e.currentTarget
    if (!naturalWidth || !naturalHeight) return
    const r = Math.min(Math.max(naturalWidth / naturalHeight, 0.55), 2.4)
    setRatios((prev) => (Math.abs((prev[id] ?? 0) - r) > 0.01 ? { ...prev, [id]: r } : prev))
  }

  return (
    <div className="pw-justified">
      {photos.map((p, i) => {
        const ratio = ratios[p.id] ?? 1.25
        return (
          <div
            key={p.id}
            className="pw-just-item"
            style={{ flexGrow: ratio * 100, flexBasis: `${Math.round(ratio * 230)}px` }}
            onClick={() => onOpen(i)}
            role="button"
            tabIndex={0}
            onKeyDown={(e) => e.key === 'Enter' && onOpen(i)}
            aria-label={`查看照片：${p.desc || p.album}`}
          >
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={p.url} alt={p.desc || p.album} loading="lazy" draggable={false} onLoad={(e) => onImgLoad(p.id, e)} />
            {(p.desc || p.date) && (
              <div className="pw-just-overlay">
                {p.desc && <p className="pw-just-desc">{p.desc}</p>}
                {p.date && <p className="pw-just-date">{fmtDay(p.date)}</p>}
              </div>
            )}
          </div>
        )
      })}
      <div className="pw-just-fill" aria-hidden />
    </div>
  )
}

// ============ 散落视图（全屏拍立得桌面） ============

const OFFSET_KEY = 'bw-photo-offsets'

function readOffsets(): Record<string, { x: number; y: number }> {
  try {
    const obj = JSON.parse(localStorage.getItem(OFFSET_KEY) || '{}')
    return obj && typeof obj === 'object' ? (obj as Record<string, { x: number; y: number }>) : {}
  } catch {
    return {}
  }
}

function saveOffsets(all: Record<string, { x: number; y: number }>) {
  try {
    localStorage.setItem(OFFSET_KEY, JSON.stringify(all))
  } catch {
    /* 隐私模式忽略 */
  }
}

function idHash(id: string): number {
  let h = 0
  for (let i = 0; i < id.length; i++) {
    h = (h << 5) - h + id.charCodeAt(i)
    h = h & h
  }
  return Math.abs(h)
}

/** 散落布局（借鉴 yysuni random-layout 的抖动网格）：可用区域内按列数铺网格、
 *  槽位确定性洗牌（不按阅读顺序呆板排列）+ 槽内随机抖动与旋转（id 哈希稳定，刷新不变） */
function buildPlacements(list: WallPhoto[], width: number, height: number) {
  const padX = width < 640 ? 96 : Math.min(180, width * 0.14)
  const topPad = width < 640 ? 176 : 220
  const bottomPad = width < 640 ? 130 : 140
  const usableW = Math.max(width - padX * 2, 120)
  const usableH = Math.max(height - topPad - bottomPad, 200)
  const n = list.length
  if (n === 0 || !width || !height) return []

  const aspect = usableW / usableH
  const cols = Math.max(1, Math.round(Math.sqrt(n * aspect)))
  const rows = Math.max(1, Math.ceil(n / cols))
  const cellW = usableW / cols
  const cellH = usableH / rows

  // 槽位确定性洗牌（种子固定，同数据刷新不变）
  const seed = idHash(`scatter-${n}`)
  const slots = Array.from({ length: cols * rows }, (_, i) => i)
  let s = seed % 2147483647 || 1
  const rng = () => {
    s = (s * 16807) % 2147483647
    return (s - 1) / 2147483646
  }
  for (let i = slots.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1))
    ;[slots[i], slots[j]] = [slots[j], slots[i]]
  }

  return list.map((p, i) => {
    const slot = slots[i % slots.length]
    const col = slot % cols
    const row = Math.floor(slot / cols)
    const hash = idHash(p.id)
    const jitterX = (((hash % 100) / 100 - 0.5) * cellW * 0.5) | 0
    const jitterY = ((((hash >> 7) % 100) / 100 - 0.5) * cellH * 0.46) | 0
    const rotation = ((hash >> 5) % 36) - 18
    return {
      x: padX + (col + 0.5) * cellW + jitterX - width / 2,
      y: topPad + (row + 0.5) * cellH + jitterY - height / 2,
      rotation,
    }
  })
}

let scatterZ = 40

function ScatterView({
  photos,
  seed,
  onOpen,
  onShuffle,
  onReset,
}: {
  photos: WallPhoto[]
  seed: number
  onOpen: (i: number) => void
  onShuffle: () => void
  onReset: () => void
}) {
  const [offsets, setOffsets] = useState<Record<string, { x: number; y: number }>>({})
  const [zMap, setZMap] = useState<Record<string, number>>({})
  const [ratios, setRatios] = useState<Record<string, number>>({})
  const [dragId, setDragId] = useState<string | null>(null)
  const [mounted, setMounted] = useState(false) // Portal 目标（document.body）仅在客户端存在
  const stageRef = useRef<HTMLDivElement | null>(null)
  const [stage, setStage] = useState({ w: 0, h: 0 })
  const dragState = useRef<{ pointerId: number; startX: number; startY: number; baseX: number; baseY: number; downTime: number; moved: boolean } | null>(null)
  const dragIdRef = useRef<string | null>(null)
  const latestRef = useRef<{ id: string; x: number; y: number } | null>(null)

  useEffect(() => {
    setMounted(true)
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

  const placements = useMemo(
    () => buildPlacements(photos, stage.w || window.innerWidth, stage.h || window.innerHeight, ),
    [photos, stage.w, stage.h],
  )
  const baseWidth = stage.w > 0 && stage.w < 640 ? 148 : 196

  // 展示尺寸：基础宽 + 高按图片自然比例（限 2/3 ~ 3/2），未加载前取 1:1
  const cardSize = (id: string) => {
    const w = baseWidth
    const raw = ratios[id] ?? 1
    const ratio = Math.min(1.5, Math.max(2 / 3, raw))
    return { w, h: Math.round(w / ratio) }
  }

  const onPointerDown = (id: string) => (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return
    scatterZ += 1
    setZMap((prev) => ({ ...prev, [id]: scatterZ }))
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

  const onPointerMove = (id: string) => (e: React.PointerEvent<HTMLDivElement>) => {
    const st = dragState.current
    if (!st || st.pointerId !== e.pointerId || dragIdRef.current !== id) return
    const dx = e.clientX - st.startX
    const dy = e.clientY - st.startY
    if (!st.moved && Math.hypot(dx, dy) > 6) st.moved = true
    if (!st.moved) return
    const next = { x: st.baseX + dx, y: st.baseY + dy }
    latestRef.current = { id, ...next }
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
    const latest = latestRef.current
    if (latest && latest.id === id) {
      const all = readOffsets()
      all[id] = { x: latest.x, y: latest.y }
      saveOffsets(all)
    }
  }

  // SSR / 首帧：document.body 上的 Portal 目标尚未就绪，先不渲染（下一帧 mounted 后挂载）
  if (!mounted) return null
  return createPortal(
    <>
      {/* Portal 到 body：散落全屏桌面脱离 .view-enter 动画容器（其持续 transform 会
          把 position:fixed 的 containing block 劫持到动画层，导致舞台被裁成 170px） */}
      <div ref={stageRef} className="pw-scatter-stage" role="region" aria-label="照片散落桌面">
        {photos.map((p, i) => {
          const pos = placements[i]
          if (!pos) return null
          const off = offsets[p.id] ?? { x: 0, y: 0 }
          const { w, h } = cardSize(p.id)
          return (
            <div
              key={`${p.id}-${seed}`}
              className={`photo-float ${dragId === p.id ? 'photo-float--drag' : ''}`}
              style={{
                left: `calc(50% + ${pos.x + off.x}px)`,
                top: `calc(50% + ${pos.y + off.y}px)`,
                width: w,
                height: h + 30, /* 拍立得下摆：配文条高度 */
                transform: `translate(-50%, -50%) rotate(${pos.rotation}deg)`,
                zIndex: zMap[p.id] ?? 20 + i,
                ['--photo-delay' as string]: `${Math.min(i * 100, 1000)}ms`,
              }}
              onPointerDown={onPointerDown(p.id)}
              onPointerMove={onPointerMove(p.id)}
              onPointerUp={onPointerUp(p.id, i)}
              onPointerCancel={onPointerUp(p.id, i)}
              title={p.desc || `${p.album} · 拖拽摆放，点击放大`}
            >
              <div className="photo-float-inner pw-polaroid">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={p.url}
                  alt={p.desc || p.album}
                  draggable={false}
                  loading="lazy"
                  onLoad={(e) => {
                    const img = e.currentTarget
                    if (img.naturalWidth > 0) {
                      const r = img.naturalWidth / img.naturalHeight
                      setRatios((prev) => (Math.abs((prev[p.id] ?? 0) - r) > 0.01 ? { ...prev, [p.id]: r } : prev))
                    }
                  }}
                />
                <p className="pw-polaroid-cap">{p.desc || fmtDay(p.date) || p.album}</p>
              </div>
            </div>
          )
        })}
      </div>
      {/* 底部悬浮控制条 */}
      <div className="pw-scatter-bar" role="toolbar" aria-label="散落控制">
        <button onClick={onShuffle} className="pw-scatter-key pw-scatter-key--primary">
          <Shuffle size={13} aria-hidden />
          重新散落
        </button>
        <span className="pw-scatter-sep" aria-hidden />
        <button onClick={onReset} className="pw-scatter-key">
          <RotateCcw size={12} aria-hidden />
          复位
        </button>
        <span className="pw-scatter-hint">拖动摆拍 · 点击查看大图</span>
      </div>
    </>,
    document.body,
  )
}

// ============ 主组件 ============

export default function PhotoView({ settings }: { settings: Record<string, string> }) {
  const albums = useMemo(() => parseAlbums(settings.photos_data), [settings.photos_data])
  const [viewMode, setViewMode] = useState<ViewMode>('timeline')
  const [albumTab, setAlbumTab] = useState('all')
  const [year, setYear] = useState('all')
  const [sortDesc, setSortDesc] = useState(true)
  const [zoomed, setZoomed] = useState<number | null>(null)
  const [scatterSeed, setScatterSeed] = useState(0)

  useEffect(() => {
    try {
      const saved = localStorage.getItem(VIEW_MODE_KEY) as ViewMode | null
      if (saved && VIEW_MODES.some((m) => m.key === saved)) setViewMode(saved)
    } catch {
      /* 忽略 */
    }
  }, [])

  const changeMode = (m: ViewMode) => {
    setViewMode(m)
    setZoomed(null)
    try {
      localStorage.setItem(VIEW_MODE_KEY, m)
    } catch {
      /* 忽略 */
    }
  }

  // 全部照片（跨夹聚合，附来源）
  const allPhotos = useMemo<WallPhoto[]>(
    () => albums.flatMap((a) => a.photos.map((p) => ({ ...p, album: a.name }))),
    [albums],
  )

  const years = useMemo(() => {
    const set = new Set<string>()
    allPhotos.forEach((p) => {
      const y = yearOf(p.date)
      if (y) set.add(y)
    })
    return Array.from(set).sort((a, b) => Number(b) - Number(a))
  }, [allPhotos])

  // 筛选 + 排序（有日期按日期排，无日期排最后保持后台顺序）
  const photos = useMemo<WallPhoto[]>(() => {
    let list = allPhotos
    if (albumTab !== 'all') {
      const album = albums.find((a) => a.id === albumTab)
      list = (album?.photos ?? []).map((p) => ({ ...p, album: album?.name ?? '' }))
    }
    if (year !== 'all') list = list.filter((p) => yearOf(p.date) === year)
    const sorted = [...list].sort((a, b) => {
      const ta = parseDate(a.date)?.getTime() ?? 0
      const tb = parseDate(b.date)?.getTime() ?? 0
      return sortDesc ? tb - ta : ta - tb
    })
    return sorted
  }, [allPhotos, albums, albumTab, year, sortDesc])

  const total = allPhotos.length
  const openAt = useCallback((i: number) => setZoomed(i), [])
  const shuffleScatter = () => {
    try {
      localStorage.removeItem(OFFSET_KEY)
    } catch {
      /* 忽略 */
    }
    setScatterSeed((s) => s + 1)
  }
  const resetScatter = () => {
    try {
      localStorage.removeItem(OFFSET_KEY)
    } catch {
      /* 忽略 */
    }
    setScatterSeed(0)
  }

  if (total === 0) {
    return (
      <div className="max-w-3xl mx-auto px-6 py-24 flex flex-col items-center gap-4 text-center">
        <span className="border border-foreground w-14 h-14 flex items-center justify-center">
          <Images size={22} aria-hidden />
        </span>
        <p className="font-bold">照片墙还没有照片</p>
        <p className="bw-label normal-case">请前往后台「照片墙」创建照片夹并上传照片</p>
      </div>
    )
  }

  const isScatter = viewMode === 'scatter'

  return (
    <>
      <div className={`pw-page ${isScatter ? 'pw-page--scatter' : ''}`}>
        {/* 工具栏：视图切换 + 照片夹筛选 + 年份 + 排序 */}
        <div className="pw-toolbar">
          <div className="pw-view-switch" role="tablist" aria-label="视图模式">
            {VIEW_MODES.map((m) => {
              const Icon = m.icon
              const active = viewMode === m.key
              return (
                <button
                  key={m.key}
                  role="tab"
                  aria-selected={active}
                  onClick={() => changeMode(m.key)}
                  className={`pw-view-btn ${active ? 'pw-view-btn--active' : ''}`}
                >
                  <Icon size={13} aria-hidden />
                  <span>{m.label}</span>
                </button>
              )
            })}
          </div>
          <div className="pw-filters">
            <button
              onClick={() => {
                setAlbumTab('all')
                setZoomed(null)
              }}
              aria-pressed={albumTab === 'all'}
              className={`pw-pill ${albumTab === 'all' ? 'pw-pill--active' : ''}`}
            >
              全部
            </button>
            {albums.map((a) => (
              <button
                key={a.id}
                onClick={() => {
                  setAlbumTab(a.id)
                  setZoomed(null)
                }}
                aria-pressed={albumTab === a.id}
                className={`pw-pill ${albumTab === a.id ? 'pw-pill--active' : ''}`}
              >
                {a.name}
                <span className="pw-pill-count">{a.photos.length}</span>
              </button>
            ))}
            {years.length > 1 && (
              <>
                <span className="pw-filter-sep" aria-hidden />
                <button
                  onClick={() => setYear('all')}
                  aria-pressed={year === 'all'}
                  className={`pw-pill ${year === 'all' ? 'pw-pill--active' : ''}`}
                >
                  {year === 'all' ? '全部年份' : '年份'}
                </button>
                {years.map((y) => (
                  <button
                    key={y}
                    onClick={() => setYear(y)}
                    aria-pressed={year === y}
                    className={`pw-pill ${year === y ? 'pw-pill--active' : ''}`}
                  >
                    {y}
                  </button>
                ))}
              </>
            )}
            <span className="pw-filter-sep" aria-hidden />
            <span className="pw-count">共 {photos.length} 张</span>
            <button
              onClick={() => setSortDesc((v) => !v)}
              className="pw-pill"
              title="切换排序"
              aria-label={sortDesc ? '最新优先，点击切换为最早优先' : '最早优先，点击切换为最新优先'}
            >
              {sortDesc ? <ArrowDownWideNarrow size={12} aria-hidden /> : <ArrowUpNarrowWide size={12} aria-hidden />}
              {sortDesc ? '最新优先' : '最早优先'}
            </button>
          </div>
        </div>

        {/* 结构化视图 */}
        {viewMode === 'timeline' && <TimelineView photos={photos} onOpen={openAt} />}
        {viewMode === 'masonry' && <MasonryView photos={photos} onOpen={openAt} />}
        {viewMode === 'justified' && <JustifiedView photos={photos} onOpen={openAt} />}
      </div>

      {/* 散落：全屏桌面（覆盖结构化区域） */}
      {isScatter && (
        <ScatterView
          photos={photos}
          seed={scatterSeed}
          onOpen={openAt}
          onShuffle={shuffleScatter}
          onReset={resetScatter}
        />
      )}

      {/* 沉浸式查看器 */}
      {zoomed !== null && photos[zoomed] && (
        <Lightbox
          photos={photos}
          index={zoomed}
          onClose={() => setZoomed(null)}
          onChange={setZoomed}
        />
      )}
    </>
  )
}
