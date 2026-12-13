# Ming·志 重构说明：Next.js 全栈 → Next.js + Go 前后端分离

> 核心诉求：**架构清晰，高度可维护**，遵循高内聚、低耦合的工程化规范。
> 本文档对应执行计划「阶段一：制定架构与目录规范」，并记录四个阶段的全部落地结果。

---

## 一、重构前后目录结构对比

### 1.1 重构前（Next.js 16 全栈，Prisma + SQLite）

```text
ming-blog/（旧）
├── prisma/
│   └── schema.prisma            # 数据模型（文章正文存数据库！）
├── db/
│   ├── custom.db                # SQLite 数据文件
│   └── uploads/                 # 上传图片
├── src/
│   ├── app/
│   │   ├── [[...slug]]/page.tsx # 唯一页面入口（直连 Prisma）
│   │   ├── rss.xml/route.ts     # RSS（直连 Prisma）
│   │   └── api/                 # ⚠️ 22 个业务 API 路由（Next 服务端 + 业务层混杂）
│   │       ├── articles/        # 文章 CRUD / 点赞 / 随机
│   │       ├── auth/            # 登录 / 验证 / GitHub OAuth
│   │       ├── comments/        # 评论
│   │       ├── settings/        # 站点设置
│   │       ├── music/           # ⚠️ 流代理 + 歌词代理 + 扫码登录代理
│   │       ├── uploads/         # 图片上传与读取
│   │       ├── upload-md/       # Markdown 解析
│   │       ├── admin-route/     # 后台端点
│   │       └── github-config/   # OAuth 配置
│   ├── components/blog/         # 17 个业务组件（fetch 散落各处）
│   ├── lib/
│   │   ├── db.ts                # Prisma 客户端
│   │   ├── auth.ts              # 密码哈希 + 令牌（Bearer 头传输）
│   │   ├── gh-oauth.ts          # GitHub OAuth（服务端）
│   │   ├── rate-limit.ts        # 内存限流
│   │   ├── admin-path.ts        # 后台端点读写
│   │   └── music-api.ts         # 音乐 API（服务端代理用）
│   └── ...
└── next.config.ts
```

**痛点**：业务逻辑分散在 22 个 route handler 中，无分层；文章正文存数据库不利于版本管理与外部编辑器写作；音乐流代理占用服务器带宽；Next 进程同时承担 SSR 与全部业务计算。

### 1.2 重构后（Next.js 纯前端 + Go 后端 API）

```text
ming-blog/（新）
├── frontend/                        # Next.js 16（纯前端 / SSR / ISR）
│   ├── src/
│   │   ├── app/
│   │   │   ├── [[...slug]]/page.tsx # 页面入口（SSR 经 api-client 调 Go）
│   │   │   ├── layout.tsx           # 站点元信息（经 api-client 调 Go）
│   │   │   ├── rss.xml/route.ts     # RSS（经 api-client 调 Go）
│   │   │   ├── not-found.tsx
│   │   │   ├── webhooks/revalidate/ # ⭐ src/app 唯一保留的服务端路由：ISR 刷新 Webhook
│   │   │   └── (api/ 已整体删除)
│   │   ├── components/blog/         # 17 个业务组件（数据层全部走 api-client）
│   │   ├── lib/
│   │   │   ├── api-client.ts        # ⭐ 统一请求出口（SSR 内网直连 / CSR 相对路径）
│   │   │   ├── music-api.ts         # ⭐ 第三方音乐 API 唯一封装（浏览器直连）
│   │   │   ├── lyric.ts / toc.ts / theme.ts / utils.ts / about-icons.ts
│   │   ├── types/index.ts           # ⭐ 前后端契约类型（与 Go DTO 一一对应）
│   │   └── hooks/
│   ├── next.config.ts               # 安全头 + CSP + 开发代理
│   └── .env.example                 # INTERNAL_API_URL / REVALIDATE_SECRET
├── backend/                         # Go 1.27.1 后端（经典分层）
│   ├── cmd/
│   │   ├── server/main.go           # 服务入口（依赖注入组装 + 优雅停机）
│   │   └── migrate/main.go          # 旧库迁移工具（Prisma → Markdown + 新库）
│   ├── internal/
│   │   ├── config/                  # 环境变量配置
│   │   ├── errs/                    # 统一业务错误
│   │   ├── resp/                    # 统一响应 { code, message, data }
│   │   ├── crypto/                  # scrypt 密码 / HMAC 会话 / 密钥管理
│   │   ├── model/                   # GORM 模型（用户/文章元数据/评论/设置/音乐配置）
│   │   ├── repo/                    # 数据访问层（接口 + GORM 实现）
│   │   ├── service/                 # 业务层（文章 Markdown / 认证 / 评论 / 音乐配置 / 上传 / ISR）
│   │   ├── handler/                 # HTTP 层（参数解析 → Service → 统一响应）
│   │   ├── middleware/              # 鉴权 / CSRF / 日志 / 限流 / 恢复 panic
│   │   └── router/                  # 路由注册（/api 分组）
│   ├── data/                        # 运行时数据（gitignore）
│   │   ├── ming.db                  # SQLite（只有索引/元数据）
│   │   ├── posts/*.md               # ⭐ 文章正文（Frontmatter + Markdown）
│   │   ├── uploads/                 # 上传图片
│   │   └── .auth-secret             # HMAC 签名密钥（0600 自动生成）
│   ├── go.mod                       # ⭐ 声明 go 1.27.1
│   └── Makefile
├── deploy/
│   ├── nginx.conf                   # /api/* → Go，其余 → Next
│   ├── docker-compose.yml           # nginx + frontend + backend 三容器
│   ├── Dockerfile.backend           # golang:1.27.1-alpine 多阶段
│   └── Dockerfile.frontend          # node:22-alpine standalone
├── docs/
│   ├── REFACTOR.md                  # 本文档
│   └── API.md                       # Go API 契约
└── README.md
```

