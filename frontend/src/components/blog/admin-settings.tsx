'use client'

/**
 * 后台设置页：分组面板化 —— 13 个子分组（账号 / 基础 / 大图 / 首页 / 文章 / 关于 / 404 / 交互 / 趣味 / 音乐 / 照片墙 / 社交 / 页脚）
 * 左侧分组导航（移动端横滚 / 桌面端竖栏），右侧仅渲染当前分组，避免单页过长
 * Hero 轮播管理：图片列表拖拽排序、全部可删、多选上传、URL 添加、预设快加、自动滚动
 * 友链/社交：左名称（文字）右链接的行式编辑器
 * 结构变化即时保存；文案/行为参数随「保存站点设置」统一提交
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  Check,
  CircleAlert,
  CircleUserRound,
  ExternalLink,
  FileQuestion,
  FileText,
  GripVertical,
  ImagePlus,
  Images,
  Info,
  LayoutGrid,
  Link2,
  ListOrdered,
  Loader2,
  MessageSquare,
  Megaphone,
  MousePointerClick,
  Music,
  Plus,
  QrCode,
  RefreshCcw,
  Save,
  Trash2,
  Type,
  UserRound,
  X,
} from 'lucide-react'
import NotFoundView from '@/components/blog/not-found-view'
import { ABOUT_SECTION_ICONS, aboutSectionIcon } from '@/lib/about-icons'
import { LANG_ICONS, LangIcon, matchLangIcon } from '@/lib/lang-icons'
import { SOCIAL_PRESETS, SocialIcon } from '@/components/blog/social-icon'
import { apiFetch, ApiError } from '@/lib/api-client'
import {
  fetchLoginStatus,
  fetchPlaylistTracks,
  fetchQrCheck,
  fetchQrImage,
  fetchQrKey,
  fetchUserPlaylists,
  type NeteasePlaylist,
} from '@/lib/music-api'
import type { GithubConfig, MusicConfig, SiteSettings, UploadFile } from '@/types'

interface Props {
  username: string
  settings: Record<string, string>
  onCredentialsChanged: (username: string) => void
  onSettingsSaved: () => void
  /** 受控模式：外部（主侧边栏）指定当前分组，隐藏内置分组导航；缺省时组件自管 */
  sec?: SectionKey
  onSecChange?: (k: SectionKey) => void
}

const inputCls =
  'w-full bg-transparent border border-input px-3 py-2.5 text-sm outline-none focus:border-foreground transition-colors'

const textCls =
  'w-full bg-transparent border border-input px-3 py-2.5 text-sm outline-none focus:border-foreground transition-colors resize-y leading-relaxed'

// 内置 hero 预设图（黑白摄影）
const HERO_PRESETS = [
  { value: '/hero.jpg', label: '雪湖栈桥' },
  { value: '/hero-2.jpg', label: '预设 A' },
  { value: '/hero-3.jpg', label: '预设 B' },
  { value: '/hero-4.jpg', label: '预设 C' },
]

const HERO_DEFAULTS = HERO_PRESETS.map((p) => p.value)

// 角标内容模式：自定义文案，或三种实时预设（日期 / 时间 / 日期+时间）
const HERO_LABEL_MODES = [
  { value: 'custom', label: '自定义文案' },
  { value: 'date', label: '当前日期' },
  { value: 'time', label: '当前时间' },
  { value: 'datetime', label: '日期 + 时间' },
] as const

// 社交平台占位提示（新编辑器已不直接使用旧键，仅作迁移清空参考）

  // 解析 hero_images（JSON 数组），回退旧版单图 hero_image，最后取内置默认
function parseHeroList(settings: Record<string, string>): string[] {
  const raw = (settings.hero_images || '').trim()
  if (raw) {
    try {
      const arr = JSON.parse(raw)
      if (Array.isArray(arr)) return arr.map(String).filter(Boolean)
    } catch {
      /* 解析失败走旧键位 */
    }
  }
  const legacy = (settings.hero_image || '').trim()
  if (legacy) return [legacy]
  return HERO_DEFAULTS
}

// ============ 友链结构化编辑：左名称右链接 ============
interface FriendRow {
  name: string
  url: string
}

// 存储格式保持兼容：每行「名称|链接」；无分隔符旧行按整行名称处理
function parseFriendRows(raw: string | undefined): FriendRow[] {
  if (!raw) return []
  return raw
    .split('\n')
    .map((line) => {
      const i = line.indexOf('|')
      if (i === -1) return { name: line.trim(), url: '' }
      return { name: line.slice(0, i).trim(), url: line.slice(i + 1).trim() }
    })
    .filter((r) => r.name || r.url)
}

function serializeFriendRows(rows: FriendRow[]): string {
  return rows
    .map((r) => `${r.name.trim()}|${r.url.trim()}`)
    .filter((line) => line !== '|')
    .join('\n')
}

// 社交链接：结构化条目（JSON 存储于 social_links；名称/链接/图标均可自定义）
interface SocialRow {
  label: string
  url: string
  icon: string
}

interface LinkRow {
  label: string
  url: string
}

// 解析 social_links JSON（后台编辑用）；无 JSON 时回退旧版四键（含未填条目，便于补填迁移）
function parseSocialRows(settings: Record<string, string>): SocialRow[] {
  const raw = (settings.social_links || '').trim()
  if (raw) {
    try {
      const arr: unknown = JSON.parse(raw)
      if (Array.isArray(arr)) {
        return arr.map((o) => {
          const row = (o ?? {}) as Record<string, unknown>
          return {
            label: String(row.label ?? ''),
            url: String(row.url ?? ''),
            icon: String(row.icon ?? ''),
          }
        })
      }
    } catch {
      /* 回退旧键 */
    }
  }
  return [
    { label: 'GitHub', url: settings.social_github || '', icon: '' },
    { label: '邮箱', url: settings.social_email || '', icon: '' },
    { label: 'Bilibili', url: settings.social_bilibili || '', icon: '' },
    { label: 'X / Twitter', url: settings.social_x || '', icon: '' },
  ]
}

function serializeSocialRows(rows: SocialRow[]): string {
  return JSON.stringify(
    rows
      .map((r) => ({ label: r.label.trim(), url: r.url.trim(), icon: r.icon.trim() }))
      .filter((r) => r.label || r.url || r.icon),
  )
}

// 解析 footer_links JSON；无 JSON 时回退旧版 icp_number（迁移为纯文本行）
function parseLinkRows(json: string | undefined, legacy: string | undefined): LinkRow[] {
  const raw = (json || '').trim()
  if (raw) {
    try {
      const arr: unknown = JSON.parse(raw)
      if (Array.isArray(arr)) {
        return arr.map((o) => {
          const row = (o ?? {}) as Record<string, unknown>
          return { label: String(row.label ?? ''), url: String(row.url ?? '') }
        })
      }
    } catch {
      /* 回退 legacy */
    }
  }
  const icp = (legacy || '').trim()
  return icp ? [{ label: icp, url: '' }] : []
}

function serializeLinkRows(rows: LinkRow[]): string {
  return JSON.stringify(
    rows
      .map((r) => ({ label: r.label.trim(), url: r.url.trim() }))
      .filter((r) => r.label || r.url),
  )
}

// 技术栈：结构化条目（JSON 存储于 about_skills；名称/说明/图标均可自定义，图标彩色显示）
interface SkillRow {
  name: string
  desc: string
  icon: string
}

// 解析 about_skills JSON；无 JSON 时回退旧版行式「名称|说明」（便于历史数据补图标）
function parseSkillRows(raw: string | undefined): SkillRow[] {
  const t = (raw || '').trim()
  if (t) {
    try {
      const arr: unknown = JSON.parse(t)
      if (Array.isArray(arr)) {
        return arr.map((o) => {
          const row = (o ?? {}) as Record<string, unknown>
          return {
            name: String(row.name ?? ''),
            desc: String(row.desc ?? ''),
            icon: String(row.icon ?? ''),
          }
        })
      }
    } catch {
      /* 回退旧版行式 */
    }
  }
  return (raw || '')
    .split('\n')
    .map((line) => {
      const s = line.trim()
      if (!s) return { name: '', desc: '', icon: '' }
      const i = s.indexOf('|')
      return i === -1
        ? { name: s, desc: '', icon: '' }
        : { name: s.slice(0, i).trim(), desc: s.slice(i + 1).trim(), icon: '' }
    })
}

function serializeSkillRows(rows: SkillRow[]): string {
  return JSON.stringify(
    rows
      .map((r) => ({ name: r.name.trim(), desc: r.desc.trim(), icon: r.icon.trim() }))
      .filter((r) => r.name || r.desc || r.icon),
  )
}

// 关于页自定义标题区块：标题样式与技术栈区一致（lucide 图标 + 黑体标题），正文 Markdown
interface AboutSectionRow {
  title: string
  icon: string
  body: string
}

function parseAboutSectionRows(raw: string | undefined): AboutSectionRow[] {
  const t = (raw || '').trim()
  if (!t) return []
  try {
    const arr: unknown = JSON.parse(t)
    if (!Array.isArray(arr)) return []
    return arr
      .map((o) => {
        const row = (o ?? {}) as Record<string, unknown>
        return {
          title: String(row.title ?? ''),
          icon: String(row.icon ?? ''),
          body: String(row.body ?? ''),
        }
      })
      .filter((r) => r.title || r.body)
  } catch {
    return []
  }
}

function serializeAboutSectionRows(rows: AboutSectionRow[]): string {
  return JSON.stringify(
    rows
      .map((r) => ({ title: r.title.trim(), icon: r.icon.trim(), body: r.body.trim() }))
      .filter((r) => r.title || r.body),
  )
}

// 经历时间线：每行「时间|事件」的通用键值对（与前台解析一致）
function parsePairRows(raw: string | undefined): LinkRow[] {
  if (!raw) return []
  return raw
    .split('\n')
    .map((line) => {
      const t = line.trim()
      if (!t) return { label: '', url: '' }
      const i = t.indexOf('|')
      if (i === -1) return { label: t, url: '' }
      return { label: t.slice(0, i).trim(), url: t.slice(i + 1).trim() }
    })
    .filter((r) => r.label || r.url)
}

function serializePairRows(rows: LinkRow[]): string {
  return rows
    .map((r) => `${r.label.trim()}|${r.url.trim()}`)
    .filter((line) => line !== '|')
    .join('\n')
}

const SITE_FIELDS = [
  // 基础
  'site_title',
  'site_subtitle',
  'author_name',
  'author_bio',
  'site_established',
  // 大图
  'hero_title',
  'hero_desc',
  'hero_label',
  'hero_label_mode',
  'hero_cta',
  'hero_autoplay',
  'hero_interval',
  'hero_height',
  'hero_overlay',
  'hero_typewriter',
  'hero_cover_enabled',
  // 首页
  'announcement',
  'announcement_speed',
  'show_stats',
  'home_style',
  'friends_title',
  // 文章页
  'article_suffix',
  'article_readtime_enabled',
  'toc_enabled',
  // 404 页面
  'notfound_text',
  'notfound_code',
  'notfound_title',
  'notfound_hint',
  'notfound_button',
  'notfound_logo',
  // 交互
  'rightclick_enabled',
  'backtop_enabled',
  'progress_enabled',
  'search_placeholder',
  'search_hot',
  // 彩蛋玩法
  'quotes_enabled',
  'quotes',
  'title_away_text',
  // 社交（social_links 新版结构化；四个旧键仅在保存时清空作迁移）
  'social_links',
  'social_display',
  'social_github',
  'social_email',
  'social_bilibili',
  'social_x',
  // 页脚
  'friends',
  'footer_text',
  'footer_copyright',
  'footer_links',
  'footer_powered_enabled',
  'icp_number',
  // 关于页
  'about_enabled',
  'about_title',
  'about_quote',
  'about_avatar',
  'about_intro',
  'about_stack_title',
  'about_skills',
  'about_timezone',
  'about_timeline_title',
  'about_timeline',
  'about_sections',
  // 评论
  'comments_enabled',
  'author_github',
  // 文章点赞 / 音乐播放
  'like_enabled',
  'music_enabled',
  'music_display',
  'music_playlist_id',
  'music_tracks',
] as const

type SiteState = Record<(typeof SITE_FIELDS)[number], string>

// ============ 设置分组 ============
export type SectionKey =
  | 'account'
  | 'basic'
  | 'hero'
  | 'home'
  | 'article'
  | 'photos'
  | 'about'
  | 'notfound'
  | 'features'
  | 'fun'
  | 'music'
  | 'social'
  | 'footer'

// 每个分组各自保存的字段集合（account 组独立走账号接口，不在此列）
const SECTION_FIELDS: Record<Exclude<SectionKey, 'account'>, readonly (typeof SITE_FIELDS)[number][]> = {
  basic: ['site_title', 'site_subtitle', 'author_name', 'author_bio', 'site_established'],
  hero: [
    'hero_title', 'hero_desc', 'hero_label', 'hero_label_mode', 'hero_cta',
    'hero_autoplay', 'hero_interval', 'hero_height', 'hero_overlay', 'hero_typewriter',
    'hero_cover_enabled',
  ],
  home: ['announcement', 'announcement_speed', 'show_stats', 'home_style', 'friends_title'],
  article: ['article_suffix', 'article_readtime_enabled', 'toc_enabled', 'comments_enabled', 'author_github'],
  about: [
    'about_enabled', 'about_title', 'about_quote', 'about_avatar', 'about_intro',
    'about_stack_title', 'about_skills', 'about_timezone', 'about_timeline_title', 'about_timeline',
    'about_sections',
  ],
  notfound: ['notfound_text', 'notfound_code', 'notfound_title', 'notfound_hint', 'notfound_button', 'notfound_logo'],
  features: ['rightclick_enabled', 'backtop_enabled', 'progress_enabled', 'search_placeholder', 'search_hot'],
  fun: ['quotes_enabled', 'quotes', 'title_away_text'],
  // 社交保存时同时清空旧版四键（值已迁移进 social_links）
  social: ['social_links', 'social_display', 'social_github', 'social_email', 'social_bilibili', 'social_x'],
  // 音乐：music_tracks 由「导入歌单」接口直接落库，保存条同步提交以防手改 JSON
  music: ['music_enabled', 'music_display', 'music_playlist_id', 'music_tracks'],
  // 照片墙由 PhotosCard 自管（photos_data 即时保存），无统一保存字段
  photos: [],
  // 页脚保存时同时清空旧版 icp_number（值已迁移进 footer_links）
  footer: ['friends', 'footer_text', 'footer_copyright', 'footer_links', 'footer_powered_enabled', 'icp_number'],
}

function readSite(settings: Record<string, string>): SiteState {
  const s = {} as SiteState
  for (const k of SITE_FIELDS) s[k] = settings[k] ?? ''
  if (!s.hero_height) s.hero_height = '68'
  if (!s.hero_overlay) s.hero_overlay = '42'
  if (!s.hero_typewriter) s.hero_typewriter = 'on'
  if (!s.hero_cover_enabled) s.hero_cover_enabled = 'on'
  if (!s.hero_autoplay) s.hero_autoplay = 'on'
  if (!s.hero_interval) s.hero_interval = '6'
  if (!s.hero_label_mode) s.hero_label_mode = 'custom'
  if (!s.home_style) s.home_style = 'cards'
  if (!s.announcement_speed) s.announcement_speed = '22'
  if (!s.show_stats) s.show_stats = 'on'
  if (!s.rightclick_enabled) s.rightclick_enabled = 'on'
  if (!s.backtop_enabled) s.backtop_enabled = 'on'
  if (!s.progress_enabled) s.progress_enabled = 'on'
  if (!s.article_readtime_enabled) s.article_readtime_enabled = 'on'
  if (!s.toc_enabled) s.toc_enabled = 'on'
  if (!s.social_display) s.social_display = 'both'
  if (!s.footer_powered_enabled) s.footer_powered_enabled = 'on'
  if (!s.quotes_enabled) s.quotes_enabled = 'on'
  if (!s.about_enabled) s.about_enabled = 'on'
  if (!s.about_stack_title) s.about_stack_title = '技术栈'
  if (!s.about_timezone) s.about_timezone = 'Asia/Shanghai'
  if (!s.about_timeline_title) s.about_timeline_title = '经历'
  if (!s.comments_enabled) s.comments_enabled = 'on'
  if (!s.music_enabled) s.music_enabled = 'on'
  if (!s.music_display) s.music_display = 'standalone'
  return s
}

// ============ 设置分组元信息（主侧边栏「站点设置」区直接复用） ============
export const SECTIONS: {
  key: SectionKey
  label: string
  en: string
  icon: typeof UserRound
  count?: number
}[] = [
  { key: 'account', label: '账号安全', en: 'ACCOUNT', icon: UserRound },
  { key: 'basic', label: '基础信息', en: 'BASIC', icon: CircleUserRound, count: 5 },
  { key: 'hero', label: '首页大图', en: 'HERO', icon: Images, count: 11 },
  { key: 'home', label: '首页布局', en: 'HOME', icon: LayoutGrid, count: 5 },
  { key: 'article', label: '文章与评论', en: 'ARTICLE', icon: FileText, count: 5 },
  { key: 'about', label: '关于页', en: 'ABOUT', icon: Info, count: 11 },
  { key: 'notfound', label: '404 页面', en: 'NOT FOUND', icon: FileQuestion, count: 6 },
  { key: 'features', label: '交互功能', en: 'FEATURES', icon: MousePointerClick, count: 5 },
  { key: 'fun', label: '趣味互动', en: 'FUN', icon: MessageSquare, count: 3 },
  { key: 'music', label: '音乐播放', en: 'MUSIC', icon: Music, count: 4 },
  { key: 'photos', label: '照片墙', en: 'PHOTOS', icon: Images, count: 2 },
  { key: 'social', label: '社交链接', en: 'SOCIAL', icon: Link2 },
  { key: 'footer', label: '友链与页脚', en: 'FOOTER', icon: ExternalLink },
] as { key: SectionKey; label: string; en: string; icon: typeof UserRound; count?: number }[]

// 分组卡片容器
function Card({
  icon: Icon,
  title,
  en,
  children,
}: {
  icon: typeof UserRound
  title: string
  en: string
  children: React.ReactNode
}) {
  return (
    <section className="border border-foreground/25 bg-card p-6 md:p-7 relative">
      {/* 顶缘强调线：卡片标题区上的一根细黑线，增强后台面板的层级感 */}
      <span className="absolute top-0 left-0 right-0 h-[2px] bg-foreground/70" aria-hidden />
      <div className="flex items-center gap-3 pb-4 mb-6 border-b border-input">
        <span className="border border-foreground bg-foreground text-background w-8 h-8 flex items-center justify-center shrink-0">
          <Icon size={15} aria-hidden />
        </span>
        <h3 className="font-black text-base tracking-tight">{title}</h3>
        <span className="bw-label ml-auto">{en}</span>
      </div>
      {children}
    </section>
  )
}

