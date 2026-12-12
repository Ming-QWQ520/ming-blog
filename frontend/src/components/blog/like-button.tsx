'use client'

/**
 * 文章点赞按钮（借鉴 yysuni.com 文章详情右栏爱心样式）：
 * - 圆形按钮 + 爱心图标，点赞后填充红色并迸发 6 颗小爱心粒子
 * - 计数徽标显示当前点赞数（来自 /api/articles/[id]/like）
 * - 每篇文章每浏览器仅可点赞一次（localStorage 记忆）
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { apiFetch } from '@/lib/api-client'
import { Heart } from 'lucide-react'

const LIKE_KEY = 'bw-liked'

function readLiked(): string[] {
  try {
    const raw = JSON.parse(localStorage.getItem(LIKE_KEY) || '[]')
    return Array.isArray(raw) ? raw.map(String) : []
  } catch {
    return []
  }
}

interface Particle {
  id: number
  dx: number
  dy: number
  delay: number
}

export default function LikeButton({ articleKey, initialCount = 0 }: { articleKey: string; initialCount?: number }) {
  const [count, setCount] = useState(initialCount)
  const [liked, setLiked] = useState(false)
  const [burst, setBurst] = useState(false)
  const [particles, setParticles] = useState<Particle[]>([])
  const popTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const burstTimer = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(() => {
    setLiked(readLiked().includes(articleKey))
  }, [articleKey])

  useEffect(
    () => () => {
      if (popTimer.current) clearTimeout(popTimer.current)
      if (burstTimer.current) clearTimeout(burstTimer.current)
    },
    [],
  )

  const handleLike = useCallback(async () => {
    if (liked) return
    setLiked(true)
    try {
      const stored = readLiked()
      localStorage.setItem(LIKE_KEY, JSON.stringify([...new Set([...stored, articleKey])]))
    } catch {
      /* 隐私模式下忽略 */
    }

    // 粒子迸发：6 颗小爱心，随机方向与时差
    setParticles(
      Array.from({ length: 6 }, (_, i) => {
        const ang = (Math.PI * 2 * i) / 6 + Math.random() * 0.7
        const dist = 20 + Math.random() * 16
        return {
          id: Date.now() + i,
          dx: Math.round(Math.cos(ang) * dist),
          dy: Math.round(Math.sin(ang) * dist) - 6,
          delay: Math.round(Math.random() * 60),
        }
      }),
    )
    setBurst(true)
    if (burstTimer.current) clearTimeout(burstTimer.current)
    burstTimer.current = setTimeout(() => {
      setBurst(false)
      setParticles([])
    }, 900)

    // 计数 +1：以服务端返回为准，失败时本地 +1 兜底
    setCount((c) => c + 1)
    try {
      const d = await apiFetch<{ likes: number }>(`/api/articles/${encodeURIComponent(articleKey)}/like`, { method: 'POST' })
      if (typeof d?.likes === 'number') setCount(d.likes)
    } catch {
      /* 离线时保留本地计数 */
    }
  }, [articleKey, liked])

  return (
    <div className="relative flex justify-center pt-2">
      <button
        onClick={handleLike}
        aria-label={liked ? '已点赞' : '喜欢这篇文章，点击点赞'}
        title={liked ? '已点赞，谢谢喜欢' : '点赞'}
        className={`like-btn relative w-12 h-12 rounded-full border flex items-center justify-center transition-transform duration-200 active:scale-90 ${
          liked ? 'border-[#f43f5e]/60 bg-[#f43f5e]/5' : 'border-foreground hover:-translate-y-0.5'
        }`}
      >
        {/* 粒子迸发层 */}
        {particles.map((p) => (
          <span
            key={p.id}
            aria-hidden
            className="like-particle pointer-events-none absolute inset-0 flex items-center justify-center"
            style={{ ['--dx' as string]: `${p.dx}px`, ['--dy' as string]: `${p.dy}px`, animationDelay: `${p.delay}ms` }}
          >
            <Heart size={11} className="fill-[#f43f5e] text-[#f43f5e]" />
          </span>
        ))}

        {/* 计数徽标 */}
        <span
          aria-hidden
          className={`absolute -top-1.5 -right-1 min-w-[18px] px-1 h-[18px] rounded-full border text-[10px] leading-[16px] text-center font-mono tabular-nums bg-background ${
            liked ? 'border-[#f43f5e]/60 text-[#f43f5e]' : 'border-foreground text-muted-foreground'
          }`}
        >
          {count > 99 ? '99+' : count}
        </span>

        <Heart
          size={20}
          aria-hidden
          className={`like-heart ${burst ? 'like-heart-pop' : ''} ${
            liked ? 'fill-[#f43f5e] text-[#f43f5e]' : 'text-muted-foreground'
          }`}
        />
      </button>
    </div>
  )
}
