'use client'

/**
 * 顶部大屏（Hero）：多图轮播 + 深色蒙版 + 大标题 + 可选打字机副标题
 * - 图片列表由后台设置驱动，支持自动滚动（可关、停留时长可调）
 * - 悬停暂停轮播；右上角指示点可手动切换
 * - 列表为空时展示纯色墨面（后台可删除全部图片）
 * - 角标：自定义文案，或三档预设（当前日期 / 当前时间 / 日期+时间，实时走秒）
 * - coverNav：大图上浮覆盖顶部导航栏 —— 向上平移一个导航高度，导航以液态玻璃浮在大图上
 * - 下滑视差动画：图片层下沉变焦（视差）+ 文案层上浮淡出，rAF 直写 transform 零重渲染
 *   prefers-reduced-motion 时自动禁用
 */
import { useEffect, useRef, useState } from 'react'
import { ArrowDown } from 'lucide-react'

export type HeroLabelMode = 'custom' | 'date' | 'time' | 'datetime'

const WEEKDAYS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六']
const pad2 = (n: number) => String(n).padStart(2, '0')

function fmtBadgeDate(d: Date) {
  return `${d.getFullYear()}.${pad2(d.getMonth() + 1)}.${pad2(d.getDate())} ${WEEKDAYS[d.getDay()]}`
}

function fmtBadgeTime(d: Date) {
  return `${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`
}

interface Props {
  title: string
  desc: string
  label: string
  labelMode?: HeroLabelMode
  images: string[]
  autoplay: boolean
  intervalSec: number
  heightVh: number
  overlayPct: number
  typewriter: boolean
  cta: string // 滚动按钮文字
  /** 大图上浮覆盖顶部导航栏（默认开）：导航栏浮在大图上呈液态玻璃 */
  coverNav?: boolean
  onScrollDown: () => void
}