// ============ GitHub OAuth 应用配置卡（评论登录用；密钥仅服务端存储，永不回显） ============
function GitHubOAuthCard() {
  const [clientId, setClientId] = useState('')
  const [secret, setSecret] = useState('')
  const [hasSecret, setHasSecret] = useState(false)
  const [callbackUrl, setCallbackUrl] = useState('')
  const [loaded, setLoaded] = useState(false)
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)

  useEffect(() => {
    let alive = true
    apiFetch<GithubConfig>('/api/github-config')
      .then((d) => {
        setClientId(d?.clientId || '')
        setHasSecret(Boolean(d?.hasSecret))
        setCallbackUrl(d?.callbackUrl || '')
      })
      .catch(() => {})
      .finally(() => {
        if (alive) setLoaded(true)
      })
    return () => {
      alive = false
    }
  }, [])

  const save = async () => {
    setBusy(true)
    setMsg(null)
    try {
      // 已设置过 Secret 且本次留空 → 不携带 clientSecret 字段（保持不变）
      const keepSecret = hasSecret && !secret.trim()
      await apiFetch('/api/github-config', {
        method: 'PUT',
        body: {
          clientId: clientId.trim(),
          ...(keepSecret ? {} : { clientSecret: secret.trim() }),
        },
      })
      if (!keepSecret) setHasSecret(Boolean(secret.trim()))
      setMsg({ ok: true, text: 'GitHub OAuth 配置已保存' })
    } catch (err) {
      setMsg({ ok: false, text: err instanceof ApiError ? err.message : '保存失败，请检查网络' })
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="border border-input p-4 space-y-3">
      <p className="bw-label">GitHub 登录（OAuth 应用） · 评论身份自动带名称与头像</p>
      {loaded ? (
        <>
          <div className="grid sm:grid-cols-2 gap-3">
            <div>
              <label className="bw-label block mb-1.5">Client ID</label>
              <input
                className={inputCls}
                value={clientId}
                onChange={(e) => setClientId(e.target.value)}
                placeholder="GitHub OAuth App 的 Client ID"
              />
            </div>
            <div>
              <label className="bw-label block mb-1.5">Client Secret {hasSecret && '（已设置）'}</label>
              <input
                className={inputCls}
                type="password"
                value={secret}
                onChange={(e) => setSecret(e.target.value)}
                placeholder={hasSecret ? '已设置 —— 留空保持不变，填写则覆盖' : 'GitHub OAuth App 的 Secret'}
              />
            </div>
          </div>
          <div className="border border-dashed border-input px-3 py-2">
            <p className="bw-label">回调地址（填入 GitHub OAuth App 配置）</p>
            <p className="font-mono text-xs mt-1 break-all select-all">{callbackUrl || '加载中…'}</p>
          </div>
          <div className="flex items-center gap-4 flex-wrap">
            <button
              onClick={save}
              disabled={busy}
              className="bw-invert border border-foreground px-4 py-2 text-xs font-mono flex items-center gap-1.5 disabled:opacity-50"
            >
              {busy ? <Loader2 size={12} className="animate-spin" aria-hidden /> : <Save size={12} aria-hidden />}
              保存 OAuth 配置
            </button>
            {msg && (
              <p className={`font-mono text-xs flex items-center gap-1 ${msg.ok ? '' : 'text-muted-foreground'}`}>
                {msg.ok ? <Check size={12} strokeWidth={3} aria-hidden /> : <CircleAlert size={12} aria-hidden />}
                {msg.text}
              </p>
            )}
          </div>
          <p className="bw-label normal-case">
            配置步骤：GitHub → Settings → Developer settings → OAuth Apps → New，把上方回调地址原样填入
            Authorization callback URL（必须逐字符一致，含 https 与域名），再将 Client ID / Secret
            填到这里保存。经反向代理部署时上方回调地址已自动按外部域名生成。
          </p>
        </>
      ) : (
        <p className="bw-label">加载中…</p>
      )}
    </div>
  )
}

// ============ 照片墙管理：照片夹（自定义命名/拖拽排序）+ 照片（上传/URL/拖拽排序/介绍/时间） ============
// 数据存 settings.photos_data：[{ id, name, photos: [{ id, url, desc, at }] }]；
// desc = 照片介绍（前台时间轴/瀑布流卡片与灯箱配文）；at = 拍摄/收录时间（时间轴分组依据）
interface PhotoRow {
  id: string
  url: string
  desc?: string
  at?: string
}

interface PhotoAlbumRow {
  id: string
  name: string
  photos: PhotoRow[]
}

function newPhotoId(): string {
  return typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : `p${Date.now()}${Math.random().toString(36).slice(2, 8)}`
}

function parsePhotoAlbums(raw: string | undefined): PhotoAlbumRow[] {
  try {
    const arr = JSON.parse(raw || '[]')
    if (!Array.isArray(arr)) return []
    return arr
      .map((a) => ({
        id: String(a?.id ?? '') || newPhotoId(),
        name: String(a?.name ?? '').slice(0, 24) || '未命名照片夹',
        photos: (Array.isArray(a?.photos) ? a.photos : [])
          .map((p: unknown) => {
            const row = (p ?? {}) as Record<string, unknown>
            return {
              id: String(row.id ?? '') || newPhotoId(),
              url: String(row.url ?? '').slice(0, 500),
              desc: String(row.desc ?? '').slice(0, 200),
              at: String(row.at ?? ''),
            }
          })
          .filter((p: PhotoRow) => p.url),
      }))
      .filter((a) => a.id)
  } catch {
    return []
  }
}

function PhotosCard({ onSaved }: { onSaved: () => void }) {
  const [albums, setAlbums] = useState<PhotoAlbumRow[]>([])
  const [loaded, setLoaded] = useState(false)
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const [newName, setNewName] = useState('')
  const [urlDraft, setUrlDraft] = useState<Record<string, string>>({})
  const [uploading, setUploading] = useState(false)
  const albumDragFrom = useRef<number | null>(null)
  const photoDragFrom = useRef<{ albumId: string; idx: number } | null>(null)
  const [albumDragIdx, setAlbumDragIdx] = useState<number | null>(null)
  const [photoDragIdx, setPhotoDragIdx] = useState<string | null>(null) // `${albumId}:${idx}`
  const albumsRef = useRef<PhotoAlbumRow[]>([])
  const fileRef = useRef<HTMLInputElement>(null)
  const uploadTargetRef = useRef<string | null>(null)
  // 正在编辑的照片：{ albumId, photoId } —— 点击网格中的照片打开介绍/时间编辑卡
  const [editingPhoto, setEditingPhoto] = useState<{ albumId: string; photoId: string } | null>(null)

  useEffect(() => {
    let alive = true
    apiFetch<SiteSettings>('/api/settings')
      .then((d) => {
        const list = parsePhotoAlbums(d?.photos_data)
        setAlbums(list)
        albumsRef.current = list
      })
      .catch(() => {})
      .finally(() => {
        if (alive) setLoaded(true)
      })
    return () => {
      alive = false
    }
  }, [])

  // 任意结构变化即时保存（与首页大图一致的自动保存模式）
  const persist = useCallback(
    async (list: PhotoAlbumRow[]) => {
      albumsRef.current = list
      try {
        await apiFetch('/api/settings', {
          method: 'PUT',
          body: { photos_data: JSON.stringify(list) },
        })
        setMsg({ ok: true, text: '照片墙已保存，前台即时生效' })
        onSaved()
      } catch (err) {
        setMsg({ ok: false, text: err instanceof ApiError ? err.message : '保存失败，请检查网络' })
      }
    },
    [onSaved],
  )

  const mutate = (fn: (list: PhotoAlbumRow[]) => PhotoAlbumRow[]) => {
    const next = fn(albumsRef.current.map((a) => ({ ...a, photos: [...a.photos] })))
    setAlbums(next)
    void persist(next)
  }

  const addAlbum = () => {
    const name = newName.trim().slice(0, 24)
    if (!name) return
    mutate((list) => [...list, { id: newPhotoId(), name, photos: [] }])
    setNewName('')
  }

  const removeAlbum = (id: string) => {
    mutate((list) => list.filter((a) => a.id !== id))
  }

  const renameAlbum = (id: string, name: string) => {
    mutate((list) => list.map((a) => (a.id === id ? { ...a, name: name.slice(0, 24) || '未命名照片夹' } : a)))
  }

  // 相册拖拽排序
  const onAlbumDragStart = (i: number) => (e: React.DragEvent) => {
    albumDragFrom.current = i
    setAlbumDragIdx(i)
    e.dataTransfer.effectAllowed = 'move'
  }
  const onAlbumDragOver = (i: number) => (e: React.DragEvent) => {
    e.preventDefault()
    const from = albumDragFrom.current
    if (from === null || from === i) return
    mutate((list) => {
      const next = [...list]
      const [moved] = next.splice(from, 1)
      next.splice(i, 0, moved)
      return next
    })
    albumDragFrom.current = i
    setAlbumDragIdx(i)
  }
  const onAlbumDragEnd = () => {
    albumDragFrom.current = null
    setAlbumDragIdx(null)
  }

  // 照片拖拽排序（相册内）
  const onPhotoDragStart = (albumId: string, idx: number) => (e: React.DragEvent) => {
    photoDragFrom.current = { albumId, idx }
    setPhotoDragIdx(`${albumId}:${idx}`)
    e.dataTransfer.effectAllowed = 'move'
  }
  const onPhotoDragOver = (albumId: string, idx: number) => (e: React.DragEvent) => {
    e.preventDefault()
    const from = photoDragFrom.current
    if (!from || from.albumId !== albumId || from.idx === idx) return
    mutate((list) =>
      list.map((a) => {
        if (a.id !== albumId) return a
        const next = [...a.photos]
        const [moved] = next.splice(from.idx, 1)
        next.splice(idx, 0, moved)
        return { ...a, photos: next }
      }),
    )
    photoDragFrom.current = { albumId, idx }
    setPhotoDragIdx(`${albumId}:${idx}`)
  }
  const onPhotoDragEnd = () => {
    photoDragFrom.current = null
    setPhotoDragIdx(null)
  }

  const addByUrl = (albumId: string) => {
    const url = (urlDraft[albumId] || '').trim().slice(0, 500)
    if (!url) return
    mutate((list) => list.map((a) => (a.id === albumId ? { ...a, photos: [...a.photos, { id: newPhotoId(), url, at: new Date().toISOString() }] } : a)))
    setUrlDraft((prev) => ({ ...prev, [albumId]: '' }))
  }

  const removePhoto = (albumId: string, photoId: string) => {
    if (editingPhoto?.photoId === photoId) setEditingPhoto(null)
    mutate((list) => list.map((a) => (a.id === albumId ? { ...a, photos: a.photos.filter((p) => p.id !== photoId) } : a)))
  }

  // 更新单张照片的介绍（desc）/ 收录时间（at，date 控件值 → 当日中午 ISO）——即时保存
  const updatePhoto = (albumId: string, photoId: string, patch: Partial<PhotoRow>) => {
    mutate((list) =>
      list.map((a) =>
        a.id === albumId
          ? { ...a, photos: a.photos.map((p) => (p.id === photoId ? { ...p, ...patch } : p)) }
          : a,
      ),
    )
  }

  // date input 的 YYYY-MM-DD → ISO（保留原有时分秒，缺省取当前时刻）
  const toDateInput = (iso?: string) => (iso ? iso.slice(0, 10) : '')
  const fromDateInput = (day: string, prevAt?: string) => {
    if (!day) return prevAt || new Date().toISOString()
    const keep = prevAt && prevAt.length >= 16 ? prevAt.slice(11, 19) : '12:00:00'
    return new Date(`${day}T${keep}`).toISOString()
  }

  const uploadFiles = async (albumId: string, files: FileList | null) => {
    if (!files || files.length === 0) return
    setUploading(true)
    setMsg(null)
    const uploaded: PhotoRow[] = []
    for (const file of Array.from(files)) {
      try {
        const fd = new FormData()
        fd.append('file', file)
        const d = await apiFetch<UploadFile>('/api/uploads', { method: 'POST', formData: fd })
        if (d?.url) uploaded.push({ id: newPhotoId(), url: d.url, at: new Date().toISOString() })
        else setMsg({ ok: false, text: '上传失败' })
      } catch (err) {
        setMsg({ ok: false, text: err instanceof ApiError ? err.message : '上传失败，请检查网络' })
      }
    }
    if (uploaded.length > 0) {
      mutate((list) => list.map((a) => (a.id === albumId ? { ...a, photos: [...a.photos, ...uploaded] } : a)))
    }
    setUploading(false)
  }

  const totalPhotos = albums.reduce((n, a) => n + a.photos.length, 0)

  return (
    <Card icon={Images} title="照片墙" en="PHOTOS">
      <div className="space-y-4">
        <p className="bw-label normal-case">
          前台 /photos 提供「时间轴 / 瀑布流 / 摄影墙 / 散落」四视图（借鉴 yysuni.com/pictures）：照片按收录时间分组排序，点击网格照片可补写「照片介绍」与时间（前台配文展示）。照片夹支持自定义命名与拖拽排序；数组顺序即散落视图的散布基准。
        </p>

        {/* 新建照片夹 */}
        <div className="flex items-stretch gap-2">
          <input
            className={inputCls}
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            placeholder="新照片夹名称（如：旅行 2025）"
            onKeyDown={(e) => e.key === 'Enter' && addAlbum()}
          />
          <button
            type="button"
            onClick={addAlbum}
            className="bw-invert border border-foreground bg-foreground text-background px-4 py-2 text-xs font-mono flex items-center gap-1.5 shrink-0"
          >
            <Plus size={13} aria-hidden />
            新建照片夹
          </button>
        </div>

        {loaded ? (
          albums.length > 0 ? (
            <div className="space-y-3">
              {albums.map((a, i) => (
                <div
                  key={a.id}
                  draggable
                  onDragStart={onAlbumDragStart(i)}
                  onDragOver={onAlbumDragOver(i)}
                  onDragEnd={onAlbumDragEnd}
                  className={`border border-input p-4 ${albumDragIdx === i ? 'opacity-40' : ''}`}
                >
                  {/* 相册头：拖拽手柄 + 名称 + 计数 + 删除 */}
                  <div className="flex items-center gap-2 mb-3">
                    <GripVertical size={14} className="text-muted-foreground shrink-0 cursor-grab" aria-hidden />
                    <input
                      className="flex-1 bg-transparent border-b border-input px-1 py-1 text-sm font-bold outline-none focus:border-foreground transition-colors"
                      value={a.name}
                      onChange={(e) => renameAlbum(a.id, e.target.value)}
                      placeholder="照片夹名称"
                      aria-label="照片夹名称"
                    />
                    <span className="bw-label shrink-0">{a.photos.length} 张</span>
                    <button
                      type="button"
                      onClick={() => removeAlbum(a.id)}
                      className="bw-invert border border-foreground w-7 h-7 flex items-center justify-center shrink-0"
                      aria-label={`删除照片夹 ${a.name}`}
                      title="删除照片夹（含全部照片）"
                    >
                      <Trash2 size={12} aria-hidden />
                    </button>
                  </div>

                  {/* 照片网格：拖拽排序 + 点击编辑介绍与时间 + 删除 */}
                  {a.photos.length > 0 && (
                    <div className="grid grid-cols-3 sm:grid-cols-5 gap-2 mb-3">
                      {a.photos.map((p, idx) => (
                        <div
                          key={p.id}
                          draggable
                          onDragStart={onPhotoDragStart(a.id, idx)}
                          onDragOver={onPhotoDragOver(a.id, idx)}
                          onDragEnd={onPhotoDragEnd}
                          className={`relative border group/photo cursor-grab ${
                            photoDragIdx === `${a.id}:${idx}` ? 'opacity-40' : ''
                          } ${
                            editingPhoto?.albumId === a.id && editingPhoto.photoId === p.id
                              ? 'border-foreground'
                              : 'border-input'
                          }`}
                          title="点击编辑介绍与时间；拖拽排序"
                        >
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          <img
                            src={p.url}
                            alt={p.desc || ''}
                            className="w-full aspect-square object-cover block"
                            draggable={false}
                            onClick={() =>
                              setEditingPhoto((cur) =>
                                cur?.photoId === p.id ? null : { albumId: a.id, photoId: p.id },
                              )
                            }
                          />
                          {/* 介绍角标：已填写介绍的照片显示「文」记号 */}
                          {p.desc && (
                            <span
                              className="absolute bottom-1 left-1 w-5 h-5 bg-foreground text-background font-mono text-[10px] flex items-center justify-center pointer-events-none"
                              aria-label="已填写介绍"
                              title="已填写介绍"
                            >
                              文
                            </span>
                          )}
                          <button
                            type="button"
                            onClick={() =>
                              setEditingPhoto((cur) =>
                                cur?.photoId === p.id ? null : { albumId: a.id, photoId: p.id },
                              )
                            }
                            className="absolute bottom-1 right-1 w-6 h-6 bg-background border border-foreground items-center justify-center hidden group-hover/photo:flex"
                            aria-label="编辑照片介绍与时间"
                            title="编辑介绍与时间"
                          >
                            <FileText size={11} aria-hidden />
                          </button>
                          <button
                            type="button"
                            onClick={() => removePhoto(a.id, p.id)}
                            className="absolute top-1 right-1 w-6 h-6 bg-background border border-foreground items-center justify-center hidden group-hover/photo:flex"
                            aria-label="删除照片"
                            title="删除照片"
                          >
                            <X size={11} aria-hidden />
                          </button>
                        </div>
                      ))}
                    </div>
                  )}

                  {/* 单张照片编辑卡：介绍文案 + 收录时间（点击网格照片打开，改动即时保存） */}
                  {editingPhoto?.albumId === a.id &&
                    (() => {
                      const photo = a.photos.find((p) => p.id === editingPhoto.photoId)
                      if (!photo) return null
                      return (
                        <div className="border border-foreground p-3 mb-3 flex flex-col sm:flex-row gap-3 bg-muted/30">
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          <img src={photo.url} alt="" className="w-full sm:w-32 h-32 object-cover border border-input shrink-0" />
                          <div className="flex-1 min-w-0 space-y-2.5">
                            <div>
                              <label className="bw-label block mb-1">照片介绍（前台照片墙配文与灯箱展示；留空显示「没有写下文字」）</label>
                              <textarea
                                className={`${textCls} h-16`}
                                value={photo.desc ?? ''}
                                onChange={(e) => updatePhoto(a.id, photo.id, { desc: e.target.value.slice(0, 200) })}
                                placeholder="写点配文…（如：观音山上的飞天舞女，现场飞起来还是挺吸引人的）"
                                aria-label="照片介绍"
                              />
                            </div>
                            <div className="flex flex-wrap items-end gap-2">
                              <div>
                                <label className="bw-label block mb-1">收录时间（照片墙时间轴分组依据）</label>
                                <input
                                  type="date"
                                  className={`${inputCls} w-44`}
                                  value={toDateInput(photo.at)}
                                  max={new Date().toISOString().slice(0, 10)}
                                  onChange={(e) => updatePhoto(a.id, photo.id, { at: fromDateInput(e.target.value, photo.at) })}
                                  aria-label="照片收录时间"
                                />
                              </div>
                              <button
                                type="button"
                                onClick={() => setEditingPhoto(null)}
                                className="bw-invert border border-foreground bg-foreground text-background px-3 py-2 text-xs font-mono"
                              >
                                完成
                              </button>
                            </div>
                          </div>
                        </div>
                      )
                    })()}

                  {/* 添加照片：本地上传（多选）+ 外链 */}
                  <div className="flex flex-wrap items-stretch gap-2">
                    <input
                      className={`${inputCls} flex-1 min-w-[180px]`}
                      value={urlDraft[a.id] || ''}
                      onChange={(e) => setUrlDraft((prev) => ({ ...prev, [a.id]: e.target.value }))}
                      placeholder="图片 URL（/api/uploads/xx.jpg 或外链）"
                      onKeyDown={(e) => e.key === 'Enter' && addByUrl(a.id)}
                    />
                    <button
                      type="button"
                      onClick={() => addByUrl(a.id)}
                      className="bw-invert border border-foreground px-3 py-2 text-xs font-mono flex items-center gap-1.5 shrink-0"
                    >
                      <Link2 size={12} aria-hidden />
                      添加
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        uploadTargetRef.current = a.id
                        fileRef.current?.click()
                      }}
                      disabled={uploading}
                      className="bw-invert border border-foreground px-3 py-2 text-xs font-mono flex items-center gap-1.5 disabled:opacity-50 shrink-0"
                    >
                      {uploading ? <Loader2 size={12} className="animate-spin" aria-hidden /> : <ImagePlus size={12} aria-hidden />}
                      上传图片
                    </button>
                  </div>
                </div>
              ))}
              <input
                ref={fileRef}
                type="file"
                accept=".jpg,.jpeg,.png,.webp,.gif,.avif"
                multiple
                className="hidden"
                onChange={(e) => {
                  const target = uploadTargetRef.current
                  if (target) void uploadFiles(target, e.target.files)
                  e.target.value = ''
                }}
              />
            </div>
          ) : (
            <p className="font-mono text-xs text-muted-foreground">
              还没有照片夹；上方输入名称新建，再往里上传 / 添加照片。
            </p>
          )
        ) : (
          <p className="bw-label">加载中…</p>
        )}

        <p className="font-mono text-xs text-muted-foreground">
          共 {albums.length} 个照片夹 · {totalPhotos} 张照片；改动即时自动保存。
        </p>
        {msg && (
          <p className={`font-mono text-xs flex items-center gap-1 ${msg.ok ? '' : 'text-muted-foreground'}`}>
            {msg.ok ? <Check size={12} strokeWidth={3} aria-hidden /> : <CircleAlert size={12} aria-hidden />}
            {msg.text}
          </p>
        )}
      </div>
    </Card>
  )
}

