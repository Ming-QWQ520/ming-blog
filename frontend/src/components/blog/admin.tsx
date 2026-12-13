'use client'

/**
 * 管理后台：登录（账号 ming / 123456，首次登录后请在设置中修改），进入后台
 * 侧边栏扁平分组导航：总览（仪表盘）· 内容（文章管理/写文章/评论管理）· 站点设置（11 个独立页面）
 * 每个功能一个页面：侧边栏直接切换，设置项不再二次嵌套
 * 外壳：黑底侧边栏导航 + 内容区；登录页硬阴影卡片
 */
import { useCallback, useEffect, useState } from 'react'
import {
  ArrowLeft,
  ArrowRight,
  CalendarDays,
  CircleUserRound,
  Eye,
  EyeOff,
  FileQuestion,
  FileText,
  Images,
  KeyRound,
  Layers,
  LayoutDashboard,
  Link2,
  Loader2,
  LockKeyhole,
  LogOut,
  MessageSquare,
  Music,
  Pencil,
  Search,
  Settings2,
  SquarePen,
  Trash2,
} from 'lucide-react'
import { BrandIcon } from '@/components/blog/social-icon'
import AdminEditor, { EMPTY_ARTICLE, type EditorArticle } from './admin-editor'
import AdminSettings, { SECTIONS, type SectionKey } from './admin-settings'
import { apiFetch, ApiError } from '@/lib/api-client'
import type { AdminComment, ArticleFull, ArticleList, ArticleMeta, SessionInfo } from '@/types'

// 文章行复用前后端契约类型（src/types/index.ts）
type ArticleRow = ArticleMeta

interface CommentRow {
  id: string
  articleId: string
  articleTitle: string
  author: string
  email: string
  website: string
  avatar: string
  githubLogin: string
  content: string
  createdAt: string
}

interface Props {
  settings: Record<string, string>
  onSettingsSaved: () => void
  onExit: () => void // 返回前台
}

type Tab = 'dashboard' | 'list' | 'editor' | 'comments' | SectionKey

const inputCls =
  'w-full bg-transparent border border-input px-3 py-2.5 text-sm outline-none focus:border-foreground transition-colors'

// 侧边栏分组导航：每个功能一个独立页面（站点设置分组复用 AdminSettings 的 SECTIONS 元信息）
const NAV_GROUPS: { key: string; label: string; items: { key: Tab; label: string; icon: typeof FileText }[] }[] = [
  {
    key: 'overview',
    label: '总览',
    items: [{ key: 'dashboard', label: '仪表盘', icon: LayoutDashboard }],
  },
  {
    key: 'content',
    label: '内容',
    items: [
      { key: 'list', label: '文章管理', icon: FileText },
      { key: 'editor', label: '写文章', icon: SquarePen },
      { key: 'comments', label: '评论管理', icon: MessageSquare },
    ],
  },
  {
    key: 'settings',
    label: '站点设置',
    items: SECTIONS.map((s) => ({ key: s.key as Tab, label: s.label, icon: s.icon })),
  },
]

function fmtDate(iso: string) {
  const d = new Date(iso)
  return `${d.getFullYear()}/${String(d.getMonth() + 1).padStart(2, '0')}/${String(d.getDate()).padStart(2, '0')}`
}

// 建站天数
function daysSince(dateStr: string | undefined): number | null {
  if (!dateStr) return null
  const t = new Date(dateStr).getTime()
  if (Number.isNaN(t)) return null
  return Math.max(1, Math.floor((Date.now() - t) / 86400000))
}