export default function Hero({
  title,
  desc,
  label,
  labelMode = 'custom',
  images,
  autoplay,
  intervalSec,
  heightVh,
  overlayPct,
  typewriter,
  cta,
  coverNav = false,
  onScrollDown,
}: Props) {
  const [typed, setTyped] = useState('')
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  // 视差动画层引用：图片层（下沉变焦）与文案层（上浮淡出），rAF 直写样式
  const imgLayerRef = useRef<HTMLDivElement>(null)
  const copyLayerRef = useRef<HTMLDivElement>(null)

  // 角标预设：日期 / 时间档位需要一秒一跳的实时时钟（挂载后起跳，避免 SSR 不一致）
  const [now, setNow] = useState<Date | null>(null)
  const liveClock = labelMode === 'date' || labelMode === 'time' || labelMode === 'datetime'
  useEffect(() => {
    if (!liveClock) return
    const kick = setTimeout(() => setNow(new Date()), 0)
    const t = setInterval(() => setNow(new Date()), 1000)
    return () => {
      clearTimeout(kick)
      clearInterval(t)
    }
  }, [liveClock])

  // 角标最终展示内容：预设随钟走，自定义用后台文案；均留空则不渲染
  let badge = ''
  if (labelMode === 'date') badge = now ? fmtBadgeDate(now) : ''
  else if (labelMode === 'time') badge = now ? fmtBadgeTime(now) : ''
  else if (labelMode === 'datetime') badge = now ? `${fmtBadgeDate(now)} · ${fmtBadgeTime(now)}` : ''
  else badge = (label || '').trim()

  // 轮播状态
  const [idx, setIdx] = useState(0)
  const [paused, setPaused] = useState(false)
  const list = images.filter(Boolean)
  const imagesKey = list.join('\n')

  // 图片列表变化时回到第一张（渲染期调整状态，官方推荐模式）
  const [prevImagesKey, setPrevImagesKey] = useState(imagesKey)
  if (prevImagesKey !== imagesKey) {
    setPrevImagesKey(imagesKey)
    setIdx(0)
  }

  // 自动滚动：interval 秒切换下一张；悬停暂停
  useEffect(() => {
    if (!autoplay || list.length < 2 || paused) return
    const ms = Math.min(30, Math.max(2, intervalSec || 6)) * 1000
    const t = setInterval(() => setIdx((i) => (i + 1) % list.length), ms)
    return () => clearInterval(t)
  }, [autoplay, intervalSec, paused, imagesKey, list.length])

  // 打字机效果：循环播放副标题（可在后台关闭）
  useEffect(() => {
    if (!desc || !typewriter) return
    let i = 0
    let dir: 1 | -1 = 1
    const tick = () => {
      i += dir
      setTyped(desc.slice(0, i))
      if (dir === 1 && i >= desc.length) {
        dir = -1
        timer.current = setTimeout(tick, 2400)
        return
      }
      if (dir === -1 && i <= 0) {
        dir = 1
        timer.current = setTimeout(tick, 600)
        return
      }
      timer.current = setTimeout(tick, dir === 1 ? 110 : 40)
    }
    timer.current = setTimeout(tick, 400)
    return () => {
      if (timer.current) clearTimeout(timer.current)
    }
  }, [desc, typewriter])

  const vh = Math.min(95, Math.max(40, heightVh || 68))
  const overlay = Math.min(85, Math.max(0, overlayPct ?? 42)) / 100

  // ============ 下滑视差动画：大图随滚动下沉变焦、文案上浮淡出 ============
  // 只在英雄屏滚出视口范围内计算；直接写 transform/opacity 避免 React 重渲染抖动
  useEffect(() => {
    const section = imgLayerRef.current?.parentElement
    if (!section || !imgLayerRef.current || !copyLayerRef.current) return
    if (typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches) {
      return
    }
    let raf = 0
    const apply = () => {
      raf = 0
      const y = window.scrollY
      const h = section.offsetHeight || window.innerHeight
      if (y >= h * 1.3 || y < 0) return
      const p = Math.min(1, Math.max(0, y / h))
      // 图片层：下沉 38% 视差 + 轻微变焦（变焦补齐下沉后顶部露出的空隙）
      imgLayerRef.current!.style.transform = `translate3d(0, ${(y * 0.38).toFixed(1)}px, 0) scale(${(1 + p * 0.12).toFixed(3)})`
      // 文案层：向上浮离并随进度淡出（前 30% 进度内退场）
      copyLayerRef.current!.style.transform = `translate3d(0, ${(y * -0.22).toFixed(1)}px, 0)`
      copyLayerRef.current!.style.opacity = String(Math.max(0, 1 - p / 0.3).toFixed(3))
    }
    const onScroll = () => {
      if (!raf) raf = requestAnimationFrame(apply)
    }
    apply()
    window.addEventListener('scroll', onScroll, { passive: true })
    window.addEventListener('resize', onScroll)
    return () => {
      window.removeEventListener('scroll', onScroll)
      window.removeEventListener('resize', onScroll)
      if (raf) cancelAnimationFrame(raf)
      if (imgLayerRef.current) imgLayerRef.current.style.transform = ''
      if (copyLayerRef.current) {
        copyLayerRef.current.style.transform = ''
        copyLayerRef.current.style.opacity = ''
      }
    }
  }, [])

  return (
    <section
      className={`relative w-full overflow-hidden border-b border-foreground ${coverNav ? '-mt-16' : ''}`}
      style={{
        // 覆盖模式：高度补回被导航栏占住的部分，下缘与不覆盖时对齐，上缘延伸到页面顶部
        height: coverNav ? `calc(${vh}vh + 64px)` : `${vh}vh`,
        minHeight: 380,
        maxHeight: coverNav ? 824 : 760,
      }}
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
    >
      {/* 轮播图层（视差动画层）：全部可删，删空后为纯色墨面 */}
      {list.length === 0 ? (
        <div className="absolute inset-0 bg-black" aria-hidden />
      ) : (
        <div ref={imgLayerRef} className="hero-img-layer absolute inset-0 will-change-transform">
          {list.map((src, i) => (
            <img
              key={`${i}-${src}`}
              src={src}
              alt={i === idx ? '站点大屏背景图' : ''}
              aria-hidden={i !== idx}
              fetchPriority={i === 0 ? 'high' : undefined}
              className={`hero-img absolute inset-0 w-full h-full object-cover transition-opacity duration-700 ${
                i === idx ? 'opacity-100' : 'opacity-0'
              }`}
            />
          ))}
        </div>
      )}
      {/* 深色蒙版保证文字对比（浓度后台可调） */}
      <div
        className="absolute inset-0"
        style={{ background: `rgba(0, 0, 0, ${overlay})` }}
        aria-hidden
      />
      {/* 文案层（视差动画层：上浮淡出） */}
      <div ref={copyLayerRef} className="hero-copy-layer relative z-10 h-full flex flex-col justify-end items-start text-white pb-14 md:pb-20 will-change-transform">
        <div className="w-full max-w-6xl mx-auto px-6">
          {badge && (
            <p className="bw-label !text-white/60 mb-4 tabular-nums">{badge}</p>
          )}
          <h1 className="text-5xl md:text-7xl font-black tracking-tight leading-none">{title}</h1>
          {desc && (
            <p className="mt-5 text-base md:text-lg text-white/85 font-mono h-7">
              <span className={typewriter ? 'hero-caret' : ''}>{typewriter ? typed : desc}</span>
            </p>
          )}
          {cta.trim() && (
            <button
              onClick={onScrollDown}
              className="bw-invert bw-invert--on-dark mt-8 border border-white px-6 py-2.5 text-sm font-mono tracking-widest uppercase text-white flex items-center gap-2"
            >
              {cta.trim()}
              <ArrowDown size={15} aria-hidden />
            </button>
          )}
        </div>
      </div>

      {/* 轮播指示点（多图时显示；覆盖导航时下移到导航下方，避免与导航重叠） */}
      {list.length > 1 && (
        <div className={`absolute z-20 right-6 flex items-center gap-2.5 ${coverNav ? 'top-[76px]' : 'top-5'}`}>
          <span className="font-mono text-[11px] text-white/70 tabular-nums tracking-widest">
            {String(idx + 1).padStart(2, '0')} / {String(list.length).padStart(2, '0')}
          </span>
          <div className="flex items-center gap-1.5">
            {list.map((_, i) => (
              <button
                key={i}
                onClick={() => setIdx(i)}
                aria-label={`切换到第 ${i + 1} 张大图`}
                className={`w-2.5 h-2.5 border border-white transition-colors ${
                  i === idx ? 'bg-white' : 'bg-transparent hover:bg-white/50'
                }`}
              />
            ))}
          </div>
        </div>
      )}
    </section>
  )
}
