/**
 * 第三方音乐 API 统一封装（铁律：前端对 musicapi.mingqwq.top 的请求只出现在本文件）。
 *
 * 架构说明（硬性约束「无自建代理」）：
 * - Go 后端不实现音乐流代理 / 音频解析 / Range 处理；
 * - 本模块在浏览器中直接请求第三方 API（musicapi.mingqwq.top）；
 * - 网易云 Cookie 由 Go 存储并提供（GET /api/music/config），本模块携带其调用第三方 API；
 * - <audio> 直接使用第三方直链（播放地址有时效，每次播放前实时解析）。
 */
import type { MusicTrack, NeteaseTrack } from '@/types'

export const MUSIC_API_BASE = 'https://musicapi.mingqwq.top'

const BASE_HEADERS: Record<string, string> = {
  Referer: 'https://music.163.com/',
  Accept: 'application/json',
}

/** 封面图统一升级 https（http 在 https 页面下会被浏览器拦截） */
export function httpsCover(url: string): string {
  return url.replace(/^http:\/\//i, 'https://')
}

interface ApiEnvelope {
  code?: number
  message?: string
  msg?: string
  data?: unknown
  playlist?: { tracks?: NeteaseTrack[] }
  result?: { tracks?: NeteaseTrack[] }
  account?: unknown
  profile?: unknown
  [key: string]: unknown
}

/** 经第三方 API 发 GET（自动带 cookie / timestamp 防缓存参数）。 */
async function apiGet(path: string, cookie: string, params: Record<string, string> = {}, timeoutMs = 20000) {
  const qs = new URLSearchParams(params)
  if (cookie) qs.set('cookie', cookie)
  qs.set('timestamp', String(Date.now()))
  const res = await fetch(`${MUSIC_API_BASE}${path}?${qs.toString()}`, {
    headers: { ...BASE_HEADERS },
    cache: 'no-store',
    signal: AbortSignal.timeout(timeoutMs),
  })
  return (await res.json().catch(() => null)) as ApiEnvelope | null
}

/** 解包 api-enhanced 的 data 层（data 为对象时展开，保留 code/message）。 */
function unwrap(json: ApiEnvelope | null): Record<string, unknown> {
  if (
    json && typeof json === 'object' && !Array.isArray(json) &&
    json.data && typeof json.data === 'object' && !Array.isArray(json.data)
  ) {
    const data = { ...(json.data as Record<string, unknown>) }
    for (const k of ['code', 'message', 'msg', 'cookie']) {
      if ((json as Record<string, unknown>)[k] !== undefined && data[k] === undefined) {
        data[k] = (json as Record<string, unknown>)[k]
      }
    }
    return data
  }
  return (json ?? {}) as Record<string, unknown>
}

// ================= 歌单 =================

/** 从一批网易曲目对象转成本站曲目行（无 url，播放时实时解析直链）。 */
export function toTrackRows(list: NeteaseTrack[], max = 60): MusicTrack[] {
  return list
    .slice(0, max)
    .filter((t) => t.id && t.name)
    .map((t) => ({
      id: Number(t.id),
      name: String(t.name ?? '').slice(0, 80),
      artist: (t.ar ?? t.artists ?? [])
        .map((a) => String(a?.name ?? '').trim())
        .filter(Boolean)
        .join(' / ')
        .slice(0, 80),
      cover: httpsCover(String(t.al?.picUrl ?? t.album?.picUrl ?? '')).slice(0, 400),
    }))
}

/**
 * 拉取歌单曲目（后台导入用）：经第三方 API（浏览器直连，Cookie 以 query 传入）。
 * 返回曲目行 + 网易 code（用于后台错误提示）。
 */
export async function fetchPlaylistTracks(
  playlistId: string,
  cookie: string,
  max = 60,
): Promise<{ rows: MusicTrack[]; neteaseCode: number }> {
  try {
    const json = await apiGet('/playlist/detail', cookie, { id: playlistId, n: String(max) }, 30000)
    const code = Number(json?.code ?? 0)
    const list = json?.playlist?.tracks ?? json?.result?.tracks
    if (Array.isArray(list) && list.length > 0) {
      const rows = toTrackRows(list, max)
      if (rows.length > 0) return { rows, neteaseCode: 0 }
    }
    return { rows: [], neteaseCode: code }
  } catch {
    return { rows: [], neteaseCode: 0 }
  }
}

// ================= 播放直链（<audio> 直接使用第三方直链） =================

/** 直链内存缓存（有时效，TTL 8 分钟） */
const urlCache = new Map<string, { url: string; exp: number }>()
const URL_TTL = 8 * 60 * 1000

function extractLink(json: unknown): string | null {
  const link = String((json as { data?: { url?: string }[] } | null)?.data?.[0]?.url ?? '').trim()
  // 统一升级 https：第三方返回的网易 CDN 直链多为 http://，https 页面下会被
  // 浏览器（混合内容）与 CSP（media-src 仅放行 https）双重拦截；网易 CDN 域名均支持 https
  if (link.startsWith('https://')) return link
  if (link.startsWith('http://')) return 'https://' + link.slice('http://'.length)
  return null
}

/** 不可播曲目最后兜底：网易外链（302 到真实音频；<audio> 不受 CORS 限制）。 */
export function neteaseOuterUrl(songId: string | number): string {
  return `https://music.163.com/song/media/outer/url?id=${songId}.mp3`
}

/**
 * 解析单曲直链：/song/url/v1 与 /song/url 双端点并发抢答（该服务冷启动需后端先去网易拉直链，
 * 耗时可达数十秒；首轮超时后其后端已缓存，二轮快速重试通常立即命中）。
 * level=exhigh（320k）；Cookie 含 MUSIC_U 时 VIP 曲目返回完整曲目。
 * 全部失败返回 null（调用方回退 neteaseOuterUrl）。
 */
export async function resolveSongUrl(songId: string | number, cookie: string): Promise<string | null> {
  const key = String(songId)
  const cached = urlCache.get(key)
  if (cached && cached.exp > Date.now()) return cached.url

  const attempt = (path: string, level: string | null, timeoutMs: number) =>
    apiGet(`/song/${path}`, cookie, level ? { id: key, level } : { id: key }, timeoutMs).then(extractLink)

  // 首轮：双端点并发抢答
  try {
    const tasks = [attempt('url/v1', 'exhigh', 45000), attempt('url', null, 45000)]
    const link = await Promise.any(tasks)
    if (link) {
      urlCache.set(key, { url: link, exp: Date.now() + URL_TTL })
      return link
    }
  } catch {
    /* 进入二轮 */
  }

  // 二轮：后端大概率已取到直链并缓存
  for (const path of ['url/v1', 'url']) {
    try {
      const link = await attempt(path, path === 'url/v1' ? 'exhigh' : null, 15000)
      if (link) {
        urlCache.set(key, { url: link, exp: Date.now() + URL_TTL })
        return link
      }
    } catch {
      /* 继续 */
    }
  }
  return null
}

// ================= 歌词（yrc 逐字 / lrc 行级） =================

export interface LyricBundle {
  yrc: string
  lrc: string
  tlyric: string
}

/** 拉取歌词（yrc 逐字优先，lib/lyric.ts 负责解析与渲染）。 */
export async function fetchLyric(songId: string | number, cookie: string): Promise<LyricBundle> {
  const out: LyricBundle = { yrc: '', lrc: '', tlyric: '' }
  try {
    const json = unwrap(await apiGet('/lyric/new', cookie, { id: String(songId) }))
    const lrc = (json.lrc ?? {}) as { lyric?: string }
    const tl = (json.tlyric ?? {}) as { lyric?: string }
    const yrc = (json.yrc ?? {}) as { lyric?: string }
    out.lrc = String(lrc.lyric ?? '')
    out.tlyric = String(tl.lyric ?? '')
    out.yrc = String(yrc.lyric ?? '')
  } catch {
    /* 前台显示「暂无歌词」 */
  }
  return out
}

// ================= 网易云登录状态 / 扫码登录（后台配置用） =================

export interface LoginStatus {
  loggedIn: boolean
  nickname: string
  vipType: number
  userId?: number
  avatar?: string
}

/** Cookie 状态检测：vipType > 0 即 VIP 账号。 */
export async function fetchLoginStatus(cookie: string): Promise<LoginStatus> {
  const json = unwrap(await apiGet('/login/status', cookie, {}, 20000))
  const account = (json.account ?? {}) as { id?: number; vipType?: number }
  const profile = (json.profile ?? {}) as { nickname?: string; avatarUrl?: string; userId?: number }
  const loggedIn = Boolean(account.id) && Boolean(profile.nickname)
  return {
    loggedIn,
    nickname: loggedIn ? String(profile.nickname ?? '') : '',
    vipType: Number(account.vipType ?? 0),
    userId: Number(profile.userId ?? account.id ?? 0) || undefined,
    avatar: loggedIn ? String(profile.avatarUrl ?? '') : undefined,
  }
}

/** 用户歌单项（第三方 /user/playlist 返回行精简） */
export interface NeteasePlaylist {
  id: number
  name: string
  cover: string
  count: number
  /** 是否「我创建」的歌单（前 N 个为创建的歌单，其后为收藏的歌单） */
  mine: boolean
}

/**
 * 拉取指定用户（登录账号传 uid）创建与收藏的歌单列表（浏览器直连第三方 API）。
 * 返回按创建歌单在前、收藏歌单在后排序。
 */
export async function fetchUserPlaylists(uid: number | string, cookie: string, limit = 100): Promise<NeteasePlaylist[]> {
  const json = (await apiGet(
    '/user/playlist',
    cookie,
    { uid: String(uid), limit: String(limit) },
    25000,
  )) ?? {}
  const list = ((json as Record<string, unknown>).playlist ?? []) as Array<{
    id?: number
    name?: string
    coverImgUrl?: string
    trackCount?: number
    userId?: number
    subscribed?: boolean
  }>
  const creatorId = Number(uid)
  return list
    .filter((p) => p.id && p.name)
    .map((p) => ({
      id: Number(p.id),
      name: String(p.name).slice(0, 60),
      cover: httpsCover(String(p.coverImgUrl ?? '')),
      count: Number(p.trackCount ?? 0),
      mine: Number(p.userId ?? 0) === creatorId || p.subscribed === false,
    }))
}

/** 网易云歌曲搜索结果行（第三方 /search 精简） */
export interface NeteaseSearchSong {
  id: number
  name: string
  artist: string
  album: string
  cover: string
  duration: number
}

/** 搜索单曲（浏览器直连第三方 API；limit 默认 30）。 */
export async function searchSongs(keyword: string, cookie: string, limit = 30): Promise<NeteaseSearchSong[]> {
  const kw = keyword.trim()
  if (!kw) return []
  const json = (await apiGet('/search', cookie, { keywords: kw, limit: String(limit) }, 20000)) ?? {}
  const result = ((json as Record<string, unknown>).result ?? {}) as {
    songs?: Array<{
      id?: number
      name?: string
      duration?: number
      artists?: Array<{ name?: string }>
      album?: { name?: string; picUrl?: string }
    }>
  }
  return (result.songs ?? [])
    .filter((s) => s.id && s.name)
    .map((s) => ({
      id: Number(s.id),
      name: String(s.name ?? '').slice(0, 80),
      artist: (s.artists ?? []).map((a) => String(a?.name ?? '').trim()).filter(Boolean).join(' / ').slice(0, 80),
      album: String(s.album?.name ?? '').slice(0, 40),
      cover: httpsCover(String(s.album?.picUrl ?? '')),
      duration: Math.round(Number(s.duration ?? 0) / 1000),
    }))
}

/** 生成扫码登录 unikey。 */
export async function fetchQrKey(): Promise<string | null> {
  const json = unwrap(await apiGet('/login/qr/key', '', {}))
  return String(json.unikey ?? '') || null
}

/** 生成二维码图片（base64 data URL）。 */
export async function fetchQrImage(key: string): Promise<string | null> {
  const json = unwrap(await apiGet('/login/qr/create', '', { key, qrimg: 'true' }))
  const img = String(json.qrimg ?? '')
  return img.startsWith('data:image') || img.startsWith('http') ? img : null
}

export interface QrCheckResult {
  /** 800 过期 / 802 待确认 / 803 成功 / 其它失败 */
  code: number
  message: string
  cookie?: string
}

/** 轮询扫码状态；803 时第三方返回完整 Cookie（交给 Go 规范化落库）。 */
export async function fetchQrCheck(key: string): Promise<QrCheckResult> {
  const json = unwrap(await apiGet('/login/qr/check', '', { key }))
  const code = Number(json.code ?? 0)
  return {
    code,
    message: String(json.message ?? json.msg ?? ''),
    cookie: typeof json.cookie === 'string' && json.cookie.includes('=') ? json.cookie : undefined,
  }
}
