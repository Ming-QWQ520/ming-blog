#!/bin/bash
# =============================================================================
# Ming·志 单容器统一入口启动脚本
#
# 架构（适配只有一个对外端口的平台，Go 承担 Nginx 角色）：
#   $PORT  Go 后端（前台主进程，默认 3000）—— /api/* 自身处理，其余全部反向代理给 Next
#   内部端口（$PORT+1） Next.js standalone（内部服务，仅本机访问）
#
# 数据目录：优先平台提供的 $DATA_DIR（可写卷）；未提供时使用包内 ./data。
# 首次启动自动从包内种子数据（SQLite + 文章 Markdown + 上传图片）初始化。
# =============================================================================
set -e

cd "$(dirname "$0")"
APP_DIR="$(pwd)"

# ---------- 端口：对外入口遵循平台注入的 $PORT（缺省 3000） ----------
ENTRY_PORT="${PORT:-3000}"
INTERNAL_PORT=$((ENTRY_PORT + 1))

# ---------- 数据目录 ----------
SEED_DATA="$APP_DIR/data"                 # 包内自带（ming.db / posts / uploads）
if [ -n "${DATA_DIR:-}" ] && [ "$DATA_DIR" != "$SEED_DATA" ] && [ -d "$SEED_DATA" ]; then
  # 平台提供了可写数据卷：首次启动把种子数据复制过去
  mkdir -p "$DATA_DIR" 2>/dev/null || DATA_DIR=""
  if [ -n "$DATA_DIR" ] && [ ! -f "$DATA_DIR/ming.db" ]; then
    echo "[start] 初始化数据目录: $DATA_DIR（复制种子数据）"
    cp -r "$SEED_DATA/." "$DATA_DIR/"
  fi
fi
if [ -n "${DATA_DIR:-}" ]; then
  RUNTIME_DATA="$DATA_DIR"
else
  RUNTIME_DATA="$SEED_DATA"
fi
# 包内目录不可写时兜底 /tmp
if ! mkdir -p "$RUNTIME_DATA" 2>/dev/null; then
  RUNTIME_DATA="/tmp/ming-data"
  mkdir -p "$RUNTIME_DATA"
  [ -f "$APP_DIR/data/ming.db" ] && cp -r "$APP_DIR/data/." "$RUNTIME_DATA/" || true
fi
echo "[start] 数据目录: $RUNTIME_DATA"

# ---------- ISR 刷新密钥（Go 与 Next 保持一致；持久化在数据目录） ----------
SECRET_FILE="$RUNTIME_DATA/.revalidate-secret"
if [ ! -s "$SECRET_FILE" ]; then
  (head -c 24 /dev/urandom | base64 | tr -d '\n' > "$SECRET_FILE") 2>/dev/null || echo "change-me-$(date +%s)" > "$SECRET_FILE"
fi
REVALIDATE_SECRET="$(cat "$SECRET_FILE")"
export REVALIDATE_SECRET

# ---------- 启动 Next（内部 :$INTERNAL_PORT） ----------
export NODE_ENV=production
export HOSTNAME=127.0.0.1
export INTERNAL_API_URL="http://127.0.0.1:$ENTRY_PORT"   # Next SSR 直连 Go（同进程入口）
export NEXT_TELEMETRY_DISABLED=1

if [ -f "$APP_DIR/frontend/server.js" ]; then
  (cd "$APP_DIR/frontend" && PORT="$INTERNAL_PORT" node server.js >> "$RUNTIME_DATA/next.log" 2>&1 &)
  echo "[start] Next.js 前端已启动: 127.0.0.1:$INTERNAL_PORT"
else
  echo "[start] ⚠️ 未找到 frontend/server.js，仅启动 Go 后端"
fi

# 等待 Next 就绪（最多 30s；未就绪也不阻塞——Go 代理对未就绪请求返回 502 结构化响应）
for i in $(seq 1 30); do
  if curl -sf -o /dev/null "http://127.0.0.1:$INTERNAL_PORT/" 2>/dev/null; then
    echo "[start] Next.js 就绪 (${i}s)"
    break
  fi
  sleep 1
done

# ---------- 启动 Go 统一入口（前台主进程，对外 :$ENTRY_PORT） ----------
export PORT="$ENTRY_PORT"
export DATA_DIR="$RUNTIME_DATA"
export NEXT_INTERNAL_URL="http://127.0.0.1:$INTERNAL_PORT"
export FRONTEND_UPSTREAM="http://127.0.0.1:$INTERNAL_PORT"
export COOKIE_SECURE="${COOKIE_SECURE:-auto}"
export APP_ENV="${APP_ENV:-prod}"

exec "$APP_DIR/mingd"