---

## 二、Next.js 端清理清单

| 动作 | 目标 | 说明 |
| --- | --- | --- |
| ❌ 删除目录 | `prisma/` | 数据层移交 Go（GORM） |
| ❌ 删除目录 | `db/`（custom.db、uploads） | 由 `backend/data/` 接管；`cmd/migrate` 迁移旧数据 |
| ❌ 删除目录 | `src/app/api/`（22 个路由） | 仅保留唯一服务端路由 `src/app/webhooks/revalidate/`（ISR 刷新 Webhook，供 Go 回调） |
| ❌ 删除文件 | `src/lib/db.ts` | Prisma 客户端 |
| ❌ 删除文件 | `src/lib/auth.ts` | 密码哈希 / 令牌签发 → Go `internal/crypto`（算法与格式完全兼容，旧密码免重置） |
| ❌ 删除文件 | `src/lib/gh-oauth.ts` | GitHub OAuth → Go `internal/service/auth_service.go` |
| ❌ 删除文件 | `src/lib/rate-limit.ts` | 限流 → Go `internal/middleware` |
| ❌ 删除文件 | `src/lib/admin-path.ts` | 后台端点 → Go `internal/service/adminpath_service.go` |
| 🔁 重写文件 | `src/lib/music-api.ts` | 从「服务端音乐代理」改为「浏览器直连第三方 API」封装 |
| ➕ 新增文件 | `src/lib/api-client.ts` | 统一请求出口：SSR 走 `INTERNAL_API_URL`，CSR 走相对 `/api`（铁律：组件不得裸写 fetch） |
| ➕ 新增文件 | `src/types/index.ts` | 前后端契约类型 |
| 🔁 重写数据层 | 17 个业务组件 | `fetch` → `apiFetch`；Bearer 令牌 → HttpOnly Cookie 会话 |
| 🔁 更新配置 | `next.config.ts` | CSP 放行 `musicapi.mingqwq.top`；新增开发代理（`DEV_API_PROXY`，fallback 语义对齐 Nginx） |
| ❌ 删除依赖 | `prisma`、`@prisma/client`、`next-auth`、`next-intl`、`z-ai-web-dev-sdk`、`zustand`、`@tanstack/*`、`uuid`、`sharp`、`@dnd-kit/*`、`@mdxeditor/editor`、`react-syntax-highlighter`、`zod` 等 | 未使用或随数据层移交 |

**组件数据层改造明细**（`fetch` → `api-fetch`，一律经 `src/lib/api-client.ts`）：

`blog-app.tsx`（设置 / 文章列表 / 详情 / 随机 / 音乐配置 / 后台路由识别）·
`admin.tsx`（会话校验 / 登录 / 首次初始化 / 文章 CRUD / 评论管理 / 退出）·
`admin-settings.tsx`（设置保存 / GitHub 配置 / 图片上传与删除 / 音乐配置与扫码登录 / 后台端点 / 账号凭证）·
`comments.tsx`（评论列表 / 发表 / GitHub 身份）·
`archive-view.tsx`（归档分页）· `search-overlay.tsx`（站内搜索）·
`like-button.tsx`（点赞）· `admin-editor.tsx`（.md 导入 / 文章保存）·
`music-player.tsx`（歌词：改走 `lib/music-api.ts` 直连第三方）·
`not-found.tsx`（404 文案设置）。

