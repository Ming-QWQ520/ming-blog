'use client'

/**
 * MING·志 — 纯黑白个人博客（单页应用）
 * 真实路径路由：/ 首页 · /posts/<id|slug> 文章 · /archive 归档 · /<后台端点> 后台（默认 /admin，可在后台修改）
 * 服务端（[[...slug]]/page.tsx）完成首屏视图判定与真 404；本组件负责客户端
 * 前进/后退与站内跳转（pushState + popstate），后台端点经 /api/admin-route/match 识别
 * 首页：公告跑马灯 / 数据统计条 / 文章列表（三种布局：卡片网格 / 杂志期刊 / 编号列表）/ 友链
 * 页脚为精简单行版；照片墙与后台管理页不展示页脚。全部展示内容由后台设置驱动
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowLeft,
  ArrowUp,
  ArrowUpRight,
  CalendarDays,
  FileText,
  Hash,
  Layers,
  ListTree,
  Megaphone,
  Monitor,
  Moon,
  Music2,
  Pause,
  Play,
  Quote,
  Search,
  SkipBack,
  SkipForward,
  Sun,
  Volume2,
  VolumeX,
} from 'lucide-react'
import AboutView from '@/components/blog/about-view'
import ArchiveView from '@/components/blog/archive-view'
import Comments from '@/components/blog/comments'
import Hero, { type HeroLabelMode } from '@/components/blog/hero'
import LikeButton from '@/components/blog/like-button'
import MarkdownView from '@/components/blog/markdown-view'
import NotFoundView from '@/components/blog/not-found-view'
import PhotoView from '@/components/blog/photo-view'
import RightClickMenu from '@/components/blog/right-click-menu'
import SearchOverlay from '@/components/blog/search-overlay'
import StandaloneMusic, { PLAY_MODES, type MusicTrack, type PlayMode } from '@/components/blog/music-player'
import { SocialIcon } from '@/components/blog/social-icon'
import Admin from '@/components/blog/admin'
import Lightbox from '@/components/blog/lightbox'
import { extractHeadings } from '@/lib/toc'
import { DARK_EVENT, getThemePref, setThemePref, watchTheme, type ThemePref } from '@/lib/theme'
import { apiFetch, apiFetchSafe } from '@/lib/api-client'
import { neteaseOuterUrl, resolveSongUrl } from '@/lib/music-api'
import type { AdminRouteMatch, ArticleList, MusicConfig, RandomArticle, SiteSettings } from '@/types'

// 文章类型复用前后端契约（src/types/index.ts，与 Go DTO 一一对应）
import type { ArticleFull, ArticleMeta as ArticleBrief } from '@/types'

interface Friend {
  name: string
  url: string
}

interface SocialEntry {
  label: string
  url: string
  icon: string // 自定义图标图片 URL（上传路径或外链）；留空自动匹配内置图标
}

interface LinkPair {
  label: string
  url: string
}

// 服务端已判定的首屏视图（404 由服务端直接 notFound，不会传进来）
export type ClientView =
  | { type: 'home' }
  | { type: 'article'; id: string }
  | { type: 'archive' }
  | { type: 'photos' }
  | { type: 'about' }
  | { type: 'admin' }

type View = ClientView | { type: '404' }

const ROUTE_EVENT = 'bw-route'

function normalizePath(p: string): string {
  const trimmed = `/${p.replace(/^\/+|\/+$/g, '')}`
  return trimmed === '/' ? '/' : trimmed
}

// 由路径解析视图：首页 / 关于 / 文章 / 后台（单段路径经 match 接口识别）/ 404
async function resolveView(pathname: string): Promise<View> {
  const p = normalizePath(pathname)
  if (p === '/') return { type: 'home' }
  if (p === '/archive') return { type: 'archive' }
  if (p === '/photos') return { type: 'photos' }
  if (p === '/about') return { type: 'about' }
  const m = p.match(/^\/(?:posts|article)\/(.+)$/) // article 为旧版端点别名（服务端已 301，这里兼容历史会话）
  if (m) return { type: 'article', id: m[1] }
  const seg = p.slice(1)
  if (seg && !seg.includes('/')) {
    try {
      const d = await apiFetch<AdminRouteMatch>(`/api/admin-route/match?path=${encodeURIComponent(seg)}`)
      if (d?.match) return { type: 'admin' }
    } catch {
      /* 网络异常按 404 处理 */
    }
  }
  return { type: '404' }
}

function fmtDate(iso: string) {
  const d = new Date(iso)
  return `${d.getFullYear()} 年 ${d.getMonth() + 1} 月 ${d.getDate()} 日`
}

// 秒数 → m:ss（音乐面板进度时长显示）
function fmtMusicTime(sec: number): string {
  if (!Number.isFinite(sec) || sec <= 0) return '0:00'
  const m = Math.floor(sec / 60)
  const s = Math.floor(sec % 60)
  return `${m}:${String(s).padStart(2, '0')}`
}

// 友链格式：每行「名称|链接」；链接可留空 —— 前台仅展示名称文字，不跳转
function parseFriends(raw: string | undefined): Friend[] {
  if (!raw) return []
  return raw
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      const i = line.indexOf('|')
      if (i === -1) return { name: line, url: '' }
      return { name: line.slice(0, i).trim(), url: line.slice(i + 1).trim() }
    })
    .filter((f): f is Friend => f.name !== '')
}

// 社交条目：自定义名称/链接/图标（icon 支持内置预设 builtin:<key>、上传路径或外链 URL）
interface SocialEntry {
  label: string
  url: string
  icon: string
}

// 社交条目解析：social_links JSON（[{label,url,icon}]）优先；为空回退旧版四键（兼容历史数据）。
// 图标修复：未显式指定 icon 的条目按平台名回填官方内置图标（不再一律显示兑底地球）
const SOCIAL_ICON_BY_LABEL: Record<string, string> = {
  github: 'builtin:github',
  'x / twitter': 'builtin:x',
  twitter: 'builtin:x',
  telegram: 'builtin:telegram',
  tg: 'builtin:telegram',
  rss: 'builtin:rss',
  'rss 订阅': 'builtin:rss',
  邮箱: 'builtin:email',
  email: 'builtin:email',
  mail: 'builtin:email',
  bilibili: 'builtin:bilibili',
  b站: 'builtin:bilibili',
  youtube: 'builtin:youtube',
  instagram: 'builtin:instagram',
  linkedin: 'builtin:linkedin',
  微博: 'builtin:weibo',
  discord: 'builtin:discord',
  gitlab: 'builtin:gitlab',
  twitch: 'builtin:twitch',
  weibo: 'builtin:weibo',
  steam: 'builtin:steam',
  douban: 'builtin:douban',
  豆瓣: 'builtin:douban',
  抖音: 'builtin:douyin',
  douyin: 'builtin:douyin',
  网易云音乐: 'builtin:music',
  音乐: 'builtin:music',
  dribbble: 'builtin:dribbble',
  figma: 'builtin:figma',
  slack: 'builtin:slack',
  博客: 'builtin:blog',
  网站: 'builtin:web',
  blog: 'builtin:blog',
  web: 'builtin:web',
  website: 'builtin:web',
}

/** 按平台名回填内置图标：精确命中优先，再做包含匹配（大小写不敏感） */
function fallbackSocialIcon(label: string): string {
  const l = label.trim().toLowerCase()
  if (!l) return ''
  if (SOCIAL_ICON_BY_LABEL[l]) return SOCIAL_ICON_BY_LABEL[l]
  for (const [name, icon] of Object.entries(SOCIAL_ICON_BY_LABEL)) {
    if (l.includes(name)) return icon
  }
  return ''
}

// 前台规则：未填链接的条目一律不展示
function parseSocials(settings: Record<string, string>): SocialEntry[] {
  const raw = (settings.social_links || '').trim()
  if (raw) {
    try {
      const arr: unknown = JSON.parse(raw)
      if (Array.isArray(arr)) {
        return arr
          .map((o) => {
            const row = (o ?? {}) as Record<string, unknown>
            const label = String(row.label ?? '').trim().slice(0, 30)
            const icon = String(row.icon ?? '').trim().slice(0, 400)
            return {
              label,
              url: String(row.url ?? '').trim().slice(0, 300),
              icon: icon || fallbackSocialIcon(label),
            }
          })
          .filter((s) => s.label)
      }
    } catch {
      /* 解析失败走旧键 */
    }
  }
  return [
    { label: 'GitHub', url: (settings.social_github || '').trim(), icon: 'builtin:github' },
    { label: '邮箱', url: (settings.social_email || '').trim(), icon: 'builtin:email' },
    { label: 'Bilibili', url: (settings.social_bilibili || '').trim(), icon: 'builtin:bilibili' },
    { label: 'X / Twitter', url: (settings.social_x || '').trim(), icon: 'builtin:x' },
  ].filter((s) => s.label)
}

