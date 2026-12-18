/**
 * 音乐 API 统一封装（播放逻辑后端化）。
 *
 * 架构（硬性约束「Cookie 不出服务端」）：
 * - 全部音乐请求走自家 Go 后端 /api/music/*（同域）；
 * - Go 服务端持网易云 Cookie 调第三方 API，前端只拿渲染数据
 *   （曲目行 / 播放直链 / 歌词文本），任何响应不含 Cookie；
 * - <audio> 直接使用后端解析出的直链（带时效签名，不含 Cookie）。
 */
import { apiFetch } from '@/lib/api-client'
import type { MusicTrack } from '@/types'

/** 封面图统一升级 https（http 在 https 页面下会被浏览器拦截） */
export function httpsCover(url: string): string {
  return url.replace(/^http:\/\//i, 'https://')
}

// ================= 歌单（后台导入，经服务端） =================

/**
 * 拉取歌单曲目（后台导入用）：Go 服务端携 Cookie 调第三方 API。
 * 返回曲目行 + 网易 code（用于后台错误提示）。
 */
export async function fetchPlaylistTracks(
  playlistId: string,
  max = 60,
): Promise<{ rows: MusicTrack[]; neteaseCode: number }> {
  try {
    const data = await apiFetch<{ tracks: MusicTrack[] }>(
      `/api/music/playlist?id=${encodeURIComponent(playlistId)}&max=${max}`,
      { timeoutMs: 45000 },
    )
    const rows = (data?.tracks ?? []).filter((t) => t.id && t.name)
    if (rows.length > 0) return { rows, neteaseCode: 0 }
    return { rows: [], neteaseCode: 0 }
  } catch (err) {
    const msg = err instanceof Error ? err.message : ''
    // 服务端把网易侧失败归因为 502，私密歌单等提示直接透传
    return { rows: [], neteaseCode: /私密/.test(msg) ? 404 : 0 }
  }
}

// ================= 播放直链（<audio> 直接使用服务端解析结果） =================

/** 直链内存缓存（有时效，TTL 8 分钟，与服务端缓存一致） */
const urlCache = new Map<string, { url: string; exp: number }>()
const URL_TTL = 8 * 60 * 1000

/** 不可播曲目最后兜底：网易外链（302 到真实音频；<audio> 不受 CORS 限制）。 */
export function neteaseOuterUrl(songId: string | number): string {
  return `https://music.163.com/song/media/outer/url?id=${songId}.mp3`
}

/**
 * 解析单曲直链：调自家后端 /api/music/song（服务端双端点抢答 + 缓存）。
 * 失败返回 null（调用方回退 neteaseOuterUrl）。
 */
export async function resolveSongUrl(songId: string | number): Promise<string | null> {
  const key = String(songId)
  const cached = urlCache.get(key)
  if (cached && cached.exp > Date.now()) return cached.url
  try {
    const data = await apiFetch<{ url: string }>(`/api/music/song?id=${encodeURIComponent(key)}`, {
      timeoutMs: 60000, // 服务端冷启动抢答可能较慢
    })
    const link = String(data?.url ?? '').trim()
    if (link) {
      urlCache.set(key, { url: link, exp: Date.now() + URL_TTL })
      return link
    }
    return null
  } catch {
    return null
  }
}

// ================= 歌词（yrc 逐字 / lrc 行级） =================

export interface LyricBundle {
  yrc: string
  lrc: string
  tlyric: string
}

/** 拉取歌词（后端代理；yrc 逐字优先，lib/lyric.ts 负责解析与渲染）。 */
export async function fetchLyric(songId: string | number): Promise<LyricBundle> {
  try {
    const data = await apiFetch<LyricBundle>(
      `/api/music/lyric?id=${encodeURIComponent(String(songId))}`,
      { timeoutMs: 25000 },
    )
    return {
      yrc: String(data?.yrc ?? ''),
      lrc: String(data?.lrc ?? ''),
      tlyric: String(data?.tlyric ?? ''),
    }
  } catch {
    return { yrc: '', lrc: '', tlyric: '' }
  }
}

// ================= 网易云登录状态 / 扫码登录（后台配置用，全部经服务端） =================

export interface LoginStatus {
  loggedIn: boolean
  nickname: string
  vipType: number
  userId?: number
  avatar?: string
}

/** Cookie 状态检测（服务端持 Cookie）：vipType > 0 即 VIP 账号。 */
export async function fetchLoginStatus(): Promise<LoginStatus> {
  try {
    const data = await apiFetch<LoginStatus>('/api/music/login/status', { timeoutMs: 30000 })
    return {
      loggedIn: Boolean(data?.loggedIn),
      nickname: String(data?.nickname ?? ''),
      vipType: Number(data?.vipType ?? 0),
      userId: Number(data?.userId ?? 0) || undefined,
      avatar: data?.avatar ? String(data.avatar) : undefined,
    }
  } catch {
    return { loggedIn: false, nickname: '', vipType: 0 }
  }
}

/** 用户歌单项（服务端 /api/music/user/playlist 返回行精简） */
export interface NeteasePlaylist {
  id: number
  name: string
  cover: string
  count: number
  /** 是否「我创建」的歌单 */
  mine: boolean
}

/**
 * 拉取指定用户创建与收藏的歌单列表（服务端代理）。
 * 返回按创建歌单在前、收藏歌单在后排序。
 */
export async function fetchUserPlaylists(uid: number | string, limit = 100): Promise<NeteasePlaylist[]> {
  try {
    const data = await apiFetch<{ playlists: NeteasePlaylist[] }>(
      `/api/music/user/playlist?uid=${encodeURIComponent(String(uid))}&limit=${limit}`,
      { timeoutMs: 35000 },
    )
    return (data?.playlists ?? []).filter((p) => p.id && p.name)
  } catch {
    return []
  }
}

/** 网易云歌曲搜索结果行（服务端 /api/music/search 精简） */
export interface NeteaseSearchSong {
  id: number
  name: string
  artist: string
  album: string
  cover: string
  duration: number
}

/** 搜索单曲（服务端代理；limit 默认 30）。 */
export async function searchSongs(keyword: string, limit = 30): Promise<NeteaseSearchSong[]> {
  const kw = keyword.trim()
  if (!kw) return []
  try {
    const data = await apiFetch<{ songs: NeteaseSearchSong[] }>(
      `/api/music/search?kw=${encodeURIComponent(kw)}&limit=${limit}`,
      { timeoutMs: 30000 },
    )
    return (data?.songs ?? []).filter((s) => s.id && s.name)
  } catch {
    return []
  }
}

// ================= 扫码登录（服务端代理；803 时 Cookie 已在服务端落库） =================

/** 生成扫码登录 unikey。 */
export async function fetchQrKey(): Promise<string | null> {
  try {
    const data = await apiFetch<{ unikey: string }>('/api/music/qr/key', { timeoutMs: 30000 })
    const key = String(data?.unikey ?? '')
    return key || null
  } catch {
    return null
  }
}

/** 生成二维码图片（base64 data URL）。 */
export async function fetchQrImage(key: string): Promise<string | null> {
  try {
    const data = await apiFetch<{ qrimg: string }>(
      `/api/music/qr/create?key=${encodeURIComponent(key)}`,
      { timeoutMs: 30000 },
    )
    const img = String(data?.qrimg ?? '')
    return img.startsWith('data:image') || img.startsWith('http') ? img : null
  } catch {
    return null
  }
}

export interface QrCheckResult {
  /** 800 过期 / 802 待确认 / 803 成功 / 其它失败 */
  code: number
  message: string
}

/**
 * 轮询扫码状态（服务端代理）。
 * 803 成功时服务端已把 Cookie 规范化落库 —— 前端拿不到也无需拿 Cookie。
 */
export async function fetchQrCheck(key: string): Promise<QrCheckResult> {
  try {
    const data = await apiFetch<{ code: number; message: string }>(
      `/api/music/qr/check?key=${encodeURIComponent(key)}`,
      { timeoutMs: 30000 },
    )
    return {
      code: Number(data?.code ?? 0),
      message: String(data?.message ?? ''),
    }
  } catch {
    return { code: 0, message: '' }
  }
}
