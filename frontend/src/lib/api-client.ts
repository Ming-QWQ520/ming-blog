/**
 * 统一 API 客户端（铁律：组件内不得裸写 fetch，统一走本模块）。
 *
 * 请求走向（同域反向代理架构）：
 * - SSR（服务端）：直连 Go 后端内网地址 INTERNAL_API_URL（如 http://127.0.0.1:8080），
 *   可通过 cookieHeader 透传浏览器会话 Cookie（HttpOnly Cookie 无法在服务端自动携带）；
 * - CSR（浏览器）：相对路径 /api/...，由 Nginx 反代转发到 Go；同源请求自动携带 Cookie。
 *
 * 响应契约（Go 统一结构）：{ code, message, data }
 * - code === 0：返回 data；
 * - code !== 0：抛出 ApiError（携带业务码 / 提示 / HTTP 状态）。
 */

export const INTERNAL_API_URL = process.env.INTERNAL_API_URL || ''

function isServer(): boolean {
  return typeof window === 'undefined'
}

/** 服务端请求的基础地址：内网直连 Go；浏览器一律相对路径（走反代）。 */
function baseURL(): string {
  return isServer() ? INTERNAL_API_URL : ''
}

/** API 业务错误：message 直接可用于 toast / 表单提示。 */
export class ApiError extends Error {
  code: number
  status: number

  constructor(code: number, message: string, status: number) {
    super(message)
    this.name = 'ApiError'
    this.code = code
    this.status = status
  }
}

export interface ApiFetchOptions {
  method?: 'GET' | 'POST' | 'PUT' | 'DELETE'
  /** JSON 请求体（自动序列化；与 formData 二选一） */
  body?: unknown
  /** multipart 表单（上传文件用；自动设置 Content-Type） */
  formData?: FormData
  /** SSR 场景透传浏览器的 Cookie 头（服务端调用 Go 时保持登录态） */
  cookieHeader?: string
  /** 超时毫秒数（默认 15s） */
  timeoutMs?: number
  /** 自定义响应头读取回调（如读取分页 X-Total-Count） */
  onResponse?: (res: Response) => void
}

interface Envelope<T> {
  code: number
  message: string
  data: T
}

/**
 * 统一请求入口。
 *
 * @example
 * // 客户端
 * const data = await apiFetch<ArticleList>('/api/articles?page=1&size=20')
 * // 服务端（转发 Cookie）
 * const data = await apiFetch<SiteSettings>('/api/settings', { cookieHeader: cookieString })
 */
export async function apiFetch<T>(path: string, opts: ApiFetchOptions = {}): Promise<T> {
  const { method = 'GET', body, formData, cookieHeader, timeoutMs = 15000, onResponse } = opts

  const headers: Record<string, string> = {}
  if (body !== undefined) headers['Content-Type'] = 'application/json'
  if (cookieHeader) headers['Cookie'] = cookieHeader

  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)

  let res: Response
  try {
    res = await fetch(`${baseURL()}${path}`, {
      method,
      headers,
      body: formData ?? (body !== undefined ? JSON.stringify(body) : undefined),
      credentials: isServer() ? 'omit' : 'same-origin',
      cache: 'no-store',
      signal: controller.signal,
    })
  } catch (err) {
    clearTimeout(timer)
    // 网络层错误（含超时）
    throw new ApiError(-1, err instanceof Error && err.name === 'AbortError' ? '请求超时' : '网络异常，请稍后重试', 0)
  }
  clearTimeout(timer)
  onResponse?.(res)

  let json: Envelope<T> | null = null
  try {
    json = (await res.json()) as Envelope<T>
  } catch {
    /* 非 JSON 响应（如网关 502 HTML） */
  }

  if (!json || typeof json.code !== 'number') {
    throw new ApiError(res.status >= 400 ? res.status : 500, res.ok ? '响应格式错误' : `请求失败（${res.status}）`, res.status)
  }
  if (json.code !== 0) {
    throw new ApiError(json.code, json.message || '请求失败', res.status)
  }
  return json.data
}

/** 忽略错误的便捷调用（非关键数据加载，如设置项）。 */
export async function apiFetchSafe<T>(path: string, opts: ApiFetchOptions = {}, fallback: T): Promise<T> {
  try {
    return await apiFetch<T>(path, opts)
  } catch {
    return fallback
  }
}

/**
 * 从 Next 的 cookies() 提取可透传给 Go 的 Cookie 头（仅服务端使用）。
 * async function ssrCookies(): Promise<string> {
 *   const store = await cookies()
 *   return store.toString()
 * }
 */
