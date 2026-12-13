# Ming·志 Go API 契约

> 基础约定：所有 API 不带版本号，路径形如 `/api/业务`。
> 统一响应结构 `{ code, message, data }`：`code=0` 成功；非 0 与 HTTP 状态码同义（400/401/403/404/429/500/502）。
> 会话：HttpOnly + SameSite=Lax Cookie（HTTPS 部署自动加 Secure），同域无需 CORS。
> TypeScript 契约类型见 `frontend/src/types/index.ts`。

## 认证（/api/auth）

| 方法 | 路径 | 鉴权 | 说明 |
| --- | --- | --- | --- |
| POST | `/api/auth/login` | - | 登录 `{username, password}` → 写 `ming_admin` Cookie，返回 `{username}`。失败限流：同 IP+用户名 10 分钟 8 次（只读检查不计数，正确密码不误伤） |
| POST | `/api/auth/logout` | - | 清除会话 Cookie |
| GET | `/api/auth/verify` | ✅ | 校验会话 → `{username}` |
| GET | `/api/auth/user-count` | - | 用户数量（前台判断是否进入初始化流程）→ `{count}` |
| POST | `/api/auth/setup` | - | 首次初始化管理员（仅用户表为空时可用）`{username, password}` → 写会话 |
| PUT | `/api/auth/credentials` | ✅ | 修改用户名/密码（需 `oldPassword` 验证；改密后旧会话全部失效，签发新 Cookie） |

## GitHub OAuth（评论身份，/api/auth/github）

| 方法 | 路径 | 鉴权 | 说明 |
| --- | --- | --- | --- |
| GET | `/api/auth/github?redirect=/posts/xxx` | - | 302 跳转 GitHub 授权页（写 `bw-gh-state` Cookie）；未配置应用 → 带回 `?gh_error=not_configured` |
| GET | `/api/auth/github/callback` | - | 校验 state → 换 access_token → 拉用户 → 写 `bw-gh-session` Cookie → 302 回站内 |
| GET | `/api/auth/github/me` | - | 当前身份 `{login,name,avatar}` 或 `null` |
| POST | `/api/auth/github/logout` | - | 清除 GitHub 身份 Cookie |

## 文章（/api/articles）

| 方法 | 路径 | 鉴权 | 说明 |
| --- | --- | --- | --- |
| GET | `/api/articles?page&size&keyword&category&tag` | 可选 | 分页列表（公开仅已发布；管理员会话可见草稿）。`keyword` 命中标题/摘要/标签 + **Markdown 正文扫描**。→ `{list, total, page, size}` |
| GET | `/api/articles/random` | - | 随机已发布文章 `{id, slug, title}` |
| GET | `/api/articles/:id` | 可选 | 详情（id 或 slug 均可命中）→ 元数据 + `content`（Markdown 正文）；草稿仅站长可见 |
| GET | `/api/articles/:id/meta` | - | 仅元数据（SSR 判定 / SEO，不读正文） |
| POST | `/api/articles` | ✅ | 新建：写 `data/posts/<id>.md`（Frontmatter）+ 同步索引 → 触发 ISR |
| PUT | `/api/articles/:id` | ✅ | 更新（指针字段可选更新）→ 重写 .md + 同步索引 → 触发 ISR |
| DELETE | `/api/articles/:id` | ✅ | 删除：文件 + 索引 + 级联评论 → 触发 ISR |
| GET | `/api/articles/:id/like` | - | 查询点赞数 `{likes}` |
| POST | `/api/articles/:id/like` | - | 点赞 +1（同 IP 每分钟 8 次）→ `{likes}`。点赞数只存 SQLite，不写回 Frontmatter |

**文章 Frontmatter 格式**（`data/posts/<id>.md`，正文唯一真实来源）：

```markdown
---
id: cm255795e39c1b7e45cdf228
title: 文章标题
pageTitle: ""            # 可选：浏览器标签页 / SEO 标题
slug: my-post            # 可选：自定义链接名
summary: 摘要
category: 未分类
tags: go,重构
published: true
createdAt: 2026-11-08T08:09:06.048266032Z
updatedAt: 2026-11-08T08:09:06.048266032Z
---

正文 Markdown……
```

## 评论（/api/comments）

| 方法 | 路径 | 鉴权 | 说明 |
| --- | --- | --- | --- |
| GET | `/api/comments?articleId=` | - | 评论列表（正序；公开字段不含邮箱） |
| POST | `/api/comments` | - | 发表：GitHub 身份（Cookie）或游客 `{articleId, author, email, website?, content}`。防冒名：GitHub 用户名 / 站长用户名 / `author_github` 保留名 / 游客名-邮箱绑定；同 IP 每分钟 5 条 + 同身份 30s 一条 |
| GET | `/api/comments/admin` | ✅ | 后台列表（含邮箱与文章标题，≤500 条） |
| DELETE | `/api/comments` | ✅ | 删除 `{id}` |

## 站点设置（/api/settings）

| 方法 | 路径 | 鉴权 | 说明 |
| --- | --- | --- | --- |
| GET | `/api/settings` | - | 公开设置键值映射（`no-store`；键为白名单 SITE_KEYS） |
| PUT | `/api/settings` | ✅ | 批量保存 `{key: value, ...}`；未知键跳过；长度限制；URL 字段 scheme 清洗（`javascript:`/`data:` 一律丢弃） |

