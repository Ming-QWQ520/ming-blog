# Ming·志 — 黑白极简个人博客（Next.js + Go 前后端分离）

![version](https://img.shields.io/badge/version-0.1.0-000000) ![license](https://img.shields.io/badge/license-MIT-000000)

纯黑白视觉的单页个人博客：**Next.js 16（纯前端 / SSR / ISR）+ Go 1.27.1（后端 API）+ SQLite + 本地 Markdown 文章存储**。

> 当前版本：**v0.1.0**
>
> 文章 / 归档 / 照片墙 / 关于 / 评论（GitHub OAuth）/ 站内搜索 / 后台管理 / 网易云音乐播放器（扫码登录 + VIP 播放 + 逐字歌词）一站式内置。
> 站点名、副标题、导航、公告、大图、页脚……所有展示内容均由后台设置驱动，无需改代码。


**Ming·Zhi** — a monochrome, minimal personal blog: Next.js 16 front end + Go 1.27 API + SQLite + local Markdown. A photo wall, a NetEase Cloud Music player with word-by-word lyrics and GitHub-OAuth comments are built in; every visible string is driven from the admin panel.

## 功能特性

- **前台**：常驻通栏玻璃导航（借鉴 focalors.ltd：滚动仅轻微收窄 + 底描边浮现，无灵动岛形变）、首页大图（滚动视差动效）与公告、每日一言（数据源 [hitokoto.cn](https://hitokoto.cn/)，服务端同域代理 + 当日缓存 + 本地语录库回退）、文章正文（Markdown 渲染 + 目录 + 逐字代码高亮）、按年份归档（分页）、照片墙（四视图：时间轴 / 瀑布流 / 摄影墙 / 散落拍立得，展示层照搬 yysuni.com/pictures 源码）、关于页（内置 75+ 编程语言官方图标自动匹配）、全站搜索（命中标题/摘要/标签/正文）、RSS 订阅、点赞、随机跳转一篇、自定义右键菜单
- **评论**：GitHub OAuth 一键评论，或游客（昵称 + 邮箱）评论；三层防冒名 + 频控
- **后台**（隐藏端点，默认 `/admin`，可改）：文章增删改查与 `.md` 文件导入、草稿、评论管理、站点设置、图片上传、GitHub OAuth 配置、网易云歌单导入与扫码登录、照片介绍与拍摄日期编辑、账号凭证修改、后台端点修改
- **音乐播放器**（播放逻辑后端化）：网易云歌单播放、逐字歌词（yrc）、扫码登录拿 Cookie 可播 VIP 曲目 —— **Cookie 只存服务端**，前端仅消费同域 `/api/music/*` 渲染数据，任何响应不含 Cookie

## 架构总览

```text
                    ┌─────────────── Nginx（同域统一入口）───────────────┐
浏览器 ────────────►│  /api/*  ──────────────►  Go 1.27.1 后端（:8080）  │
                    │  其余    ──────────────►  Next.js 16（:3000）      │
                    └───────────────────────────────────────────────────┘
   SSR 内网直连：Next ── INTERNAL_API_URL ──► Go
   ISR 回调：    Go  ── /webhooks/revalidate ──► Next（文章变更自动刷新）

Go（Echo + GORM + SQLite，经典分层 cmd → handler → service → repo，接口注入）
  · data/posts/*.md   文章正文唯一真实来源（Frontmatter + Markdown）
  · data/ming.db      SQLite 仅存索引/元数据（文章/评论/设置/音乐配置/用户）
音乐：播放逻辑后端化 —— Go 携 Cookie 代理第三方 API（musicapi.mingqwq.top），
      前端仅消费 /api/music/* 渲染数据（曲目/直链/歌词），Cookie 绝不出服务端；
      <audio> 直连网易 CDN（直链带时效签名，无 Cookie）
参考：照片墙展示层照搬 https://www.yysuni.com/pictures 源码（github.com/YYsuni/2025-blog-public，黑白令牌适配）
```

- 架构与目录规范、清理清单、验证记录：**[docs/REFACTOR.md](docs/REFACTOR.md)**
- API 契约（全部端点 + 错误码约定）：**[docs/API.md](docs/API.md)**（统一 `{code, message, data}` 响应；类型见 `frontend/src/types/index.ts`）

## 目录结构

```text
ming-blog/
├── frontend/      # Next.js 16（App Router，无 Prisma、无业务 API 路由）
├── backend/       # Go 1.27.1（go.mod 声明 go 1.27.1；cmd/server + cmd/migrate）
├── deploy/        # nginx.conf + docker-compose.yml + Dockerfile×2
└── docs/          # REFACTOR.md / API.md
```

## 快速开始（本地开发）

### 1. 启动 Go 后端

```bash
cd backend
cp .env.example .env        # 按需修改（REVALIDATE_SECRET 建议改为随机值）
go run ./cmd/server         # 监听 :8080，数据目录 ./data
```

首次启动自动：创建数据目录与 SQLite 表结构、生成 HMAC 签名密钥（`data/.auth-secret`，0600）、以 Markdown 文件为准对账文章索引。

### 2. 启动 Next 前端

```bash
cd frontend
cp .env.example .env.local  # REVALIDATE_SECRET 与后端保持一致
pnpm install
pnpm dev                    # :3000；DEV_API_PROXY 让浏览器 /api/* 代理到 Go（对齐 Nginx 行为）
```

> ⚠️ 本地开发务必设置 `DEV_API_PROXY=http://127.0.0.1:8080`，否则浏览器发起的 `/api/*` 请求会被 `[[...slug]]` 兜底路由接住而 404（生产环境由 Nginx 承担该转发，无需此变量）。

### 3. 初始化管理员

访问 `http://localhost:3000/admin`（后台端点默认 `admin`，可在后台修改）——用户表为空时会引导创建第一个管理员。

## 环境变量

### Go 后端（backend/.env.example）

| 变量 | 默认 | 说明 |
| --- | --- | --- |
| `PORT` | `8080` | 监听端口 |
| `DATA_DIR` | `./data` | 数据目录：SQLite / posts/ / uploads/ / 签名密钥（启动自动创建） |
| `DB_PATH` | `DATA_DIR/ming.db` | SQLite 文件路径（可选覆盖） |
| `NEXT_INTERNAL_URL` | `http://127.0.0.1:3000` | ISR 刷新 Webhook 回调目标（容器内为 `http://frontend:3000`） |
| `REVALIDATE_SECRET` | 无 | ISR Webhook 密钥，**必须与前端一致**；留空则不触发 ISR |
| `COOKIE_SECURE` | `auto` | 会话 Cookie Secure 模式：auto（跟随 X-Forwarded-Proto）/ on / off |
| `AUTH_SECRET` | 自动生成 | HMAC 签名密钥（≥24 字符）；缺省生成并持久化到 `data/.auth-secret`（0600） |
| `FRONTEND_UPSTREAM` | 未设置 | **统一入口模式**：设置后 Go 监听端口即对外入口，非 `/api` 请求全部反向代理给该地址（如 `http://127.0.0.1:3001`）—— 单容器部署时替代 Nginx（见「生产部署 · 方式一」） |
| `APP_ENV` | `dev` | 运行环境：dev / prod |

### Next 前端（frontend/.env.example）

| 变量 | 默认 | 说明 |
| --- | --- | --- |
| `INTERNAL_API_URL` | `http://127.0.0.1:8080` | [服务端] SSR 直连 Go 的内网地址（容器内为 `http://backend:8080`） |
| `REVALIDATE_SECRET` | 无 | [服务端] ISR Webhook 密钥，与后端一致 |
| `DEV_API_PROXY` | 未设置 | [开发] 设置后浏览器 `/api/*` 由 Next 转发到 Go，对齐生产 Nginx 行为 |

## 生产部署

### 方式一：单容器统一入口（`deploy/start.sh`，无 Docker / 无 Nginx 平台推荐）

只有一个对外端口（如 :3000）的平台（容器托管 / Function Compute 等），由 **Go 承担 Nginx 角色**：

```text
浏览器 ──► :3000 Go 后端（统一入口）
             ├─ /api/*      → Go 自身处理
             └─ 其余请求     → 反向代理 → 127.0.0.1:3001 Next.js（内部服务）
```

目录布局（平台会把包解压到 /app 并执行 `bash start.sh`）：

```text
/app
├── start.sh        # 来自 deploy/start.sh：启动 Next(3001) → 等待就绪 → 前台运行 Go(3000)
├── mingd           # Go 后端静态二进制（linux amd64，CGO_ENABLED=0）
├── frontend/       # Next.js standalone（server.js + .next/static + public）
└── data/           # 种子数据：SQLite + posts/*.md + uploads/（首次启动自动初始化到 $DATA_DIR）
```

环境变量（均有默认值，无需配置）：`DATA_DIR`（平台可写卷，缺省用包内 /app/data）。
`REVALIDATE_SECRET` 由 start.sh 自动生成并持久化在数据目录（Go 与 Next 共享）。

### 方式二：Docker Compose（自建服务器推荐）

```bash
cd deploy
REVALIDATE_SECRET=$(openssl rand -hex 24) docker compose up -d --build
```

三容器：`nginx`(80/443) → `frontend`(:3000, standalone) + `backend`(:8080)，内置健康检查与启动依赖顺序；`backend-data` 卷持久化文章 Markdown、SQLite、上传图片与签名密钥。

上线前检查：

1. 改 `deploy/nginx.conf` 里的 `server_name` 与证书路径（需要 HTTPS 时放开 443 与 certs 挂载）；
2. 用自己的随机值覆盖 `REVALIDATE_SECRET`（默认值仅占位）。

### 方式三：裸机 + systemd

```bash
# 后端：编译服务端 mingd 与迁移工具 ming-migrate
cd backend && make build && ./mingd    # 环境变量见 backend/.env.example
# 前端
cd frontend && pnpm build && pnpm start
# Nginx：deploy/nginx.conf → /etc/nginx/conf.d/ming.conf（/api/* → 8080，其余 → 3000）
```

## 旧数据迁移（Next.js + Prisma 版 → 新架构）

```bash
cd backend
go run ./cmd/migrate -src /path/to/旧项目/db/custom.db -db ./data/ming.db -data ./data
# 或编译后执行：make build && ./ming-migrate -src ... -db ./data/ming.db -data ./data
```

自动完成：

1. 旧文章正文 → `data/posts/<id>.md`（YAML Frontmatter + Markdown），元数据写入新库；
2. 管理员账号原样迁移——**密码哈希算法与参数完全兼容，旧密码免重置**（Node scryptSync ↔ Go x/crypto/scrypt 已用真实旧库交叉验证）；
3. 评论、站点设置全量迁移；
4. 网易云 Cookie / 歌单 ID / 曲目迁入 `music_config` 表（旧流代理地址自动归一化为纯曲目数据）。

## 文章存储与直接编辑

正文唯一真实来源是 `backend/data/posts/<id>.md`（YAML Frontmatter + Markdown），SQLite 只存索引与点赞数：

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
createdAt: 2026-11-08T08:09:06Z
updatedAt: 2026-11-08T08:09:06Z
---

正文 Markdown……
```

- 直接在服务器上改/放 `.md` 文件也可以：Go 重启时会**以文件为准对账索引**（后端已删的文章文件会连带清理索引，新增文件自动入库）；但点赞数只存 SQLite，不写回 Frontmatter。
- 后台编辑器走同一套存储（原子写 tmp+rename），保存后自动触发 ISR 刷新前台。

## 安全要点（与原实现等价或增强）

- **会话**：HttpOnly + SameSite=Lax Cookie（HTTPS 自动加 Secure）；令牌携带密码版本号（pv），改密后所有旧会话立即失效；签名密钥首次启动自动生成（0600），杜绝源码内置默认密钥
- **登录限流**：同 IP + 用户名 10 分钟 8 次失败（只读检查不计数，正确密码不误伤）
- **CSRF**：非安全方法校验 Origin/Referer（无头服务间调用放行）；配合 SameSite=Lax
- **上传防护**：白名单后缀 + 魔数校验（防多态文件）+ UUID 重命名 + 5MB 上限 + 频控
- **路径穿越**：UUID 正则白名单 + resolve 前缀校验双层防护
- **XSS**：Markdown 不渲染内联 HTML；设置项 URL 字段 scheme 白名单清洗
- **越权**：全部管理接口统一鉴权守卫（RequireAdmin 中间件）
- **安全响应头**：Next 层 CSP / nosniff / X-Frame-Options；Go 层 nosniff / frame / referrer；Nginx 层可再收敛

## 音乐功能说明

```text
后台导入歌单（Go 服务端携 Cookie 调 musicapi.mingqwq.top 拉取曲目，规范化后落库）
        │
前台播放器 GET /api/music/config（仅曲目渲染数据 + 登录态标记，无 Cookie）
        │
        ├─ 歌词   → GET /api/music/lyric（Go 代理第三方 /lyric/new，yrc 逐字优先，CSS 擦除动画）
        ├─ 播放   → GET /api/music/song（Go 代理第三方 /song/url/v1，双端点并发抢答 + 8 分钟缓存）
        └─ <audio> 直接使用直链（直链带时效签名、不含 Cookie；失败回退网易外链）
```

- **播放逻辑全后端化**：网易云 Cookie（含 MUSIC_U，可完整播放 VIP 曲目）只存服务端 `music_config` 表，任何 API 响应、前端代码、浏览器存储中都不出现
- 后台支持扫码登录（轮询成功即服务端落库，响应仅含 code/message）与手动粘贴（自动剔除冗余属性）

## 数据备份

运行期全部数据集中在 `backend/data/`（Compose 部署在 `backend-data` 卷内）：

```text
data/
├── ming.db        # SQLite：文章索引 / 评论 / 设置 / 音乐配置 / 用户
├── posts/*.md     # 文章正文（唯一真实来源）
├── uploads/       # 上传图片
└── .auth-secret   # HMAC 签名密钥（丢失则全员下线，重新生成即可）
```

整目录打包备份即可恢复；`.auth-secret` 丢失不影响数据，仅使现有登录会话失效。

## 常见问题（FAQ）

| 现象 | 原因与处理 |
| --- | --- |
| 本地开发页面 404 / 接口无响应 | 未设置 `DEV_API_PROXY=http://127.0.0.1:8080`，浏览器 `/api/*` 被兜底路由接住；设置后重启 `pnpm dev` |
| 后台保存文章后前台未更新 | 检查两端 `REVALIDATE_SECRET` 是否一致、`NEXT_INTERNAL_URL` 是否可达；ISR 失败仅记日志不影响保存，内容不会丢 |
| 旧密码登录失败（迁移后） | 确认迁移工具读到的是原 `db/custom.db`；迁移工具已兼容 Node scrypt 参数，无需重置密码 |
| 改完密码后一直被踢下线 | 正常现象：pv 密码版本号机制使所有旧会话失效，重新登录即可 |
| VIP 音乐无法播放 | Cookie 缺少 MUSIC_U 或已过期，后台重新扫码/粘贴；建议使用专用小号 |
| 上传图片报 413/429 | 超过 5MB 单文件上限或触发每分钟 10 次频控，稍后再试 |

## 技术栈

| 层 | 选型 |
| --- | --- |
| 前端 | Next.js 16（App Router / SSR / ISR）、TypeScript、Tailwind CSS v4、lucide-react（包管理：pnpm） |
| 后端 | Go 1.27.1、Echo v4、GORM、glebarez/sqlite（纯 Go 驱动）、gopkg.in/yaml.v3、golang.org/x/crypto |
| 数据 | SQLite（索引/元数据）+ 本地 Markdown 文件（正文） |
| 部署 | Nginx 同域反代 / Docker Compose |
| 音乐 API | musicapi.mingqwq.top（NeteaseCloudMusicAPI 增强版，浏览器直连） |
