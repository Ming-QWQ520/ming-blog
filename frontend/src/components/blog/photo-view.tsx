'use client'

/**
 * 照片墙（/photos）— 复刻 yysuni.com/pictures 的「随机分布浮动照片」布局：
 * - 照片按后台排序沿黄金角螺旋散布在舞台中心周围，每张随机微旋（±30°，由 id 哈希稳定生成）
 * - 自由拖拽：指针拖动任意摆放（仅本地生效，localStorage 记忆 offset）；后台排序为基准，
 *   后台调整照片/照片夹顺序即改变散布次序
 * - 照片介绍：后台可为每张照片填写一段介绍，前台给拍立得相框下沿手写一行（zoom 大图同步展示）
 * - 点击照片 → 放大查看（毛玻璃遮罩 + 拍立得大框），ESC / 点击遮罩关闭
 * - 照片夹（相册）Tab 切换：全部 + 各照片夹（名称由后台自定义，后台可增删改名/排序）
 * - 数据来自后台设置 photos_data：[{ id, name, photos: [{ id, url, desc }] }]
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Images, Locate, X } from 'lucide-react'

interface PhotoItem {
  id: string
  url: string
  /** 照片介绍：展示在拍立得相框下沿与大图查看卡 */
  desc?: string
}

// 展示层照片：附带所属照片夹名（“全部”Tab 跨夹聚合时标注来源）
interface WallPhoto extends PhotoItem {
  album: string
}

interface PhotoAlbum {
  id: string
  name: string
  photos: PhotoItem[]
}

// 本地拖拽偏移存储键：{ [照片id]: { x, y } }
const OFFSET_KEY = 'bw-photo-offsets'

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
              desc: String(row.desc ?? '').slice(0, 80),
            }
          })
          .filter((p: PhotoItem) => p.id && p.url),
      }))
      .filter((a) => a.id)
  } catch {
    return []
  }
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

// 由照片 id 生成稳定哈希（决定旋转角与抖动，重排/刷新不变）
function idHash(id: string): number {
  let h = 0
  for (let i = 0; i < id.length; i++) {
    h = (h << 5) - h + id.charCodeAt(i)
    h = h & h
  }
  return Math.abs(h)
}

interface Placement {
  x: number
  y: number
  rotation: number
}

/**
 * 后台排序 → 黄金角螺旋散布位置（第 i 张沿椭圆螺旋向外排布，排序变化即布局变化）。
 * 椭圆两轴分别适配舞台宽高（短舞台也能铺满）；旋转/抖动由 id 哈希稳定生成。
 */
function buildPlacements(list: WallPhoto[], width: number, height: number): Placement[] {
  const rx = Math.max(40, width / 2 - 145)
  const ry = Math.max(30, height / 2 - 125)
  const goldenAngle = Math.PI * (3 - Math.sqrt(5))
  const n = Math.max(1, list.length)
  return list.map((p, i) => {
    const t = (i + 0.5) / n
    const spread = 0.35 + 0.65 * Math.pow(t, 0.75) // 内圈留呼吸，外圈贴边
    const angle = i * goldenAngle
    const hash = idHash(p.id)
    const jitterX = (hash % 24) - 12
    const jitterY = ((hash >> 3) % 24) - 12
    const rotation = ((hash >> 6) % 60) - 30
    return { x: spread * rx * Math.cos(angle) + jitterX, y: spread * ry * Math.sin(angle) + jitterY, rotation }
  })
}

// 全局层叠计数：每次按下把照片提到最上层
let globalZ = 20

type DragState = {
  pointerId: number
  startX: number
  startY: number
  baseX: number
  baseY: number
  downTime: number
  moved: boolean
}

