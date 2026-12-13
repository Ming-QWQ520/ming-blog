# Ming·志 — 黑白极简个人博客（Next.js + Go 前后端分离）

纯黑白视觉的单页个人博客：**Next.js 16（前端 / SSR）+ Go 1.27（后端 API + 音乐代理）+ SQLite + 本地 Markdown 文章存储**。

> 文章 / 归档 / 照片墙（时间轴 · 瀑布流 · 摄影墙 · 散落 四视图）/ 关于 / 评论（GitHub OAuth）/ 站内搜索 / 后台管理 / 网易云音乐播放器（服务端代理 + VIP 播放 + 逐字歌词）一站式内置。
> 站点名、副标题、导航、公告、大图、页脚、照片介绍……全部展示内容由后台设置驱动，无需改代码。

本项目样式与交互参考了 [YYsuni/2025-blog-public](https://github.com/YYsuni/2025-blog-public)（照片墙四视图、文章阅读页排版、时间线等），在纯黑白设计语言下重新实现。

## 功能特性

- **前台**
  - 首页大屏轮播 + 下滑视差动画（图片放大缓推、文案上浮淡出，`prefers-reduced-motion` 自动禁用）
  - 导航栏居中布局：首页 / 归档 / 照片墙 / 关于 恒定居中，滚动后形变为灵动岛
  - 文章正文（Markdown 渲染 + 目录 + 代码高亮）、按年份归档、全站搜索、RSS、点赞、随机跳转
  - 照片墙四视图（借鉴 yysuni.com/pictures）：时间轴（按月分组 + 照片介绍配文）/ 瀑布流 / 摄影墙（行式排布）/ 散落（螺旋散布 + 自由拖拽）；灯箱支持键盘翻页与缩略图条
  - 左下角音乐悬浮球（与右下角回到顶部按键平行），封面随播放旋转，展开即歌词面板
  - 社交链接内联品牌 SVG 图标（无外链请求，必定渲染）；关于页技术栈内置 51 个编程语言图标（simple-icons 官方矢量，按名称自动匹配）
- **后台**（隐藏端点，默认 `/admin`，可改）
  - 仪表盘 / 文章增删改查与 `.md` 导入 / 草稿 / 评论管理 / 站点设置分组面板 / 图片上传 / 账号凭证修改 / 后台端点修改
- **评论**：GitHub OAuth 一键评论，或游客（昵称 + 邮箱）；三层防冒名 + 频控
- **音乐播放器（服务端架构）**
  - **全部音乐逻辑在 Go 后端**：歌单导入、直链解析、歌词、搜索、扫码登录均由后端代理第三方音乐 API
  - **网易云 Cookie 只存服务器**（SQLite），任何接口都只回布尔标记，绝不把 Cookie 下发到浏览器
  - 播放走 `GET /api/music/stream/:id`（服务端携 Cookie 解析直链后 302 到网易 CDN，含 MUSIC_U 可完整播放 VIP 曲目）
  - 逐字歌词（yrc）优先，无逐字自动回退逐行（lrc）；扫码登录 803 时服务端直接落库

## 架构总览

```text
                    ┌─────────────── Nginx / Go 统一入口 ───────────────┐
浏览器 ────────────►│  /api/*  ──────────────►  Go 1.27 后端（:8080）   │
                    │  其余    ──────────────►  Next.js 16（:3000）     │
                    └──────────────────────────────────────────────────┘
   SSR 内网直连：Next ── INTERNAL_API_URL ──► Go
   ISR 回调：    Go  ── /webhooks/revalidate ──► Next（文章变更自动刷新）

Go（Echo + GORM + SQLite，经典分层 cmd → handler → service → repo，接口注入）
  · data/posts/*.md   文章正文唯一真实来源（Frontmatter + Markdown）
  · data/ming.db      SQLite 仅存索引/元数据（文章/评论/设置/音乐配置/用户）
  · 启动：八阶段计时启动；首启自动建号并醒目打印日志；设置种子幂等

音乐（铁律：Cookie 永不出服务端）
  浏览器 ── /api/music/* ──► Go ──（携 Cookie）──► 第三方音乐 API ──► 网易云
   · <audio src="/api/music/stream/:id">：Go 解析直链（双端点并发 + 8 分钟缓存）后 302 到 CDN
   · CSP connect-src 仅 'self'：浏览器被硬性禁止直连任何第三方音乐 API
```

## 快速开始

### 本地开发

```bash
# 1. 后端（Go 1.27+）
cd backend
cp .env.example .env          # 按需修改
go run ./cmd/server           # 首次启动自动建号并打印

# 2. 前端（Node 20+ / Next.js 16）
cd frontend
npm install
DEV_API_PROXY=http://127.0.0.1:8080 npm run dev
```

### 生产部署

```bash
# 后端
cd backend && CGO_ENABLED=0 go build -trimpath -o mingd ./cmd/server

# 前端（standalone）
cd frontend && npm run build
cp -r .next/static .next/standalone/.next/static
cp -r public .next/standalone/public

# 单容器统一入口（Go 反代 Next，端口随 $PORT）
FRONTEND_UPSTREAM=http://127.0.0.1:3001 PORT=8080 ./mingd
```

也可以直接使用 `deploy/` 下的 Dockerfile 与 docker-compose / start.sh。

## 首次启动

- 用户表为空时自动创建管理员（默认 `ming` / `123456`）并在日志中醒目打印：

```
========================================
首次启动：默认管理员已自动创建
  后台入口：/<后台端点>（默认 /admin）
  用户名：  ming
  密码：    123456
  请登录后台后在「账号」分组立即修改密码！
========================================
```

- 环境变量 `ADMIN_USERNAME` / `ADMIN_PASSWORD` 可覆盖默认凭证。

### 忘记密码自救（FIRST_LOGIN）

把环境变量 `FIRST_LOGIN` 设为 `0` 再启动：本次启动视为「第一次登录」——管理员账号被清空，访问后台端点即可重新创建；处理成功后自动写入标记文件（等效回写为 1），之后即使变量仍为 0 也不会再次清空。

## 音乐配置（后台「音乐播放」分组）

1. **扫码登录网易云**（推荐专用小号）：二维码由后端代理生成；登录成功（code 803）时 **Cookie 由服务端直接落库，浏览器全程接触不到 Cookie 内容**。
2. 或直接粘贴网易 Cookie（含 `MUSIC_U=…`）——同样只存服务器，仅显示「已保存」布尔标记。
3. **导入歌单**：填歌单 ID / 分享链接，或登录后从「我的歌单」一键导入（取前 60 首）。
4. 前台左下角悬浮球即可播放；含 `MUSIC_U` 的 Cookie 可完整播放 VIP 曲目；版权失效曲目自动切下一首。

第三方音乐 API 基址可用环境变量 `MUSIC_API_BASE` 覆盖（默认 `https://musicapi.mingqwq.top`）。

## 环境变量一览

| 变量 | 说明 | 默认 |
| --- | --- | --- |
| `PORT` | 后端监听端口 | `8080` |
| `DATA_DIR` | 数据目录（SQLite / posts / uploads / 密钥） | `./data` |
| `NEXT_INTERNAL_URL` | Next 内网地址（ISR 回调） | `http://127.0.0.1:3000` |
| `FRONTEND_UPSTREAM` | 统一入口模式：非 /api 请求反代给 Next | 空（常规模式） |
| `REVALIDATE_SECRET` | ISR Webhook 密钥（两端一致） | 空 |
| `AUTH_SECRET` | HMAC 签名密钥（≥24 字符；缺省自动生成持久化） | 自动生成 |
| `COOKIE_SECURE` | 会话 Cookie Secure：auto / on / off | `auto` |
| `ADMIN_USERNAME` | 首启建号用户名 | `ming` |
| `ADMIN_PASSWORD` | 首启建号密码 | `123456` |
| `FIRST_LOGIN` | `0` = 本次启动视为第一次登录（清空管理员，用于忘记密码自救） | `1` |
| `MUSIC_API_BASE` | 第三方音乐 API 基址（服务端代理专用） | `https://musicapi.mingqwq.top` |
| `APP_ENV` | dev / prod | `dev` |

前端另有 `INTERNAL_API_URL`（SSR 直连 Go）、`REVALIDATE_SECRET`（同上）与 `DEV_API_PROXY`（开发反代）。

## 项目结构

```text
ming-blog/
├── backend/                  Go 后端
│   ├── cmd/server/           入口：八阶段计时启动 + 优雅停机
│   └── internal/
│       ├── config/           环境变量加载与目录布局
│       ├── crypto/           scrypt 密码散列 / HMAC 签名对象 / 密钥管理
│       ├── handler/          HTTP 处理层（music_handler 为音乐代理端点）
│       ├── middleware/       鉴权 / CSRF / 日志 / 限流 / 前端反代
│       ├── model/            GORM 模型
│       ├── repo/             数据访问层（接口注入）
│       ├── resp/             统一响应 { code, message, data }
│       ├── router/           路由注册
│       └── service/          业务层（bootstrap 首启引导 / music 音乐代理）
├── frontend/                 Next.js 16 前端（App Router / standalone）
│   └── src/
│       ├── app/              [[...slug]] 真实路径路由 + globals.css
│       ├── components/blog/  前台与后台组件（photo-view 四视图照片墙等）
│       └── lib/              music-api（后端代理封装）/ brand-icons / lang-icons
├── deploy/                   Dockerfile / docker-compose / nginx.conf / start.sh
└── docs/                     API.md / REFACTOR.md
```

## 安全设计

- 网易云 Cookie 只存服务端 SQLite；公开接口仅回 `hasCookie` / `hasMusicU` 布尔标记
- CSP `connect-src 'self'`：浏览器被硬性禁止直连第三方音乐 API（也防止任何脚本把 Cookie 带出去）
- 会话令牌：HMAC-SHA256 签名 + 密码版本号（改密后旧会话全部失效）；HttpOnly + SameSite=Lax
- 密码：scrypt（与 Node scryptSync 参数一致，兼容迁移旧库）；登录失败限流
- CSRF：非安全方法校验 Origin/Referer；上传白名单后缀 + 魔数校验；Markdown 剥离内联 HTML 防存储型 XSS
- 隐藏后台端点 + 枚举限流预言机

## 开源协议

[MIT](./LICENSE) © 2026 Ming-QWQ520
