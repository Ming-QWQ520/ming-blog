# Ming·志 — 黑白极简个人博客（Next.js + Go 前后端分离）

[![License: MIT](https://img.shields.io/badge/License-MIT-0a0a0a.svg)](./LICENSE)

纯黑白视觉的单页个人博客：**Next.js 16（纯前端 / SSR / ISR）+ Go 1.27.1（后端 API）+ SQLite + 本地 Markdown 文章存储**。

> 文章 / 归档 / 照片墙 / 关于 / 评论（GitHub OAuth）/ 站内搜索 / 后台管理 / 网易云音乐播放器（扫码登录 + VIP 播放 + 逐字歌词）一站式内置。
> 站点名、副标题、公告、大图、页脚……所有展示内容均由后台设置驱动，无需改代码。

## 功能特性

### 前台

- **首页**：大屏轮播（自动滚动 / 打字机副标题 / 实时角标）+ **下滑视差动画**（图片层下沉变焦、文案层上浮淡出，`prefers-reduced-motion` 自动禁用）、公告跑马灯、每日一言、数据统计条、文章卡片网格 / 编号列表双风格、友链
- **导航栏**：站名居左、**「首页 / 归档 / 照片墙 / 关于」几何居中**、音乐灵动岛胶囊 + 搜索 + 主题切换居右；滚动后形变为居中胶囊灵动岛（大屏通栏玻璃 ⇄ 岛态）
- **文章页**：Markdown 渲染（防 XSS）+ 代码块复制 + 目录 + 阅读进度条 + 点赞 + 评论（GitHub OAuth 或游客），右侧栏封面卡 / 摘要 / 目录吸顶（借鉴 yysuni 阅读页排版）
- **照片墙**：黄金角螺旋散布的拍立得照片，自由拖拽摆放（本地记忆）、点击放大；**每张照片可填介绍**，前台手写在相框下沿，大图查看同步展示
- **关于页**：头像 / 引言 / Markdown 自我介绍 / 时区时钟 / **技术栈（50+ 官方语言图标按名称自动匹配，彩色显示）** / 自定义区块 / 经历时间线
- **社交链接**：图标支持内置品牌官方 Logo（按名称 / 链接域名**自动匹配**，如 GitHub / Bilibili / RSS / 微信 / 知乎）、上传图片或外链，可选只图标 / 只文字 / 都显示
- **音乐播放器**：网易云歌单播放、**逐字歌词（yrc 逐字擦除；无逐字歌词时整行高亮逐行显示）**、扫码登录拿 Cookie 可播 VIP 曲目；导航灵动岛胶囊展示**歌曲封面**（播放中旋转），左下角独立悬浮球与「回到顶部」按键**同尺寸平行**，点击展开歌词 / 歌单面板 —— 全部浏览器直连第三方 API，服务端零带宽消耗
- 其他：全站搜索（Ctrl/Cmd+K）、RSS 订阅、随机跳转一篇、自定义右键菜单、404 页自定义

### 后台（重构后的控制台）

- **外壳**：品牌侧边栏（方形徽标 + 分组导航 + 用户卡 + 发布统计）+ 内容区粘性页头（当前页标题与快捷动作）+ 登录页硬阴影卡片
- **仪表盘**：统计磁贴（图标 + 数值）+ 快捷入口 + 最近文章 / 最近评论双栏
- **内容管理**：文章增删改查与 `.md` 文件导入、草稿、Markdown 编辑器（左右分屏实时预览 + Ctrl/Cmd+S 保存）、评论管理（搜索 / 删除）
- **站点设置**（13 个分组页面，侧边栏直达）：基础信息、首页大图（拖拽排序 / 多选上传）、首页布局、文章与评论（GitHub OAuth 配置）、关于页、404 页面、交互功能、趣味互动（每日一言 / 标签页离开标题）、音乐播放（歌单导入 / 扫码登录 / 我的歌单一键导入）、**照片墙（照片夹管理 + 照片介绍编辑，失焦自动保存）**、社交链接（预设芯片 + 图标上传 + 拖拽排序）、友链与页脚、账号安全（凭证修改 + 后台端点修改）
- 首次部署自动引导创建管理员（建议 `ming` / `123456`，创建后可在「账号安全」中修改）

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
音乐：前端直连第三方 API（musicapi.mingqwq.top），Go 只存网易云 Cookie / 歌单配置，不做流代理
```

- 架构与目录规范、清理清单、验证记录：**[docs/REFACTOR.md](docs/REFACTOR.md)**
- API 契约（全部端点 + 错误码约定）：**[docs/API.md](docs/API.md)**（统一 `{code, message, data}` 响应；类型见 `frontend/src/types/index.ts`）

## 目录结构

```text
ming-blog/
├── frontend/      # Next.js 16（App Router，无 Prisma、无业务 API 路由）
│   └── public/icons/    # 品牌 SVG（社交图标）+ icons/lang/（50+ 编程语言官方图标）
├── backend/       # Go 1.27.1（go.mod 声明 go 1.27.1；cmd/server + cmd/migrate）
├── deploy/        # nginx.conf + docker-compose.yml + Dockerfile×2 + start.sh
├── docs/          # REFACTOR.md / API.md
└── LICENSE        # MIT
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
pnpm install               # 或 npm install
pnpm dev                   # :3000；DEV_API_PROXY 让浏览器 /api/* 代理到 Go（对齐 Nginx 行为）
```

> ⚠️ 本地开发务必设置 `DEV_API_PROXY=http://127.0.0.1:8080`（浏览器请求代理）与 `INTERNAL_API_URL=http://127.0.0.1:8080`（SSR 服务端请求），否则浏览器 `/api/*` 会被 `[[...slug]]` 兜底路由接住而 404、后台端点等 SSR 视图解析失败（生产环境前者由 Nginx 承担、后者由部署环境注入）。
> 用 IP（如 `http://127.0.0.1:3000`）访问开发服务器无需额外配置，`allowedDevOrigins` 已放行 `localhost` / `127.0.0.1`（否则 Next 16 会拦截 HMR 等开发资源导致水合失败）。

### 3. 初始化管理员

访问 `http://localhost:3000/admin`（后台端点默认 `admin`，可在后台修改）——用户表为空时会引导创建第一个管理员（建议 `ming` / `123456`，随后在「账号安全」中修改）。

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

## 图标资源说明

- **社交品牌图标**（`public/icons/*.svg`）：各平台官方 Logo，经 CSS mask 以 `currentColor` 着色，深浅模式自动反色；社交条目未显式选择图标时按**名称 / 链接域名自动匹配**（GitHub、Bilibili、RSS、邮箱、微信、QQ、知乎、微博、网易云……）。
- **编程语言图标**（`public/icons/lang/*.svg`）：50+ 语言 / 框架官方彩色图标（devicon 原版 + simple-icons 补充），技术栈条目**按名称自动匹配**（JavaScript、TypeScript、Python、Go、Rust、C/C++/C#、Java、Kotlin、Swift、Vue、React、Next.js、Node.js、Tailwind CSS、Docker、Git、Linux、Nginx、MySQL、PostgreSQL、SQLite、MongoDB、Redis……），也支持上传自定义图标覆盖。

## 安全要点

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
后台导入歌单（浏览器直连 musicapi.mingqwq.top 拉取，Go 落库 music_config）
        │
前台播放器 GET /api/music/config（Cookie + 曲目）
        │
        ├─ 歌词   → 第三方 /lyric/new（yrc 逐字擦除；无 yrc 时整行高亮、逐行显示）
        ├─ 播放   → 第三方 /song/url/v1 直链（双端点并发抢答 + 8 分钟缓存）
        └─ <audio> 直接使用第三方直链（失败回退网易外链）
```

- Cookie（含 MUSIC_U）可完整播放 VIP 曲目；后台支持扫码登录（前端直连第三方，成功后交 Go 规范化落库）与手动粘贴
- 导航灵动岛胶囊展示**歌曲封面**（无封面回退碟片符号，播放中旋转）；左下角独立悬浮球与「回到顶部」按键同尺寸平行，点击展开歌词 / 歌单双标签页面板
- ⚠️ 因「无自建代理」约束，Cookie 会提供给浏览器；请使用**专用小号**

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
| 本地开发页面 404 / 接口无响应 | 未设置 `DEV_API_PROXY=http://127.0.0.1:8080`，浏览器 `/api/*` 被兜底路由接住；设置后重启 `pnpm dev`（SSR 视图解析另需 `INTERNAL_API_URL`） |
| 开发模式页面可看但点击无反应 | Next 16 把 IP 直连视为跨域并拦截 HMR 等开发资源导致水合失败；本项目已配置 `allowedDevOrigins`，若用其他域名访问请自行追加 |
| 后台保存文章后前台未更新 | 检查两端 `REVALIDATE_SECRET` 是否一致、`NEXT_INTERNAL_URL` 是否可达；ISR 失败仅记日志不影响保存，内容不会丢 |
| 旧密码登录失败（迁移后） | 确认迁移工具读到的是原 `db/custom.db`；迁移工具已兼容 Node scrypt 参数，无需重置密码 |
| 改完密码后一直被踢下线 | 正常现象：pv 密码版本号机制使所有旧会话失效，重新登录即可 |
| VIP 音乐无法播放 | Cookie 缺少 MUSIC_U 或已过期，后台重新扫码/粘贴；建议使用专用小号 |
| 上传图片报 413/429 | 超过 5MB 单文件上限或触发每分钟 10 次频控，稍后再试 |

## 技术栈

| 层 | 选型 |
| --- | --- |
| 前端 | Next.js 16（App Router / SSR / ISR）、TypeScript、Tailwind CSS v4、react-markdown、lucide-react（包管理：pnpm） |
| 后端 | Go 1.27.1、Echo v4、GORM、glebarez/sqlite（纯 Go 驱动）、gopkg.in/yaml.v3、golang.org/x/crypto |
| 数据 | SQLite（索引/元数据）+ 本地 Markdown 文件（正文） |
| 部署 | Nginx 同域反代 / Docker Compose / 单容器统一入口 |
| 音乐 API | musicapi.mingqwq.top（NeteaseCloudMusicAPI 增强版，浏览器直连） |
| 图标资源 | devicon / simple-icons（编程语言与品牌官方 SVG） |

## 开源协议

本项目基于 [MIT License](./LICENSE) 开源，可自由使用、修改与分发，商用请注明出处并保留协议声明。