export default function PhotoView({ settings }: { settings: Record<string, string> }) {
  const albums = useMemo(() => parseAlbums(settings.photos_data), [settings.photos_data])
  const [tab, setTab] = useState<string>('all')
  const [offsets, setOffsets] = useState<Record<string, { x: number; y: number }>>({})
  const [zMap, setZMap] = useState<Record<string, number>>({})
  const [ratios, setRatios] = useState<Record<string, number>>({})
  const [zoomed, setZoomed] = useState<number | null>(null)
  const [dragId, setDragId] = useState<string | null>(null)
  const stageRef = useRef<HTMLDivElement | null>(null)
  const [stage, setStage] = useState({ w: 0, h: 0 })

  // 首次挂载读取本地拖拽偏移
  useEffect(() => {
    setOffsets(readOffsets())
  }, [])

  // 舞台尺寸测量（缩放窗口自适应重排）
  useEffect(() => {
    const el = stageRef.current
    if (!el) return
    const measure = () => setStage({ w: el.clientWidth, h: el.clientHeight })
    measure()
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  // 当前 Tab 的照片列表（后台排序为基准）
  const photos = useMemo<WallPhoto[]>(() => {
    if (tab === 'all') {
      return albums.flatMap((a) => a.photos.map((p) => ({ ...p, album: a.name })))
    }
    const album = albums.find((a) => a.id === tab)
    return (album?.photos ?? []).map((p) => ({ ...p, album: album?.name ?? '' }))
  }, [albums, tab])

  const placements = useMemo(
    () => buildPlacements(photos, stage.w || 1200, stage.h || 640),
    [photos, stage.w, stage.h],
  )

  // 小屏：照片基础宽度收窄（自适应排布密度）
  const baseWidth = stage.w > 0 && stage.w < 640 ? 150 : 200

  // 重置摆放：清除全部本地拖拽偏移（回到后台排序的螺旋散布）
  const resetPlacements = () => {
    try {
      localStorage.removeItem(OFFSET_KEY)
    } catch {
      /* 忽略 */
    }
    setOffsets({})
  }

  // 拖拽：指针事件（pointer capture），位移 < 6px 且按下 ≤ 250ms 判定为点击 → 放大
  const dragState = useRef<DragState | null>(null)
  const dragIdRef = useRef<string | null>(null)
  const latestOffsetRef = useRef<{ id: string; x: number; y: number } | null>(null)

  const clampOffset = useCallback(
    (x: number, y: number, idx: number): { x: number; y: number } => {
      if (!stage.w || !stage.h) return { x, y }
      const pos = placements[idx]
      const margin = 24
      const halfW = baseWidth / 2
      const halfH = baseWidth / 2 + 52 // 照片含介绍时相框更高，预留更多可拖范围
      const cx = (stage.w || 0) / 2 + (pos?.x ?? 0)
      const cy = (stage.h || 0) / 2 + (pos?.y ?? 0)
      const minX = -(cx - halfW - margin)
      const maxX = stage.w - cx - halfW + margin
      const minY = -(cy - halfH - margin)
      const maxY = stage.h - cy - halfH + margin
      return {
        x: Math.min(maxX, Math.max(minX, x)),
        y: Math.min(maxY, Math.max(minY, y)),
      }
    },
    [stage.w, stage.h, placements, baseWidth],
  )

  const onPointerDown = (id: string) => (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return
    const cur = e.currentTarget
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
      cur.setPointerCapture(e.pointerId)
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
      setZoomed(idx)
      return
    }
    // 拖拽结束：持久化最新偏移（ref 保证拿到最后一次 move 的值）
    const latest = latestOffsetRef.current
    if (latest && latest.id === id) saveOffset(id, { x: latest.x, y: latest.y })
  }

  // 放大查看：ESC 关闭
  useEffect(() => {
    if (zoomed === null) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setZoomed(null)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [zoomed === null]) // eslint-disable-line react-hooks/exhaustive-deps

  const total = albums.reduce((n, a) => n + a.photos.length, 0)

  return (
    <div className="max-w-6xl mx-auto px-6 py-12">
      {/* 页头 */}
      <div className="flex flex-wrap items-baseline gap-x-5 gap-y-2 mb-2">
        <h1 className="text-3xl md:text-4xl font-black tracking-tight">照片墙</h1>
        <p className="bw-label">
          PHOTO WALL · {total} PHOTOS · {albums.length} ALBUMS
        </p>
      </div>
      <p className="bw-label normal-case mb-6">
        照片按后台排序散布成环，可自由拖拽摆放（仅本地生效）；点击查看大图
      </p>

      {/* 照片夹 Tab + 重置摆放 */}
      <div className="flex flex-wrap items-center gap-2 mb-6">
        <button
          onClick={() => {
            setTab('all')
            setZoomed(null)
          }}
          aria-pressed={tab === 'all'}
          className={`bw-invert border border-foreground px-4 py-1.5 text-xs font-mono tracking-wider flex items-center gap-1.5 ${
            tab === 'all' ? 'bg-foreground text-background' : ''
          }`}
        >
          <Images size={13} aria-hidden />
          全部
        </button>
        {albums.map((a) => (
          <button
            key={a.id}
            onClick={() => {
              setTab(a.id)
              setZoomed(null)
            }}
            aria-pressed={tab === a.id}
            className={`bw-invert border border-foreground px-4 py-1.5 text-xs font-mono tracking-wider ${
              tab === a.id ? 'bg-foreground text-background' : ''
            }`}
          >
            {a.name}
            <span className="opacity-60 ml-1.5">{a.photos.length}</span>
          </button>
        ))}
        <button
          onClick={resetPlacements}
          className="bw-invert border border-foreground px-3 py-1.5 text-xs font-mono flex items-center gap-1.5 ml-auto"
          title="清除本地拖拽摆放，恢复后台排序的散布位置"
        >
          <Locate size={12} aria-hidden />
          重置摆放
        </button>
      </div>

      {/* 浮动照片舞台：黄金角螺旋散布 + 自由拖拽（复刻 yysuni random-layout） */}
      <div
        ref={stageRef}
        className="photo-stage border border-foreground bg-muted/40 h-[calc(100vh-330px)] min-h-[480px]"
        role="region"
        aria-label="照片墙舞台"
      >
        {photos.length === 0 ? (
          <div className="h-full flex flex-col items-center justify-center gap-4 text-center px-6">
            <span className="border border-foreground w-14 h-14 flex items-center justify-center">
              <Images size={22} aria-hidden />
            </span>
            <p className="font-bold">照片墙还没有照片</p>
            <p className="bw-label normal-case">请前往后台「照片墙」创建照片夹并上传照片</p>
          </div>
        ) : (
          stage.w > 0 &&
          photos.map((p, i) => {
            const pos = placements[i]
            const off = offsets[p.id] ?? { x: 0, y: 0 }
            // 展示尺寸：基础宽 200（小屏 150），高度按图片自然比例（限 2/3 ~ 3/2），未加载前取 1:1
            const w = baseWidth
            const rawRatio = ratios[p.id] ?? 1
            const ratio = Math.min(1.5, Math.max(2 / 3, rawRatio))
            // 有介绍时相框下沿多出一条手写行，总高相应加高
            const captionH = p.desc ? 34 : 0
            const h = Math.round(w / ratio) + captionH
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
                  // 逐张错峰入场（上限 1.2s，避免长列表久等）
                  ['--photo-delay' as string]: `${Math.min(i * 120, 1200)}ms`,
                }}
                onPointerDown={onPointerDown(p.id)}
                onPointerMove={onPointerMove(p.id, i)}
                onPointerUp={onPointerUp(p.id, i)}
                onPointerCancel={onPointerUp(p.id, i)}
                title={`${p.album} · 拖拽摆放，点击放大`}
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
                        setRatios((prev) => (Math.abs((prev[p.id] ?? 0) - r) > 0.01 ? { ...prev, [p.id]: r } : prev))
                      }
                    }}
                  />
                  {/* 照片介绍：拍立得相框下沿手写一行（后台可编辑） */}
                  {p.desc && <span className="photo-caption">{p.desc}</span>}
                </div>
              </div>
            )
          })
        )}
      </div>

      {/* 放大查看：毛玻璃遮罩 + 拍立得大框 */}
      {zoomed !== null && photos[zoomed] && (
        <div
          className="photo-zoom-backdrop"
          onClick={() => setZoomed(null)}
          role="dialog"
          aria-label="照片查看"
        >
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={photos[zoomed].url}
            alt={photos[zoomed].album}
            className="photo-zoom-img"
            draggable={false}
            onClick={(e) => e.stopPropagation()}
          />
          {/* 信息便签：照片夹来源 + 照片介绍 + 序号（随大图浮现） */}
          <div className="photo-note-card" onClick={(e) => e.stopPropagation()}>
            <p className="bw-label mb-1.5">{photos[zoomed].album}</p>
            {photos[zoomed].desc && <p className="photo-zoom-desc">{photos[zoomed].desc}</p>}
            <p className="font-mono text-xs opacity-60 mt-1.5">
              {String(zoomed + 1).padStart(2, '0')} / {String(photos.length).padStart(2, '0')}
            </p>
          </div>
          <button
            onClick={() => setZoomed(null)}
            className="bw-invert fixed top-5 right-5 z-[10002] w-10 h-10 border border-foreground bg-background flex items-center justify-center"
            aria-label="关闭大图"
            title="关闭（ESC）"
          >
            <X size={16} aria-hidden />
          </button>
        </div>
      )}
    </div>
  )
}