// 页脚附加行解析：footer_links JSON（[{label,url}]）优先；为空回退旧版 icp_number 纯文本（兼容）
function parseFooterLinks(settings: Record<string, string>): LinkPair[] {
  const raw = (settings.footer_links || '').trim()
  if (raw) {
    try {
      const arr: unknown = JSON.parse(raw)
      if (Array.isArray(arr)) {
        return arr
          .map((o) => {
            const row = (o ?? {}) as Record<string, unknown>
            return {
              label: String(row.label ?? '').trim().slice(0, 100),
              url: String(row.url ?? '').trim().slice(0, 300),
            }
          })
          .filter((l) => l.label)
      }
    } catch {
      /* 解析失败走旧键 */
    }
  }
  const icp = (settings.icp_number || '').trim()
  return icp ? [{ label: icp, url: '' }] : []
}

// 建站天数
function daysSince(dateStr: string | undefined): number | null {
  if (!dateStr) return null
  const t = new Date(dateStr).getTime()
  if (Number.isNaN(t)) return null
  return Math.max(1, Math.floor((Date.now() - t) / 86400000))
}

// 主题切换按钮的三档定义：跟随系统 → 浅色 → 深色循环
const THEME_ORDER: ThemePref[] = ['system', 'light', 'dark']
const THEME_META: Record<ThemePref, { label: string; icon: typeof Sun }> = {
  system: { label: '跟随系统', icon: Monitor },
  light: { label: '浅色模式', icon: Sun },
  dark: { label: '深色模式', icon: Moon },
}

// 角标模式合法性归一：未知值一律回退自定义文案
function toLabelMode(v: string | undefined): HeroLabelMode {
  return v === 'date' || v === 'time' || v === 'datetime' ? v : 'custom'
}