> `admin_path`、`github_client_id/secret`、`netease_cookie` 刻意不在公开键内。

## 后台端点（/api/admin-route）

| 方法 | 路径 | 鉴权 | 说明 |
| --- | --- | --- | --- |
| GET | `/api/admin-route` | ✅ | 当前后台端点 `{path}` |
| PUT | `/api/admin-route` | ✅ | 修改端点 `{path}`（单段路径、保留字校验） |
| GET | `/api/admin-route/match?path=` | - | 端点存在性判定 `{match}`（每 IP 每分钟 30 次，拖慢暴力枚举） |

## GitHub OAuth 配置（/api/github-config）

| 方法 | 路径 | 鉴权 | 说明 |
| --- | --- | --- | --- |
| GET | `/api/github-config` | ✅ | `{clientId, hasSecret, callbackUrl}`（secret 永不回传） |
| PUT | `/api/github-config` | ✅ | 保存；`clientSecret` 留空 = 保留旧值 |

## 音乐（/api/music/*）—— 全部第三方 API 由 Go 代理，Cookie 永不出服务端

| 方法 | 路径 | 鉴权 | 说明 |
| --- | --- | --- | --- |
| GET | `/api/music/config` | - | `{hasCookie, hasMusicU, playlistId, tracks[{id,name,artist,cover}], updatedAt}`。**不含 Cookie 内容**（只回布尔标记） |
| PUT | `/api/music/config` | ✅ | 保存 `{cookie?, playlistId?, tracks?}`；Cookie 规范化（剔除 `Max-Age/Expires/Path` 属性片段、同名去重、识别 MUSIC_U）后落库；曲目 ≤60 首 |
| GET | `/api/music/stream/:id` | -（限流） | 播放入口：Go 携 Cookie 解析直链（双端点并发抢答 + 8 分钟缓存）后 **302 到网易 CDN**；失败兜底外链。`<audio src>` 直接指向本端点 |
| GET | `/api/music/lyric?id=` | -（限流） | 歌词 `{yrc, lrc, tlyric}`（yrc 逐字优先，无则回退 lrc） |
| GET | `/api/music/login-status` | ✅ | 网易登录状态 `{loggedIn, nickname, vipType, userId, avatar}`（后端携 Cookie 校验） |
| GET | `/api/music/user-playlists?uid=&limit=` | ✅ | 登录账号创建 / 收藏的歌单列表 |
| GET | `/api/music/playlist?id=&n=` | ✅ | 歌单曲目（后台导入预览）`{rows, neteaseCode}` |
| GET | `/api/music/search?keywords=&limit=` | ✅ | 搜索单曲 |
| GET | `/api/music/qr/key` | ✅ | 生成扫码 unikey |
| GET | `/api/music/qr/create?key=` | ✅ | 生成二维码 `{qrimg}` |
| GET | `/api/music/qr/check?key=` | ✅ | 轮询扫码状态 `{code, message, saved}`；**803 时 Cookie 由服务端直接落库，响应不含 Cookie** |

> 硬性约束：浏览器不直连任何第三方音乐 API（CSP `connect-src 'self'` 强制）；
> 网易云 Cookie 只存服务端 SQLite，任何响应体都不得包含 Cookie 字段。

## 上传（/api/uploads、/api/upload-md）

| 方法 | 路径 | 鉴权 | 说明 |
| --- | --- | --- | --- |
| GET | `/api/uploads` | - | 图片列表 `[{name, url}]` |
| POST | `/api/uploads` | ✅ | multipart `file`：白名单后缀（jpg/jpeg/png/webp/gif/avif）+ **魔数校验** + UUID 重命名 + ≤5MB + 同 IP 每分钟 10 次 → `{name, url}` |
| GET | `/api/uploads/:file` | - | 读取图片（UUID 正则白名单 + resolve 前缀校验双层防路径穿越；`immutable` 长缓存 + nosniff） |
| DELETE | `/api/uploads/:file` | ✅ | 删除 |
| POST | `/api/upload-md` | ✅ | multipart `file`（.md/.markdown ≤2MB）→ `{title, content, chars}`（剥离内联 HTML 防存储型 XSS） |

## 健康检查与 Webhook

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/api/health` | 探活 `{status:"ok"}` |
| POST | `/webhooks/revalidate` | **Next 端路由**（非 Go）：Go 文章变更后回调触发 ISR；鉴权 `x-revalidate-secret` 头或 `body.secret`；body `{paths?: string[]}` |

## 错误码约定

| code | 含义 |
| --- | --- |
| 0 | 成功 |
| 400 | 参数错误（含 slug / admin path / Cookie 校验失败） |
| 401 | 未登录 / 密码错误 / 会话失效（改密后 pv 变化） |
| 403 | 禁止（CSRF 拒绝 / 保留名 / 管理员已存在） |
| 404 | 资源不存在（文章 / 评论 / 图片 / 未知 API） |
| 429 | 限流（登录 / 评论 / 点赞 / 上传 / 端点枚举） |
| 500 | 服务器内部错误（panic 已恢复并记录堆栈） |