---

## 三、Go 端标准化目录结构与职责

```text
backend/internal/
├── config/     环境变量加载与目录布局推导（PORT / DATA_DIR / NEXT_INTERNAL_URL / REVALIDATE_SECRET / COOKIE_SECURE）
├── errs/       统一业务错误：*BizError{Code, Message, HTTPStatus}，Service 层唯一错误语言
├── resp/       统一响应 { code, message, data }；code=0 成功，非 0 与 HTTP 状态码同义
├── crypto/     scrypt 密码哈希（与 Node 原实现参数/格式一致，旧密码免重置）、
│               HMAC 签名对象（管理员会话 / GitHub state / GitHub 身份）、签名密钥管理（0600 自生成）
├── model/      GORM 模型：User、ArticleMeta（仅元数据）、Comment、Setting、MusicConfig
├── repo/       数据访问层：接口（interfaces.go）+ GORM 实现（repos.go）
│               ── Service 只依赖 repo 接口，不感知 SQL 细节
├── service/    业务层（Handler 只依赖 service 接口）：
│   ├── article_service.go   ⭐ 核心：Frontmatter 解析（yaml.v3）、sync.RWMutex 读写 .md、
│   │                          原子写（tmp+rename）、SQLite 索引同步（保留点赞数）、
│   │                          启动对账（文件为唯一真实来源）、正文关键词文件扫描
│   ├── auth_service.go      登录失败限流（IP+用户名滑动窗口，只读检查不计数）、
│   │                        会话签发与校验（pv 密码版本号：改密即全端下线）、
│   │                        首次初始化管理员、GitHub OAuth 回调
│   ├── comment_service.go   三层防重名（GitHub 名 / 站长保留名 / 游客名-邮箱绑定）+ 30s 身份频控
│   ├── setting_service.go   公开键白名单 / 长度限制 / URL scheme 清洗（防存储型 XSS）
│   ├── adminpath_service.go 后台隐藏端点校验与保存
│   ├── music_service.go     网易云 Cookie 规范化（剔除 Max-Age/Expires 属性片段、去重、识别 MUSIC_U）、
│   │                        歌单曲目 CRUD —— ⭐ 不做任何流代理/音频解析
│   ├── upload_service.go    魔数校验（jpg/png/gif/webp/avif）、UUID 重命名、双层路径穿越防护
│   └── revalidate.go        ISR 回调：文章变更后异步 POST Next /webhooks/revalidate（失败仅记日志）
├── handler/    HTTP 层：DTO ↔ Service 入参映射；依赖全部为 service 接口（在 handler.Handlers 聚合）
├── middleware/ auth.go（RequireAdmin / OptionalAuth / HttpOnly+SameSite=Lax Cookie / Secure 模式）
│               csrf.go（Origin/Referer 校验，无头服务间请求放行）
│               logger.go（slog 请求日志 + 真实状态码捕获 + XFF 链尾取 IP）
│               recover.go（panic → 500 统一结构）、RateLimit（滑动窗口中间件）
└── router/     路由注册与全局错误处理（HTTPErrorHandler → 统一结构）
```

**依赖注入链条**（全部经接口注入）：

```text
cmd/server/main.go
  └─ router.New(handlers)
       └─ handler.Handlers{Auth: AuthSvc 接口, Article: ArticleSvc 接口, ...}
            └─ service 实现{repo: XxxRepo 接口}
                 └─ repo GORM 实现（SQLite）
```

---

## 四、反向代理与通信架构

### 4.1 同域统一入口（deploy/nginx.conf）

```nginx
upstream ming_frontend { server 127.0.0.1:3000; }   # Next（SSR/ISR/静态）
upstream ming_backend  { server 127.0.0.1:8080; }   # Go API

location /api/    { proxy_pass http://ming_backend;  ... }  # XFF 追加链尾
location /        { proxy_pass http://ming_frontend; ... }  # 其余全部走 Next
```

