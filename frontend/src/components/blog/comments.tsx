'use client'

/**
 * 文章评论区（后台可关）
 * 身份两态：
 * - GitHub 登录（/api/auth/github OAuth）：名称与头像来自 GitHub，直接发表
 * - 游客：名称(必填) + 邮箱(必填，不公开) + 网址(选填)，黑白字母块默认头像
 * 防重名在服务端完成；站长 GitHub 名评论带 AUTHOR 徽标，GitHub 用户带 GITHUB 徽标
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { apiFetch, ApiError } from '@/lib/api-client'
import type { Comment as BlogComment, GithubIdentity } from '@/types'
import { ArrowUpRight, CircleAlert, Check, Loader2, MessageSquare } from 'lucide-react'
import { BrandIcon } from '@/components/blog/social-icon'

interface CommentItem {
  id: string
  author: string
  website: string
  avatar: string
  githubLogin: string
  content: string
  createdAt: string
}

interface GhUser {
  login: string
  name: string
  avatar: string
}

interface Props {
  articleId: string
  authorGithub?: string
}

const inputCls =
  'w-full bg-transparent border border-input px-3 py-2.5 text-sm outline-none focus:border-foreground transition-colors placeholder:text-muted-foreground/50'

function fmtTime(iso: string): string {
  const d = new Date(iso)
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`
}

// 游客默认头像：首字符黑白反转字母块（无外部依赖、纯黑白）
function GuestAvatar({ name }: { name: string }) {
  const ch = (name || '?').trim().charAt(0).toUpperCase() || '?'
  return (
    <span
      aria-hidden
      className="shrink-0 w-9 h-9 border border-foreground bg-foreground text-background flex items-center justify-center text-sm font-black select-none"
    >
      {ch}
    </span>
  )
}

// OAuth 失败原因 → 前台提示文案（gh_error 由回调带回）
const GH_ERROR_TEXT: Record<string, string> = {
  not_configured: 'GitHub 登录尚未配置（站长需在后台填写 OAuth 应用信息）',
  denied: '已取消 GitHub 授权',
  state_mismatch: '登录会话已过期，请重新点击登录',
  no_code: 'GitHub 未返回授权码，请重试',
  github_failed: 'GitHub 授权失败：请核对后台回调地址与 Client ID / Secret 是否完全一致',
}

export default function Comments({ articleId, authorGithub = '' }: Props) {
  const [list, setList] = useState<CommentItem[]>([])
  const [loading, setLoading] = useState(true)
  const [ghUser, setGhUser] = useState<GithubIdentity | null>(null)
  const [ghConfiguredHint, setGhConfiguredHint] = useState(false)
  const [form, setForm] = useState({ author: '', email: '', website: '' })
  const [content, setContent] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const remembered = useRef(false)
  // SSR 无 window：登录跳转路径挂载后填充
  const [path, setPath] = useState('/')
  useEffect(() => setPath(window.location.pathname), [])

  // 拉取评论列表
  const load = useCallback(async () => {
    try {
      setList(await apiFetch<BlogComment[]>(`/api/comments?articleId=${encodeURIComponent(articleId)}`))
    } catch {
      /* 网络异常保持空列表 */
    } finally {
      setLoading(false)
    }
  }, [articleId])

  useEffect(() => {
    load()
    // 检测 GitHub 登录态（HttpOnly 会话 Cookie 由 Go 后端签发）
    apiFetch<GithubIdentity | null>('/api/auth/github/me')
      .then((d) => setGhUser(d || null))
      .catch(() => {})
    // OAuth 失败提示（回调带回 gh_error 参数，回到登录前页面）
    const err = new URLSearchParams(window.location.search).get('gh_error')
    if (err) {
      if (err === 'not_configured') setGhConfiguredHint(true)
      setMsg({ ok: false, text: GH_ERROR_TEXT[err] || 'GitHub 登录失败，请重试' })
    }
  }, [load])

  // 游客邮箱记忆：曾用邮箱自动带出（名称同理，降低防重名误伤）
  useEffect(() => {
    if (remembered.current || list.length === 0) return
    remembered.current = true
    try {
      const a = localStorage.getItem('bw-c-author') || ''
      const e = localStorage.getItem('bw-c-email') || ''
      const w = localStorage.getItem('bw-c-website') || ''
      if (a || e || w) setForm((f) => ({ ...f, author: f.author || a, email: f.email || e, website: f.website || w }))
    } catch {
      /* 存储异常忽略 */
    }
  }, [list])

  const logoutGh = async () => {
    await apiFetch('/api/auth/github/logout', { method: 'POST' }).catch(() => {})
    setGhUser(null)
  }

  const submit = async () => {
    if (submitting) return
    if (!content.trim()) {
      setMsg({ ok: false, text: '请填写评论内容' })
      return
    }
    if (!ghUser && (!form.author.trim() || !form.email.trim())) {
      setMsg({ ok: false, text: '游客评论需填写名称与邮箱' })
      return
    }
    setSubmitting(true)
    setMsg(null)
    try {
      await apiFetch('/api/comments', {
        method: 'POST',
        body: {
          articleId,
          content,
          ...(ghUser ? {} : form),
        },
      })
      setContent('')
      setMsg({ ok: true, text: '评论已发表' })
      if (!ghUser) {
        try {
          localStorage.setItem('bw-c-author', form.author.trim())
          localStorage.setItem('bw-c-email', form.email.trim())
          localStorage.setItem('bw-c-website', form.website.trim())
        } catch {
          /* 存储异常忽略 */
        }
      }
      await load()
    } catch (err) {
      setMsg({ ok: false, text: err instanceof ApiError ? err.message : '网络异常，请稍后重试' })
    } finally {
      setSubmitting(false)
    }
  }

  const ownerLower = authorGithub.trim().toLowerCase()

  return (
    <section className="mt-16 pt-10 border-t border-foreground" aria-label="评论">
      <h2 className="flex items-center gap-3 text-xl font-black tracking-tight">
        <MessageSquare size={17} aria-hidden />
        评论 <span className="bw-label">{list.length} COMMENTS</span>
      </h2>

      {/* 评论列表 */}
      {loading ? (
        <p className="bw-label mt-8 flex items-center gap-2">
          <Loader2 size={13} className="animate-spin" aria-hidden /> 加载中…
        </p>
      ) : list.length === 0 ? (
        <p className="mt-8 font-mono text-sm text-muted-foreground border border-dashed border-input px-4 py-6 text-center">
          还没有评论，坐个沙发？
        </p>
      ) : (
        <ul className="mt-8 space-y-6">
          {list.map((c) => {
            const isGh = Boolean(c.githubLogin)
            const isOwner = isGh && ownerLower && c.githubLogin.toLowerCase() === ownerLower
            return (
              <li key={c.id} className="flex gap-4">
                {c.avatar ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={c.avatar}
                    alt={`${c.author} 头像`}
                    className="shrink-0 w-9 h-9 border border-foreground object-cover"
                    style={{ filter: 'grayscale(1) contrast(1.05)' }}
                  />
                ) : (
                  <GuestAvatar name={c.author} />
                )}
                <div className="min-w-0 flex-1 border-b border-input pb-5">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-bold">{c.author}</span>
                    {isGh && (
                      <span className="flex items-center gap-1 border border-foreground px-1.5 py-0.5 font-mono text-[10px] tracking-wider">
                        <BrandIcon src="/icons/github.svg" size={10} /> GITHUB
                      </span>
                    )}
                    {isOwner && (
                      <span className="bg-foreground text-background px-1.5 py-0.5 font-mono text-[10px] tracking-wider">
                        AUTHOR
                      </span>
                    )}
                    <span className="font-mono text-[11px] text-muted-foreground tabular-nums ml-auto">
                      {fmtTime(c.createdAt)}
                    </span>
                  </div>
                  <p className="mt-2 text-sm leading-relaxed whitespace-pre-wrap break-words">{c.content}</p>
                  {c.website && (
                    <a
                      href={c.website}
                      target="_blank"
                      rel="noreferrer nofollow"
                      className="mt-2 inline-flex items-center gap-1 font-mono text-xs text-muted-foreground hover:text-foreground transition-colors"
                    >
                      <ArrowUpRight size={11} aria-hidden />
                      {c.website.replace(/^https?:\/\//, '').replace(/\/$/, '')}
                    </a>
                  )}
                </div>
              </li>
            )
          })}
        </ul>
      )}

      {/* 发表区 */}
      <div className="mt-10 border border-foreground p-5 md:p-6">
        <p className="bw-label mb-4">发表评论 · POST A COMMENT</p>

        {/* 身份区 */}
        {ghUser ? (
          <div className="flex items-center gap-3 border border-input bg-muted/40 px-4 py-3">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={ghUser.avatar}
              alt="GitHub 头像"
              className="w-8 h-8 border border-foreground object-cover"
              style={{ filter: 'grayscale(1)' }}
            />
            <div className="min-w-0">
              <p className="text-sm font-bold truncate">{ghUser.name}</p>
              <p className="font-mono text-[11px] text-muted-foreground">@{ghUser.login}</p>
            </div>
            <span className="ml-auto flex items-center gap-1 font-mono text-[10px] tracking-wider border border-foreground px-1.5 py-0.5">
              <BrandIcon src="/icons/github.svg" size={10} /> GITHUB
            </span>
            <button
              onClick={logoutGh}
              className="bw-invert border border-foreground px-3 py-1.5 font-mono text-xs"
            >
              退出
            </button>
          </div>
        ) : (
          <div className="space-y-3">
            <div className="flex flex-wrap items-center gap-3">
              <a
                href={`/api/auth/github?redirect=${encodeURIComponent(path)}`}
                className="bw-invert border border-foreground px-4 py-2 text-xs font-mono flex items-center gap-2"
              >
                <BrandIcon src="/icons/github.svg" size={13} /> 使用 GitHub 登录
              </a>
              <span className="font-mono text-xs text-muted-foreground">或以游客身份留言（名称、邮箱必填）</span>
            </div>
            {ghConfiguredHint && (
              <p className="font-mono text-xs text-muted-foreground border border-dashed border-input px-3 py-2">
                提示：GitHub 登录需站长在后台「设置 - 文章页」中配置 OAuth 应用（Client ID / Secret）。
              </p>
            )}
            <div className="grid sm:grid-cols-3 gap-3">
              <input
                className={inputCls}
                value={form.author}
                maxLength={30}
                onChange={(e) => setForm({ ...form, author: e.target.value })}
                placeholder="名称 *"
                aria-label="名称（必填）"
              />
              <input
                className={inputCls}
                value={form.email}
                type="email"
                maxLength={100}
                onChange={(e) => setForm({ ...form, email: e.target.value })}
                placeholder="邮箱 *（不公开）"
                aria-label="邮箱（必填，不公开）"
              />
              <input
                className={inputCls}
                value={form.website}
                maxLength={200}
                onChange={(e) => setForm({ ...form, website: e.target.value })}
                placeholder="网址（选填）"
                aria-label="网址（选填）"
              />
            </div>
          </div>
        )}

        <textarea
          className={`${inputCls} mt-3 resize-y min-h-[96px] leading-relaxed`}
          value={content}
          maxLength={1000}
          onChange={(e) => setContent(e.target.value)}
          placeholder="说点什么…（支持换行，最多 1000 字）"
          aria-label="评论内容"
        />
        <div className="mt-3 flex flex-wrap items-center gap-4">
          <button
            onClick={submit}
            disabled={submitting}
            className="bw-invert border border-foreground bg-foreground text-background px-6 py-2.5 text-sm font-mono disabled:opacity-50 flex items-center gap-2"
          >
            {submitting ? <Loader2 size={14} className="animate-spin" aria-hidden /> : <Check size={14} aria-hidden />}
            {submitting ? '发表中…' : '发表评论'}
          </button>
          <span className="bw-label">{content.length} / 1000</span>
          {msg && (
            <p
              className={`font-mono text-sm flex items-center gap-1.5 ${msg.ok ? '' : 'text-muted-foreground'}`}
              role="status"
            >
              {msg.ok ? (
                <Check size={14} strokeWidth={3} aria-hidden />
              ) : (
                <CircleAlert size={14} aria-hidden />
              )}
              {msg.text}
            </p>
          )}
        </div>
      </div>
    </section>
  )
}