// ============ 仪表盘：站点概览 + 快捷入口 + 最近文章 ============
function Dashboard({
  siteTitle,
  articles,
  comments,
  settings,
  onWrite,
  onGo,
  onEdit,
}: {
  siteTitle: string
  articles: ArticleRow[]
  comments: CommentRow[]
  settings: Record<string, string>
  onWrite: () => void
  onGo: (tab: Tab) => void
  onEdit: (a: ArticleRow) => void
}) {
  const published = articles.filter((a) => a.published).length
  const drafts = articles.length - published
  const categories = new Set(articles.map((a) => a.category || '未分类')).size
  const statDays = daysSince(settings.site_established)

  const stats: { label: string; en: string; value: string; cls: string; icon: typeof FileText }[] = [
    { label: '文章总数', en: 'POSTS', value: String(articles.length), cls: 'border-r border-b', icon: FileText },
    { label: '已发布', en: 'PUBLISHED', value: String(published), cls: 'border-b md:border-r', icon: Eye },
    { label: '草稿箱', en: 'DRAFTS', value: String(drafts), cls: 'border-b md:border-r-0', icon: FileQuestion },
    { label: '评论', en: 'COMMENTS', value: String(comments.length), cls: 'border-b md:border-b-0 md:border-r', icon: MessageSquare },
    { label: '分类', en: 'CATEGORIES', value: String(categories), cls: 'border-r', icon: Layers },
    { label: '建站天数', en: 'DAYS', value: statDays !== null ? String(statDays) : '—', cls: '', icon: CalendarDays },
  ]

  const quickActions: { tab: Tab; label: string; icon: typeof FileText; primary?: boolean }[] = [
    { tab: 'editor', label: '写文章', icon: SquarePen, primary: true },
    { tab: 'comments', label: '评论管理', icon: MessageSquare },
    { tab: 'basic', label: '基础信息', icon: Settings2 },
    { tab: 'hero', label: '首页大图', icon: Images },
    { tab: 'photos', label: '照片墙', icon: Images },
    { tab: 'music', label: '音乐播放', icon: Music },
    { tab: 'social', label: '社交链接', icon: Link2 },
  ]

  return (
    <div>
      <div className="flex flex-wrap items-baseline gap-x-5 gap-y-1 mb-6">
        <h1 className="text-2xl font-black tracking-tight">仪表盘</h1>
        <p className="bw-label">DASHBOARD · {siteTitle}</p>
      </div>

      {/* 统计磁贴：图标 + 数值 + 标签，hover 轻浮 */}
      <div className="grid grid-cols-2 md:grid-cols-3 border border-foreground bg-card">
        {stats.map((s) => (
          <button
            key={s.en}
            onClick={() => onGo(s.en === 'COMMENTS' ? 'comments' : 'list')}
            className={`group text-left p-5 border-foreground transition-colors hover:bg-foreground hover:text-background ${s.cls}`}
            aria-label={`查看${s.label}`}
          >
            <p className="flex items-center justify-between">
              <span className="text-3xl font-black tabular-nums leading-none">{s.value}</span>
              <s.icon size={16} className="opacity-40 group-hover:opacity-90" aria-hidden />
            </p>
            <p className="bw-label mt-2 group-hover:!text-background/70">
              {s.label} / {s.en}
            </p>
          </button>
        ))}
      </div>

      {/* 快捷入口 */}
      <div className="mt-8">
        <p className="bw-label mb-3">快捷入口 / QUICK ACTIONS</p>
        <div className="flex flex-wrap gap-2">
          {quickActions.map((q) => (
            <button
              key={q.tab}
              onClick={() => onGo(q.tab)}
              className={`bw-invert border border-foreground px-4 py-2 text-sm font-mono flex items-center gap-2 ${
                q.primary ? 'bg-foreground text-background' : ''
              }`}
            >
              <q.icon size={14} aria-hidden />
              {q.label}
              <ArrowRight size={13} aria-hidden className="opacity-60" />
            </button>
          ))}
        </div>
      </div>

      {/* 最近文章 */}
      <div className="mt-8">
        <div className="flex items-center justify-between mb-3">
          <p className="bw-label">最近文章 / RECENT</p>
          <button onClick={() => onGo('list')} className="bw-label hover:underline underline-offset-4">
            查看全部 →
          </button>
        </div>
        {articles.length === 0 ? (
          <div className="border border-dashed border-input py-12 text-center">
            <p className="font-mono text-sm text-muted-foreground">
              还没有文章，点击「写文章」开始创作。
            </p>
          </div>
        ) : (
          <div className="border border-foreground divide-y divide-input">
            {articles.slice(0, 5).map((a) => (
              <div key={a.id} className="flex items-center gap-3 px-4 py-3 hover:bg-muted/50 transition-colors">
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <h3 className="text-sm font-bold truncate">{a.title}</h3>
                    {!a.published && (
                      <span className="bw-label border border-foreground px-1.5 py-0.5 shrink-0">草稿</span>
                    )}
                  </div>
                  <p className="bw-label mt-0.5 normal-case">
                    /posts/{a.slug || a.id} · {fmtDate(a.createdAt)}
                  </p>
                </div>
                <button
                  onClick={() => onEdit(a)}
                  aria-label={`编辑「${a.title}」`}
                  title="编辑"
                  className="bw-invert border border-foreground w-8 h-8 flex items-center justify-center shrink-0"
                >
                  <Pencil size={13} aria-hidden />
                </button>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}

export default function Admin({ settings, onSettingsSaved, onExit }: Props) {
  const [tab, setTab] = useState<Tab>('dashboard')
  const [username, setUsername] = useState<string | null>(null)
  // 会话校验进行中（避免登录页闪烁）；needsSetup = 用户表为空（首次部署引导创建管理员）
  const [authChecking, setAuthChecking] = useState(true)
  const [needsSetup, setNeedsSetup] = useState(false)
  const [articles, setArticles] = useState<ArticleRow[]>([])
  const [loading, setLoading] = useState(false)
  const [editing, setEditing] = useState<EditorArticle>(EMPTY_ARTICLE)
  // 评论管理
  const [comments, setComments] = useState<CommentRow[]>([])
  const [commentsLoading, setCommentsLoading] = useState(false)
  // 文章列表：关键词搜索 + 发布状态筛选
  const [query, setQuery] = useState('')
  const [statusFilter, setStatusFilter] = useState<'all' | 'published' | 'draft'>('all')

  // 登录表单
  const [form, setForm] = useState({ username: '', password: '' })
  const [loginMsg, setLoginMsg] = useState('')
  const [loggingIn, setLoggingIn] = useState(false)

  // 校验已有会话（HttpOnly Cookie，浏览器同源请求自动携带）
  useEffect(() => {
    let alive = true
    apiFetch<SessionInfo>('/api/auth/verify')
      .then((d) => alive && setUsername(d.username))
      .catch(() => {})
      .finally(() => {
        if (!alive) return
        // 未登录时检查是否需要初始化管理员（用户表为空 → 引导创建）
        apiFetch<{ count: number }>('/api/auth/user-count')
          .then((d) => alive && setNeedsSetup(d.count === 0))
          .catch(() => {})
          .finally(() => alive && setAuthChecking(false))
      })
    return () => {
      alive = false
    }
  }, [])

  const loadArticles = useCallback(async () => {
    if (!username) return
    setLoading(true)
    try {
      const d = await apiFetch<ArticleList>('/api/articles?size=50')
      setArticles(d.list)
    } catch {
      /* 会话失效等：保持现有列表 */
    } finally {
      setLoading(false)
    }
  }, [username])

  useEffect(() => {
    if (username && (tab === 'list' || tab === 'dashboard')) loadArticles()
  }, [username, tab, loadArticles])

  // ---- 评论管理 ----
  const loadComments = useCallback(async () => {
    if (!username) return
    setCommentsLoading(true)
    try {
      setComments(await apiFetch<AdminComment[]>('/api/comments/admin'))
    } catch {
      /* 会话失效等 */
    } finally {
      setCommentsLoading(false)
    }
  }, [username])

  useEffect(() => {
    if (username && (tab === 'comments' || tab === 'dashboard')) loadComments()
  }, [username, tab, loadComments])

  const delComment = async (c: CommentRow) => {
    if (!confirm(`确定删除「${c.author}」的这条评论？此操作不可恢复。`)) return
    await apiFetch('/api/comments', { method: 'DELETE', body: { id: c.id } }).catch(() => {})
    loadComments()
  }

  // ---- 登录 / 首次初始化管理员（HttpOnly 会话 Cookie 由 Go 签发，前端不再保存令牌） ----
  const login = async () => {
    setLoginMsg('')
    if (!form.username.trim() || !form.password) {
      setLoginMsg('请输入用户名和密码')
      return
    }
    setLoggingIn(true)
    try {
      const path = needsSetup ? '/api/auth/setup' : '/api/auth/login'
      const data = await apiFetch<SessionInfo>(path, { method: 'POST', body: form })
      setNeedsSetup(false)
      setUsername(data.username)
    } catch (err) {
      setLoginMsg(err instanceof ApiError ? err.message : '登录失败')
    } finally {
      setLoggingIn(false)
    }
  }

  // 退出登录：清 Cookie 并回到登录页
  const logout = async () => {
    await apiFetch('/api/auth/logout', { method: 'POST' }).catch(() => {})
    setUsername(null)
    setNeedsSetup(false)
  }

  const del = async (id: string, title: string) => {
    if (!confirm(`确定删除「${title}」？此操作不可恢复。`)) return
    await apiFetch(`/api/articles/${id}`, { method: 'DELETE' }).catch(() => {})
    loadArticles()
  }

  const togglePublish = async (a: ArticleRow) => {
    await apiFetch(`/api/articles/${a.id}`, {
      method: 'PUT',
      body: { published: !a.published },
    }).catch(() => {})
    loadArticles()
  }

  // 编辑文章：先填列表行数据进编辑器，再取全文补全（列表与仪表盘共用）
  const startEdit = useCallback((a: ArticleRow) => {
    setEditing({
      id: a.id,
      title: a.title,
      slug: a.slug || '',
      pageTitle: '',
      summary: a.summary,
      category: a.category,
      tags: a.tags,
      content: '',
      published: a.published,
    })
    // 编辑前先取全文
    apiFetch<ArticleFull>(`/api/articles/${a.id}`)
      .then((d) => {
        setEditing((e) => ({
          ...e,
          content: d.content || '',
          summary: d.summary || e.summary,
          category: d.category || e.category,
          tags: d.tags || e.tags,
          slug: d.slug || e.slug,
          pageTitle: d.pageTitle || '',
          published: d.published,
        }))
      })
      .catch(() => {})
    setTab('editor')
  }, [])

  // ---- 会话校验中 ----
  if (authChecking) {
    return (
      <div className="min-h-[calc(100vh-148px)] flex items-center justify-center border-b border-foreground">
        <p className="bw-label flex items-center gap-2">
          <Loader2 size={14} className="animate-spin" aria-hidden /> 校验会话…
        </p>
      </div>
    )
  }

  // ---- 未登录：登录页（用户表为空时引导创建首个管理员） ----
  if (!username) {
    return (
      <div className="min-h-[calc(100vh-148px)] grid md:grid-cols-2 border-b border-foreground">
        {/* 左：水墨装饰 */}
        <div className="relative hidden md:block border-r border-foreground overflow-hidden">
          <img src="/ink.jpg" alt="黑白水墨" className="absolute inset-0 w-full h-full object-cover" />
          <div className="absolute inset-0 bg-black/30" aria-hidden />
          <div className="absolute top-8 left-8 flex items-center gap-3 text-white">
            <span className="bw-label !text-white/60">MING·ZHI CONSOLE</span>
          </div>
          <p className="absolute bottom-8 left-8 text-white">
            <span className="block text-5xl font-black tracking-tight leading-none">ADMIN</span>
            <span className="bw-label !text-white/60 mt-2 block">管理后台 · 需要身份验证</span>
          </p>
        </div>
        {/* 右：登录卡片（硬阴影） */}
        <div className="flex items-center justify-center px-6 md:px-8 py-16">
          <div className="w-full max-w-sm border border-foreground bg-background shadow-[8px_8px_0_0_var(--foreground)] p-8 md:p-10">
            <p className="bw-label mb-2">{needsSetup ? 'SETUP' : 'LOGIN'}</p>
            <h1 className="text-3xl font-black tracking-tight mb-8">
              {needsSetup ? '创建管理员' : '登录后台'}
            </h1>
            <div className="space-y-5">
              <div>
                <label className="bw-label block mb-2 flex items-center gap-1.5">
                  <KeyRound size={12} aria-hidden /> 用户名
                </label>
                <input
                  className={inputCls}
                  value={form.username}
                  onChange={(e) => setForm((f) => ({ ...f, username: e.target.value }))}
                  placeholder="username"
                  autoComplete="username"
                />
              </div>
              <div>
                <label className="bw-label block mb-2 flex items-center gap-1.5">
                  <LockKeyhole size={12} aria-hidden /> 密码
                </label>
                <input
                  type="password"
                  className={inputCls}
                  value={form.password}
                  onChange={(e) => setForm((f) => ({ ...f, password: e.target.value }))}
                  placeholder="password"
                  autoComplete="current-password"
                  onKeyDown={(e) => e.key === 'Enter' && login()}
                />
              </div>
              <button
                onClick={login}
                disabled={loggingIn}
                className="bw-invert w-full border border-foreground bg-foreground text-background py-3 text-sm font-mono tracking-widest disabled:opacity-50 flex items-center justify-center gap-2"
              >
                {loggingIn && <Loader2 size={14} className="animate-spin" aria-hidden />}
                {loggingIn ? '验证中…' : needsSetup ? '创建并登录' : '登 录'}
              </button>
              {loginMsg && (
                <p className="font-mono text-sm text-muted-foreground border-l-2 border-foreground pl-3">
                  {loginMsg}
                </p>
              )}
            </div>
            <div className="border-t border-input mt-8 pt-5">
              <button
                onClick={onExit}
                className="bw-invert border border-foreground px-4 py-2 text-sm font-mono w-full flex items-center justify-center gap-2"
              >
                <ArrowLeft size={14} aria-hidden /> 返回前台
              </button>
            </div>
          </div>
        </div>
      </div>
    )
  }

  // ---- 已登录：侧边栏外壳（扁平分组导航） ----
  const siteTitle = settings.site_title || 'MING·志'
  const publishedCount = articles.filter((a) => a.published).length

  return (
    <div className="flex flex-col md:flex-row min-h-[calc(100vh-148px)] border-b border-foreground">
      {/* 侧边栏（移动端横条 / 桌面端竖栏）— 面板色跟随深浅主题 */}
      <aside className="bg-muted text-foreground w-full md:w-56 shrink-0 flex flex-col md:flex-col sticky top-[57px] z-40 md:top-[57px] md:self-start md:max-h-[calc(100vh-57px)] md:overflow-y-auto border-b md:border-b-0 border-r border-foreground">
        <div className="hidden md:flex items-center gap-3 px-5 py-5 border-b border-foreground/10">
          <span className="w-10 h-10 bg-foreground text-background flex items-center justify-center text-lg font-black shrink-0">
            {siteTitle.charAt(0).toUpperCase()}
          </span>
          <span className="min-w-0">
            <span className="bw-label block">ADMIN CONSOLE</span>
            <span className="text-base font-black mt-0.5 truncate block">{siteTitle}</span>
          </span>
        </div>
        <nav
          className="flex md:flex-col flex-row overflow-x-auto md:overflow-y-auto md:overflow-x-hidden md:py-3 md:px-3"
          aria-label="后台导航"
        >
          {NAV_GROUPS.map((g) => (
            // display:contents 让分组标题与按钮在导航内平铺布局（桌面竖排 / 移动横滚）
            <div key={g.key} className="contents">
              <p className="hidden md:block bw-label px-1.5 pt-3 pb-1.5 border-b border-foreground/5">{g.label}</p>
              {g.items.map((n) => (
                <button
                  key={n.key}
                  onClick={() => setTab(n.key)}
                  aria-current={tab === n.key ? 'page' : undefined}
                  className={`relative flex items-center gap-2.5 px-4 md:px-4 py-3 text-sm font-mono whitespace-nowrap transition-colors ${
                    tab === n.key
                      ? 'bg-foreground text-background font-bold'
                      : 'hover:bg-foreground/10'
                  }`}
                >
                  <n.icon size={15} aria-hidden />
                  {n.label}
                  {n.key === 'list' && articles.length > 0 && (
                    <span
                      className={`ml-auto text-[10px] px-1.5 py-0.5 border border-current/40 hidden md:inline ${
                        tab === 'list' ? '' : 'opacity-60'
                      }`}
                    >
                      {articles.length}
                    </span>
                  )}
                  {n.key === 'comments' && comments.length > 0 && (
                    <span
                      className={`ml-auto text-[10px] px-1.5 py-0.5 border border-current/40 hidden md:inline ${
                        tab === 'comments' ? '' : 'opacity-60'
                      }`}
                    >
                      {comments.length}
                    </span>
                  )}
                </button>
              ))}
            </div>
          ))}
          {/* 移动端：右侧内联用户区 */}
          <div className="md:hidden ml-auto flex items-center gap-2 px-3">
            <span className="font-mono text-xs opacity-70">@{username || '...'}</span>
            <button
              onClick={logout}
              aria-label="退出登录"
              title="退出登录"
              className="w-8 h-8 flex items-center justify-center hover:bg-foreground/10"
            >
              <LogOut size={14} aria-hidden />
            </button>
          </div>
        </nav>
        {/* 桌面端：底部用户区（身份块 + 统计 + 操作） */}
        <div className="hidden md:block mt-auto px-5 py-5 border-t border-foreground/10 space-y-3">
          <div className="flex items-center gap-2.5">
            <span className="w-9 h-9 border border-foreground flex items-center justify-center font-mono text-sm shrink-0" aria-hidden>
              {(username || '?').charAt(0).toUpperCase()}
            </span>
            <span className="min-w-0">
              <span className="font-mono text-sm block truncate">@{username || '...'}</span>
              <span className="bw-label">已发布 {publishedCount} / {articles.length} 篇</span>
            </span>
          </div>
          <button
            onClick={logout}
            className="bw-invert w-full border border-foreground/40 px-3 py-2 text-xs font-mono flex items-center justify-center gap-2"
          >
            <LogOut size={13} aria-hidden /> 退出登录
          </button>
          <button
            onClick={onExit}
            className="bw-invert w-full border border-foreground/40 px-3 py-2 text-xs font-mono flex items-center justify-center gap-2"
          >
            <ArrowLeft size={13} aria-hidden /> 返回前台
          </button>
        </div>
      </aside>

      {/* 内容区 */}
      <main className="flex-1 min-w-0 px-6 md:px-10 py-8 md:py-10">
        <div className="max-w-4xl">
          {tab === 'dashboard' && (
            <Dashboard
              siteTitle={siteTitle}
              articles={articles}
              comments={comments}
              settings={settings}
              onWrite={() => {
                setEditing(EMPTY_ARTICLE)
                setTab('editor')
              }}
              onGo={(t) => setTab(t)}
              onEdit={startEdit}
            />
          )}

          {tab === 'list' && (() => {
            const kw = query.trim().toLowerCase()
            const filteredArticles = articles.filter(
              (a) =>
                (statusFilter === 'all' ||
                  (statusFilter === 'published' ? a.published : !a.published)) &&
                (!kw || `${a.title} ${a.tags} ${a.category}`.toLowerCase().includes(kw)),
            )
            return (
            <div>
              <div className="flex items-center justify-between mb-6">
                <h1 className="text-2xl font-black tracking-tight">
                  文章管理 <span className="bw-label ml-3">{filteredArticles.length} 篇</span>
                </h1>
                <button
                  onClick={() => {
                    setEditing(EMPTY_ARTICLE)
                    setTab('editor')
                  }}
                  className="bw-invert border border-foreground bg-foreground text-background px-4 py-2 text-sm font-mono flex items-center gap-2"
                >
                  <SquarePen size={14} aria-hidden /> 写文章
                </button>
              </div>
              {/* 搜索与状态筛选 */}
              <div className="flex flex-wrap items-center gap-2 mb-6">
                <div className="flex items-stretch border border-input focus-within:border-foreground transition-colors w-full sm:w-72">
                  <span className="px-3 flex items-center border-r border-input bg-muted/50 text-muted-foreground shrink-0" aria-hidden>
                    <Search size={14} />
                  </span>
                  <input
                    className="flex-1 min-w-0 bg-transparent px-3 py-2 text-sm outline-none"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    placeholder="搜索标题 / 标签 / 分类"
                    aria-label="搜索文章"
                  />
                  {query && (
                    <button
                      onClick={() => setQuery('')}
                      className="px-3 text-muted-foreground hover:text-foreground"
                      aria-label="清空搜索"
                    >
                      ×
                    </button>
                  )}
                </div>
                <div className="flex gap-1">
                  {([['all', '全部'], ['published', '已发布'], ['draft', '草稿']] as const).map(([v, label]) => (
                    <button
                      key={v}
                      onClick={() => setStatusFilter(v)}
                      aria-pressed={statusFilter === v}
                      className={`bw-invert border border-foreground px-3 py-1.5 text-xs font-mono ${
                        statusFilter === v ? 'bg-foreground text-background' : ''
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>
              {loading && <p className="bw-label">加载中…</p>}
              {!loading && articles.length === 0 && (
                <div className="border border-dashed border-input py-16 text-center">
                  <p className="font-mono text-sm text-muted-foreground">
                    还没有文章，点右上角「写文章」开始创作。
                  </p>
                </div>
              )}
              {!loading && articles.length > 0 && filteredArticles.length === 0 && (
                <div className="border border-dashed border-input py-16 text-center">
                  <p className="font-mono text-sm text-muted-foreground">没有符合条件的结果。</p>
                </div>
              )}
              {filteredArticles.length > 0 && (
                <div className="border border-foreground">
                  {/* 表头 */}
                  <div className="hidden md:grid grid-cols-[1fr_110px_120px_150px] gap-4 px-5 py-3 border-b border-foreground bw-label">
                    <span>标题 / TITLE</span>
                    <span>分类</span>
                    <span>日期</span>
                    <span className="text-right">操作</span>
                  </div>
                  {filteredArticles.map((a) => (
                    <div
                      key={a.id}
                      className="grid grid-cols-[1fr_auto] md:grid-cols-[1fr_110px_120px_150px] gap-x-4 gap-y-2 px-5 py-4 border-b border-input last:border-b-0 items-center hover:bg-muted/50 transition-colors"
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-2.5">
                          <h3 className="font-bold truncate">{a.title}</h3>
                          {!a.published && (
                            <span className="bw-label border border-foreground px-1.5 py-0.5 shrink-0">
                              草稿
                            </span>
                          )}
                        </div>
                        <p className="bw-label mt-1 normal-case">
                          /posts/{a.slug || a.id}
                          <span className="md:hidden">
                            {' '}· {a.category || '未分类'} · {fmtDate(a.createdAt)}
                          </span>
                        </p>
                      </div>
                      <span className="hidden md:block bw-label">{a.category || '未分类'}</span>
                      <span className="hidden md:block font-mono text-xs text-muted-foreground">
                        {fmtDate(a.createdAt)}
                      </span>
                      <div className="flex gap-1.5 justify-end">
                        <button
                          onClick={() => togglePublish(a)}
                          aria-label={a.published ? '下架' : '发布'}
                          title={a.published ? '下架' : '发布'}
                          className="bw-invert border border-foreground w-8 h-8 flex items-center justify-center"
                        >
                          {a.published ? <EyeOff size={14} aria-hidden /> : <Eye size={14} aria-hidden />}
                        </button>
                        <button
                          onClick={() => startEdit(a)}
                          aria-label="编辑"
                          title="编辑"
                          className="bw-invert border border-foreground w-8 h-8 flex items-center justify-center"
                        >
                          <Pencil size={14} aria-hidden />
                        </button>
                        <button
                          onClick={() => del(a.id, a.title)}
                          aria-label="删除"
                          title="删除"
                          className="bw-invert border border-foreground w-8 h-8 flex items-center justify-center"
                        >
                          <Trash2 size={14} aria-hidden />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
            )
          })()}

          {tab === 'editor' && (
            <AdminEditor
              initial={editing}
              onCancel={() => setTab('list')}
              onSaved={() => setTab('list')}
            />
          )}

          {tab === 'comments' && (() => {
            const kw = query.trim().toLowerCase()
            const filteredComments = comments.filter(
              (c) => !kw || `${c.author} ${c.content} ${c.articleTitle} ${c.email}`.toLowerCase().includes(kw),
            )
            return (
              <div>
                <div className="flex flex-wrap items-center justify-between gap-4 mb-6">
                  <h1 className="text-2xl font-black tracking-tight">
                    评论管理 <span className="bw-label ml-3">{filteredComments.length} 条</span>
                  </h1>
                  <div className="flex items-stretch border border-input focus-within:border-foreground transition-colors w-full sm:w-72">
                    <span
                      className="px-3 flex items-center border-r border-input bg-muted/50 text-muted-foreground shrink-0"
                      aria-hidden
                    >
                      <Search size={14} />
                    </span>
                    <input
                      className="flex-1 min-w-0 bg-transparent px-3 py-2 text-sm outline-none"
                      value={query}
                      onChange={(e) => setQuery(e.target.value)}
                      placeholder="搜索内容 / 名称 / 文章 / 邮箱"
                      aria-label="搜索评论"
                    />
                    {query && (
                      <button
                        onClick={() => setQuery('')}
                        className="px-3 text-muted-foreground hover:text-foreground"
                        aria-label="清空搜索"
                      >
                        ×
                      </button>
                    )}
                  </div>
                </div>
                {commentsLoading && <p className="bw-label">加载中…</p>}
                {!commentsLoading && comments.length === 0 && (
                  <div className="border border-dashed border-input py-16 text-center">
                    <p className="font-mono text-sm text-muted-foreground">还没有评论。</p>
                  </div>
                )}
                {!commentsLoading && comments.length > 0 && filteredComments.length === 0 && (
                  <div className="border border-dashed border-input py-16 text-center">
                    <p className="font-mono text-sm text-muted-foreground">没有符合条件的结果。</p>
                  </div>
                )}
                {filteredComments.length > 0 && (
                  <div className="border border-foreground divide-y divide-input">
                    {filteredComments.map((c) => (
                      <div key={c.id} className="p-4 md:p-5 hover:bg-muted/50 transition-colors">
                        <div className="flex items-center gap-2.5 flex-wrap mb-2">
                          {c.avatar ? (
                            // eslint-disable-next-line @next/next/no-img-element
                            <img
                              src={c.avatar}
                              alt=""
                              className="w-6 h-6 border border-foreground object-cover"
                              style={{ filter: 'grayscale(1)' }}
                            />
                          ) : (
                            <span
                              aria-hidden
                              className="w-6 h-6 border border-foreground bg-foreground text-background flex items-center justify-center text-[10px] font-black"
                            >
                              {c.author.charAt(0).toUpperCase()}
                            </span>
                          )}
                          <span className="text-sm font-bold">{c.author}</span>
                          {c.githubLogin && (
                            <span className="flex items-center gap-1 border border-foreground px-1.5 py-0.5 font-mono text-[10px] tracking-wider">
                              <BrandIcon name="github" size={9} /> {c.githubLogin}
                            </span>
                          )}
                          <span className="font-mono text-[11px] text-muted-foreground tabular-nums">
                            {fmtDate(c.createdAt)}
                          </span>
                          <button
                            onClick={() => delComment(c)}
                            aria-label="删除评论"
                            title="删除评论"
                            className="bw-invert ml-auto border border-foreground w-7 h-7 flex items-center justify-center"
                          >
                            <Trash2 size={12} aria-hidden />
                          </button>
                        </div>
                        <p className="text-sm leading-relaxed whitespace-pre-wrap break-words">{c.content}</p>
                        <p className="bw-label mt-2 normal-case">
                          《{c.articleTitle}》{c.email && ` · ${c.email}`}
                          {c.website && ` · ${c.website.replace(/^https?:\/\//, '')}`}
                        </p>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )
          })()}

          {/* 站点设置各分组：侧边栏直达，每个分组一个独立页面 */}
          {SECTIONS.some((s) => s.key === tab) && (
            <AdminSettings
              key={tab}
              username={username || ''}
              settings={settings}
              sec={tab as SectionKey}
              onSecChange={(k) => setTab(k)}
              onCredentialsChanged={(u) => {
                setUsername(u)
              }}
              onSettingsSaved={onSettingsSaved}
            />
          )}
        </div>
      </main>
    </div>
  )
}