- **浏览器 → Next/Go**：同域，Cookie（HttpOnly + SameSite=Lax）自动携带，无 CORS。
- **Next 服务端 → Go**：`INTERNAL_API_URL`（内网直连，如 `http://127.0.0.1:8080` 或容器 `http://backend:8080`），不经过公网。
- **Go → Next**：文章变更后回调 `NEXT_INTERNAL_URL/webhooks/revalidate` 触发 ISR（密钥 `REVALIDATE_SECRET` 双方一致）。
- **本地开发**：`frontend` 设置 `DEV_API_PROXY=http://127.0.0.1:8080` 后，Next 内置 rewrite 把 `/api/*` 转发给 Go（afterFiles 优先级高于 `[[...slug]]` 兜底路由），与生产 Nginx 行为一致，前端代码零改动。
- **Webhook 路径说明**：刻意置于 `/webhooks/revalidate` 而非 `/api/` 下，避免被「/api/* → Go」的全量转发吞掉（开发代理与生产反代行为一致，零特判）。

### 4.2 音乐功能（硬性约束：无自建代理）

```text
后台导入歌单（浏览器直连 musicapi.mingqwq.top 拉取曲目）
        │  PUT /api/music/config（Go 规范化 Cookie 后落库 music_config 表）
        ▼
前台播放器 GET /api/music/config（拿到 Cookie + 曲目列表）
        │
        ├─ fetchLyric(id, cookie)      → musicapi.mingqwq.top/lyric/new（浏览器直连，yrc 逐字优先）
        ├─ resolveSongUrl(id, cookie)  → musicapi.mingqwq.top/song/url/v1（双端点并发抢答，8 分钟内存缓存）
        └─ <audio src={直链}>          → 第三方音频直链（失败回退网易外链 outer URL）
```

Go 端**不实现**音乐流代理、音频解析、Range 请求处理（对照旧实现删除 `/api/music/stream|lyric|qr|cookie-status` 四个代理路由）；只存储与管理网易云 Cookie、歌单 ID、曲目数据。

> 安全提示：因「无自建代理」约束，网易云 Cookie 会经公开接口 `/api/music/config` 提供给前端（VIP 播放依赖 MUSIC_U）。
> 建议使用**专用小号**授权，不要使用主力账号。

### 4.3 Docker Compose（deploy/docker-compose.yml）

```bash
cd deploy
REVALIDATE_SECRET=$(openssl rand -hex 24) docker compose up -d --build
```

三容器：`nginx`（80/443，统一入口）→ `frontend`（Next standalone）+ `backend`（Go，数据卷持久化 `data/`），内置健康检查与启动依赖顺序。

---

## 五、四阶段落地清单

| 阶段 | 交付物 | 状态 |
| --- | --- | --- |
| 一、架构与目录规范 | 本文档（目录对比 / 清理清单 / Go 职责 / Nginx 配置） | ✅ |
| 二、Next.js 瘦身 | `api-client.ts` / `types/index.ts` / 全部组件数据层改造 / `music-api.ts` 直连 / 清理 `src/app/api` 仅留 Webhook | ✅ |
| 三、Go 后端骨架 | `go.mod`（go 1.27.1）/ 统一响应与全局错误 / GORM 五模型 / 文章模块（Frontmatter + RWMutex + SQLite 同步 + 依赖注入）/ 音乐配置 CRUD / HttpOnly+SameSite=Lax Cookie | ✅ |
| 四、安全与中间件 | Echo 中间件（鉴权 / 请求日志 / 恢复 panic）/ 登录限流（IP+用户名）/ 上传魔数与路径穿越防护 / CSRF（Origin/Referer） | ✅ |
| 附加 | `cmd/migrate` 数据迁移（已用真实旧库验证：文章 → Markdown、密码哈希免重置、评论/设置/音乐配置全量迁移） | ✅ |

## 六、验证记录

- Go：`go build ./...` / `go vet ./...` / `gofmt` 全部通过；API 冒烟（鉴权 / 文章 CRUD / Markdown 落盘 / 点赞 / 评论 / CSRF 拦截 / 限流 / 统一 404）。
- Node↔Go scrypt 交叉验证：旧库密码哈希免重置可登录（正确密码 true / 错误密码 false）。
- 前端：`tsc --noEmit` 零错误；`next build` 通过；ESLint 修复改造引入项（其余为原项目既有风格项）。
- 集成：Go(8080) + Next(3100) 联调，SSR / 真 404 / RSS / Cookie 登录 / 点赞 / **端到端 ISR**（Go 建文章 → 自动刷新 → Next 立即可见）。
- 迁移：`cmd/migrate` 用上传的真实旧库验证通过（文章导出 Frontmatter Markdown + 元数据 / 评论 / 设置 / 网易云 Cookie 与歌单迁移）。