// 黑白拨动开关
function Toggle({
  label,
  desc,
  value,
  onChange,
}: {
  label: string
  desc?: string
  value: boolean
  onChange: (v: boolean) => void
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={value}
      onClick={() => onChange(!value)}
      className="w-full flex items-center gap-3 border border-input px-4 py-3 text-left hover:border-foreground transition-colors"
    >
      <span
        className={`w-9 h-5 border border-foreground flex items-center px-0.5 shrink-0 transition-colors ${
          value ? 'bg-foreground' : 'bg-transparent'
        }`}
        aria-hidden
      >
        <span
          className={`w-3.5 h-3.5 transition-transform duration-150 ${
            value ? 'bg-background translate-x-4' : 'bg-muted-foreground translate-x-0'
          }`}
        />
      </span>
      <span className="min-w-0">
        <span className="block text-sm font-medium">{label}</span>
        {desc && <span className="block bw-label mt-0.5 normal-case">{desc}</span>}
      </span>
      <span
        className={`ml-auto font-mono text-[10px] tracking-widest shrink-0 ${
          value ? 'text-foreground' : 'text-muted-foreground'
        }`}
      >
        {value ? 'ON' : 'OFF'}
      </span>
    </button>
  )
}

export default function AdminSettings({
  username,
  settings,
  onCredentialsChanged,
  onSettingsSaved,
  sec: secProp,
  onSecChange,
}: Props) {
  // ============ 当前分组（受控 / 非受控双模式） ============
  const [internalSec, setInternalSec] = useState<SectionKey>('basic')
  const controlled = secProp !== undefined && !!onSecChange
  const sec = controlled ? (secProp as SectionKey) : internalSec
  const setSec = (k: SectionKey) => (controlled ? onSecChange!(k) : setInternalSec(k))
  const active = SECTIONS.find((s) => s.key === sec) ?? SECTIONS[0]

  // ============ 账号表单 ============
  const [oldPassword, setOldPassword] = useState('')
  const [newUsername, setNewUsername] = useState('')
  const [newPassword, setNewPassword] = useState('')
  const [confirm, setConfirm] = useState('')
  const [accMsg, setAccMsg] = useState('')
  const [accOk, setAccOk] = useState(false)
  const [savingAcc, setSavingAcc] = useState(false)

  // ============ 站点表单 ============
  const [site, setSite] = useState<SiteState>(() => readSite(settings))
  const [siteMsg, setSiteMsg] = useState('')
  const [siteOk, setSiteOk] = useState(false)
  const [savingSite, setSavingSite] = useState(false)

  // ============ Hero 轮播列表 ============
  const [heroList, setHeroList] = useState<string[]>(() => parseHeroList(settings))
  const [urlInput, setUrlInput] = useState('')
  const [uploadingImg, setUploadingImg] = useState(false)
  const [uploadingLogo, setUploadingLogo] = useState(false)
  // ============ 友链结构化行 ============
  const [friendRows, setFriendRows] = useState<FriendRow[]>(() => parseFriendRows(settings.friends))
  // ============ 社交结构化行（名称/链接/图标） ============
  const [socialRows, setSocialRows] = useState<SocialRow[]>(() => parseSocialRows(settings))
  // ============ 页脚附加行（文本|URL，兼容旧 icp_number） ============
  const [footerLinkRows, setFooterLinkRows] = useState<LinkRow[]>(() =>
    parseLinkRows(settings.footer_links, settings.icp_number),
  )
  // ============ 音乐播放：网易云歌单导入 ============
  const [playlistInput, setPlaylistInput] = useState('')
  const [importingMusic, setImportingMusic] = useState(false)
  const [musicMsg, setMusicMsg] = useState('')
  const [musicOk, setMusicOk] = useState(false)
  // 网易 Cookie：仅存服务器（不进公开设置）；导入时随请求带上，保存前也能直接生效
  const [neteaseCookie, setNeteaseCookie] = useState('')
  const [cookieSaved, setCookieSaved] = useState<boolean | null>(null)
  // Cookie 状态检测（登录昵称 / VIP）+ 扫码登录（含 MUSIC_U 的登录 Cookie 才能播放 VIP 曲目完整版）
  const [cookieStatus, setCookieStatus] = useState<{
    cookieSaved: boolean
    hasMusicU?: boolean
    loggedIn?: boolean
    nickname?: string
    vip?: boolean
    apiError?: boolean
  } | null>(null)
  const [checkingCookie, setCheckingCookie] = useState(false)
  // 登录账号的歌单列表（浏览器直连第三方 /user/playlist；扫码 / Cookie 登录后自动拉取）
  const [myPlaylists, setMyPlaylists] = useState<NeteasePlaylist[]>([])
  const [loadingPlaylists, setLoadingPlaylists] = useState(false)
  const [importingPlId, setImportingPlId] = useState(0)
  const [qrOpen, setQrOpen] = useState(false)
  const [qrImg, setQrImg] = useState('')
  const [qrMsg, setQrMsg] = useState('')
  const [qrState, setQrState] = useState<'idle' | 'loading' | 'waiting' | 'ok' | 'expired'>('idle')
  const qrTimerRef = useRef<ReturnType<typeof setInterval> | null>(null)
  const stopQr = useCallback(() => {
    if (qrTimerRef.current) {
      clearInterval(qrTimerRef.current)
      qrTimerRef.current = null
    }
  }, [])
  useEffect(() => () => stopQr(), [stopQr])

  // 登录账号歌单拉取（全部走 Go 代理 /api/music/*；浏览器不直连第三方 API，Cookie 永不出服务端）
  const loadMyPlaylists = useCallback(async (uid: number | string) => {
    setLoadingPlaylists(true)
    try {
      const list = await fetchUserPlaylists(uid)
      setMyPlaylists(list)
    } catch {
      setMyPlaylists([])
    } finally {
      setLoadingPlaylists(false)
    }
  }, [])

  const checkCookieStatus = useCallback(async () => {
    setCheckingCookie(true)
    try {
      // 配置响应只含 hasCookie / hasMusicU 布尔标记（Cookie 内容绝不下发前端）
      const cfg = await apiFetch<MusicConfig>('/api/music/config')
      if (!cfg.hasCookie) {
        setCookieStatus({ cookieSaved: false, hasMusicU: false, loggedIn: false })
        setMyPlaylists([])
        return
      }
      // 登录状态由后端携 Cookie 校验（/api/music/login-status）
      const st = await fetchLoginStatus()
      setCookieStatus({
        cookieSaved: true,
        hasMusicU: cfg.hasMusicU,
        loggedIn: st.loggedIn,
        nickname: st.nickname,
        vip: st.vipType > 0,
      })
      if (st.loggedIn && st.userId) {
        void loadMyPlaylists(st.userId)
      } else {
        setMyPlaylists([])
      }
    } catch {
      setCookieStatus({ cookieSaved: true, hasMusicU: false, loggedIn: false, apiError: true })
    } finally {
      setCheckingCookie(false)
    }
  }, [loadMyPlaylists])

  // 扫码登录（全部走 Go 代理）：key → 二维码 → 2s 轮询
  // 800 过期 / 802 待确认 / 803 成功 —— 803 时 Go 直接把 Cookie 规范化落库，前端只收到状态码
  const startQrLogin = useCallback(async () => {
    stopQr()
    setQrOpen(true)
    setQrState('loading')
    setQrMsg('正在生成二维码…')
    setQrImg('')
    try {
      const key = await fetchQrKey()
      if (!key) {
        setQrState('idle')
        setQrMsg('生成失败（音乐 API 无响应），请稍后重试')
        return
      }
      const qrimg = await fetchQrImage(key)
      if (!qrimg) {
        setQrState('idle')
        setQrMsg('二维码生成失败')
        return
      }
      setQrImg(qrimg)
      setQrState('waiting')
      setQrMsg('请用网易云音乐 App 扫码')
      qrTimerRef.current = setInterval(async () => {
        try {
          const r = await fetchQrCheck(key)
          const st = r.code
          if (st === 800) {
            stopQr()
            setQrState('expired')
            setQrMsg('二维码已过期，请重新生成')
          } else if (st === 802) {
            setQrMsg('已扫码，请在手机上确认')
          } else if (st === 803) {
            stopQr()
            setQrState('ok')
            setQrMsg('登录成功，Cookie 已保存到服务端')
            setCookieSaved(true)
            setQrOpen(false)
            void checkCookieStatus()
          }
        } catch {
          /* 忽略本轮轮询异常 */
        }
      }, 2000)
    } catch {
      setQrState('idle')
      setQrMsg('网络异常，请稍后重试')
    }
  }, [stopQr, checkCookieStatus])
  useEffect(() => {
    let alive = true
    apiFetch<MusicConfig>('/api/music/config')
      .then((d) => {
        if (alive) setCookieSaved(Boolean(d.hasCookie))
      })
      .catch(() => {})
    return () => {
      alive = false
    }
  }, [])
  // ============ 关于页：技术栈（带图标）/ 经历时间线行 ============
  const [skillRows, setSkillRows] = useState<SkillRow[]>(() => parseSkillRows(settings.about_skills))
  const [timelineRows, setTimelineRows] = useState<LinkRow[]>(() => parsePairRows(settings.about_timeline))
  // ============ 关于页：自定义标题区块行 ============
  const [aboutSectionRows, setAboutSectionRows] = useState<AboutSectionRow[]>(() =>
    parseAboutSectionRows(settings.about_sections),
  )
  // ============ 拖拽排序状态（社交 / 自定义区块各自独立，避免与大图拖拽互串） ============
  const [socialDragIdx, setSocialDragIdx] = useState<number | null>(null)
  const [aboutDragIdx, setAboutDragIdx] = useState<number | null>(null)
  const [uploadingAvatar, setUploadingAvatar] = useState(false)
  const [uploadingSocialIcon, setUploadingSocialIcon] = useState(false)
  const [uploadingSkillIcon, setUploadingSkillIcon] = useState(false)
  const [dragIdx, setDragIdx] = useState<number | null>(null)
  const imgFileRef = useRef<HTMLInputElement>(null)
  const logoFileRef = useRef<HTMLInputElement>(null)
  const avatarFileRef = useRef<HTMLInputElement>(null)
  const iconFileRef = useRef<HTMLInputElement>(null)
  const iconEditIdx = useRef<number | null>(null)
  const skillIconFileRef = useRef<HTMLInputElement>(null)
  const skillIconEditIdx = useRef<number | null>(null)
  const dragFrom = useRef<number | null>(null)
  const socialFrom = useRef<number | null>(null)
  const aboutFrom = useRef<number | null>(null)
  const socialRowsRef = useRef<SocialRow[]>(socialRows)
  const aboutSectionRowsRef = useRef<AboutSectionRow[]>(aboutSectionRows)
  const dragSaveTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const listRef = useRef<string[]>(heroList)

  useEffect(() => {
    return () => {
      if (dragSaveTimer.current) clearTimeout(dragSaveTimer.current)
    }
  }, [])

  useEffect(() => {
    setSite(readSite(settings))
    setHeroList(parseHeroList(settings))
    setFriendRows(parseFriendRows(settings.friends))
    setSocialRows(parseSocialRows(settings))
    setFooterLinkRows(parseLinkRows(settings.footer_links, settings.icp_number))
    setSkillRows(parseSkillRows(settings.about_skills))
    setTimelineRows(parsePairRows(settings.about_timeline))
    setAboutSectionRows(parseAboutSectionRows(settings.about_sections))
  }, [settings])

  useEffect(() => {
    listRef.current = heroList
  }, [heroList])

  useEffect(() => {
    socialRowsRef.current = socialRows
  }, [socialRows])

  useEffect(() => {
    aboutSectionRowsRef.current = aboutSectionRows
  }, [aboutSectionRows])

  const set = <K extends keyof SiteState>(k: K, v: string) =>
    setSite((s) => ({ ...s, [k]: v }))

  // 歌单预览：来自 Go 音乐配置表（/api/music/config），导入成功后刷新
  const [musicCfgTracks, setMusicCfgTracks] = useState<{ name: string; artist: string }[]>([])
  const reloadMusicConfig = useCallback(async () => {
    try {
      const cfg = await apiFetch<MusicConfig>('/api/music/config')
      setMusicCfgTracks((cfg.tracks || []).slice(0, 60).map((t) => ({ name: t.name, artist: t.artist })))
    } catch {
      /* 后端不可用时保持现状 */
    }
  }, [])
  useEffect(() => {
    void reloadMusicConfig()
  }, [reloadMusicConfig])
  const musicPreview = musicCfgTracks
  const musicTrackCount = musicPreview.length

  // 网易云歌单导入（核心）：按歌单 ID 拉取曲目并落库（浏览器直连第三方 API，无自建代理）
  const importPlaylistById = async (playlistId: string, displayName?: string) => {
    if (!playlistId) {
      setMusicOk(false)
      setMusicMsg('请填写歌单 ID 或分享链接')
      return
    }
    setImportingMusic(true)
    setMusicMsg('')
    try {
      // Cookie：本次填入先落库（Go 侧即刻生效，之后所有代理请求自动携带），无需取回内容
      const inlineCookie = neteaseCookie.trim()
      if (inlineCookie) {
        await apiFetch('/api/music/config', { method: 'PUT', body: { cookie: inlineCookie } })
        setCookieSaved(true)
        setNeteaseCookie('')
      }

      // 歌单曲目经 Go 代理拉取（Cookie 只在服务端携带）
      const { rows, neteaseCode } = await fetchPlaylistTracks(playlistId, 60)
      if (rows.length === 0) {
        setMusicOk(false)
        setMusicMsg(
          neteaseCode === 301
            ? '歌单为私密歌单，请填入网易 Cookie（MUSIC_U=…）后重试'
            : neteaseCode && neteaseCode !== 200
              ? `网易接口返回 code=${neteaseCode}，可尝试填入网易 Cookie 后重试`
              : '未拉取到歌单曲目（歌单不存在、为空或为私密歌单）',
        )
        return
      }
      await apiFetch('/api/music/config', { method: 'PUT', body: { playlistId, tracks: rows } })
      setMusicOk(true)
      setMusicMsg(`已导入「${displayName || playlistId}」：${rows.length} 首曲目，前台即时生效`)
      setPlaylistInput('')
      onSettingsSaved()
      void reloadMusicConfig()
    } catch (err) {
      setMusicOk(false)
      setMusicMsg(err instanceof ApiError ? err.message : '导入请求失败，请稍后重试')
    } finally {
      setImportingMusic(false)
    }
  }

  // 手动输入框导入（歌单 ID / 分享链接），先解析出纯 ID
  const importPlaylist = () => {
    const raw = playlistInput.trim()
    if (!raw) {
      setMusicOk(false)
      setMusicMsg('请填写歌单 ID 或分享链接')
      return
    }
    const idMatch = raw.match(/id=(\d+)/)
    const playlistId = idMatch ? idMatch[1] : /^\d+$/.test(raw) ? raw : ''
    void importPlaylistById(playlistId || raw)
  }

  // 「我的歌单」卡片导入：导入期间锁定该卡片按钮
  const importMyPlaylist = async (pl: NeteasePlaylist) => {
    if (importingPlId) return
    setImportingPlId(pl.id)
    try {
      await importPlaylistById(String(pl.id), pl.name)
    } finally {
      setImportingPlId(0)
    }
  }

  // ============ 后台端点 ============
  const [adminPath, setAdminPath] = useState('')
  const [pathLoaded, setPathLoaded] = useState(false)
  const [pathMsg, setPathMsg] = useState('')
  const [pathOk, setPathOk] = useState(false)
  const [savingPath, setSavingPath] = useState(false)

  useEffect(() => {
    let alive = true
    apiFetch<{ path: string }>('/api/admin-route')
      .then((d) => setAdminPath(d?.path || 'admin'))
      .catch(() => {})
      .finally(() => {
        if (alive) setPathLoaded(true)
      })
    return () => {
      alive = false
    }
  }, [])

  const saveAdminPath = async () => {
    setPathMsg('')
    setPathOk(false)
    setSavingPath(true)
    try {
      const d = await apiFetch<{ path: string }>('/api/admin-route', {
        method: 'PUT',
        body: { path: adminPath.trim() },
      })
      setAdminPath(d.path)
      setPathOk(true)
      setPathMsg(`后台端点已更新为 /${d.path} —— 修改后立即生效，旧地址立即失效`)
    } catch {
      setPathMsg('保存失败，请检查网络')
    } finally {
      setSavingPath(false)
    }
  }

  // ---- 友链行编辑（左名称右链接，序列化回「名称|链接」格式） ----
  const updateFriend = (i: number, patch: Partial<FriendRow>) => {
    const next = friendRows.map((r, k) => (k === i ? { ...r, ...patch } : r))
    setFriendRows(next)
    set('friends', serializeFriendRows(next))
  }
  const addFriend = () => {
    const next = [...friendRows, { name: '', url: '' }]
    setFriendRows(next)
    set('friends', serializeFriendRows(next))
  }
  const removeFriend = (i: number) => {
    const next = friendRows.filter((_, k) => k !== i)
    setFriendRows(next)
    set('friends', serializeFriendRows(next))
  }

  // ---- 社交行编辑（名称/链接/图标，序列化回 social_links JSON） ----
  const updateSocial = (i: number, patch: Partial<SocialRow>) => {
    const next = socialRows.map((r, k) => (k === i ? { ...r, ...patch } : r))
    setSocialRows(next)
    set('social_links', serializeSocialRows(next))
  }
  const addSocial = () => {
    const next = [...socialRows, { label: '', url: '', icon: '' }]
    setSocialRows(next)
    set('social_links', serializeSocialRows(next))
  }
  const removeSocial = (i: number) => {
    const next = socialRows.filter((_, k) => k !== i)
    setSocialRows(next)
    set('social_links', serializeSocialRows(next))
  }

  // 结构变化即时保存（拖拽排序）：与 hero 轮播同策略，不依赖「保存」按钮
  const persistSocial = useCallback(
    async (rows: SocialRow[]) => {
      try {
        await apiFetch('/api/settings', {
          method: 'PUT',
          body: { social_links: serializeSocialRows(rows) },
        })
        flash('社交条目顺序已保存，前台即时生效', true)
        onSettingsSaved()
      } catch (err) {
        flash(err instanceof ApiError ? err.message : '保存失败，请检查网络', false)
      }
    },
    [onSettingsSaved],
  )

  // ---- 社交条目拖拽排序（手柄拖动，悬停即交换，松手即保存） ----
  const onSocialDragStart = (i: number) => (e: React.DragEvent) => {
    socialFrom.current = i
    setSocialDragIdx(i)
    e.dataTransfer.effectAllowed = 'move'
    try {
      e.dataTransfer.setData('text/plain', String(i))
    } catch {
      /* IE 兼容忽略 */
    }
  }

  const onSocialDragOver = (i: number) => (e: React.DragEvent) => {
    e.preventDefault()
    e.dataTransfer.dropEffect = 'move'
    const from = socialFrom.current
    if (from === null || from === i) return
    const next = [...socialRowsRef.current]
    const [moved] = next.splice(from, 1)
    next.splice(i, 0, moved)
    socialFrom.current = i
    socialRowsRef.current = next
    setSocialDragIdx(i)
    setSocialRows(next)
    set('social_links', serializeSocialRows(next))
  }

  const onSocialDragEnd = () => {
    socialFrom.current = null
    setSocialDragIdx(null)
    void persistSocial(socialRowsRef.current)
  }

  // 社交预设芯片：点击新增一条带内置图标的条目（用户选择后前台才显示该图标）
  // RSS 预设自动预填站内订阅源地址，开箱即用
  const addPreset = (label: string, icon: string) => {
    const presetUrl = icon === 'builtin:rss' ? '/rss.xml' : ''
    const next = [...socialRows, { label, url: presetUrl, icon }]
    setSocialRows(next)
    set('social_links', serializeSocialRows(next))
    flash(`已添加「${label}」—— 填好链接并保存「社交链接」后前台展示`, true)
  }

  // 社交图标上传（当前编辑行）：上传后写入该行 icon 字段
  const uploadSocialIcon = async (files: FileList) => {
    const i = iconEditIdx.current
    if (i === null) return
    const f = files[0]
    if (!f) return
    setUploadingSocialIcon(true)
    const fd = new FormData()
    fd.append('file', f)
    try {
      const d = await apiFetch<UploadFile>('/api/uploads', { method: 'POST', formData: fd })
      updateSocial(i, { icon: d.url })
      flash('图标已上传，保存「社交条目」后生效', true)
    } catch (err) {
      flash(err instanceof ApiError ? err.message : '图标上传失败，请检查网络', false)
    } finally {
      setUploadingSocialIcon(false)
      iconEditIdx.current = null
    }
  }

  // ---- 页脚附加行编辑（文本|URL；保存时同步清空旧 icp_number 完成迁移） ----
  const updateFooterLink = (i: number, patch: Partial<LinkRow>) => {
    const next = footerLinkRows.map((r, k) => (k === i ? { ...r, ...patch } : r))
    setFooterLinkRows(next)
    set('footer_links', serializeLinkRows(next))
  }
  const addFooterLink = () => {
    const next = [...footerLinkRows, { label: '', url: '' }]
    setFooterLinkRows(next)
    set('footer_links', serializeLinkRows(next))
  }
  const removeFooterLink = (i: number) => {
    const next = footerLinkRows.filter((_, k) => k !== i)
    setFooterLinkRows(next)
    set('footer_links', serializeLinkRows(next))
  }

  // ---- 关于页：技术栈行编辑（名称/说明/图标，序列化回 about_skills JSON） ----
  const updateSkill = (i: number, patch: Partial<SkillRow>) => {
    const next = skillRows.map((r, k) => (k === i ? { ...r, ...patch } : r))
    setSkillRows(next)
    set('about_skills', serializeSkillRows(next))
  }
  const addSkill = () => {
    const next = [...skillRows, { name: '', desc: '', icon: '' }]
    setSkillRows(next)
    set('about_skills', serializeSkillRows(next))
  }
  const removeSkill = (i: number) => {
    const next = skillRows.filter((_, k) => k !== i)
    setSkillRows(next)
    set('about_skills', serializeSkillRows(next))
  }

  // 技术栈语言图标上传（当前编辑行）：上传后写入该行 icon 字段（随「保存关于页」提交）
  const uploadSkillIcon = async (files: FileList) => {
    const i = skillIconEditIdx.current
    if (i === null) return
    const f = files[0]
    if (!f) return
    setUploadingSkillIcon(true)
    const fd = new FormData()
    fd.append('file', f)
    try {
      const d = await apiFetch<UploadFile>('/api/uploads', { method: 'POST', formData: fd })
      updateSkill(i, { icon: d.url })
      flash('图标已上传，保存「技术栈」后生效', true)
    } catch (err) {
      flash(err instanceof ApiError ? err.message : '图标上传失败，请检查网络', false)
    } finally {
      setUploadingSkillIcon(false)
      skillIconEditIdx.current = null
    }
  }
  const updateTimeline = (i: number, patch: Partial<LinkRow>) => {
    const next = timelineRows.map((r, k) => (k === i ? { ...r, ...patch } : r))
    setTimelineRows(next)
    set('about_timeline', serializePairRows(next))
  }
  const addTimeline = () => {
    const next = [...timelineRows, { label: '', url: '' }]
    setTimelineRows(next)
    set('about_timeline', serializePairRows(next))
  }
  const removeTimeline = (i: number) => {
    const next = timelineRows.filter((_, k) => k !== i)
    setTimelineRows(next)
    set('about_timeline', serializePairRows(next))
  }

  // ---- 关于页自定义标题区块：行编辑 + 拖拽排序（随「保存关于页」或拖拽即时保存） ----
  const updateAboutSection = (i: number, patch: Partial<AboutSectionRow>) => {
    const next = aboutSectionRows.map((r, k) => (k === i ? { ...r, ...patch } : r))
    setAboutSectionRows(next)
    set('about_sections', serializeAboutSectionRows(next))
  }
  const addAboutSection = () => {
    const next = [...aboutSectionRows, { title: '', icon: 'pen', body: '' }]
    setAboutSectionRows(next)
    set('about_sections', serializeAboutSectionRows(next))
  }
  const removeAboutSection = (i: number) => {
    const next = aboutSectionRows.filter((_, k) => k !== i)
    setAboutSectionRows(next)
    set('about_sections', serializeAboutSectionRows(next))
  }

  const persistAboutSections = useCallback(
    async (rows: AboutSectionRow[]) => {
      try {
        await apiFetch('/api/settings', {
          method: 'PUT',
          body: { about_sections: serializeAboutSectionRows(rows) },
        })
        flash('自定义区块已保存，前台即时生效', true)
        onSettingsSaved()
      } catch (err) {
        flash(err instanceof ApiError ? err.message : '保存失败，请检查网络', false)
      }
    },
    [onSettingsSaved],
  )

  const onAboutDragStart = (i: number) => (e: React.DragEvent) => {
    aboutFrom.current = i
    setAboutDragIdx(i)
    e.dataTransfer.effectAllowed = 'move'
    try {
      e.dataTransfer.setData('text/plain', String(i))
    } catch {
      /* IE 兼容忽略 */
    }
  }

  const onAboutDragOver = (i: number) => (e: React.DragEvent) => {
    e.preventDefault()
    e.dataTransfer.dropEffect = 'move'
    const from = aboutFrom.current
    if (from === null || from === i) return
    const next = [...aboutSectionRowsRef.current]
    const [moved] = next.splice(from, 1)
    next.splice(i, 0, moved)
    aboutFrom.current = i
    aboutSectionRowsRef.current = next
    setAboutDragIdx(i)
    setAboutSectionRows(next)
    set('about_sections', serializeAboutSectionRows(next))
  }

  const onAboutDragEnd = () => {
    aboutFrom.current = null
    setAboutDragIdx(null)
    void persistAboutSections(aboutSectionRowsRef.current)
  }

  // 关于页头像上传（随「保存关于页」提交）
  const uploadAvatar = async (files: FileList) => {
    const f = files[0]
    if (!f) return
    setUploadingAvatar(true)
    const fd = new FormData()
    fd.append('file', f)
    try {
      const d = await apiFetch<UploadFile>('/api/uploads', { method: 'POST', formData: fd })
      set('about_avatar', d.url)
      flash('头像已上传，保存「关于页」后生效', true)
    } catch (err) {
      flash(err instanceof ApiError ? err.message : '头像上传失败，请检查网络', false)
    } finally {
      setUploadingAvatar(false)
    }
  }

  const flash = (msg: string, ok: boolean) => {
    setSiteMsg(msg)
    setSiteOk(ok)
  }

  // 结构变化即时保存（图片列表 / 自动滚动开关）
  const persistHero = useCallback(
    async (list: string[], patch: Record<string, string> = {}) => {
      try {
        await apiFetch('/api/settings', {
          method: 'PUT',
          body: { hero_images: JSON.stringify(list), ...patch },
        })
        flash('首页大图已保存，前台即时生效', true)
        onSettingsSaved()
      } catch (err) {
        flash(err instanceof ApiError ? err.message : '保存失败，请检查网络', false)
      }
    },
    [onSettingsSaved],
  )

  // ---- 轮播列表操作 ----
  const addUrl = async (raw?: string) => {
    const url = (raw ?? urlInput).trim()
    if (!url) {
      flash('请先输入图片链接', false)
      return
    }
    if (listRef.current.includes(url)) {
      flash('该图片已在轮播列表中', false)
      return
    }
    const next = [...listRef.current, url]
    setHeroList(next)
    setUrlInput('')
    await persistHero(next)
  }

  const uploadFiles = async (files: FileList) => {
    setUploadingImg(true)
    const added: string[] = []
    for (const f of Array.from(files)) {
      const fd = new FormData()
      fd.append('file', f)
      try {
        const d = await apiFetch<UploadFile>('/api/uploads', { method: 'POST', formData: fd })
        added.push(d.url)
      } catch (err) {
        flash(err instanceof ApiError ? err.message : '上传失败，请检查网络', false)
      }
    }
    setUploadingImg(false)
    if (added.length === 0) return
    const next = [...listRef.current, ...added.filter((u) => !listRef.current.includes(u))]
    setHeroList(next)
    await persistHero(next)
    flash(`已上传 ${added.length} 张并加入轮播`, true)
  }

  // 从轮播移除；上传图同时删除服务器文件，避免存储堆积
  const removeImage = async (i: number) => {
    const url = listRef.current[i]
    if (url === undefined) return
    const next = listRef.current.filter((_, k) => k !== i)
    setHeroList(next)
    if (url.startsWith('/api/uploads/')) {
      const name = url.split('/').pop() || ''
      await apiFetch(`/api/uploads/${encodeURIComponent(name)}`, { method: 'DELETE' }).catch(() => {})
    }
    await persistHero(next)
  }

  const clearAll = async () => {
    if (listRef.current.length === 0) return
    if (!window.confirm('确定清空全部大图？前台大图将显示纯色墨面。')) return
    for (const url of listRef.current) {
      if (url.startsWith('/api/uploads/')) {
        const name = url.split('/').pop() || ''
        await apiFetch(`/api/uploads/${encodeURIComponent(name)}`, { method: 'DELETE' }).catch(() => {})
      }
    }
    setHeroList([])
    await persistHero([])
  }

  const restoreDefaults = async () => {
    setHeroList(HERO_DEFAULTS)
    await persistHero(HERO_DEFAULTS)
  }

  // ---- 404 Logo 上传（随「保存站点设置」提交） ----
  const uploadLogo = async (files: FileList) => {
    const f = files[0]
    if (!f) return
    setUploadingLogo(true)
    const fd = new FormData()
    fd.append('file', f)
    try {
      const d = await apiFetch<UploadFile>('/api/uploads', { method: 'POST', formData: fd })
      set('notfound_logo', d.url)
      flash('Logo 已上传，保存「404 页」后生效', true)
    } catch (err) {
      flash(err instanceof ApiError ? err.message : '上传失败，请检查网络', false)
    } finally {
      setUploadingLogo(false)
    }
  }

  // ---- 拖拽排序（HTML5 DnD，悬停即交换） ----
  const onDragStart = (i: number) => (e: React.DragEvent) => {
    dragFrom.current = i
    setDragIdx(i)
    e.dataTransfer.effectAllowed = 'move'
    try {
      e.dataTransfer.setData('text/plain', String(i))
    } catch {
      /* IE 兼容忽略 */
    }
  }

  const onDragOver = (i: number) => (e: React.DragEvent) => {
    e.preventDefault()
    e.dataTransfer.dropEffect = 'move'
    const from = dragFrom.current
    if (from === null || from === i) return
    const next = [...listRef.current]
    const [moved] = next.splice(from, 1)
    next.splice(i, 0, moved)
    dragFrom.current = i
    listRef.current = next // 同步更新，持久化不依赖 React 渲染时序
    setDragIdx(i)
    setHeroList(next)
    // 防抖保险：拖拽交换后短暂静默即自动保存，不依赖 dragend 事件时序
    if (dragSaveTimer.current) clearTimeout(dragSaveTimer.current)
    dragSaveTimer.current = setTimeout(() => persistHero(listRef.current), 800)
  }

  const onDragEnd = () => {
    dragFrom.current = null
    setDragIdx(null)
    if (dragSaveTimer.current) {
      clearTimeout(dragSaveTimer.current)
      dragSaveTimer.current = null
    }
    persistHero(listRef.current)
  }

  // ---- 账号 ----
  const saveAccount = async () => {
    setAccMsg('')
    setAccOk(false)
    if (!oldPassword) {
      setAccMsg('请输入当前密码')
      return
    }
    if (newPassword && newPassword !== confirm) {
      setAccMsg('两次输入的新密码不一致')
      return
    }
    if (!newUsername.trim() && !newPassword) {
      setAccMsg('请填写要修改的用户名或新密码')
      return
    }
    setSavingAcc(true)
    try {
      const d = await apiFetch<{ username: string }>('/api/auth/credentials', {
        method: 'PUT',
        body: {
          oldPassword,
          username: newUsername.trim() || undefined,
          newPassword: newPassword || undefined,
        },
      })
      setAccOk(true)
      setAccMsg(`修改成功，会话已刷新：${d.username}，无需重新登录`)
      onCredentialsChanged(d.username)
      setOldPassword('')
      setNewUsername('')
      setNewPassword('')
      setConfirm('')
    } finally {
      setSavingAcc(false)
    }
  }

  // ---- 站点保存：仅提交当前分组的字段（hero_images 始终携带最新列表，防止旧值覆盖） ----
  const saveSite = async () => {
    setSavingSite(true)
    setSiteMsg('')
    setSiteOk(false)
    try {
      const payload: Record<string, string> = { hero_images: JSON.stringify(listRef.current) }
      for (const f of SECTION_FIELDS[sec as Exclude<SectionKey, 'account'>]) payload[f] = site[f]
      // 迁移清理：社交/页脚保存时同步清空旧版单值键（值已写入 social_links / footer_links）
      if (sec === 'social') {
        payload.social_github = ''
        payload.social_email = ''
        payload.social_bilibili = ''
        payload.social_x = ''
        setSite((s) => ({ ...s, social_github: '', social_email: '', social_bilibili: '', social_x: '' }))
      }
      if (sec === 'footer') {
        payload.icp_number = ''
        setSite((s) => ({ ...s, icp_number: '' }))
      }
      await apiFetch('/api/settings', { method: 'PUT', body: payload })
      setSiteOk(true)
      setSiteMsg(`「${active.label}」已保存，前台即时生效`)
      onSettingsSaved()
    } finally {
      setSavingSite(false)
    }
  }

  return (
    <div>
      {/* 页头（受控模式下由主侧边栏承担导航职责，隐藏总头与分组导航） */}
      {!controlled && (
        <div className="flex flex-wrap items-baseline gap-x-5 gap-y-1 mb-6">
          <h2 className="text-2xl font-black tracking-tight">站点设置</h2>
          <p className="bw-label">
            共 {SITE_FIELDS.length} 项 · {SECTIONS.length} 组 · 各组独立保存，前台即时生效
          </p>
        </div>
      )}

      <div className="flex flex-col lg:flex-row gap-6 items-start">
        {/* ============ 分组导航（受控模式下隐藏，主侧边栏直接切换页面） ============ */}
        {!controlled && (
          <nav
            aria-label="设置分组"
            className="w-full lg:w-56 shrink-0 bg-muted border border-foreground flex lg:flex-col flex-row overflow-x-auto lg:sticky lg:top-[81px] z-30"
          >
            {SECTIONS.map((s) => (
              <button
                key={s.key}
                onClick={() => setSec(s.key)}
                aria-current={sec === s.key ? 'true' : undefined}
                className={`flex items-center gap-2.5 px-4 py-3 text-sm font-mono whitespace-nowrap transition-colors ${
                  sec === s.key
                    ? 'bg-foreground text-background font-bold'
                    : 'hover:bg-foreground/10'
                }`}
              >
                <s.icon size={15} aria-hidden />
                {s.label}
                {typeof s.count === 'number' && (
                  <span className="hidden lg:inline ml-auto text-[10px] opacity-60 tabular-nums">
                    {s.count}
                  </span>
                )}
              </button>
            ))}
          </nav>
        )}

        {/* ============ 面板区 ============ */}
        <div className="flex-1 min-w-0 w-full">
          {/* ---- 账号安全 ---- */}
          {sec === 'account' && (
            <section className="border border-foreground bg-background shadow-[6px_6px_0_0_var(--foreground)] p-6 md:p-7">
              <div className="flex items-center gap-2.5 pb-4 mb-6 border-b border-foreground">
                <span className="border border-foreground w-8 h-8 flex items-center justify-center shrink-0">
                  <UserRound size={15} aria-hidden />
                </span>
                <h3 className="font-bold text-sm">账号安全</h3>
                <span className="bw-label ml-auto">当前：{username}</span>
              </div>
              <div className="space-y-4 max-w-xl">
                <div>
                  <label className="bw-label block mb-1.5">当前密码 *</label>
                  <input
                    type="password"
                    className={inputCls}
                    value={oldPassword}
                    onChange={(e) => setOldPassword(e.target.value)}
                    placeholder="验证身份"
                  />
                </div>
                <div>
                  <label className="bw-label block mb-1.5">新用户名（留空则不修改）</label>
                  <input
                    className={inputCls}
                    value={newUsername}
                    onChange={(e) => setNewUsername(e.target.value)}
                    placeholder={username}
                  />
                </div>
                <div className="grid sm:grid-cols-2 gap-4">
                  <div>
                    <label className="bw-label block mb-1.5">新密码（≥6位）</label>
                    <input
                      type="password"
                      className={inputCls}
                      value={newPassword}
                      onChange={(e) => setNewPassword(e.target.value)}
                    />
                  </div>
                  <div>
                    <label className="bw-label block mb-1.5">确认新密码</label>
                    <input
                      type="password"
                      className={inputCls}
                      value={confirm}
                      onChange={(e) => setConfirm(e.target.value)}
                    />
                  </div>
                </div>
                <button
                  onClick={saveAccount}
                  disabled={savingAcc}
                  className="bw-invert w-full border border-foreground bg-foreground text-background py-2.5 text-sm font-mono disabled:opacity-50"
                >
                  {savingAcc ? '提交中…' : '保存账号设置'}
                </button>
                {accMsg && (
                  <p
                    className={`font-mono text-sm flex items-center gap-1.5 ${
                      accOk ? 'text-foreground' : 'text-muted-foreground'
                    }`}
                  >
                    {accOk ? (
                      <Check size={14} strokeWidth={3} aria-hidden />
                    ) : (
                      <CircleAlert size={14} aria-hidden />
                    )}
                    {accMsg}
                  </p>
                )}
              </div>

              {/* 后台端点：修改后旧地址立即失效 */}
              <div className="border-t border-input mt-6 pt-5 max-w-xl">
                <label className="bw-label block mb-1.5">后台端点（访问路径，不含首尾斜杠）</label>
                <div className="flex items-stretch border border-input focus-within:border-foreground transition-colors">
                  <span className="px-3 flex items-center border-r border-input bg-muted/50 font-mono text-sm shrink-0">
                    /
                  </span>
                  <input
                    className="flex-1 min-w-0 bg-transparent px-3 py-2.5 text-sm font-mono outline-none disabled:opacity-50"
                    value={adminPath}
                    onChange={(e) => setAdminPath(e.target.value)}
                    onKeyDown={(e) => e.key === 'Enter' && pathLoaded && saveAdminPath()}
                    placeholder="admin"
                    aria-label="后台端点"
                    disabled={!pathLoaded}
                  />
                </div>
                <p className="font-mono text-xs text-muted-foreground mt-2 leading-relaxed">
                  仅限字母、数字、中划线、下划线；修改后旧地址立即失效。
                  {pathLoaded ? ` 当前后台地址：/${adminPath || '…'}` : ''}
                </p>
                <button
                  onClick={saveAdminPath}
                  disabled={savingPath || !pathLoaded}
                  className="bw-invert mt-3 border border-foreground px-4 py-2 text-xs font-mono disabled:opacity-50 flex items-center gap-1.5"
                >
                  {savingPath ? <Loader2 size={12} className="animate-spin" aria-hidden /> : <Link2 size={12} aria-hidden />}
                  {savingPath ? '保存中…' : '保存后台端点'}
                </button>
                {pathMsg && (
                  <p
                    className={`font-mono text-sm mt-3 flex items-center gap-1.5 ${
                      pathOk ? 'text-foreground' : 'text-muted-foreground'
                    }`}
                  >
                    {pathOk ? (
                      <Check size={14} strokeWidth={3} aria-hidden />
                    ) : (
                      <CircleAlert size={14} aria-hidden />
                    )}
                    {pathMsg}
                  </p>
                )}
              </div>
            </section>
          )}

          {/* ---- 基础信息 ---- */}
          {sec === 'basic' && (
            <Card icon={CircleUserRound} title="基础信息" en="BASIC">
              <div className="grid md:grid-cols-2 gap-4">
                <div>
                  <label className="bw-label block mb-1.5">站点名称（导航栏 / 页脚）</label>
                  <input className={inputCls} value={site.site_title} onChange={(e) => set('site_title', e.target.value)} />
                </div>
                <div>
                  <label className="bw-label block mb-1.5">站点副标题</label>
                  <input className={inputCls} value={site.site_subtitle} onChange={(e) => set('site_subtitle', e.target.value)} />
                </div>
                <div>
                  <label className="bw-label block mb-1.5">作者名</label>
                  <input className={inputCls} value={site.author_name} onChange={(e) => set('author_name', e.target.value)} />
                </div>
                <div>
                  <label className="bw-label block mb-1.5">建站日期（统计建站天数）</label>
                  <input
                    type="date"
                    className={inputCls}
                    value={site.site_established}
                    onChange={(e) => set('site_established', e.target.value)}
                  />
                </div>
                <div className="md:col-span-2">
                  <label className="bw-label block mb-1.5">作者一句话简介（页脚展示）</label>
                  <textarea className={`${textCls} h-14`} value={site.author_bio} onChange={(e) => set('author_bio', e.target.value)} />
                </div>
              </div>
            </Card>
          )}

          {/* ---- 首页大图 ---- */}
          {sec === 'hero' && (
            <Card icon={Images} title="首页大图轮播" en="HERO CAROUSEL">
              <div className="space-y-5">
                {/* 轮播列表：拖拽排序 / 全部可删 */}
                <div>
                  <label className="bw-label flex items-center justify-between mb-2">
                    <span>轮播列表（顺序即播放顺序 · 拖拽排序 · 全部可删）</span>
                    <span className="text-foreground">{heroList.length} 张</span>
                  </label>
                  {heroList.length === 0 ? (
                    <div className="border border-dashed border-input py-10 text-center">
                      <p className="font-mono text-sm text-muted-foreground">
                        列表已清空 —— 前台大图将显示纯色墨面。
                      </p>
                      <button
                        type="button"
                        onClick={restoreDefaults}
                        className="bw-invert border border-foreground px-4 py-2 text-xs font-mono mt-4 inline-flex items-center gap-1.5"
                      >
                        <RefreshCcw size={12} aria-hidden /> 恢复默认图集
                      </button>
                    </div>
                  ) : (
                    <div className="flex flex-wrap gap-3" role="list" aria-label="轮播图片列表">
                      {heroList.map((url, i) => (
                        <div
                          key={`${url}-${i}`}
                          role="listitem"
                          draggable
                          onDragStart={onDragStart(i)}
                          onDragOver={onDragOver(i)}
                          onDragEnd={onDragEnd}
                          onDrop={(e) => e.preventDefault()}
                          title="拖拽调整播放顺序"
                          className={`relative border transition-all cursor-grab active:cursor-grabbing ${
                            dragIdx === i
                              ? 'border-foreground opacity-50'
                              : 'border-input hover:border-foreground'
                          }`}
                        >
                          <img src={url} alt={`轮播图 ${i + 1}`} className="w-[120px] h-[72px] object-cover" />
                          <span className="absolute top-1 left-1 bg-foreground text-background font-mono text-[10px] leading-4 px-1 tabular-nums">
                            {String(i + 1).padStart(2, '0')}
                          </span>
                          <span className="absolute bottom-1 left-1 text-foreground/60 bg-background/70 p-0.5 pointer-events-none" aria-hidden>
                            <GripVertical size={11} />
                          </span>
                          <button
                            type="button"
                            onClick={() => removeImage(i)}
                            aria-label={`删除第 ${i + 1} 张大图`}
                            title={url.startsWith('/api/uploads/') ? '删除（同时移除已上传文件）' : '从轮播中删除'}
                            className="absolute -top-2 -right-2 bg-foreground text-background w-5 h-5 flex items-center justify-center hover:opacity-80"
                          >
                            <X size={11} strokeWidth={2.5} aria-hidden />
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {/* 添加图片：上传 / URL / 预设 */}
                <div className="border border-input p-4 space-y-3">
                  <p className="bw-label">添加图片</p>
                  <div className="flex flex-wrap gap-2 items-center">
                    <button
                      type="button"
                      onClick={() => imgFileRef.current?.click()}
                      disabled={uploadingImg}
                      className="bw-invert border border-foreground px-3 py-2 text-xs font-mono flex items-center gap-1.5 disabled:opacity-50 shrink-0"
                      title="上传本地图（jpg / png / webp / gif / avif，5MB 以内，可多选）"
                    >
                      {uploadingImg ? (
                        <Loader2 size={13} className="animate-spin" aria-hidden />
                      ) : (
                        <ImagePlus size={13} aria-hidden />
                      )}
                      {uploadingImg ? '上传中…' : '上传图片'}
                    </button>
                    <input
                      ref={imgFileRef}
                      type="file"
                      accept="image/jpeg,image/png,image/webp,image/gif,image/avif"
                      multiple
                      className="hidden"
                      onChange={(e) => {
                        if (e.target.files?.length) uploadFiles(e.target.files)
                        e.target.value = ''
                      }}
                    />
                    <div className="flex flex-1 min-w-[220px] gap-2">
                      <input
                        className={inputCls}
                        value={urlInput}
                        onChange={(e) => setUrlInput(e.target.value)}
                        onKeyDown={(e) => e.key === 'Enter' && addUrl()}
                        placeholder="粘贴图片链接 https://… 回车添加"
                      />
                      <button
                        type="button"
                        onClick={() => addUrl()}
                        className="bw-invert border border-foreground px-3 py-2 text-xs font-mono flex items-center gap-1 shrink-0"
                      >
                        <Plus size={13} aria-hidden /> 添加
                      </button>
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-2 items-center">
                    <span className="bw-label mr-1">内置预设：</span>
                    {HERO_PRESETS.map((p) => {
                      const added = heroList.includes(p.value)
                      return (
                        <button
                          key={p.value}
                          type="button"
                          onClick={() => addUrl(p.value)}
                          disabled={added}
                          className={`border px-2.5 py-1.5 text-xs font-mono flex items-center gap-1 transition-colors ${
                            added
                              ? 'border-foreground bg-foreground text-background opacity-60 cursor-not-allowed'
                              : 'bw-invert border-foreground'
                          }`}
                        >
                          {added ? <Check size={11} strokeWidth={3} aria-hidden /> : <Plus size={11} aria-hidden />}
                          {p.label}
                        </button>
                      )
                    })}
                  </div>
                </div>

                {/* 快捷操作 */}
                <div className="flex flex-wrap items-center gap-3">
                  <button
                    type="button"
                    onClick={restoreDefaults}
                    className="bw-invert border border-foreground px-3 py-1.5 text-xs font-mono flex items-center gap-1.5"
                  >
                    <RefreshCcw size={12} aria-hidden /> 恢复默认图集
                  </button>
                  <button
                    type="button"
                    onClick={clearAll}
                    disabled={heroList.length === 0}
                    className="bw-invert border border-foreground px-3 py-1.5 text-xs font-mono flex items-center gap-1.5 disabled:opacity-50"
                  >
                    <Trash2 size={12} aria-hidden /> 清空全部
                  </button>
                </div>

                {/* 轮播行为 */}
                <div className="grid md:grid-cols-2 gap-3">
                  <Toggle
                    label="自动滚动轮播"
                    desc="多图时按停留时长自动切换，悬停暂停"
                    value={site.hero_autoplay !== 'off'}
                    onChange={(v) => {
                      const val = v ? 'on' : 'off'
                      set('hero_autoplay', val)
                      persistHero(listRef.current, { hero_autoplay: val })
                    }}
                  />
                  <Toggle
                    label="副标题打字机效果"
                    desc="大图副标题逐字打出与删除"
                    value={site.hero_typewriter !== 'off'}
                    onChange={(v) => set('hero_typewriter', v ? 'on' : 'off')}
                  />
                  <Toggle
                    label="大图覆盖顶部导航栏"
                    desc="大图上浮顶到页面顶部，导航栏以液态玻璃浮在大图上（保存「首页大图」后生效）"
                    value={site.hero_cover_enabled !== 'off'}
                    onChange={(v) => set('hero_cover_enabled', v ? 'on' : 'off')}
                  />
                </div>

                <div className="grid md:grid-cols-2 gap-6">
                  <div>
                    <label className="bw-label flex justify-between mb-2">
                      <span>每张停留时长</span>
                      <span className="text-foreground">{site.hero_interval || 6} 秒</span>
                    </label>
                    <input
                      type="range"
                      min={3}
                      max={15}
                      step={1}
                      className="w-full accent-black dark:accent-white"
                      value={site.hero_interval || '6'}
                      onChange={(e) => set('hero_interval', e.target.value)}
                      onPointerUp={() => persistHero(listRef.current, { hero_interval: site.hero_interval || '6' })}
                      onBlur={() => persistHero(listRef.current, { hero_interval: site.hero_interval || '6' })}
                    />
                  </div>
                  <div>
                    <label className="bw-label flex justify-between mb-2">
                      <span>暗色蒙版浓度</span>
                      <span className="text-foreground">{site.hero_overlay || 42} %</span>
                    </label>
                    <input
                      type="range"
                      min={0}
                      max={80}
                      step={2}
                      className="w-full accent-black dark:accent-white"
                      value={site.hero_overlay || '42'}
                      onChange={(e) => set('hero_overlay', e.target.value)}
                    />
                  </div>
                </div>

                <div>
                  <label className="bw-label block mb-2 flex justify-between">
                    <span>大图高度</span>
                    <span className="text-foreground">{site.hero_height || 68} vh</span>
                  </label>
                  <input
                    type="range"
                    min={40}
                    max={95}
                    step={1}
                    className="w-full accent-black dark:accent-white"
                    value={site.hero_height || '68'}
                    onChange={(e) => set('hero_height', e.target.value)}
                  />
                </div>

                <div className="grid md:grid-cols-2 gap-4 pt-1">
                  <div>
                    <label className="bw-label block mb-1.5">大图标题</label>
                    <input className={inputCls} value={site.hero_title} onChange={(e) => set('hero_title', e.target.value)} />
                  </div>
                  <div>
                    <label className="bw-label block mb-2">角标内容（大图左下小字）</label>
                    <div className="flex flex-wrap gap-2 mb-3">
                      {HERO_LABEL_MODES.map((m) => {
                        const active = (site.hero_label_mode || 'custom') === m.value
                        return (
                          <button
                            key={m.value}
                            type="button"
                            onClick={() => set('hero_label_mode', m.value)}
                            aria-pressed={active}
                            className={`bw-invert border border-foreground px-3 py-1.5 text-xs font-mono ${
                              active ? 'bg-foreground text-background' : ''
                            }`}
                          >
                            {m.label}
                          </button>
                        )
                      })}
                    </div>
                    {(site.hero_label_mode || 'custom') === 'custom' ? (
                      <input
                        className={inputCls}
                        value={site.hero_label}
                        onChange={(e) => set('hero_label', e.target.value)}
                        placeholder="PERSONAL BLOG · EST. 2026"
                      />
                    ) : (
                      <p className="font-mono text-xs text-muted-foreground border border-input px-3 py-2.5">
                        预设模式：前台按当前时间实时刷新（走秒），无需填写文案。
                      </p>
                    )}
                  </div>
                  <div className="md:col-span-2">
                    <label className="bw-label block mb-1.5">副标题（打字机文案）</label>
                    <input className={inputCls} value={site.hero_desc} onChange={(e) => set('hero_desc', e.target.value)} />
                  </div>
                  <div>
                    <label className="bw-label block mb-1.5">滚动按钮文字</label>
                    <input
                      className={inputCls}
                      value={site.hero_cta}
                      onChange={(e) => set('hero_cta', e.target.value)}
                      placeholder="开始阅读"
                    />
                  </div>
                </div>
              </div>
            </Card>
          )}

          {/* ---- 首页布局 ---- */}
          {sec === 'home' && (
            <Card icon={LayoutGrid} title="首页布局" en="HOME LAYOUT">
              <div className="space-y-4">
                <div>
                  <label className="bw-label block mb-1.5">公告栏文字（黑底跑马灯，留空隐藏）</label>
                  <textarea className={`${textCls} h-14`} value={site.announcement} onChange={(e) => set('announcement', e.target.value)} />
                </div>
                <div>
                  <label className="bw-label flex justify-between mb-2">
                    <span>跑马灯速度（单轮时长）</span>
                    <span className="text-foreground">{site.announcement_speed || 22} 秒 / 轮</span>
                  </label>
                  <input
                    type="range"
                    min={5}
                    max={60}
                    step={1}
                    className="w-full accent-black dark:accent-white"
                    value={site.announcement_speed || '22'}
                    onChange={(e) => set('announcement_speed', e.target.value)}
                  />
                </div>
                <Toggle
                  label="首页数据统计条"
                  desc="文章 / 分类 / 标签 / 建站天数四格"
                  value={site.show_stats !== 'off'}
                  onChange={(v) => set('show_stats', v ? 'on' : 'off')}
                />
                <div>
                  <label className="bw-label block mb-2">文章列表样式</label>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={() => set('home_style', 'cards')}
                      className={`bw-invert border border-foreground px-4 py-2 text-sm font-mono flex items-center gap-2 ${
                        site.home_style !== 'list' ? 'bg-foreground text-background' : ''
                      }`}
                    >
                      <LayoutGrid size={14} aria-hidden /> 卡片网格
                    </button>
                    <button
                      type="button"
                      onClick={() => set('home_style', 'list')}
                      className={`bw-invert border border-foreground px-4 py-2 text-sm font-mono flex items-center gap-2 ${
                        site.home_style === 'list' ? 'bg-foreground text-background' : ''
                      }`}
                    >
                      <ListOrdered size={14} aria-hidden /> 编号列表
                    </button>
                  </div>
                </div>
                <div>
                  <label className="bw-label block mb-1.5">友链区标题</label>
                  <input
                    className={inputCls}
                    value={site.friends_title}
                    onChange={(e) => set('friends_title', e.target.value)}
                    placeholder="友情链接"
                  />
                </div>
              </div>
            </Card>
          )}

          {/* ---- 文章页 ---- */}
          {sec === 'article' && (
            <Card icon={FileText} title="文章与评论" en="ARTICLE">
              <div className="space-y-4">
                <div>
                  <label className="bw-label block mb-1.5">文章底部结束语（留空隐藏）</label>
                  <textarea
                    className={`${textCls} h-14`}
                    value={site.article_suffix}
                    onChange={(e) => set('article_suffix', e.target.value)}
                    placeholder="感谢阅读 · 转载请注明出处"
                  />
                </div>
                <Toggle
                  label="预计阅读时长"
                  desc="文章页标题下显示「约 N 分钟」"
                  value={site.article_readtime_enabled !== 'off'}
                  onChange={(v) => set('article_readtime_enabled', v ? 'on' : 'off')}
                />
                <Toggle
                  label="文章左侧目录导航"
                  desc="正文含 h2~h4 标题时，桌面端左侧显示可点击目录，滚动时高亮当前章节；移动端不显示"
                  value={site.toc_enabled !== 'off'}
                  onChange={(v) => set('toc_enabled', v ? 'on' : 'off')}
                />
                <Toggle
                  label="文章评论功能"
                  desc="文章底部开放评论区；游客留言需名称+邮箱，GitHub 登录后自动带名称与头像"
                  value={site.comments_enabled !== 'off'}
                  onChange={(v) => set('comments_enabled', v ? 'on' : 'off')}
                />
                <div>
                  <label className="bw-label block mb-1.5">站长 GitHub 用户名</label>
                  <input
                    className={inputCls}
                    value={site.author_github}
                    onChange={(e) => set('author_github', e.target.value)}
                    placeholder="如：torvalds —— 该账号的评论将带 AUTHOR 徽标"
                  />
                  <p className="bw-label mt-2 normal-case">
                    评论区身份徽标识别；该名称同时被保留，游客不可冒用
                  </p>
                </div>
                <GitHubOAuthCard />
              </div>
            </Card>
          )}

          {/* ---- 404 页面：左侧表单 + 右侧实时预览 ---- */}
          {sec === 'notfound' && (
            <Card icon={FileQuestion} title="404 页面" en="NOT FOUND">
              <div className="grid lg:grid-cols-[minmax(0,1fr)_340px] gap-6 items-start">
                <div className="space-y-4">
                  <div className="grid md:grid-cols-2 gap-4">
                    <div>
                      <label className="bw-label block mb-1.5">编号大字（巨型展示文字）</label>
                      <input
                        className={inputCls}
                        value={site.notfound_code}
                        onChange={(e) => set('notfound_code', e.target.value)}
                        placeholder="404"
                      />
                    </div>
                    <div>
                      <label className="bw-label block mb-1.5">标题</label>
                      <input
                        className={inputCls}
                        value={site.notfound_title}
                        onChange={(e) => set('notfound_title', e.target.value)}
                        placeholder="页面未找到"
                      />
                    </div>
                  </div>
                  <div>
                    <label className="bw-label block mb-1.5">眉标小字（编号上方）</label>
                    <input
                      className={inputCls}
                      value={site.notfound_hint}
                      onChange={(e) => set('notfound_hint', e.target.value)}
                      placeholder="ERROR · PAGE NOT FOUND"
                    />
                  </div>
                  <div>
                    <label className="bw-label block mb-1.5">说明文案</label>
                    <textarea
                      className={`${textCls} h-16`}
                      value={site.notfound_text}
                      onChange={(e) => set('notfound_text', e.target.value)}
                      placeholder="你访问的页面不存在，可能已被移动或删除。"
                    />
                  </div>
                  <div>
                    <label className="bw-label block mb-1.5">返回按钮文字</label>
                    <input
                      className={inputCls}
                      value={site.notfound_button}
                      onChange={(e) => set('notfound_button', e.target.value)}
                      placeholder="返回首页"
                    />
                  </div>

                  {/* Logo：上传 / 外链 / 移除 */}
                  <div className="border border-input p-4 space-y-3">
                    <p className="bw-label">站点 Logo（留空则不显示，随「保存站点设置」提交）</p>
                    <div className="flex items-start gap-4">
                      <div className="w-20 h-20 border border-input flex items-center justify-center shrink-0 overflow-hidden bg-background">
                        {site.notfound_logo ? (
                          <img
                            src={site.notfound_logo}
                            alt="Logo 预览"
                            className="max-w-full max-h-full object-contain"
                          />
                        ) : (
                          <FileQuestion size={22} className="text-muted-foreground" aria-hidden />
                        )}
                      </div>
                      <div className="flex-1 min-w-0 space-y-2">
                        <div className="flex flex-wrap gap-2">
                          <button
                            type="button"
                            onClick={() => logoFileRef.current?.click()}
                            disabled={uploadingLogo}
                            className="bw-invert border border-foreground px-3 py-2 text-xs font-mono flex items-center gap-1.5 disabled:opacity-50"
                            title="上传本地图（jpg / png / webp / gif / avif，5MB 以内）"
                          >
                            {uploadingLogo ? (
                              <Loader2 size={13} className="animate-spin" aria-hidden />
                            ) : (
                              <ImagePlus size={13} aria-hidden />
                            )}
                            {uploadingLogo ? '上传中…' : '上传 Logo'}
                          </button>
                          {site.notfound_logo && (
                            <button
                              type="button"
                              onClick={() => set('notfound_logo', '')}
                              className="bw-invert border border-foreground px-3 py-2 text-xs font-mono flex items-center gap-1.5"
                            >
                              <X size={13} aria-hidden /> 移除
                            </button>
                          )}
                        </div>
                        <input
                          className={inputCls}
                          value={site.notfound_logo}
                          onChange={(e) => set('notfound_logo', e.target.value)}
                          placeholder="或粘贴 Logo 图片链接 https://…"
                        />
                      </div>
                      <input
                        ref={logoFileRef}
                        type="file"
                        accept="image/jpeg,image/png,image/webp,image/gif,image/avif"
                        className="hidden"
                        onChange={(e) => {
                          if (e.target.files?.length) uploadLogo(e.target.files)
                          e.target.value = ''
                        }}
                      />
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={() => {
                      window.open('/this-page-does-not-exist', '_blank')
                    }}
                    className="bw-invert border border-foreground px-3 py-2 text-xs font-mono flex items-center gap-1.5"
                  >
                    <ExternalLink size={12} aria-hidden /> 打开真实 404 页验证
                  </button>
                </div>

                {/* 实时预览：未保存内容也可预览 */}
                <div className="border border-foreground lg:sticky lg:top-24 bg-muted/40">
                  <div className="border-b border-foreground px-3 py-2">
                    <span className="bw-label">实时预览 · LIVE</span>
                  </div>
                  <div className="bg-background">
                    <NotFoundView
                      compact
                      onHome={() => {}}
                      logo={site.notfound_logo}
                      code={site.notfound_code}
                      title={site.notfound_title}
                      message={site.notfound_text}
                      hint={site.notfound_hint}
                      buttonText={site.notfound_button}
                    />
                  </div>
                </div>
              </div>
            </Card>
          )}

          {/* ---- 交互功能 ---- */}
          {sec === 'features' && (
            <Card icon={MousePointerClick} title="交互功能" en="FEATURES">
              <div className="space-y-4">
                <div className="grid md:grid-cols-3 gap-3">
                  <Toggle
                    label="自定义右键菜单"
                    desc="黑白风菜单，Shift+右键回原版"
                    value={site.rightclick_enabled !== 'off'}
                    onChange={(v) => set('rightclick_enabled', v ? 'on' : 'off')}
                  />
                  <Toggle
                    label="回到顶部按钮"
                    desc="滚动超过一屏后出现"
                    value={site.backtop_enabled !== 'off'}
                    onChange={(v) => set('backtop_enabled', v ? 'on' : 'off')}
                  />
                  <Toggle
                    label="阅读进度条"
                    desc="文章页顶部黑色细条"
                    value={site.progress_enabled !== 'off'}
                    onChange={(v) => set('progress_enabled', v ? 'on' : 'off')}
                  />
                </div>
                <div>
                  <label className="bw-label block mb-1.5">搜索框占位文字（Ctrl / Cmd + K）</label>
                  <input
                    className={inputCls}
                    value={site.search_placeholder}
                    onChange={(e) => set('search_placeholder', e.target.value)}
                    placeholder="输入关键词，搜索文章…"
                  />
                </div>
                <div>
                  <label className="bw-label block mb-1.5">搜索热词（逗号分隔，留空隐藏，最多 8 个）</label>
                  <input
                    className={inputCls}
                    value={site.search_hot}
                    onChange={(e) => set('search_hot', e.target.value)}
                    placeholder="Next.js,设计,SQLite"
                  />
                </div>
              </div>
            </Card>
          )}

          {/* ---- 彩蛋玩法 ---- */}
          {sec === 'fun' && (
            <Card icon={MessageSquare} title="趣味互动" en="FUN">
              <div className="space-y-4">
                <Toggle
                  label="每日一言"
                  desc="首页展示语录，按当天日期轮换，点击可随机换一条"
                  value={site.quotes_enabled !== 'off'}
                  onChange={(v) => set('quotes_enabled', v ? 'on' : 'off')}
                />
                <div>
                  <label className="bw-label block mb-1.5">语录库（每行一条，随机展示）</label>
                  <textarea
                    className={`${textCls} h-24`}
                    value={site.quotes}
                    onChange={(e) => set('quotes', e.target.value)}
                    placeholder={'简洁不是省事，是把力气用在对的地方。\n黑白之间，无限进步。\nLess, but better.'}
                  />
                </div>
                <div>
                  <label className="bw-label block mb-1.5">标签页离开标题（切走时浏览器标签显示，留空禁用）</label>
                  <input
                    className={inputCls}
                    value={site.title_away_text}
                    onChange={(e) => set('title_away_text', e.target.value)}
                    placeholder="喂！网页还没看完呢！"
                  />
                </div>
              </div>
            </Card>
          )}

          {/* ---- 音乐播放：总开关 / 展示位置 / 网易云歌单导入 / 曲目预览 ---- */}
          {sec === 'music' && (
            <Card icon={Music} title="音乐播放" en="MUSIC">
              <div className="space-y-4">
                <div className="grid md:grid-cols-2 gap-3">
                  <Toggle
                    label="音乐总开关"
                    desc="关闭后前台不显示任何音乐入口"
                    value={site.music_enabled !== 'off'}
                    onChange={(v) => set('music_enabled', v ? 'on' : 'off')}
                  />
                </div>
                <div>
                  <label className="bw-label block mb-1.5">展示位置</label>
                  <div className="inline-flex border border-foreground overflow-hidden" role="group" aria-label="音乐展示位置">
                    <button
                      type="button"
                      onClick={() => set('music_display', 'standalone')}
                      className="px-4 py-2 text-xs font-mono tracking-wider bg-foreground text-background"
                      aria-pressed="true"
                    >
                      左下角悬浮球
                    </button>
                  </div>
                  <p className="font-mono text-xs text-muted-foreground mt-2 leading-relaxed">
                    音乐按键固定在左下角，与「回到顶部」按键平行（左右对称）：悬浮球面为歌曲封面（播放中旋转），hover 浮现歌曲信息卡，点击展开播放卡（封面 + 歌词逐字擦除 + 歌单）。
                  </p>
                </div>

                {/* 网易云歌单导入：全程 Go 代理（Cookie 只存服务器，绝不下发前端） */}
                <div className="border border-input p-4">
                  <label className="bw-label block mb-1.5">网易云歌单 ID / 分享链接</label>
                  <div className="flex items-stretch gap-2">
                    <input
                      className={inputCls}
                      value={playlistInput}
                      onChange={(e) => setPlaylistInput(e.target.value)}
                      placeholder="如 7226028474 或 https://music.163.com/playlist?id=7226028474"
                      onKeyDown={(e) => e.key === 'Enter' && importPlaylist()}
                    />
                    <button
                      type="button"
                      onClick={importPlaylist}
                      disabled={importingMusic}
                      className="bw-invert border border-foreground bg-foreground text-background px-4 py-2 text-xs font-mono flex items-center gap-1.5 disabled:opacity-50 shrink-0"
                    >
                      {importingMusic ? <Loader2 size={13} className="animate-spin" aria-hidden /> : <RefreshCcw size={13} aria-hidden />}
                      {importingMusic ? '导入中…' : '导入歌单'}
                    </button>
                  </div>
                  <label className="bw-label block mb-1.5 mt-4">
                    网易 Cookie（可选，仅存服务器）
                    {cookieSaved && <span className="ml-2 normal-case tracking-normal opacity-70">已保存 ✓</span>}
                  </label>
                  <input
                    className={inputCls}
                    value={neteaseCookie}
                    onChange={(e) => setNeteaseCookie(e.target.value)}
                    placeholder="粘贴含 MUSIC_U=… 的完整 Cookie（直接粘贴浏览器复制的整段也可，自动剔除冗余属性）"
                    type="password"
                    autoComplete="off"
                  />
                  {/* Cookie 状态检测 + 扫码登录（含 MUSIC_U 的登录 Cookie 才能播 VIP 曲目完整版） */}
                  <div className="flex flex-wrap items-center gap-2 mt-3">
                    <button
                      type="button"
                      onClick={checkCookieStatus}
                      disabled={checkingCookie}
                      className="bw-invert border border-foreground px-3 py-1.5 text-xs font-mono flex items-center gap-1.5 disabled:opacity-50"
                    >
                      {checkingCookie ? <Loader2 size={12} className="animate-spin" aria-hidden /> : <Info size={12} aria-hidden />}
                      检查 Cookie 状态
                    </button>
                    <button
                      type="button"
                      onClick={startQrLogin}
                      className="bw-invert border border-foreground bg-foreground text-background px-3 py-1.5 text-xs font-mono flex items-center gap-1.5"
                    >
                      <QrCode size={12} aria-hidden />
                      扫码登录网易云
                    </button>
                  </div>
                  {cookieStatus && (
                    <p className="font-mono text-xs mt-2 leading-relaxed text-muted-foreground">
                      {!cookieStatus.cookieSaved
                        ? '服务器未存 Cookie（VIP 曲目只能试听 30 秒）'
                        : cookieStatus.apiError
                          ? '音乐 API 校验失败，请稍后重试'
                          : cookieStatus.loggedIn
                            ? `已登录：${cookieStatus.nickname}${cookieStatus.vip ? ' · VIP 账号，VIP 曲目可完整播放' : ' · 非 VIP 账号'}`
                            : 'Cookie 未登录（缺少 MUSIC_U 或已失效），VIP 曲目仅能试听 30 秒 —— 建议扫码登录'}
                    </p>
                  )}
                  {qrOpen && (
                    <div className="mt-3 border border-input p-4 flex gap-4 items-start">
                      <div className="w-[124px] h-[124px] border border-foreground flex items-center justify-center bg-background shrink-0">
                        {qrImg ? (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img src={qrImg} alt="网易云登录二维码" className="w-full h-full object-contain" />
                        ) : (
                          <Loader2 size={18} className="animate-spin" aria-hidden />
                        )}
                      </div>
                      <div className="min-w-0 flex-1">
                        <p className="font-bold text-sm mb-1">扫码登录网易云音乐</p>
                        <p className="font-mono text-xs text-muted-foreground leading-relaxed">{qrMsg}</p>
                        <p className="font-mono text-[11px] text-muted-foreground mt-1.5 leading-relaxed">
                          登录成功后 Cookie（含 MUSIC_U）由服务端直接落库，浏览器全程接触不到 Cookie 内容；VIP 曲目即可完整播放
                        </p>
                        <div className="flex gap-2 mt-2">
                          {qrState === 'expired' && (
                            <button
                              type="button"
                              onClick={startQrLogin}
                              className="bw-invert border border-foreground px-3 py-1.5 text-xs font-mono flex items-center gap-1.5"
                            >
                              <RefreshCcw size={12} aria-hidden /> 重新生成
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => {
                              stopQr()
                              setQrOpen(false)
                            }}
                            className="bw-invert border border-foreground px-3 py-1.5 text-xs font-mono flex items-center gap-1.5"
                          >
                            <X size={12} aria-hidden /> 关闭
                          </button>
                        </div>
                      </div>
                    </div>
                  )}
                  {/* 我的歌单：登录账号创建 / 收藏的歌单一键导入（经 Go 代理 /user/playlist） */}
                  {(myPlaylists.length > 0 || loadingPlaylists) && (
                    <div className="mt-3 border border-input p-4">
                      <div className="flex items-center justify-between gap-3 mb-2.5">
                        <label className="bw-label">
                          我的歌单（{cookieStatus?.nickname || '登录账号'} · {myPlaylists.length} 个）
                        </label>
                        <button
                          type="button"
                          onClick={checkCookieStatus}
                          disabled={checkingCookie || loadingPlaylists}
                          className="bw-invert border border-foreground px-3 py-1.5 text-xs font-mono flex items-center gap-1.5 disabled:opacity-50"
                        >
                          <RefreshCcw size={12} className={loadingPlaylists ? 'animate-spin' : ''} aria-hidden /> 刷新列表
                        </button>
                      </div>
                      {loadingPlaylists && myPlaylists.length === 0 ? (
                        <p className="font-mono text-xs text-muted-foreground">正在拉取账号歌单…</p>
                      ) : (
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 max-h-72 overflow-y-auto pr-1">
                          {myPlaylists.map((pl) => (
                            <div
                              key={pl.id}
                              className="flex items-center gap-2.5 border border-input p-2 hover:border-foreground/40 transition-colors group"
                            >
                              {pl.cover ? (
                                // eslint-disable-next-line @next/next/no-img-element
                                <img src={pl.cover} alt="" className="w-10 h-10 object-cover border border-foreground/30 shrink-0" loading="lazy" />
                              ) : (
                                <span className="w-10 h-10 border border-foreground/30 shrink-0 flex items-center justify-center">
                                  <Music size={14} aria-hidden />
                                </span>
                              )}
                              <div className="min-w-0 flex-1">
                                <p className="text-xs font-bold truncate leading-tight" title={pl.name}>
                                  {pl.name}
                                </p>
                                <p className="font-mono text-[10px] text-muted-foreground mt-0.5">
                                  {pl.mine ? '创建' : '收藏'} · {pl.count} 首
                                </p>
                              </div>
                              <button
                                type="button"
                                onClick={() => void importMyPlaylist(pl)}
                                disabled={importingPlId === pl.id || importingMusic}
                                className="bw-invert border border-foreground bg-foreground text-background px-2.5 py-1.5 text-[11px] font-mono shrink-0 disabled:opacity-50 flex items-center gap-1"
                                title={`导入「${pl.name}」`}
                              >
                                {importingPlId === pl.id ? <Loader2 size={11} className="animate-spin" aria-hidden /> : <Plus size={11} aria-hidden />}
                                导入
                              </button>
                            </div>
                          ))}
                        </div>
                      )}
                      <p className="font-mono text-[11px] text-muted-foreground mt-2.5 leading-relaxed">
                        点击「导入」即以该歌单覆盖当前站内歌单（取前 60 首）；创建的歌单排在前，收藏的歌单排在后。
                      </p>
                    </div>
                  )}
                  <p className="font-mono text-xs text-muted-foreground mt-2 leading-relaxed">
                    全部音乐逻辑在服务端：歌单 / 直链解析 / 歌词 / 扫码均经 Go 代理第三方音乐 API，网易云 Cookie 只存服务器（SQLite），任何接口都不会把 Cookie 下发到浏览器；播放走 /api/music/stream/:id（含 MUSIC_U 的 Cookie 可完整播放 VIP 曲目），版权失效曲目自动切下一首。建议使用专用小号扫码登录。
                  </p>
                  {musicMsg && (
                    <p className={`font-mono text-sm mt-2 flex items-center gap-1.5 ${musicOk ? 'text-foreground' : 'text-muted-foreground'}`}>
                      {musicOk ? <Check size={14} strokeWidth={3} aria-hidden /> : <CircleAlert size={14} aria-hidden />}
                      {musicMsg}
                    </p>
                  )}
                </div>

                {/* 歌单预览 + 清空 */}
                <div className="border border-input p-4">
                  <div className="flex items-center justify-between gap-3 mb-2">
                    <label className="bw-label">当前歌单（{musicTrackCount} 首）</label>
                    {musicTrackCount > 0 && (
                      <button
                        type="button"
                        onClick={() => {
                          set('music_tracks', '[]')
                          setMusicMsg('歌单已清空，保存后前台生效')
                          setMusicOk(false)
                        }}
                        className="bw-invert border border-foreground px-3 py-1.5 text-xs font-mono flex items-center gap-1.5"
                      >
                        <Trash2 size={12} aria-hidden /> 清空歌单
                      </button>
                    )}
                  </div>
                  {musicTrackCount > 0 ? (
                    <ol className="font-mono text-xs text-muted-foreground space-y-1 max-h-40 overflow-y-auto">
                      {musicPreview.map((t, i) => (
                        <li key={`${t.name}-${i}`} className="truncate">
                          {String(i + 1).padStart(2, '0')} · {t.name}
                          {t.artist ? ` — ${t.artist}` : ''}
                        </li>
                      ))}
                    </ol>
                  ) : (
                    <p className="font-mono text-xs text-muted-foreground">尚未导入歌单；导入后前台导航栏 / 悬浮球即可播放。</p>
                  )}
                </div>
              </div>
            </Card>
          )}

          {/* ---- 照片墙：照片夹管理 / 照片上传与排序（即时保存） ---- */}
          {sec === 'photos' && <PhotosCard onSaved={onSettingsSaved} />}

          {/* ---- 社交链接：结构化条目（名称 / 链接 / 图标），拖拽排序；预设选了才显示 ---- */}
          {sec === 'social' && (
            <Card icon={Link2} title="社交链接" en="SOCIAL">
              <div className="space-y-4">
                <p className="bw-label">
                  链接未填写的条目前台不展示；图标可上传图片、填外链，或从下方预设选择内置图标（不选则显示通用图标）
                </p>

                {/* 展示样式预设：前台页脚只图标 / 只文字 / 都显示 */}
                <div className="border border-input p-4 space-y-2.5">
                  <p className="bw-label">展示样式（前台页脚）</p>
                  <div className="flex flex-wrap gap-2">
                    {[
                      { value: 'both', label: '图标 + 文字', icon: LayoutGrid },
                      { value: 'icon', label: '只显示图标', icon: ImagePlus },
                      { value: 'text', label: '只显示文字', icon: Type },
                    ].map((m) => {
                      const active = (site.social_display || 'both') === m.value
                      return (
                        <button
                          key={m.value}
                          type="button"
                          onClick={() => set('social_display', m.value)}
                          aria-pressed={active}
                          className={`bw-invert border border-foreground px-3 py-1.5 text-xs font-mono flex items-center gap-1.5 ${
                            active ? 'bg-foreground text-background' : ''
                          }`}
                        >
                          <m.icon size={12} aria-hidden />
                          {m.label}
                        </button>
                      )
                    })}
                  </div>
                  <p className="bw-label normal-case">
                    只显示图标时，条目未选图标会显示通用地球图标；保存「社交链接」后前台生效。
                  </p>
                </div>

                {/* 内置图标预设：RSS / X / Telegram 等，点击新增条目后才显示 */}
                <div className="border border-input p-4 space-y-2.5">
                  <p className="bw-label">内置图标预设（自带图标，点击选择后才会显示）</p>
                  <div className="flex flex-wrap gap-2">
                    {SOCIAL_PRESETS.map((p) => {
                      const added = socialRows.some((r) => r.icon === p.icon)
                      return (
                        <button
                          key={p.icon}
                          type="button"
                          onClick={() => addPreset(p.label, p.icon)}
                          disabled={added}
                          className={`border px-2.5 py-1.5 text-xs font-mono flex items-center gap-1.5 transition-colors ${
                            added
                              ? 'border-foreground bg-foreground text-background opacity-60 cursor-not-allowed'
                              : 'bw-invert border-foreground'
                          }`}
                        >
                          <SocialIcon entry={{ label: p.label, icon: p.icon }} size={12} />
                          {p.label}
                          {added ? <Check size={11} strokeWidth={3} aria-hidden /> : <Plus size={11} aria-hidden />}
                        </button>
                      )
                    })}
                  </div>
                </div>

                <div className="space-y-3">
                  {socialRows.length === 0 && (
                    <p className="font-mono text-xs text-muted-foreground border border-dashed border-input px-4 py-3">
                      还没有社交条目，可从上方预设选择，或点击下方「添加条目」自定义。
                    </p>
                  )}
                  {socialRows.map((r, i) => (
                    <div
                      key={i}
                      onDragOver={onSocialDragOver(i)}
                      onDrop={(e) => e.preventDefault()}
                      className={`border border-input hover:border-foreground transition-colors p-3 space-y-2.5 ${
                        socialDragIdx === i ? 'opacity-50 border-foreground' : ''
                      }`}
                    >
                      <div className="flex items-stretch gap-1.5">
                        {/* 拖拽手柄：拖动调整顺序，松手即时保存 */}
                        <span
                          draggable
                          onDragStart={onSocialDragStart(i)}
                          onDragEnd={onSocialDragEnd}
                          title="拖拽调整顺序（松手即时保存）"
                          aria-label={`拖拽调整第 ${i + 1} 条社交顺序`}
                          className={`cursor-grab active:cursor-grabbing w-8 shrink-0 flex items-center justify-center border-r border-input ${
                            socialDragIdx === i
                              ? 'bg-foreground text-background'
                              : 'text-muted-foreground hover:text-foreground'
                          }`}
                        >
                          <GripVertical size={13} aria-hidden />
                        </span>
                        <span
                          className="w-6 shrink-0 flex items-center justify-center font-mono text-[11px] text-muted-foreground tabular-nums"
                          aria-hidden
                        >
                          {String(i + 1).padStart(2, '0')}
                        </span>
                        <input
                          className="w-28 sm:w-36 shrink-0 bg-transparent px-2.5 text-sm outline-none border border-input focus:border-foreground transition-colors"
                          value={r.label}
                          onChange={(e) => updateSocial(i, { label: e.target.value })}
                          placeholder="名称（如 GitHub）"
                          aria-label={`第 ${i + 1} 条社交名称`}
                        />
                        <input
                          className="flex-1 min-w-0 bg-transparent px-2.5 text-sm font-mono text-[13px] outline-none border border-input focus:border-foreground transition-colors"
                          value={r.url}
                          onChange={(e) => updateSocial(i, { url: e.target.value })}
                          placeholder="https://…（留空则前台不显示）"
                          aria-label={`第 ${i + 1} 条社交链接`}
                        />
                        <button
                          type="button"
                          onClick={() => removeSocial(i)}
                          aria-label={`删除第 ${i + 1} 条社交`}
                          title="删除本条"
                          className="bw-invert w-8 shrink-0 flex items-center justify-center text-muted-foreground border border-input"
                        >
                          <X size={13} aria-hidden />
                        </button>
                      </div>
                      <div className="flex items-center gap-2 pl-[76px] flex-wrap">
                        <span className="w-9 h-9 shrink-0 border border-input flex items-center justify-center overflow-hidden bg-muted/40">
                          <SocialIcon entry={r} size={14} />
                        </span>
                        <button
                          type="button"
                          onClick={() => {
                            iconEditIdx.current = i
                            iconFileRef.current?.click()
                          }}
                          disabled={uploadingSocialIcon}
                          className="bw-invert border border-foreground px-2.5 py-1.5 text-[11px] font-mono flex items-center gap-1 disabled:opacity-50"
                        >
                          {uploadingSocialIcon ? (
                            <Loader2 size={11} className="animate-spin" aria-hidden />
                          ) : (
                            <ImagePlus size={11} aria-hidden />
                          )}
                          {uploadingSocialIcon ? '上传中…' : '上传图标'}
                        </button>
                        <input
                          className="flex-1 min-w-[180px] bg-transparent px-2.5 py-1.5 text-xs font-mono outline-none border border-input focus:border-foreground transition-colors"
                          value={r.icon}
                          onChange={(e) => updateSocial(i, { icon: e.target.value })}
                          placeholder="图标图片 URL 或 builtin: 预设（可选）"
                          aria-label={`第 ${i + 1} 条社交图标 URL`}
                        />
                        {r.icon && (
                          <button
                            type="button"
                            onClick={() => updateSocial(i, { icon: '' })}
                            className="bw-invert border border-input px-2.5 py-1.5 text-[11px] font-mono text-muted-foreground"
                            title="清除自定义图标"
                          >
                            清除
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                  <button
                    type="button"
                    onClick={addSocial}
                    className="bw-invert border border-foreground px-3 py-2 text-xs font-mono flex items-center gap-1.5"
                  >
                    <Plus size={13} aria-hidden /> 添加条目
                  </button>
                  <input
                    ref={iconFileRef}
                    type="file"
                    accept="image/*"
                    className="hidden"
                    onChange={(e) => {
                      if (e.target.files?.length) uploadSocialIcon(e.target.files)
                      e.target.value = ''
                    }}
                  />
                </div>
              </div>
            </Card>
          )}

          {/* ---- 友链与页脚：友链为左名称右链接的行式编辑器 ---- */}
          {sec === 'footer' && (
            <Card icon={ExternalLink} title="友链与页脚" en="FOOTER">
              <div className="space-y-4">
                <div>
                  <label className="bw-label flex items-center justify-between mb-2">
                    <span>友情链接（左名称 · 右链接；链接留空则前台仅显示名称文字）</span>
                    <span className="text-foreground tabular-nums">{friendRows.length} 条</span>
                  </label>
                  <div className="space-y-2">
                    {friendRows.length === 0 && (
                      <p className="font-mono text-xs text-muted-foreground border border-dashed border-input px-4 py-3">
                        还没有友链，点击下方「添加友链」新增一行。
                      </p>
                    )}
                    {friendRows.map((r, i) => (
                      <div
                        key={i}
                        className="flex items-stretch gap-1 border border-input hover:border-foreground transition-colors p-1.5"
                      >
                        <span
                          className="w-8 shrink-0 flex items-center justify-center font-mono text-[11px] text-muted-foreground tabular-nums"
                          aria-hidden
                        >
                          {String(i + 1).padStart(2, '0')}
                        </span>
                        <input
                          className="w-28 sm:w-40 shrink-0 bg-transparent px-2.5 text-sm outline-none border-r border-input"
                          value={r.name}
                          onChange={(e) => updateFriend(i, { name: e.target.value })}
                          placeholder="名称"
                          aria-label={`第 ${i + 1} 条友链名称`}
                        />
                        <input
                          className="flex-1 min-w-0 bg-transparent px-2.5 text-sm font-mono text-[13px] outline-none"
                          value={r.url}
                          onChange={(e) => updateFriend(i, { url: e.target.value })}
                          placeholder="https://…"
                          aria-label={`第 ${i + 1} 条友链链接`}
                        />
                        <button
                          type="button"
                          onClick={() => removeFriend(i)}
                          aria-label={`删除第 ${i + 1} 条友链`}
                          title="删除本条"
                          className="bw-invert w-8 shrink-0 flex items-center justify-center text-muted-foreground"
                        >
                          <X size={13} aria-hidden />
                        </button>
                      </div>
                    ))}
                    <button
                      type="button"
                      onClick={addFriend}
                      className="bw-invert border border-foreground px-3 py-2 text-xs font-mono flex items-center gap-1.5"
                    >
                      <Plus size={13} aria-hidden /> 添加友链
                    </button>
                  </div>
                </div>
                <div>
                  <label className="bw-label block mb-1.5">页脚自定义文案</label>
                  <input className={inputCls} value={site.footer_text} onChange={(e) => set('footer_text', e.target.value)} />
                </div>
                <div>
                  <label className="bw-label block mb-1.5">页脚版权行（留空使用默认）</label>
                  <input
                    className={inputCls}
                    value={site.footer_copyright}
                    onChange={(e) => set('footer_copyright', e.target.value)}
                    placeholder={`© ${new Date().getFullYear()} ${site.author_name || 'Ming'}`}
                  />
                </div>
                <div>
                  <label className="bw-label flex items-center justify-between mb-2">
                    <span>页脚附加行（备案号等；左文本 · 右链接，链接留空则为纯文本，整行留空隐藏）</span>
                    <span className="text-foreground tabular-nums">{footerLinkRows.length} 行</span>
                  </label>
                  <div className="space-y-2">
                    {footerLinkRows.length === 0 && (
                      <p className="font-mono text-xs text-muted-foreground border border-dashed border-input px-4 py-3">
                        还没有附加行，点击下方「添加一行」新增（备案号可链接到 beian.miit.gov.cn）。
                      </p>
                    )}
                    {footerLinkRows.map((r, i) => (
                      <div
                        key={i}
                        className="flex items-stretch gap-1 border border-input hover:border-foreground transition-colors p-1.5"
                      >
                        <span
                          className="w-8 shrink-0 flex items-center justify-center font-mono text-[11px] text-muted-foreground tabular-nums"
                          aria-hidden
                        >
                          {String(i + 1).padStart(2, '0')}
                        </span>
                        <input
                          className="w-44 sm:w-64 shrink-0 bg-transparent px-2.5 text-sm outline-none border-r border-input"
                          value={r.label}
                          onChange={(e) => updateFooterLink(i, { label: e.target.value })}
                          placeholder="文本（如 京ICP备2026000000号-1）"
                          aria-label={`第 ${i + 1} 行附加行文本`}
                        />
                        <input
                          className="flex-1 min-w-0 bg-transparent px-2.5 text-sm font-mono text-[13px] outline-none"
                          value={r.url}
                          onChange={(e) => updateFooterLink(i, { url: e.target.value })}
                          placeholder="链接（可选，如 https://beian.miit.gov.cn）"
                          aria-label={`第 ${i + 1} 行附加行链接`}
                        />
                        <button
                          type="button"
                          onClick={() => removeFooterLink(i)}
                          aria-label={`删除第 ${i + 1} 行附加行`}
                          title="删除本行"
                          className="bw-invert w-8 shrink-0 flex items-center justify-center text-muted-foreground"
                        >
                          <X size={13} aria-hidden />
                        </button>
                      </div>
                    ))}
                    <button
                      type="button"
                      onClick={addFooterLink}
                      className="bw-invert border border-foreground px-3 py-2 text-xs font-mono flex items-center gap-1.5"
                    >
                      <Plus size={13} aria-hidden /> 添加一行
                    </button>
                    <p className="bw-label normal-case">旧版「备案号」单值字段已自动迁入此处；保存本组后会清空旧字段</p>
                  </div>
                </div>
                <Toggle
                  label="「强力驱动」标识"
                  desc="页脚底部显示「由 Go + Nuxt3 强力驱动」，Go 与 Nuxt3 带官方链接，默认显示"
                  value={site.footer_powered_enabled !== 'off'}
                  onChange={(v) => set('footer_powered_enabled', v ? 'on' : 'off')}
                />
              </div>
            </Card>
          )}

          {/* ---- 关于页：头像 / 引言 / 介绍 / 技术栈 / 经历 ---- */}
          {sec === 'about' && (
            <Card icon={Info} title="关于页" en="ABOUT">
              <div className="space-y-4">
                <Toggle
                  label="启用关于页"
                  desc="关闭后导航不显示「关于」，且 /about 路由返回 404"
                  value={site.about_enabled !== 'off'}
                  onChange={(v) => set('about_enabled', v ? 'on' : 'off')}
                />
                <div className="grid md:grid-cols-2 gap-4">
                  <div>
                    <label className="bw-label block mb-1.5">页面标题</label>
                    <input
                      className={inputCls}
                      value={site.about_title}
                      onChange={(e) => set('about_title', e.target.value)}
                      placeholder="关于我"
                    />
                  </div>
                  <div>
                    <label className="bw-label block mb-1.5">页首引言（留空隐藏）</label>
                    <input
                      className={inputCls}
                      value={site.about_quote}
                      onChange={(e) => set('about_quote', e.target.value)}
                      placeholder="写代码，也写日子。"
                    />
                  </div>
                </div>
                <div>
                  <label className="bw-label block mb-1.5">我的时区（IANA 名称，显示在关于页头像下方）</label>
                  <input
                    className={inputCls}
                    value={site.about_timezone}
                    onChange={(e) => set('about_timezone', e.target.value)}
                    placeholder="Asia/Shanghai"
                    aria-label="我的时区"
                  />
                  <p className="bw-label mt-1.5 normal-case">
                    关于页实时显示你所在时区的当地时间；访问者时区不同时，下方自动追加一行访问者时间。留空则不显示时钟。
                  </p>
                </div>
                <div>
                  <label className="bw-label block mb-1.5">头像（留空显示首字母黑白块）</label>
                  <div className="flex items-center gap-3 flex-wrap">
                    <span className="w-16 h-16 border border-input flex items-center justify-center overflow-hidden bg-muted/40">
                      {site.about_avatar ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img
                          src={site.about_avatar}
                          alt="头像预览"
                          className="w-full h-full object-cover"
                        />
                      ) : (
                        <span className="text-xl font-black text-muted-foreground">
                          {(site.author_name || 'M').charAt(0).toUpperCase()}
                        </span>
                      )}
                    </span>
                    <button
                      type="button"
                      onClick={() => avatarFileRef.current?.click()}
                      disabled={uploadingAvatar}
                      className="bw-invert border border-foreground px-3 py-2 text-xs font-mono flex items-center gap-1.5 disabled:opacity-50"
                    >
                      {uploadingAvatar ? (
                        <Loader2 size={12} className="animate-spin" aria-hidden />
                      ) : (
                        <ImagePlus size={12} aria-hidden />
                      )}
                      {uploadingAvatar ? '上传中…' : '上传头像'}
                    </button>
                    <input
                      className={`${inputCls} flex-1 min-w-[200px]`}
                      value={site.about_avatar}
                      onChange={(e) => set('about_avatar', e.target.value)}
                      placeholder="或填头像图片 URL"
                    />
                    {site.about_avatar && (
                      <button
                        type="button"
                        onClick={() => set('about_avatar', '')}
                        className="bw-invert border border-input px-3 py-2 text-xs font-mono text-muted-foreground"
                      >
                        清除
                      </button>
                    )}
                    <input
                      ref={avatarFileRef}
                      type="file"
                      accept="image/*"
                      className="hidden"
                      onChange={(e) => {
                        if (e.target.files?.length) uploadAvatar(e.target.files)
                        e.target.value = ''
                      }}
                    />
                  </div>
                </div>
                <div>
                  <label className="bw-label block mb-1.5">自我介绍（支持 Markdown，空行分段）</label>
                  <textarea
                    className={`${textCls} h-48 font-mono text-[13px]`}
                    value={site.about_intro}
                    onChange={(e) => set('about_intro', e.target.value)}
                    placeholder={'## 你好，我是 Ming\n\n写代码，也写日子。相信**简洁**是最高级的表达。\n\n- 喜欢黑白设计\n- 无限进步'}
                  />
                </div>
                {/* 自定义标题区块：标题样式与技术栈/经历区一致，正文 Markdown，可拖拽排序 */}
                <div className="border-t border-input pt-4">
                  <label className="bw-label flex items-center justify-between mb-2">
                    <span>自定义标题区块（标题样式同技术栈区 · 正文 Markdown · 拖拽排序）</span>
                    <span className="text-foreground tabular-nums">{aboutSectionRows.length} 个</span>
                  </label>
                  <div className="space-y-3">
                    {aboutSectionRows.length === 0 && (
                      <p className="font-mono text-xs text-muted-foreground border border-dashed border-input px-4 py-3">
                        还没有自定义区块 —— 例如「兴趣爱好」「联系方式」，点击下方「添加区块」新增。
                      </p>
                    )}
                    {aboutSectionRows.map((r, i) => {
                      const IconPreview = aboutSectionIcon(r.icon)
                      return (
                        <div
                          key={i}
                          onDragOver={onAboutDragOver(i)}
                          onDrop={(e) => e.preventDefault()}
                          className={`border border-input hover:border-foreground transition-colors p-2 space-y-2 ${
                            aboutDragIdx === i ? 'opacity-50 border-foreground' : ''
                          }`}
                        >
                          <div className="flex items-stretch gap-1">
                            <span
                              draggable
                              onDragStart={onAboutDragStart(i)}
                              onDragEnd={onAboutDragEnd}
                              title="拖拽调整顺序（松手即时保存）"
                              aria-label={`拖拽调整第 ${i + 1} 个区块顺序`}
                              className={`cursor-grab active:cursor-grabbing w-8 shrink-0 flex items-center justify-center border-r border-input ${
                                aboutDragIdx === i
                                  ? 'bg-foreground text-background'
                                  : 'text-muted-foreground hover:text-foreground'
                              }`}
                            >
                              <GripVertical size={13} aria-hidden />
                            </span>
                            <span
                              className="w-6 shrink-0 flex items-center justify-center font-mono text-[11px] text-muted-foreground tabular-nums"
                              aria-hidden
                            >
                              {String(i + 1).padStart(2, '0')}
                            </span>
                            <input
                              className="flex-1 min-w-0 bg-transparent px-2.5 text-sm outline-none border border-input focus:border-foreground transition-colors"
                              value={r.title}
                              onChange={(e) => updateAboutSection(i, { title: e.target.value })}
                              placeholder="标题（如 兴趣爱好 / 联系方式）"
                              aria-label={`第 ${i + 1} 个区块标题`}
                            />
                            <span className="w-9 shrink-0 border border-input flex items-center justify-center bg-muted/40">
                              <IconPreview size={14} aria-hidden />
                            </span>
                            <select
                              className="w-20 sm:w-24 shrink-0 bg-transparent px-1.5 text-xs outline-none border border-input focus:border-foreground transition-colors"
                              value={r.icon || 'pen'}
                              onChange={(e) => updateAboutSection(i, { icon: e.target.value })}
                              aria-label={`第 ${i + 1} 个区块图标`}
                            >
                              {ABOUT_SECTION_ICONS.map((ic) => (
                                <option key={ic.value} value={ic.value}>
                                  {ic.label}
                                </option>
                              ))}
                            </select>
                            <button
                              type="button"
                              onClick={() => removeAboutSection(i)}
                              aria-label={`删除第 ${i + 1} 个区块`}
                              title="删除本区块"
                              className="bw-invert w-8 shrink-0 flex items-center justify-center text-muted-foreground border border-input"
                            >
                              <X size={13} aria-hidden />
                            </button>
                          </div>
                          <textarea
                            className={`${textCls} h-20 font-mono text-[13px]`}
                            value={r.body}
                            onChange={(e) => updateAboutSection(i, { body: e.target.value })}
                            placeholder="正文（支持 Markdown，可选。前台显示在标题下方）"
                            aria-label={`第 ${i + 1} 个区块正文`}
                          />
                        </div>
                      )
                    })}
                    <button
                      type="button"
                      onClick={addAboutSection}
                      className="bw-invert border border-foreground px-3 py-2 text-xs font-mono flex items-center gap-1.5"
                    >
                      <Plus size={13} aria-hidden /> 添加区块
                    </button>
                  </div>
                </div>
                <div className="border-t border-input pt-4">
                  <div className="grid md:grid-cols-[160px_minmax(0,1fr)] gap-4 items-start">
                    <div>
                      <label className="bw-label block mb-1.5">技术栈区标题</label>
                      <input
                        className={inputCls}
                        value={site.about_stack_title}
                        onChange={(e) => set('about_stack_title', e.target.value)}
                        placeholder="技术栈"
                      />
                    </div>
                    <div>
                      <label className="bw-label flex items-center justify-between mb-2">
                        <span>技术栈条目（名称 · 说明 · 语言图标，图标彩色显示）</span>
                        <span className="text-foreground tabular-nums">{skillRows.length} 条</span>
                      </label>
                      <div className="space-y-2">
                        {skillRows.map((r, i) => (
                          <div key={i} className="border border-input hover:border-foreground transition-colors p-2 space-y-2">
                            <div className="flex items-stretch gap-1">
                              <span className="w-8 shrink-0 flex items-center justify-center font-mono text-[11px] text-muted-foreground tabular-nums" aria-hidden>
                                {String(i + 1).padStart(2, '0')}
                              </span>
                              <input
                                className="w-32 sm:w-44 shrink-0 bg-transparent px-2.5 text-sm outline-none border border-input focus:border-foreground transition-colors"
                                value={r.name}
                                onChange={(e) => updateSkill(i, { name: e.target.value })}
                                placeholder="名称（如 Next.js）"
                                aria-label={`第 ${i + 1} 条技术栈名称`}
                              />
                              <input
                                className="flex-1 min-w-0 bg-transparent px-2.5 text-sm outline-none border border-input focus:border-foreground transition-colors"
                                value={r.desc}
                                onChange={(e) => updateSkill(i, { desc: e.target.value })}
                                placeholder="说明（可选，如 日常主力框架）"
                                aria-label={`第 ${i + 1} 条技术栈说明`}
                              />
                              <button
                                type="button"
                                onClick={() => removeSkill(i)}
                                aria-label={`删除第 ${i + 1} 条技术栈`}
                                title="删除本条"
                                className="bw-invert w-8 shrink-0 flex items-center justify-center text-muted-foreground border border-input"
                              >
                                <X size={13} aria-hidden />
                              </button>
                            </div>
                            {/* 语言图标：内置完整编程语言矢量 / 上传 / 外链（builtin:lang:<key> 或名称自动匹配） */}
                            <div className="flex items-center gap-2 pl-10 flex-wrap">
                              <span className="w-9 h-9 shrink-0 border border-input flex items-center justify-center overflow-hidden bg-muted/40">
                                {r.icon.startsWith('builtin:lang:') && matchLangIcon(r.icon.slice(13)) ? (
                                  <LangIcon name={r.icon.slice(13)} size={22} />
                                ) : !r.icon && matchLangIcon(r.name) ? (
                                  <span title={`按名称自动匹配：${matchLangIcon(r.name)?.label}`}>
                                    <LangIcon name={r.name} size={22} />
                                  </span>
                                ) : r.icon ? (
                                  // eslint-disable-next-line @next/next/no-img-element
                                  <img src={r.icon} alt="图标预览" className="w-6 h-6 object-contain" />
                                ) : (
                                  <ImagePlus size={13} className="text-muted-foreground" aria-hidden />
                                )}
                              </span>
                              <button
                                type="button"
                                onClick={() => {
                                  skillIconEditIdx.current = i
                                  skillIconFileRef.current?.click()
                                }}
                                disabled={uploadingSkillIcon}
                                className="bw-invert border border-foreground px-2.5 py-1.5 text-[11px] font-mono flex items-center gap-1 disabled:opacity-50"
                              >
                                {uploadingSkillIcon ? (
                                  <Loader2 size={11} className="animate-spin" aria-hidden />
                                ) : (
                                  <ImagePlus size={11} aria-hidden />
                                )}
                                {uploadingSkillIcon ? '上传中…' : '上传图标'}
                              </button>
                              <input
                                className="flex-1 min-w-[180px] bg-transparent px-2.5 py-1.5 text-xs font-mono outline-none border border-input focus:border-foreground transition-colors"
                                value={r.icon}
                                onChange={(e) => updateSkill(i, { icon: e.target.value })}
                                placeholder="图标 URL（可选；留空时前台按名称自动匹配内置语言图标）"
                                aria-label={`第 ${i + 1} 条技术栈图标 URL`}
                              />
                              {r.icon && (
                                <button
                                  type="button"
                                  onClick={() => updateSkill(i, { icon: '' })}
                                  className="bw-invert border border-input px-2.5 py-1.5 text-[11px] font-mono text-muted-foreground"
                                  title="清除图标"
                                >
                                  清除
                                </button>
                              )}
                            </div>
                            {/* 内置语言图标库：51 个官方矢量（simple-icons），点击即选（存 builtin:lang:<key>） */}
                            <div className="pl-10">
                              <details className="border border-dashed border-input">
                                <summary className="px-2.5 py-1.5 text-[11px] font-mono text-muted-foreground cursor-pointer select-none hover:text-foreground transition-colors">
                                  从内置语言图标库选择（{LANG_ICONS.length} 个）
                                </summary>
                                <div className="flex flex-wrap gap-1 p-2 max-h-44 overflow-y-auto">
                                  {LANG_ICONS.map((li) => {
                                    const picked = r.icon === `builtin:lang:${li.key}`
                                    return (
                                      <button
                                        key={li.key}
                                        type="button"
                                        onClick={() => updateSkill(i, { icon: picked ? '' : `builtin:lang:${li.key}` })}
                                        title={`${li.label}（${li.key}）${picked ? ' · 再次点击取消' : ''}`}
                                        aria-label={`选择语言图标 ${li.label}`}
                                        aria-pressed={picked}
                                        className={`w-8 h-8 flex items-center justify-center border transition-colors ${
                                          picked
                                            ? 'border-foreground bg-foreground text-background'
                                            : 'border-input text-muted-foreground hover:border-foreground hover:text-foreground'
                                        }`}
                                      >
                                        <LangIcon name={li.key} size={17} />
                                      </button>
                                    )
                                  })}
                                </div>
                                <p className="px-2.5 pb-2 text-[10px] font-mono text-muted-foreground leading-relaxed">
                                  官方单色矢量（simple-icons），随主题深浅自动反色；留空图标时前台会按「名称」自动匹配（如填 TypeScript 自动显示 TS 图标）。
                                </p>
                              </details>
                            </div>
                          </div>
                        ))}
                        <button
                          type="button"
                          onClick={addSkill}
                          className="bw-invert border border-foreground px-3 py-2 text-xs font-mono flex items-center gap-1.5"
                        >
                          <Plus size={13} aria-hidden /> 添加条目
                        </button>
                        <input
                          ref={skillIconFileRef}
                          type="file"
                          accept="image/*"
                          className="hidden"
                          onChange={(e) => {
                            if (e.target.files?.length) uploadSkillIcon(e.target.files)
                            e.target.value = ''
                          }}
                        />
                      </div>
                    </div>
                  </div>
                </div>
                <div className="border-t border-input pt-4">
                  <div className="grid md:grid-cols-[160px_minmax(0,1fr)] gap-4 items-start">
                    <div>
                      <label className="bw-label block mb-1.5">经历区标题</label>
                      <input
                        className={inputCls}
                        value={site.about_timeline_title}
                        onChange={(e) => set('about_timeline_title', e.target.value)}
                        placeholder="经历"
                      />
                    </div>
                    <div>
                      <label className="bw-label flex items-center justify-between mb-2">
                        <span>经历时间线（左时间 · 右事件）</span>
                        <span className="text-foreground tabular-nums">{timelineRows.length} 条</span>
                      </label>
                      <div className="space-y-2">
                        {timelineRows.map((r, i) => (
                          <div key={i} className="flex items-stretch gap-1 border border-input hover:border-foreground transition-colors p-1.5">
                            <span className="w-8 shrink-0 flex items-center justify-center font-mono text-[11px] text-muted-foreground tabular-nums" aria-hidden>
                              {String(i + 1).padStart(2, '0')}
                            </span>
                            <input
                              className="w-32 sm:w-44 shrink-0 bg-transparent px-2.5 text-sm outline-none border-r border-input"
                              value={r.label}
                              onChange={(e) => updateTimeline(i, { label: e.target.value })}
                              placeholder="时间（如 2026.01）"
                              aria-label={`第 ${i + 1} 条经历时间`}
                            />
                            <input
                              className="flex-1 min-w-0 bg-transparent px-2.5 text-sm outline-none"
                              value={r.url}
                              onChange={(e) => updateTimeline(i, { url: e.target.value })}
                              placeholder="事件（如 开始写这个博客）"
                              aria-label={`第 ${i + 1} 条经历事件`}
                            />
                            <button
                              type="button"
                              onClick={() => removeTimeline(i)}
                              aria-label={`删除第 ${i + 1} 条经历`}
                              title="删除本条"
                              className="bw-invert w-8 shrink-0 flex items-center justify-center text-muted-foreground"
                            >
                              <X size={13} aria-hidden />
                            </button>
                          </div>
                        ))}
                        <button
                          type="button"
                          onClick={addTimeline}
                          className="bw-invert border border-foreground px-3 py-2 text-xs font-mono flex items-center gap-1.5"
                        >
                          <Plus size={13} aria-hidden /> 添加一条
                        </button>
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            </Card>
          )}

          {/* ---- 保存条：仅保存当前分组，账号分组独立保存 ---- */}
          {sec !== 'account' && (
            <div className="mt-5 border border-foreground bg-background shadow-[6px_6px_0_0_var(--foreground)] px-5 py-4 flex flex-wrap items-center gap-4">
              <button
                onClick={saveSite}
                disabled={savingSite}
                className="bw-invert border border-foreground bg-foreground text-background px-6 py-2.5 text-sm font-mono disabled:opacity-50 flex items-center gap-2"
              >
                {savingSite ? (
                  <Loader2 size={14} className="animate-spin" aria-hidden />
                ) : (
                  <Save size={14} aria-hidden />
                )}
                {savingSite ? '保存中…' : `保存「${active.label}」`}
              </button>
              <span className="bw-label">仅提交本组字段</span>
              {siteMsg && (
                <p
                  className={`font-mono text-sm flex items-center gap-1.5 ${
                    siteOk ? 'text-foreground' : 'text-muted-foreground'
                  }`}
                >
                  {siteOk ? (
                    <Check size={14} strokeWidth={3} aria-hidden />
                  ) : (
                    <CircleAlert size={14} aria-hidden />
                  )}
                  {siteMsg}
                </p>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
