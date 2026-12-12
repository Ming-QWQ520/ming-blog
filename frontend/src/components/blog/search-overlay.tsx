'use client'

/**
 * 站内搜索浮层：Esc 关闭，实时检索标题/摘要/正文/标签
 */
import { useEffect, useRef, useState } from 'react'
import { apiFetch } from '@/lib/api-client'
import type { ArticleList } from '@/types'
import { X } from 'lucide-react'

interface ArticleBrief {
  id: string
  slug: string | null
  title: string
  summary: string
  category: string
  tags: string
  createdAt: string
}

interface Props {
  open: boolean
  onClose: () => void
  onOpenArticle: (id: string) => void
  placeholder?: string
  hotWords?: string[]
}

export default function SearchOverlay({ open, onClose, onOpenArticle, placeholder, hotWords = [] }: Props) {
  const [keyword, setKeyword] = useState('')
  const [results, setResults] = useState<ArticleBrief[]>([])
  const [loading, setLoading] = useState(false)
  const inputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (open) {
      setKeyword('')
      setResults([])
      setTimeout(() => inputRef.current?.focus(), 50)
    }
  }, [open])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    if (open) document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [open, onClose])

  useEffect(() => {
    const kw = keyword.trim()
    if (!kw) {
      setResults([])
      return
    }
    setLoading(true)
    const t = setTimeout(async () => {
      try {
        const d = await apiFetch<ArticleList>(`/api/articles?keyword=${encodeURIComponent(kw)}&size=10`)
        setResults(d.list)
      } catch {
        setResults([])
      } finally {
        setLoading(false)
      }
    }, 250)
    return () => clearTimeout(t)
  }, [keyword])

  if (!open) return null

  return (
    <div className="fixed inset-0 z-[50000] bg-background/98 overflow-y-auto" role="dialog" aria-label="站内搜索">
      <div className="max-w-3xl mx-auto px-6 py-16">
        <div className="flex items-center justify-between mb-8">
          <p className="bw-label">SEARCH · 站内搜索</p>
          <button
            onClick={onClose}
            className="bw-invert border border-foreground w-9 h-9 flex items-center justify-center"
            aria-label="关闭搜索"
          >
            <X size={15} strokeWidth={2} aria-hidden />
          </button>
        </div>
        <input
          ref={inputRef}
          value={keyword}
          onChange={(e) => setKeyword(e.target.value)}
          placeholder={placeholder || '输入关键词，搜索文章…'}
          className="w-full bg-transparent border-b-2 border-foreground text-3xl md:text-4xl font-bold py-4 outline-none placeholder:text-muted-foreground/50"
        />
        <div className="mt-10">
          {loading && <p className="bw-label">搜索中…</p>}
          {!loading && keyword.trim() && results.length === 0 && (
            <p className="text-muted-foreground font-mono text-sm">没有找到相关文章。</p>
          )}
          {!keyword.trim() && hotWords.length > 0 && (
            <div className="flex flex-wrap items-center gap-2 mb-6">
              <span className="bw-label mr-1">热词 · HOT</span>
              {hotWords.map((w) => (
                <button
                  key={w}
                  onClick={() => setKeyword(w)}
                  className="bw-invert border border-foreground px-3 py-1.5 text-xs font-mono"
                >
                  {w}
                </button>
              ))}
            </div>
          )}
          {results.map((a) => (
            <button
              key={a.id}
              onClick={() => {
                onClose()
                onOpenArticle(a.slug || a.id)
              }}
              className="bw-invert w-full text-left border border-foreground px-5 py-4 mb-3 block"
            >
              <div className="flex items-baseline justify-between gap-4">
                <span className="font-bold text-lg">{a.title}</span>
                <span className="bw-label shrink-0">{a.category}</span>
              </div>
              {a.summary && <p className="text-sm text-muted-foreground mt-1.5 line-clamp-1">{a.summary}</p>}
            </button>
          ))}
          {!keyword.trim() && (
            <p className="text-muted-foreground font-mono text-sm">
              支持搜索标题、摘要、正文与标签。快捷键 Esc 关闭。
            </p>
          )}
        </div>
      </div>
    </div>
  )
}
