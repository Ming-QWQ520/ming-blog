/**
 * 音乐 API 统一封装（铁律：浏览器不直连任何第三方音乐 API）。
 *
 * 架构说明（硬性约束「音乐播放逻辑在后端，前端只做渲染」）：
 * - 全部网易云相关请求由 Go 后端代理（/api/music/*），第三方 API 地址不出现在前端代码；
 * - 网易云 Cookie 只存在服务端（SQLite），任何响应体都不含 Cookie 字段，
 *   浏览器拿到、能拿到的只有曲目、歌词与流入口；
 * - <audio> 直接指向 GET /api/music/stream/:id —— Go 携 Cookie 解析直链后 302 到网易 CDN。
 */
import type { MusicTrack } from '@/types'

/** 封面图统一升级 https（http 在 https 页面下会被浏览器拦截） */
export function httpsCover(url: string): string {
  return url.replace(/^http:\/\//i, 'https://')
}

// ================= 播放入口（<audio src> 直接指向后端流代理） =================

/**
 * 单曲播放入口：指向 Go 流代理。
 * Go 内部完成直链解析（含 VIP 曲目，Cookie 只在服务端携带）并 302 到网易 CDN；
 * 解析失败时 Go 兜底重定向网易外链 —— 前端无需任何解析逻辑，onError 统一跳曲即可。
 */
export function musicStreamUrl(songId: string | number): string {
  return `/api/music/stream/${songId}`
}

// ================= 歌单 =================

/** 从一批网易曲目对象转成本站曲目行（后端已裁剪，此处仅做兜底清洗）。 */
export function toTrackRows(list: MusicTrack[], max = 60): MusicTrack[] {
  return list.slice(0, max).filter((t) => t.id && t.name)
}

/**
 * 拉取歌单曲目（后台导入用）：经 Go 代理（Cookie 只在服务端携带）。
 * 返回曲目行 + 网易 code（用于后台错误提示）。
 */
export async function fetchPlaylistTracks(
  playlistId: string,
  max = 60,
): Promise<{ rows: MusicTrack[]; neteaseCode: number }> {
  try {
    const qs = new URLSearchParams({ id: playlistId, n: String(max) })
    const d = await apiGetJson<{ rows: MusicTrack[]; neteaseCode: number }>(`/api/music/playlist?${qs}`)
    return { rows: toTrackRows(d?.rows ?? [], max), neteaseCode: Number(d?.neteaseCode ?? 0) }
  } catch {
    return { rows: [], neteaseCode: 0 }
  }
}

// ================= 歌词（yrc 逐字 / lrc 行级） =================

export interface LyricBundle {
  yrc: string
  lrc: string
  tlyric: string
}

/** 拉取歌词（yrc 逐字优先，lib/lyric.ts 负责解析与渲染）。 */
export async function fetchLyric(songId: string | number): Promise<LyricBundle> {
  const out: LyricBundle = { yrc: '', lrc: '', tlyric: '' }
  try {
    const d = await apiGetJson<LyricBundle>(`/api/music/lyric?id=${encodeURIComponent(String(songId))}`)
    out.lrc = String(d?.lrc ?? '')
    out.tlyric = String(d?.tlyric ?? '')
    out.yrc = String(d?.yrc ?? '')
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

/** Cookie 状态检测（后端携 Cookie 调第三方；vipType > 0 即 VIP 账号）。 */
export async function fetchLoginStatus(): Promise<LoginStatus> {
  const d = await apiGetJson<LoginStatus>('/api/music/login-status')
  return {
    loggedIn: Boolean(d?.loggedIn),
    nickname: String(d?.nickname ?? ''),
    vipType: Number(d?.vipType ?? 0),
    userId: Number(d?.userId ?? 0) || undefined,
    avatar: d?.avatar ? httpsCover(String(d.avatar)) : undefined,
  }
}

/** 用户歌单项（后端 /user/playlist 代理返回行） */
export interface NeteasePlaylist {
  id: number
  name: string
  cover: string
  count: number
  /** 是否「我创建」的歌单（前 N 个为创建的歌单，其后为收藏的歌单） */
  mine: boolean
}

/**
 * 拉取指定用户创建与收藏的歌单列表（后端代理）。
 * 返回按创建歌单在前、收藏歌单在后排序。
 */
export async function fetchUserPlaylists(uid: number | string, limit = 100): Promise<NeteasePlaylist[]> {
  const qs = new URLSearchParams({ uid: String(uid), limit: String(limit) })
  const list = await apiGetJson<NeteasePlaylist[]>(`/api/music/user-playlists?${qs}`)
  return (Array.isArray(list) ? list : [])
    .filter((p) => p.id && p.name)
    .map((p) => ({ ...p, cover: httpsCover(String(p.cover ?? '')) }))
}

/** 网易云歌曲搜索结果行 */
export interface NeteaseSearchSong {
  id: number
  name: string
  artist: string
  album: string
  cover: string
  duration: number
}

/** 搜索单曲（后端代理；limit 默认 30）。 */
export async function searchSongs(keyword: string, limit = 30): Promise<NeteaseSearchSong[]> {
  const kw = keyword.trim()
  if (!kw) return []
  const qs = new URLSearchParams({ keywords: kw, limit: String(limit) })
  const list = await apiGetJson<NeteaseSearchSong[]>(`/api/music/search?${qs}`)
  return (Array.isArray(list) ? list : [])
    .filter((s) => s.id && s.name)
    .map((s) => ({ ...s, cover: httpsCover(String(s.cover ?? '')) }))
}

// ================= 扫码登录（全程后端代理；803 时 Cookie 由 Go 落库，前端拿不到） =================

/** 生成扫码登录 unikey。 */
export async function fetchQrKey(): Promise<string | null> {
  const d = await apiGetJson<{ unikey?: string }>('/api/music/qr/key')
  return String(d?.unikey ?? '') || null
}

/** 生成二维码图片（base64 data URL）。 */
export async function fetchQrImage(key: string): Promise<string | null> {
  const d = await apiGetJson<{ qrimg?: string }>(`/api/music/qr/create?key=${encodeURIComponent(key)}`)
  const img = String(d?.qrimg ?? '')
  return img.startsWith('data:image') || img.startsWith('http') ? img : null
}

export interface QrCheckResult {
  /** 800 过期 / 802 待确认 / 803 成功 / 其它失败 */
  code: number
  message: string
  /** 803 且 Cookie 已由服务端落库 */
  saved: boolean
}

/** 轮询扫码状态；803 时 Go 已把 Cookie 落库，响应不含 Cookie。 */
export async function fetchQrCheck(key: string): Promise<QrCheckResult> {
  const d = await apiGetJson<QrCheckResult>(`/api/music/qr/check?key=${encodeURIComponent(key)}`)
  return {
    code: Number(d?.code ?? 0),
    message: String(d?.message ?? ''),
    saved: Boolean(d?.saved),
  }
}

// ================= 内部：统一 API 客户端（拆 { code, message, data } 信封） =================

/** 后端音乐代理 GET（同域 /api/music/*；失败抛 Error(message)）。 */
async function apiGetJson<T>(path: string, timeoutMs = 30000): Promise<T> {
  const res = await fetch(path, {
    headers: { Accept: 'application/json' },
    cache: 'no-store',
    signal: AbortSignal.timeout(timeoutMs),
  })
  const json = (await res.json().catch(() => null)) as { code?: number; message?: string; data?: T } | null
  if (!json || typeof json.code !== 'number') throw new Error('音乐接口响应异常')
  if (json.code !== 0) throw new Error(json.message || `请求失败（code=${json.code}）`)
  return (json.data ?? ({} as T)) as T
}
