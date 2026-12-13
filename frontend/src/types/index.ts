/**
 * 前后端契约类型：与 Go 端 Handler DTO 字段一一对应（JSON camelCase）。
 * Go 统一响应 { code, message, data } 在 api-client.ts 中已拆包，这里只定义 data 形状。
 */

// ---------- 通用 ----------

/** 文章元数据（列表 / 索引；正文单独在 content 字段） */
export interface ArticleMeta {
  id: string
  slug: string | null
  title: string
  pageTitle: string
  summary: string
  category: string
  tags: string
  published: boolean
  likes: number
  createdAt: string
  updatedAt: string
}

/** 文章详情（元数据 + Markdown 正文） */
export interface ArticleFull extends ArticleMeta {
  content: string
}

/** 文章分页结果 */
export interface ArticleList {
  list: ArticleMeta[]
  total: number
  page: number
  size: number
}

/** 随机文章（右键菜单跳转用） */
export interface RandomArticle {
  id: string
  slug: string | null
  title: string
}

/** 文章创建 / 更新入参（字段可选 = 不更新） */
export interface ArticleInput {
  title?: string
  pageTitle?: string
  slug?: string
  summary?: string
  content?: string
  category?: string
  tags?: string
  published?: boolean
}

// ---------- 评论 ----------

/** 评论（公开字段：一律不含邮箱） */
export interface Comment {
  id: string
  articleId?: string
  author: string
  website: string
  avatar: string
  githubLogin: string
  content: string
  createdAt: string
}

/** 后台评论管理行（含邮箱与文章标题） */
export interface AdminComment {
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

export interface CommentInput {
  articleId: string
  author?: string
  email?: string
  website?: string
  content: string
}

// ---------- 认证 ----------

export interface SessionInfo {
  username: string
}

export interface CredentialsInput {
  oldPassword: string
  username?: string
  newPassword?: string
}

/** GitHub 评论身份 */
export interface GithubIdentity {
  login: string
  name: string
  avatar: string
}

/** GitHub OAuth 应用配置（后台） */
export interface GithubConfig {
  clientId: string
  hasSecret: boolean
  callbackUrl: string
}

// ---------- 站点设置 ----------

/** 站点设置：键值映射（键为后台 SITE_KEYS 白名单） */
export type SiteSettings = Record<string, string>

// ---------- 音乐 ----------

/** 曲目行：无 url 字段 —— 播放入口为后端流代理 /api/music/stream/:id */
export interface MusicTrack {
  id: number
  name: string
  artist: string
  cover: string
}

/** Go 音乐配置（歌单 / 曲目 / 登录态标记；硬性约束：不含 Cookie 内容 —— Cookie 只存服务端） */
export interface MusicConfig {
  hasCookie: boolean
  hasMusicU: boolean
  playlistId: string
  tracks: MusicTrack[]
  updatedAt: string
}

/** 网易云歌单曲目（第三方 API 返回的原始结构，music-api.ts 内部使用） */
export interface NeteaseTrack {
  id?: number
  name?: string
  ar?: { name?: string }[]
  artists?: { name?: string }[]
  al?: { picUrl?: string }
  album?: { picUrl?: string; blurPicUrl?: string }
}

// ---------- 上传 ----------

export interface UploadFile {
  name: string
  url: string
}

// ---------- 后台端点 ----------

export interface AdminRouteMatch {
  match: boolean
}

// ---------- 照片墙 / 关于页结构（设置项 JSON 的解析形状，前台渲染用） ----------

export interface SocialLink {
  label: string
  url: string
  icon?: string
}

/** 照片：url 必填；desc 介绍文案可选；at 拍摄/收录时间（ISO，时间轴分组用）可选 */
export interface PhotoItem {
  id: string
  url: string
  desc?: string
  at?: string
}

export interface PhotoFolder {
  id: string
  name: string
  photos: { id: string; url: string; desc?: string; at?: string }[]
}

export interface AboutSkill {
  name: string
  desc?: string
  icon?: string
}
