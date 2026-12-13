'use client'

/**
 * 文章图片灯箱（全局事件委托版）：
 * - 挂载后在 document 上拦截 `.bw-prose img`（文章正文）与 `.lightbox-target img` 的点击
 * - 全屏黑白灯箱：淡入 + 图片从 0.92 缩放浮入；点击任意处 / Esc 关闭；← → 切换同组图片
 * - 纯展示组件：不请求数据、不改 DOM 结构（只读 img 的 src / alt）
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { ChevronLeft, ChevronRight, X } from 'lucide-react'

/** 从触发点收集同组可浏览图片列表（组 = 同一个容器内的全部 img） */
function collectGroup(target: HTMLImageElement): { list: string[]; idx: number } {
  const container = target.closest('.bw-prose, .lightbox-target') || document
  const imgs = Array.from(container.querySelectorAll('img')) as HTMLImageElement[]
  const srcs = imgs.map((i) => i.currentSrc || i.src).filter(Boolean)
  const cur = target.currentSrc || target.src
  const idx = srcs.indexOf(cur)
  // 去重（保持顺序）
  const seen = new Set<string>()
  const list = srcs.filter((s) => (seen.has(s) ? false : (seen.add(s), true)))
  return { list, idx: list.indexOf(cur) >= 0 ? list.indexOf(cur) : Math.max(0, idx) }
}

export default function Lightbox() {
  const [group, setGroup] = useState<string[]>([])
  const [idx, setIdx] = useState(0)
  const [shown, setShown] = useState(false) // 关闭动画状态
  const closeTimer = useRef<ReturnType<typeof setTimeout> | null>(null)

  const openAt = (target: HTMLImageElement) => {
    const { list, idx: i } = collectGroup(target)
    if (list.length === 0) return
    if (closeTimer.current) {
      clearTimeout(closeTimer.current)
      closeTimer.current = null
    }
    setGroup(list)
    setIdx(i)
    setShown(true)
  }

  const close = useCallback(() => {
    setShown(false)
    if (closeTimer.current) clearTimeout(closeTimer.current)
    closeTimer.current = setTimeout(() => setGroup([]), 200)
  }, [])

  // 事件委托：拦截正文图片点击（原生 img 无 onClick，委托一次覆盖所有 Markdown 渲染）
  useEffect(() => {
    const onClick = (e: MouseEvent) => {
      const el = e.target as HTMLElement
      if (el && el.tagName === 'IMG') {
        const img = el as HTMLImageElement
        if (img.closest('.bw-prose, .lightbox-target') && !img.closest('button, a')) {
          e.preventDefault()
          openAt(img)
        }
      }
    }
    document.addEventListener('click', onClick, true)
    return () => document.removeEventListener('click', onClick, true)
  }, [])

  // Esc 关闭 / 左右切换
  useEffect(() => {
    if (group.length === 0) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close()
      else if (e.key === 'ArrowLeft') setIdx((i) => (i - 1 + group.length) % group.length)
      else if (e.key === 'ArrowRight') setIdx((i) => (i + 1) % group.length)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [group.length, close])

  useEffect(() => () => {
    if (closeTimer.current) clearTimeout(closeTimer.current)
  }, [])

  if (group.length === 0) return null

  return (
    <div
      className={`lightbox-overlay ${shown ? 'lightbox-overlay--shown' : ''}`}
      role="dialog"
      aria-label="图片预览"
      onClick={close}
    >
      {/* 计数角标 + 关闭 / 翻页键（阻止冒泡，避免点击按键直接关闭） */}
      <div className="lightbox-bar" onClick={(e) => e.stopPropagation()}>
        <span className="font-mono text-[11px] tracking-[0.2em] opacity-70">
          {idx + 1} / {group.length}
        </span>
        <button onClick={close} aria-label="关闭预览" title="关闭 (Esc)" className="lightbox-key">
          <X size={14} aria-hidden />
        </button>
      </div>
      {group.length > 1 && (
        <>
          <button
            onClick={(e) => {
              e.stopPropagation()
              setIdx((i) => (i - 1 + group.length) % group.length)
            }}
            aria-label="上一张"
            className="lightbox-key lightbox-nav lightbox-nav--left"
          >
            <ChevronLeft size={18} aria-hidden />
          </button>
          <button
            onClick={(e) => {
              e.stopPropagation()
              setIdx((i) => (i + 1) % group.length)
            }}
            aria-label="下一张"
            className="lightbox-key lightbox-nav lightbox-nav--right"
          >
            <ChevronRight size={18} aria-hidden />
          </button>
        </>
      )}
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        key={group[idx]}
        src={group[idx]}
        alt=""
        className={`lightbox-img ${shown ? 'lightbox-img--shown' : ''}`}
        onClick={(e) => e.stopPropagation()}
        draggable={false}
      />
    </div>
  )
}