export default function BlogApp({ initialView }: { initialView: ClientView }) {
  const [view, setView] = useState<View>(initialView)
  const [settings, setSettings] = useState<Record<string, string>>({})
  const [articles, setArticles] = useState<ArticleBrief[]>([])
  const [article, setArticle] = useState<ArticleFull | null>(null)
  const [articleLoading, setArticleLoading] = useState(false)
  const [searchOpen, setSearchOpen] = useState(false)
  const [category, setCategory] = useState('')
  const [notFound, setNotFound] = useState(false)
  const [progress, setProgress] = useState(0)
  const [showTop, setShowTop] = useState(false)
  // 导航栏滚动态（借鉴 focalors.ltd）：滚动后轻微收窄+底描边浮现，无灵动岛形变（与阅读进度/回顶共用滚动监听）
  const [navScrolled, setNavScrolled] = useState(false)
  const [themePref, setThemePrefState] = useState<ThemePref>('system')
  const [activeHeading, setActiveHeading] = useState('')
  const listTopRef = useRef<HTMLDivElement>(null)

  // 滚动监听：文章阅读进度条 + 回到顶部按钮显隐 + 导航栏两态形变
  useEffect(() => {
    const onScroll = () => {
      const y = window.scrollY
      const max = document.documentElement.scrollHeight - window.innerHeight
      setProgress(max > 0 ? Math.min(100, (y / max) * 100) : 0)
      setShowTop(y > 300)
      setNavScrolled(y > 24)
    }
    onScroll()
    window.addEventListener('scroll', onScroll, { passive: true })
    return () => window.removeEventListener('scroll', onScroll)
  }, [])

  // 初始化：三态主题偏好（跟随系统 / 浅色 / 深色）/ 令牌 / 客户端路由（前进后退 + 站内跳转事件）
  useEffect(() => {
    const stop = watchTheme()
    setThemePrefState(getThemePref())
    // 系统主题变化时同步按钮图标（watchTheme 内部会触发 DARK_EVENT）
    const onDark = () => setThemePrefState(getThemePref())
    window.addEventListener(DARK_EVENT, onDark)
    let alive = true
    const sync = async () => {
      const v = await resolveView(window.location.pathname)
      if (alive) setView(v)
    }
    const onRoute = () => void sync()
    window.addEventListener('popstate', onRoute)
    window.addEventListener(ROUTE_EVENT, onRoute)
    return () => {
      alive = false
      stop()
      window.removeEventListener(DARK_EVENT, onDark)
      window.removeEventListener('popstate', onRoute)
      window.removeEventListener(ROUTE_EVENT, onRoute)
    }
  }, [])

  // 站点设置：经统一 API 客户端请求 Go 后端（不再直连数据库）
  const loadSettings = useCallback(async () => {
    setSettings(await apiFetchSafe<SiteSettings>('/api/settings', {}, {}))
  }, [])

  const loadArticles = useCallback(async () => {
    const d = await apiFetchSafe<ArticleList>('/api/articles?size=50', {}, { list: [], total: 0, page: 1, size: 50 })
    setArticles(d.list)
  }, [])

  useEffect(() => {
    loadSettings()
    loadArticles()
  }, [loadSettings, loadArticles])

  // 快捷键：Ctrl/Cmd + K 打开站内搜索
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        setSearchOpen(true)
      }
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [])

  // 标签页离开标题彩蛋：切走时标题替换为自定义文案，回来恢复（留空禁用）
  const baseTitleRef = useRef('')
  useEffect(() => {
    const text = (settings.title_away_text || '').trim()
    if (!text) return
    const onVis = () => {
      document.title = document.hidden ? text : baseTitleRef.current
    }
    document.addEventListener('visibilitychange', onVis)
    return () => {
      document.removeEventListener('visibilitychange', onVis)
      document.title = baseTitleRef.current
    }
  }, [settings.title_away_text])

  // 站点标题（导航栏 / 标签页标题 / 页脚共用，置前供标题 effect 使用）
  const siteTitle = settings.site_title || 'MING·志'

  // 浏览器标签页标题：文章页优先自定义网页标题（pageTitle），其次文章标题；其余页面用站点名
  useEffect(() => {
    let title = siteTitle
    if (settings.site_subtitle) title = `${siteTitle} — ${settings.site_subtitle}`
    if (view.type === 'article' && article) {
      const pt = (article.pageTitle || '').trim()
      title = pt || `${article.title} — ${siteTitle}`
    }
    baseTitleRef.current = title
    document.title = title
  }, [view.type, article, siteTitle, settings.site_subtitle])

  const loadedArticleRef = useRef<string | null>(null)

  // 拉取文章正文（点击与直访共用）
  const loadArticle = useCallback(async (id: string) => {
    setArticleLoading(true)
    setNotFound(false)
    setArticle(null)
    try {
      setArticle(await apiFetch<ArticleFull>(`/api/articles/${encodeURIComponent(id)}`))
    } catch {
      setNotFound(true)
    } finally {
      setArticleLoading(false)
      window.scrollTo({ top: 0 })
    }
  }, [])

  const navigate = useCallback((to: string) => {
    const target = normalizePath(to)
    if (window.location.pathname === target) {
      window.scrollTo({ top: 0, behavior: 'smooth' })
      return
    }
    window.history.pushState({}, '', target)
    window.dispatchEvent(new Event(ROUTE_EVENT))
    window.scrollTo({ top: 0 })
  }, [])

  const openArticle = useCallback(
    async (idOrSlug: string) => {
      loadedArticleRef.current = idOrSlug
      navigate(`/posts/${idOrSlug}`)
      await loadArticle(idOrSlug)
    },
    [loadArticle, navigate],
  )

  // 直访 / 刷新 /posts/<id>（分享链接、无点击上下文）时自动加载
  useEffect(() => {
    if (view.type !== 'article') return
    if (loadedArticleRef.current === view.id) return
    loadedArticleRef.current = view.id
    loadArticle(view.id)
  }, [view, loadArticle])

  const goHome = useCallback(() => navigate('/'), [navigate])
  const goAbout = useCallback(() => navigate('/about'), [navigate])
  // 导航栏「关于」入口显隐（后台可关）
  const aboutEnabled = settings.about_enabled !== 'off'
  // 照片墙：前台导航入口开关（默认开启；后台「照片墙」分组管理照片夹与排序）
  const photosEnabled = settings.photos_enabled !== 'off'

  // 主题三档循环：跟随系统 → 浅色 → 深色
  const cycleTheme = useCallback(() => {
    const next = THEME_ORDER[(THEME_ORDER.indexOf(getThemePref()) + 1) % THEME_ORDER.length]
    setThemePref(next)
    setThemePrefState(next)
  }, [])

  // 右键菜单：随机文章
  const randomArticle = useCallback(async () => {
    try {
      const d = await apiFetch<RandomArticle>('/api/articles/random')
      if (d?.id) openArticle(d.slug || d.id)
    } catch {
      /* 暂无文章 */
    }
  }, [openArticle])

  const scrollToArticles = () =>
    listTopRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })

  // ============ 派生数据 ============
  const categories = Array.from(new Set(articles.map((a) => a.category || '未分类')))
  const filtered = category ? articles.filter((a) => (a.category || '未分类') === category) : articles
  // 首页文章列表三种布局：cards 卡片网格 / magazine 杂志期刊 / list 编号列表（默认 cards）
  const homeStyle =
    settings.home_style === 'list' || settings.home_style === 'magazine' ? settings.home_style : 'cards'
  const friends = useMemo(() => parseFriends(settings.friends), [settings.friends])
  const statDays = daysSince(settings.site_established)

  // 首页大图轮播列表：hero_images（JSON 数组）优先，其次旧版单图 hero_image，最后内置默认
  const heroImages = useMemo(() => {
    const raw = (settings.hero_images || '').trim()
    if (raw) {
      try {
        const arr = JSON.parse(raw)
        if (Array.isArray(arr)) return arr.map(String).filter(Boolean)
      } catch {
        /* 解析失败回退旧键位 */
      }
    }
    const legacy = (settings.hero_image || '').trim()
    if (legacy) return [legacy]
    return ['/hero.jpg', '/hero-2.jpg', '/hero-3.jpg', '/hero-4.jpg']
  }, [settings.hero_images, settings.hero_image])
  const tagCount = useMemo(
    () =>
      new Set(
        articles
          .flatMap((a) => (a.tags || '').split(','))
          .map((t) => t.trim())
          .filter(Boolean),
      ).size,
    [articles],
  )

  // 社交链接：结构化条目（可自定义名称/链接/图标），未填链接的不展示
  const socials = useMemo(() => parseSocials(settings).filter((s) => s.url), [settings])
  // 展示预设：both 图标+文字（默认）/ icon 只显示图标 / text 只显示文字
  const socialDisplay =
    settings.social_display === 'icon' || settings.social_display === 'text'
      ? settings.social_display
      : 'both'

  const socialHref = (s: SocialEntry) => {
    if (/^(https?:\/\/|mailto:|tel:)/i.test(s.url)) return s.url
    // 纯邮箱地址自动补 mailto:
    if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s.url)) return `mailto:${s.url}`
    return s.url.startsWith('/') ? s.url : `https://${s.url}`
  }

  // 页脚附加行（备案号等）：文本 + 可选 URL 键值对，留空整条隐藏
  const footerLinks = useMemo(() => parseFooterLinks(settings), [settings])

  // 文章目录：提取正文 h2~h4（与 MarkdownView 渲染侧同一条锚点算法），后台可关
  const headings = useMemo(
    () => (view.type === 'article' && article ? extractHeadings(article.content) : []),
    [view.type, article],
  )
  const tocOpen = view.type === 'article' && settings.toc_enabled !== 'off' && headings.length > 0

  // 目录点击滚动（标题 CSS 已带 scroll-margin-top，贴齐导航栏下方）
  const scrollToHeading = useCallback((id: string) => {
    document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }, [])

  // 目录滚动高亮：扫过每个标题，最后一个已越过导航栏下方的即为当前章节
  useEffect(() => {
    if (!tocOpen) return
    const onScroll = () => {
      const offset = 110
      let current = ''
      for (const h of headings) {
        const el = document.getElementById(h.id)
        if (!el) continue
        if (el.getBoundingClientRect().top <= offset) current = h.id
        else break
      }
      setActiveHeading(current)
    }
    onScroll()
    window.addEventListener('scroll', onScroll, { passive: true })
    return () => window.removeEventListener('scroll', onScroll)
  }, [tocOpen, headings])

  // ============ 每日一言（数据源 hitokoto.cn，经 /api/hitokoto 同域代理） ============
  // - 当日缓存：localStorage 按日期存一条，同一天多访/刷新不重复拉取（「每日」语义）
  // - 点击卡片：换一条（重新拉取并更新当日缓存）
  // - 失败回退：后台可编辑的本地语录库 settings.quotes（按当天日期轮换）；两者皆空则隐藏区块
  interface Hitokoto {
    text: string
    from: string
    fromWho: string
  }
  const [hitokoto, setHitokoto] = useState<Hitokoto | null>(null)
  const [hitokotoLoading, setHitokotoLoading] = useState(false)
  const [localQuoteIdx, setLocalQuoteIdx] = useState<number | null>(null)
  const quoteList = useMemo(
    () => (settings.quotes || '').split('\n').map((s) => s.trim()).filter(Boolean),
    [settings.quotes],
  )
  const dayOfYear = Math.floor((Date.now() - new Date(new Date().getFullYear(), 0, 0).getTime()) / 86400000)
  const todayKey = () => {
    const d = new Date()
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
  }
  const fetchHitokoto = useCallback(async () => {
    setHitokotoLoading(true)
    const data = await apiFetchSafe<Hitokoto>('/api/hitokoto', {}, { text: '', from: '', fromWho: '' })
    setHitokotoLoading(false)
    if (data.text) {
      setHitokoto(data)
      try {
        localStorage.setItem(`bw-hitokoto-${todayKey()}`, JSON.stringify(data))
      } catch {
        /* 隐私模式等 localStorage 不可用时忽略 */
      }
    }
  }, [])
  // 首次挂载：优先读当日缓存，缓存未命中才拉取（当天内刷新页面一言不变）
  useEffect(() => {
    try {
      const cached = localStorage.getItem(`bw-hitokoto-${todayKey()}`)
      if (cached) {
        const parsed = JSON.parse(cached) as Hitokoto
        if (parsed?.text) {
          setHitokoto(parsed)
          return
        }
      }
    } catch {
      /* 忽略损坏缓存 */
    }
    void fetchHitokoto()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  // 展示数据：hitokoto 优先，失败回退本地语录库（点击换过用随机索引，否则按当天日期取）
  const localQuotePick = localQuoteIdx ?? dayOfYear
  const localQuote = quoteList.length
    ? quoteList[(((localQuotePick % quoteList.length) + quoteList.length) % quoteList.length)]
    : ''
  const quoteText = hitokoto?.text || localQuote
  const quoteSource = hitokoto?.text
    ? [hitokoto.from && `「${hitokoto.from}」`, hitokoto.fromWho].filter(Boolean).join(' · ')
    : ''
  const nextQuote = () => {
    // 点击换一条：优先拉 hitokoto 新一言；接口不可用且本地库有多条时随机换本地
    if (hitokoto?.text || !localQuote) {
      void fetchHitokoto()
      return
    }
    if (quoteList.length > 1) {
      let n = localQuotePick
      while (n === localQuotePick) n = Math.floor(Math.random() * quoteList.length)
      setLocalQuoteIdx(n)
    }
  }

  // 搜索热词（后台逗号分隔）
  const hotWords = useMemo(
    () => (settings.search_hot || '').split(',').map((s) => s.trim()).filter(Boolean).slice(0, 8),
    [settings.search_hot],
  )

  // ============ 音乐播放（播放逻辑后端化：Go 携 Cookie 代理第三方 API，前端只做渲染） ============
  const [musicTracks, setMusicTracks] = useState<MusicTrack[]>([])
  const [audioSrc, setAudioSrc] = useState('') // 当前曲目直链（服务端实时解析，有时效）
  const [musicIdx, setMusicIdx] = useState(0)
  const [musicPlaying, setMusicPlaying] = useState(false)
  const [musicTime, setMusicTime] = useState(0) // 当前播放位置（秒）
  const [musicDur, setMusicDur] = useState(0) // 当前曲目总时长（秒，元数据未载入为 0）
  const [musicNotice, setMusicNotice] = useState('') // 播放失败提示（版权限制/链接失效时明确告知，而非静默跳歌）
  const [musicPopOpen, setMusicPopOpen] = useState(false) // 方形音乐按键点击后浮现的信息面板
  // 播放模式：列表循环 / 单曲循环 / 随机（localStorage 持久化）
  const [musicMode, setMusicMode] = useState<PlayMode>('list')
  // 音量 0-1 与静音（localStorage 持久化；audio 单例在 volume/muted 变化时同步）
  const [musicVolume, setMusicVolume] = useState(1)
  const [musicMuted, setMusicMuted] = useState(false)
  const musicNoticeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const skipTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const audioRef = useRef<HTMLAudioElement | null>(null)
  const musicWrapRef = useRef<HTMLDivElement | null>(null)
  // wantPlayRef 记录「用户想播」意图：手动暂停即取消，出错跳曲/换曲后依它续播
  const wantPlayRef = useRef(false)
  const failStreakRef = useRef(0)

  // 展示位置：nav 导航栏内 / standalone 独立悬浮球 / both 两者（默认 both）
  const musicDisplay =
    settings.music_display === 'nav' || settings.music_display === 'standalone'
      ? settings.music_display
      : 'both'
  const musicOn = settings.music_enabled !== 'off' && musicTracks.length > 0
  const showNavMusic = musicOn && musicDisplay !== 'standalone'
  const showStandaloneMusic = musicOn && musicDisplay !== 'nav'
  const currentTrack = musicTracks[musicIdx]

  // 音乐基础数据来自 Go（/api/music/config，渲染数据，无 Cookie）：歌单曲目
  useEffect(() => {
    let alive = true
    apiFetchSafe<MusicConfig>('/api/music/config', {}, { hasCookie: false, hasMusicU: false, playlistId: '', tracks: [], updatedAt: '' })
      .then((cfg) => {
        if (!alive) return
        // 封面统一升级 https（历史导入数据可能是 http://，https 页面下会被 CSP 拦截）
        const list = (cfg.tracks || [])
          .filter((t) => t.name && t.id)
          .map((t) => ({ ...t, cover: String(t.cover || '').replace(/^http:\/\//i, 'https://') }))
        setMusicTracks(list)
        setMusicIdx((i) => Math.min(i, Math.max(0, list.length - 1)))
      })
      .catch(() => {})
    return () => {
      alive = false
    }
  }, [])

  useEffect(
    () => () => {
      if (musicNoticeTimerRef.current) clearTimeout(musicNoticeTimerRef.current)
      if (skipTimerRef.current) clearTimeout(skipTimerRef.current)
    },
    [],
  )

  // 播放失败提示：3.5s 自动清除
  const flashMusicNotice = useCallback((msg: string) => {
    setMusicNotice(msg)
    if (musicNoticeTimerRef.current) clearTimeout(musicNoticeTimerRef.current)
    musicNoticeTimerRef.current = setTimeout(() => setMusicNotice(''), 3500)
  }, [])

  // 播放模式 / 音量：localStorage 持久化（首挂载读取，变更即写回）
  useEffect(() => {
    try {
      const m = localStorage.getItem('bw-music-mode')
      if (m === 'one' || m === 'shuffle' || m === 'list') setMusicMode(m)
      const v = Number(localStorage.getItem('bw-music-volume'))
      if (Number.isFinite(v) && v >= 0 && v <= 1) setMusicVolume(v)
      if (localStorage.getItem('bw-music-muted') === '1') setMusicMuted(true)
    } catch {
      /* 隐私模式等 localStorage 不可用时忽略 */
    }
  }, [])
  useEffect(() => {
    try {
      localStorage.setItem('bw-music-mode', musicMode)
    } catch {
      /* ignore */
    }
  }, [musicMode])
  useEffect(() => {
    try {
      localStorage.setItem('bw-music-volume', String(musicVolume))
      localStorage.setItem('bw-music-muted', musicMuted ? '1' : '0')
    } catch {
      /* ignore */
    }
  }, [musicVolume, musicMuted])

  // 音量同步到 audio 单例（含切歌重建 audio 后重新同步）
  useEffect(() => {
    const a = audioRef.current
    if (!a) return
    a.volume = musicVolume
    a.muted = musicMuted
  }, [musicVolume, musicMuted, audioSrc])

  // 切歌：delta ±1 环形换曲（随机模式下「下一首」为随机跳曲）；换曲后依 wantPlayRef 自动续播（src 变更 effect 负责 play）
  const musicSkip = useCallback(
    (delta: number) => {
      setMusicIdx((i) => {
        const n = musicTracks.length
        if (n === 0) return 0
        if (musicMode === 'shuffle' && n > 1) {
          let r = i
          while (r === i) r = Math.floor(Math.random() * n)
          return r
        }
        return (i + delta + n) % n
      })
      setMusicTime(0)
      setMusicDur(0)
    },
    [musicTracks.length, musicMode],
  )

  // 点选歌单曲目：直接跳到该曲（依想播意图续播）
  const musicSelect = useCallback((i: number) => {
    setMusicIdx(i)
    setMusicTime(0)
    setMusicDur(0)
  }, [])

  // 播放模式循环切换：列表循环 → 单曲循环 → 随机
  const musicCycleMode = useCallback(() => {
    setMusicMode((m) => {
      const idx = PLAY_MODES.findIndex((p) => p.key === m)
      return PLAY_MODES[(idx + 1) % PLAY_MODES.length].key
    })
  }, [])

  // 曲目自然播完：单曲循环重播 / 随机跳曲 / 列表循环下一首
  const onAudioEnded = useCallback(() => {
    const a = audioRef.current
    if (musicMode === 'one' && a) {
      a.currentTime = 0
      void a.play().catch(() => {})
      return
    }
    musicSkip(1)
  }, [musicMode, musicSkip])

  // 播放 / 暂停
  const musicToggle = useCallback(() => {
    const a = audioRef.current
    if (!a || !currentTrack) return
    if (musicPlaying) {
      wantPlayRef.current = false
      a.pause()
    } else {
      wantPlayRef.current = true
      failStreakRef.current = 0
      void a.play().catch(() => {}) // 失败走 onError 统一处理
    }
  }, [musicPlaying, currentTrack])

  // 换曲后：实时解析第三方直链（无自建流代理；失败回退网易外链），重置进度并依「想播」意图续播
  // 注：audio 单例只要 musicOn && currentTrack 就常驻（src 可为空），避免
  // 「audio 未挂载 → 不解析直链 → audioSrc 恒空 → audio 永不挂载」的死锁
  useEffect(() => {
    if (!currentTrack) return
    setMusicTime(0)
    setMusicDur(0)
    let alive = true
    const songId = currentTrack.id
    if (songId) {
      resolveSongUrl(songId)
        .then((direct) => {
          if (!alive) return
          setAudioSrc(direct || neteaseOuterUrl(songId))
        })
        .catch(() => {
          if (!alive) return
          setAudioSrc(neteaseOuterUrl(songId))
        })
    }
    return () => {
      alive = false
    }
  }, [currentTrack?.id]) // eslint-disable-line react-hooks/exhaustive-deps

  // 直链就绪且用户想播：立即起播（src 变化后 effect 顺序保证 audio 已带新 src）
  useEffect(() => {
    const a = audioRef.current
    if (a && audioSrc && wantPlayRef.current) void a.play().catch(() => {})
  }, [audioSrc])

  // 信息面板开启时点击面板外区域关闭（面板含播放控制，避免误触页内元素）
  useEffect(() => {
    if (!musicPopOpen) return
    const onDocDown = (e: PointerEvent) => {
      if (musicWrapRef.current && !musicWrapRef.current.contains(e.target as Node)) {
        setMusicPopOpen(false)
      }
    }
    document.addEventListener('pointerdown', onDocDown)
    return () => document.removeEventListener('pointerdown', onDocDown)
  }, [musicPopOpen])

  // 播放失败：连跳整张歌单仍全失败则停下提示，否则自动切下一首
  const onAudioError = useCallback(() => {
    if (!wantPlayRef.current) return
    const next = failStreakRef.current + 1
    failStreakRef.current = next
    if (musicTracks.length > 0 && next < musicTracks.length) {
      flashMusicNotice(`《${currentTrack?.name || '曲目'}》无法播放（版权限制或链接失效），已切下一首`)
      if (skipTimerRef.current) clearTimeout(skipTimerRef.current)
      skipTimerRef.current = setTimeout(() => musicSkip(1), 400)
    } else {
      wantPlayRef.current = false
      setMusicPlaying(false)
      flashMusicNotice('歌单内暂无可播放曲目，请在后台更换歌单')
    }
  }, [musicTracks.length, currentTrack?.name, flashMusicNotice, musicSkip])

  // 进度百分比：音乐信息面板与独立播放器共用
  const musicPct = musicDur > 0 ? Math.min(100, (musicTime / musicDur) * 100) : 0

  // 歌词行点击跳播（独立播放器歌词区）
  const musicSeek = useCallback((sec: number) => {
    const a = audioRef.current
    if (!a) return
    try {
      a.currentTime = sec
      wantPlayRef.current = true
      void a.play().catch(() => {})
    } catch {
      /* 忽略非法进度 */
    }
  }, [])

  // ============ 导航音乐：搜索键左侧音乐胶囊（常驻通栏导航内，无方形样式） ============
  // - 暂停/播放均为胶囊：歌曲封面 + 曲名（无封面仅曲名），播放中追加均衡条；点击浮出信息面板（封面/进度/控制）
  const renderMusicButton = () => {
    if (!currentTrack) return null
    const navModeMeta = PLAY_MODES.find((m) => m.key === musicMode) ?? PLAY_MODES[0]
    const NavModeIcon = navModeMeta.icon

    const musicPop = musicPopOpen && (
      <div className="nav-music-pop" role="dialog" aria-label="音乐播放面板">
        <div className="nav-music-pop-head">
          {currentTrack.cover ? (
            <img src={currentTrack.cover} alt="" className="nav-music-pop-cover" draggable={false} />
          ) : (
            <span className="nav-music-pop-cover nav-music-pop-cover--empty" aria-hidden>
              <Music2 size={16} />
            </span>
          )}
          <div className="nav-music-pop-meta">
            <p className="nav-music-pop-name">{currentTrack.name}</p>
            <p className="nav-music-pop-artist">{currentTrack.artist || '未知歌手'}</p>
          </div>
        </div>
        <div className="nav-music-pop-progress" aria-hidden>
          <span style={{ width: `${musicPct}%` }} />
        </div>
        <div className="nav-music-pop-times">
          <span>{fmtMusicTime(musicTime)}</span>
          <span>{fmtMusicTime(musicDur)}</span>
        </div>
        <div className="nav-music-pop-controls">
          <button
            onClick={() => musicSkip(-1)}
            className="nav-music-pop-key"
            aria-label="上一首"
            title="上一首"
          >
            <SkipBack size={13} aria-hidden />
          </button>
          <button
            onClick={musicToggle}
            className="nav-music-pop-key nav-music-pop-key--toggle"
            aria-label={musicPlaying ? '暂停' : '播放'}
            title={musicPlaying ? '暂停' : '播放'}
          >
            {musicPlaying ? <Pause size={14} aria-hidden /> : <Play size={14} aria-hidden />}
          </button>
          <button
            onClick={() => musicSkip(1)}
            className="nav-music-pop-key"
            aria-label="下一首"
            title="下一首"
          >
            <SkipForward size={13} aria-hidden />
          </button>
        </div>
        {/* 模式切换 + 音量（紧凑行） */}
        <div className="nav-music-pop-extra">
          <button
            onClick={musicCycleMode}
            className="nav-music-pop-key nav-music-pop-key--mini"
            aria-label={`播放模式：${navModeMeta.label}，点击切换`}
            title={`播放模式：${navModeMeta.label}`}
          >
            <NavModeIcon size={11} aria-hidden />
          </button>
          <button
            onClick={() => setMusicMuted((m) => !m)}
            className="nav-music-pop-key nav-music-pop-key--mini"
            aria-label={musicMuted ? '取消静音' : '静音'}
            title={musicMuted ? '取消静音' : '静音'}
          >
            {musicMuted || musicVolume === 0 ? <VolumeX size={11} aria-hidden /> : <Volume2 size={11} aria-hidden />}
          </button>
          <input
            type="range"
            min={0}
            max={1}
            step={0.01}
            value={musicMuted ? 0 : musicVolume}
            onChange={(e) => setMusicVolume(Number(e.target.value))}
            className="music-vol music-vol--pop"
            style={{ '--vol-fill': `${(musicMuted ? 0 : musicVolume) * 100}%` } as React.CSSProperties}
            aria-label="音量"
          />
        </div>
        {musicNotice && <p className="nav-music-pop-notice">{musicNotice}</p>}
      </div>
    )

    return (
      <div ref={musicWrapRef} className="nav-music-wrap shrink-0">
        {/* 音乐胶囊：暂停/播放同构（播放中带均衡条） */}
        <button
          onClick={() => setMusicPopOpen((v) => !v)}
          className="island-music-capsule"
          aria-haspopup="dialog"
          aria-expanded={musicPopOpen}
          aria-label={`音乐：${currentTrack.name} — ${currentTrack.artist}`}
          title={`${currentTrack.name} — ${currentTrack.artist}`}
        >
          {/* 音乐胶囊：歌曲封面代替音符符号（无封面则仅剩曲名与均衡条） */}
          {currentTrack.cover ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={currentTrack.cover} alt="" className="capsule-cover" draggable={false} />
          ) : null}
          <span className="capsule-main">
            <span className="capsule-name">{currentTrack.name}</span>
          </span>
          {musicPlaying && (
            <span className="eq-bar eq-bar--mini" aria-hidden>
              <span />
              <span />
              <span />
            </span>
          )}
        </button>
        {musicPop}
      </div>
    )
  }

  return (
    <div className="min-h-screen flex flex-col">
      {/* 墨韵滤镜：湍流位移，让墨核/墨环边缘呈宣纸洇墨毛边（.ink-* 元素引用 #ink-roughen） */}
      <svg aria-hidden focusable="false" className="absolute w-0 h-0 overflow-hidden">
        <defs>
          <filter id="ink-roughen" x="-50%" y="-50%" width="200%" height="200%">
            <feTurbulence type="fractalNoise" baseFrequency="0.82" numOctaves="2" seed="7" result="n" />
            <feDisplacementMap in="SourceGraphic" in2="n" scale="4.5" />
          </filter>
        </defs>
      </svg>

      {/* 自定义右键菜单（后台可关） */}
      {settings.rightclick_enabled !== 'off' && (
        <RightClickMenu onSearch={() => setSearchOpen(true)} onRandom={randomArticle} />
      )}
      <SearchOverlay open={searchOpen} onClose={() => setSearchOpen(false)} onOpenArticle={openArticle} placeholder={settings.search_placeholder || ''} hotWords={hotWords} />

      {/* 阅读进度条（文章页，后台可关） */}
      {view.type === 'article' && settings.progress_enabled !== 'off' && (
        <div
          className="fixed top-0 left-0 h-[3px] bg-foreground z-[70]"
          style={{ width: `${progress}%` }}
          aria-hidden
        />
      )}

      {/* 回到顶部悬浮按钮（后台可关） */}
      {settings.backtop_enabled !== 'off' && showTop && (
        <button
          onClick={() => window.scrollTo({ top: 0, behavior: 'smooth' })}
          aria-label="回到顶部"
          title="回到顶部"
          className="bw-invert fixed bottom-6 right-6 z-[60] w-10 h-10 border border-foreground bg-background flex items-center justify-center"
        >
          <ArrowUp size={16} aria-hidden />
        </button>
      )}

      {/* ============ 顶部导航栏（借鉴 focalors.ltd）：常驻通栏液态玻璃，大图从磨砂后透出
          滚动仅轻微收窄+底描边浮现，无灵动岛形变；左站名+居中页面跳转 / 右音乐胶囊+搜索+模式切换 ============ */}
      <header className="nav-shell">
        <div className={`site-nav ${navScrolled ? 'site-nav--scrolled' : ''}`}>
          <div className="site-nav-inner">
            {/* 左：站点名 + 页面跳转（文字链接排版，当前页下划线常亮） */}
            <div className="nav-zone-left">
              <button onClick={goHome} className="nav-brand" title={siteTitle}>
                <span className="nav-site-name">{siteTitle}</span>
                <span className="nav-sub">{settings.site_subtitle || ''}</span>
              </button>
              <nav className="nav-links" aria-label="主导航">
                <button
                  onClick={goHome}
                  aria-current={view.type === 'home' ? 'page' : undefined}
                  className={`nav-link hover-line ${view.type === 'home' ? 'nav-link-active' : ''}`}
                >
                  首页
                </button>
                <button
                  onClick={() => navigate('/archive')}
                  aria-current={view.type === 'archive' ? 'page' : undefined}
                  className={`nav-link hover-line ${view.type === 'archive' ? 'nav-link-active' : ''}`}
                >
                  归档
                </button>
                {photosEnabled && (
                  <button
                    onClick={() => navigate('/photos')}
                    aria-current={view.type === 'photos' ? 'page' : undefined}
                    className={`nav-link hover-line ${view.type === 'photos' ? 'nav-link-active' : ''}`}
                  >
                    照片墙
                  </button>
                )}
                {aboutEnabled && (
                  <button
                    onClick={goAbout}
                    aria-current={view.type === 'about' ? 'page' : undefined}
                    className={`nav-link hover-line ${view.type === 'about' ? 'nav-link-active' : ''}`}
                  >
                    关于
                  </button>
                )}
              </nav>
            </div>
            {/* 右：音乐胶囊（搜索左侧） + 搜索 + 模式切换 */}
            <div className="nav-zone-right">
              {showNavMusic && (
                <div className="nav-zone-music" aria-live="polite">
                  {renderMusicButton()}
                </div>
              )}
              <button
                onClick={() => setSearchOpen(true)}
                className="nav-pill"
                aria-label="搜索文章（Ctrl / Cmd + K）"
                title="搜索（Ctrl / Cmd + K）"
              >
                <Search size={14} aria-hidden />
              </button>
              <button
                onClick={cycleTheme}
                className="nav-pill"
                aria-label={`主题：${THEME_META[themePref].label}，点击切换下一档`}
                title={`主题：${THEME_META[themePref].label}`}
              >
                {(() => {
                  const Icon = THEME_META[themePref].icon
                  return <Icon size={14} aria-hidden />
                })()}
              </button>
            </div>
          </div>
        </div>
      </header>

      {/* 音频单例（引擎在 blog-app，方形按键面板/悬浮播放器均为纯展示）；播放位置 both 时悬浮球与导航按键并存
          常驻挂载（src 解析前为空）：直链解析 effect 依赖 audioRef 存在 */}
      {musicOn && currentTrack && (
        <audio
          ref={audioRef}
          src={audioSrc || undefined}
          preload="metadata"
          hidden
          onTimeUpdate={(e) => setMusicTime(e.currentTarget.currentTime)}
          onLoadedMetadata={(e) => setMusicDur(e.currentTarget.duration || 0)}
          onDurationChange={(e) => setMusicDur(e.currentTarget.duration || 0)}
          onPlaying={() => {
            wantPlayRef.current = true
            failStreakRef.current = 0
            setMusicPlaying(true)
            setMusicNotice('')
          }}
          onPause={() => setMusicPlaying(false)}
          onEnded={onAudioEnded}
          onError={onAudioError}
        />
      )}
      {/* 独立悬浮播放器（后台 music_display = standalone / both 时显示） */}
      {showStandaloneMusic && currentTrack && (
        <StandaloneMusic
          track={currentTrack}
          playing={musicPlaying}
          time={musicTime}
          dur={musicDur}
          notice={musicNotice}
          tracks={musicTracks}
          trackIdx={musicIdx}
          volume={musicVolume}
          muted={musicMuted}
          mode={musicMode}
          onToggle={musicToggle}
          onSkip={musicSkip}
          onSeek={musicSeek}
          onVolume={setMusicVolume}
          onToggleMute={() => setMusicMuted((m) => !m)}
          onCycleMode={musicCycleMode}
          onSelectTrack={musicSelect}
        />
      )}

      {/* ============ 主内容（视图切换淡入上浮动画；key 变化触发重放） ============ */}
      <main className="flex-1">
        <div key={view.type === 'article' ? `article-${view.id}` : view.type} className="view-enter">
        {view.type === 'home' && (
          <>
            <Hero
              title={settings.hero_title || siteTitle}
              desc={settings.hero_desc || ''}
              label={settings.hero_label || ''}
              labelMode={toLabelMode(settings.hero_label_mode)}
              images={heroImages}
              autoplay={settings.hero_autoplay !== 'off'}
              intervalSec={parseInt(settings.hero_interval || '6', 10) || 6}
              heightVh={parseInt(settings.hero_height || '68', 10) || 68}
              overlayPct={parseFloat(settings.hero_overlay || '42') || 42}
              coverNav={settings.hero_cover_enabled !== 'off'}
              typewriter={settings.hero_typewriter !== 'off'}
              cta={settings.hero_cta || ''}
              onScrollDown={scrollToArticles}
            />

            {/* 公告栏：跑马灯随主题黑白切换（亮色白底黑框 / 暗色黑底白框），悬停暂停 */}
            {settings.announcement && (
              <div className="border-y border-foreground bg-background text-foreground">
                <div className="max-w-6xl mx-auto px-6 h-11 flex items-center gap-3">
                  <span className="flex items-center gap-1.5 font-mono text-xs tracking-widest shrink-0 border border-current px-2 py-0.5">
                    <Megaphone size={12} aria-hidden />
                    公告
                  </span>
                  <div className="bw-marquee font-mono text-sm" aria-label="公告内容">
                    <span
                      className="bw-marquee-inner"
                      style={{ animationDuration: `${Math.min(60, Math.max(5, parseInt(settings.announcement_speed || '22', 10) || 22))}s` }}
                    >
                      {settings.announcement}
                    </span>
                  </div>
                </div>
              </div>
            )}

            {/* 每日一言（hitokoto.cn，当日缓存；点击换一条；接口不可用回退本地语录库） */}
            {settings.quotes_enabled !== 'off' && quoteText && (
              <div className="max-w-6xl mx-auto px-6 pt-10">
                <button
                  onClick={nextQuote}
                  disabled={hitokotoLoading}
                  className="w-full border border-foreground px-6 py-6 text-center transition-colors hover:bg-muted/60 disabled:opacity-60"
                  aria-live="polite"
                >
                  <p className="bw-label mb-3 flex items-center justify-center gap-2">
                    <Quote size={12} aria-hidden />
                    每日一言 · HITOKOTO
                  </p>
                  <p className="text-lg md:text-2xl font-bold tracking-tight">
                    「{hitokotoLoading ? '正在取一句话……' : quoteText}」
                  </p>
                  {quoteSource && !hitokotoLoading && (
                    <p className="mt-3 font-mono text-xs text-muted-foreground">—— {quoteSource}</p>
                  )}
                </button>
              </div>
            )}

            {/* 数据统计条（后台可关） */}
            {settings.show_stats !== 'off' && (
            <div className="max-w-6xl mx-auto px-6 pt-10">
              <div className="grid grid-cols-2 md:grid-cols-4 border border-foreground">
                {[
                  { icon: FileText, value: String(articles.length), label: '文章 / POSTS', cls: 'border-b md:border-b-0 md:border-r' },
                  { icon: Layers, value: String(categories.length), label: '分类 / CATEGORIES', cls: 'border-b border-l md:border-b-0 md:border-l-0 md:border-r' },
                  { icon: Hash, value: String(tagCount), label: '标签 / TAGS', cls: 'md:border-r' },
                  {
                    icon: CalendarDays,
                    value: statDays !== null ? `${statDays} 天` : '—',
                    label: '建站 / SINCE',
                    cls: 'border-l md:border-l-0',
                  },
                ].map((s) => (
                  <div key={s.label} className={`border-foreground flex items-center gap-4 p-5 ${s.cls}`}>
                    <span className="border border-foreground w-10 h-10 flex items-center justify-center shrink-0">
                      <s.icon size={17} aria-hidden />
                    </span>
                    <div className="min-w-0">
                      <p className="text-2xl font-black tabular-nums leading-none">{s.value}</p>
                      <p className="bw-label mt-1.5 truncate">{s.label}</p>
                    </div>
                  </div>
                ))}
              </div>
            </div>
            )}

            {/* 文章列表 */}
            <div ref={listTopRef} className="max-w-6xl mx-auto px-6 py-14 scroll-mt-16">
              <div className="flex flex-wrap items-center justify-between gap-4 mb-8">
                <h2 className="text-2xl md:text-3xl font-black tracking-tight">
                  全部文章 <span className="bw-label ml-3">{filtered.length} POSTS</span>
                </h2>
                <div className="flex flex-wrap gap-2">
                  <button
                    onClick={() => navigate('/archive')}
                    title="按日 / 周 / 月 / 年 / 分类浏览全站文章"
                    className="bw-invert border border-foreground px-3 py-1.5 text-xs font-mono tracking-wider flex items-center gap-1.5"
                  >
                    <CalendarDays size={12} aria-hidden />
                    归档
                  </button>
                  <button
                    onClick={() => setCategory('')}
                    className={`bw-invert border border-foreground px-3 py-1.5 text-xs font-mono tracking-wider ${
                      !category ? 'bg-foreground text-background' : ''
                    }`}
                  >
                    全部
                  </button>
                  {categories.map((c) => (
                    <button
                      key={c}
                      onClick={() => setCategory(c)}
                      className={`bw-invert border border-foreground px-3 py-1.5 text-xs font-mono tracking-wider ${
                        category === c ? 'bg-foreground text-background' : ''
                      }`}
                    >
                      {c}
                    </button>
                  ))}
                </div>
              </div>

              {homeStyle === 'cards' ? (
                /* ---- 布局一 · 卡片网格：首篇通栏 LATEST，其余双列，悬停整卡反转 ---- */
                <div className="grid md:grid-cols-2 gap-4">
                  {filtered.map((a, i) => (
                    <button
                      key={a.id}
                      onClick={() => openArticle(a.slug || a.id)}
                      className={`bw-invert group text-left border border-foreground p-6 md:p-7 flex flex-col gap-3 ${
                        i === 0 ? 'md:col-span-2 md:p-9' : ''
                      }`}
                    >
                      <div className="flex items-center justify-between gap-3">
                        <span className="font-mono text-xs tracking-widest opacity-50">
                          {String(i + 1).padStart(2, '0')} / {a.category || '未分类'}
                        </span>
                        {i === 0 && (
                          <span className="border border-current px-2 py-0.5 text-[10px] font-mono tracking-[0.2em]">
                            LATEST
                          </span>
                        )}
                      </div>
                      <h3
                        className={`hover-line w-fit font-bold tracking-tight leading-snug ${
                          i === 0 ? 'text-2xl md:text-4xl' : 'text-xl'
                        }`}
                      >
                        {a.title}
                      </h3>
                      {a.summary && (
                        <p
                          className={`text-sm leading-relaxed opacity-70 ${
                            i === 0 ? 'line-clamp-3 max-w-3xl' : 'line-clamp-2'
                          }`}
                        >
                          {a.summary}
                        </p>
                      )}
                      <div className="mt-auto flex items-center justify-between gap-3 pt-3 border-t border-current/20">
                        <span className="font-mono text-xs opacity-60">{fmtDate(a.createdAt)}</span>
                        {a.tags && (
                          <span className="font-mono text-xs opacity-60 truncate">{a.tags}</span>
                        )}
                      </div>
                    </button>
                  ))}
                </div>
              ) : homeStyle === 'magazine' ? (
                /* ---- 布局二 · 杂志期刊：头条通栏 + 三栏报纸排（栏间细分隔线） ---- */
                <div>
                  {filtered.length > 0 && (
                    <div className="border-t-[3px] border-b border-foreground">
                      {filtered.slice(0, 1).map((a) => (
                        <button
                          key={a.id}
                          onClick={() => openArticle(a.slug || a.id)}
                          className="bw-invert group w-full text-left px-2 md:px-8 py-10 md:py-14 border-b-[3px] border-foreground hover:bg-muted/50 transition-colors"
                        >
                          <p className="bw-label flex flex-wrap items-center gap-x-4 gap-y-1.5">
                            <span className="border border-current px-2 py-0.5 tracking-[0.2em]">FEATURE</span>
                            <span>{a.category || '未分类'}</span>
                            <span className="opacity-60">{fmtDate(a.createdAt)}</span>
                          </p>
                          <h3 className="hover-line w-fit mt-5 text-3xl md:text-5xl font-black tracking-tight leading-[1.1]">
                            {a.title}
                          </h3>
                          {a.summary && (
                            <p className="mt-5 text-sm md:text-base leading-relaxed opacity-70 max-w-3xl line-clamp-3">
                              {a.summary}
                            </p>
                          )}
                          <p className="bw-label mt-6 flex items-center gap-1.5">
                            继续阅读 <ArrowUpRight size={12} aria-hidden className="transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5" />
                          </p>
                        </button>
                      ))}
                    </div>
                  )}
                  {filtered.length > 1 && (
                    <div className="grid md:grid-cols-3 border-b border-foreground divide-y divide-input md:divide-y-0 md:divide-x md:divide-foreground">
                      {filtered.slice(1).map((a, i) => (
                        <button
                          key={a.id}
                          onClick={() => openArticle(a.slug || a.id)}
                          className="bw-invert group text-left p-6 md:p-7 hover:bg-muted/50 transition-colors"
                        >
                          <p className="bw-label flex items-center gap-3">
                            <span className="text-base font-black tabular-nums opacity-40">
                              {String(i + 2).padStart(2, '0')}
                            </span>
                            <span className="truncate">{a.category || '未分类'}</span>
                          </p>
                          <h3 className="hover-line w-fit mt-3 text-lg font-bold tracking-tight leading-snug">
                            {a.title}
                          </h3>
                          {a.summary && (
                            <p className="mt-2.5 text-[13px] leading-relaxed opacity-70 line-clamp-3">{a.summary}</p>
                          )}
                          <p className="bw-label mt-4">
                            {fmtDate(a.createdAt)}
                            {a.tags ? ` · ${a.tags}` : ''}
                          </p>
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              ) : (
                /* ---- 布局三 · 编号列表：编辑部风 ---- */
                <div className="border-t border-foreground">
                  {filtered.map((a, i) => (
                    <button
                      key={a.id}
                      onClick={() => openArticle(a.slug || a.id)}
                      className="group w-full text-left py-7 border-b border-input grid grid-cols-[auto_1fr] gap-5 md:gap-8 items-baseline hover:bg-muted/60 transition-colors px-2 -mx-2"
                    >
                      <span className="font-mono text-2xl md:text-3xl text-muted-foreground/50 w-12 tabular-nums">
                        {String(i + 1).padStart(2, '0')}
                      </span>
                      <div className="min-w-0">
                        <div className="flex items-baseline gap-3 flex-wrap">
                          <h3 className="hover-line w-fit text-xl md:text-2xl font-bold tracking-tight">
                            {a.title}
                          </h3>
                          <span className="bw-label">{a.category || '未分类'}</span>
                        </div>
                        {a.summary && (
                          <p className="text-muted-foreground mt-2 leading-relaxed max-w-3xl line-clamp-2">
                            {a.summary}
                          </p>
                        )}
                        <p className="bw-label mt-3">
                          {fmtDate(a.createdAt)}
                          {a.tags ? ` · ${a.tags}` : ''}
                        </p>
                      </div>
                    </button>
                  ))}
                </div>
              )}

              {filtered.length === 0 && (
                <p className="py-16 text-center font-mono text-sm text-muted-foreground">
                  这里还什么都没有。
                </p>
              )}
            </div>

            {/* 友情链接：有链接 → 可点击跳转；链接留空 → 仅展示名称文字，无跳转 */}
            {friends.length > 0 && (
              <div className="max-w-6xl mx-auto px-6 pb-16">
                <h2 className="text-2xl md:text-3xl font-black tracking-tight">
                  {settings.friends_title || '友情链接'} <span className="bw-label ml-3">FRIENDS</span>
                </h2>
                <div className="flex flex-wrap gap-3 mt-6">
                  {friends.map((f, i) =>
                    f.url ? (
                      <a
                        key={i}
                        href={f.url}
                        target="_blank"
                        rel="noreferrer"
                        className="bw-invert border border-foreground px-4 py-2 text-sm font-mono flex items-center gap-2"
                      >
                        {f.name}
                        <ArrowUpRight size={14} aria-hidden />
                      </a>
                    ) : (
                      <span
                        key={i}
                        title="未设置链接"
                        className="border border-input px-4 py-2 text-sm font-mono text-muted-foreground opacity-70 cursor-default select-none flex items-center"
                      >
                        {f.name}
                      </span>
                    ),
                  )}
                </div>
              </div>
            )}
          </>
        )}

        {view.type === 'article' && (
          <div className="max-w-6xl mx-auto px-6 py-14">
            <div className="flex justify-center gap-8">
              {/* 正文列：居中头部（标题 / 标签 / 日期，借鉴 yysuni 文章详情排版） */}
              <div className="min-w-0 w-full max-w-3xl">
                <button
                  onClick={goHome}
                  className="bw-invert border border-foreground px-4 py-2 text-sm font-mono mb-10 flex items-center gap-2 w-fit"
                >
                  <ArrowLeft size={14} aria-hidden /> 返回首页
                </button>

                {articleLoading && <p className="bw-label">加载中…</p>}

                {notFound && (
                  <NotFoundView
                    compact
                    onHome={goHome}
                    logo={settings.notfound_logo}
                    code={settings.notfound_code}
                    title={settings.notfound_title}
                    message={settings.notfound_text}
                    hint={settings.notfound_hint}
                    buttonText={settings.notfound_button}
                  />
                )}

                {article && (
                  <article>
                    <header className="text-center">
                      <h1 className="text-2xl md:text-4xl font-black tracking-tight leading-tight">
                        {article.title}
                      </h1>
                      {article.tags && (
                        <div className="mt-4 flex flex-wrap items-center justify-center gap-x-4 gap-y-1.5">
                          {article.tags.split(',').map((t) => (
                            <span key={t} className="bw-label normal-case">
                              # {t.trim()}
                            </span>
                          ))}
                        </div>
                      )}
                      <p className="bw-label mt-3">
                        {article.category || '未分类'} · {fmtDate(article.createdAt)}
                        {settings.article_readtime_enabled !== 'off' &&
                          ` · 约 ${Math.max(1, Math.ceil(article.content.replace(/\s/g, '').length / 400))} 分钟`}
                      </p>
                    </header>
                    {/* 移动端摘要：右栏 lg 以下隐藏，摘要保留在正文头部不丢信息 */}
                    {article.summary && (
                      <p className="lg:hidden text-muted-foreground mt-6 leading-relaxed text-sm border-l-2 border-foreground pl-4">
                        {article.summary}
                      </p>
                    )}
                    <div className="h-px bg-foreground my-10" aria-hidden />
                    <MarkdownView content={article.content} />
                    {settings.article_suffix && (
                      <p className="mt-10 text-center font-mono text-sm text-muted-foreground border-t border-input pt-6">
                        {settings.article_suffix}
                      </p>
                    )}
                    {/* 评论区（后台可关；GitHub 登录或游客留言） */}
                    {settings.comments_enabled !== 'off' && (
                      <Comments articleId={article.id} authorGithub={settings.author_github || ''} />
                    )}
                  </article>
                )}
              </div>

              {/* 右侧栏：封面卡 / 摘要 / 目录 / 点赞（借鉴 yysuni blog-sidebar，lg 起随滚动吸顶） */}
              {article && (
                <aside className="hidden lg:block w-[220px] shrink-0">
                  <div className="sticky top-24 flex flex-col gap-5 max-h-[calc(100vh-7.5rem)] overflow-y-auto pb-2">
                    {/* 封面卡：点阵纹理 + 分类胶囊 */}
                    <div className="border border-foreground p-3">
                      <div className="dot-cover h-28 flex items-center justify-center">
                        <span className="border border-foreground bg-background px-4 py-1 text-xs font-mono tracking-[0.2em]">
                          {article.category || '未分类'}
                        </span>
                      </div>
                    </div>

                    {/* 摘要卡 */}
                    {article.summary && (
                      <div className="border border-foreground p-4">
                        <p className="bw-label mb-2">摘要 · SUMMARY</p>
                        <p className="text-[13px] leading-relaxed text-muted-foreground max-h-44 overflow-y-auto">
                          {article.summary}
                        </p>
                      </div>
                    )}

                    {/* 目录卡（正文无标题或后台关闭时不渲染），当前章节高亮 */}
                    {tocOpen && (
                      <div className="border border-foreground p-4">
                        <p className="bw-label mb-2.5 flex items-center gap-1.5">
                          <ListTree size={12} aria-hidden />
                          目录 · CONTENTS
                        </p>
                        <ul className="space-y-1">
                          {headings.map((h) => (
                            <li key={h.id}>
                              <button
                                onClick={() => scrollToHeading(h.id)}
                                className={`block w-full text-left text-[13px] leading-snug py-1 transition-colors ${
                                  h.level === 2 ? 'pl-2' : h.level === 3 ? 'pl-5 text-xs' : 'pl-8 text-xs'
                                } ${
                                  activeHeading === h.id
                                    ? 'text-foreground font-bold'
                                    : 'text-muted-foreground hover:text-foreground'
                                }`}
                              >
                                {h.text}
                              </button>
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}

                    {/* 点赞（后台可关） */}
                    {settings.like_enabled !== 'off' && (
                      <LikeButton articleKey={article.id} initialCount={article.likes ?? 0} />
                    )}
                  </div>
                </aside>
              )}
            </div>
          </div>
        )}

        {view.type === 'archive' && <ArchiveView onOpenArticle={openArticle} />}

        {view.type === 'photos' && <PhotoView settings={settings} />}

        {view.type === 'about' && (
          <AboutView settings={settings} onHome={goHome} />
        )}

        {view.type === 'admin' && (
          <Admin
            settings={settings}
            onSettingsSaved={loadSettings}
            onExit={goHome}
          />
        )}

        {view.type === '404' && (
          <div className="max-w-3xl mx-auto px-6">
            <NotFoundView
              onHome={goHome}
              logo={settings.notfound_logo}
              code={settings.notfound_code}
              title={settings.notfound_title}
              message={settings.notfound_text}
              hint={settings.notfound_hint}
              buttonText={settings.notfound_button}
            />
          </div>
        )}
        </div>
      </main>

      {/* 图片灯箱：正文图片点击全屏预览（全局事件委托） */}
      <Lightbox />

      {/* ============ 页脚（精简单行版；照片墙 / 后台管理页不展示） ============ */}
      {view.type !== 'photos' && view.type !== 'admin' && (
      <footer className="mt-auto border-t border-foreground bg-background">
        <div className="max-w-6xl mx-auto px-6 py-5 flex flex-col sm:flex-row items-center justify-between gap-3">
          {/* 左：版权行（后台可自定义，留空用默认） */}
          <p className="bw-label shrink-0">
            {settings.footer_copyright || `© ${new Date().getFullYear()} ${settings.author_name || siteTitle}`}
          </p>
          {/* 右：附加行（备案号等） + 社交链接（紧凑单行；展示预设沿用后台设置） */}
          <div className="flex flex-wrap items-center justify-center gap-x-4 gap-y-2">
            {footerLinks.map((l, i) =>
              l.url ? (
                <a
                  key={i}
                  href={l.url}
                  target="_blank"
                  rel="noreferrer"
                  className="bw-label opacity-60 hover:opacity-100 hover-line transition-opacity"
                >
                  {l.label}
                </a>
              ) : (
                <span key={i} className="bw-label opacity-60">
                  {l.label}
                </span>
              ),
            )}
            {socials.length > 0 && (
              <div className="flex items-center gap-1.5">
                {socials.map((s) => (
                  <a
                    key={`${s.label}-${s.url}`}
                    href={socialHref(s)}
                    target={socialHref(s).startsWith('/') ? undefined : '_blank'}
                    rel="noreferrer"
                    aria-label={s.label}
                    title={s.label}
                    className={`bw-invert border border-foreground h-8 flex items-center justify-center text-xs font-mono ${
                      socialDisplay === 'icon' ? 'w-8 shrink-0' : 'px-2.5 gap-1.5'
                    }`}
                  >
                    {socialDisplay !== 'text' && <SocialIcon entry={s} />}
                    {socialDisplay !== 'icon' && s.label}
                  </a>
                ))}
              </div>
            )}
          </div>
        </div>
      </footer>
      )}
    </div>
  )
}
