#!/usr/bin/env bash
set -euo pipefail

APP_DIR="$(cd "$(dirname "$0")/.." && pwd)"
cd "$APP_DIR"

if ! command -v docker >/dev/null 2>&1; then
  echo "[ERROR] 未检测到 docker，请先在服务器安装 Docker 与 Docker Compose 插件。"
  exit 1
fi

if ! docker compose version >/dev/null 2>&1; then
  echo "[ERROR] 未检测到 docker compose v2，请先安装 docker-compose-plugin。"
  exit 1
fi

# 保留已有 data 目录与 .env；确保容器内非 root 用户 (1001:1001) 可写持久化数据
mkdir -p "$APP_DIR/data"
chown -R 1001:1001 "$APP_DIR/data"

if [ ! -f "$APP_DIR/.env" ]; then
  cp "$APP_DIR/.env.example" "$APP_DIR/.env"
  RANDOM_SECRET="$(openssl rand -hex 32 2>/dev/null || head -c 32 /dev/urandom | od -An -tx1 | tr -d ' \n')"
  sed -i "s|^# PROXY_SECRET=|PROXY_SECRET=${RANDOM_SECRET}|" "$APP_DIR/.env"
  echo "[WARN] 首次部署已从 .env.example 生成 .env，请尽快修改其中的 PASSWORD 为高强度密码！"
fi

HOST_PORT="$(grep -E '^HOST_PORT=' "$APP_DIR/.env" | tail -n 1 | cut -d'=' -f2 | tr -d '\r' || true)"
HOST_PORT="${HOST_PORT:-8080}"

echo "[INFO] 开始构建并启动 LibreTV v4.0 四容器（api / danmu-api / web / nginx），对外端口：${HOST_PORT}"
docker compose up -d --build --remove-orphans

echo "[INFO] 等待健康检查 http://127.0.0.1:${HOST_PORT}/api/health ..."
for i in $(seq 1 30); do
  if curl -fsS "http://127.0.0.1:${HOST_PORT}/api/health" >/dev/null 2>&1; then
    echo ""
    echo "[OK] LibreTV API 健康检查通过："
    curl -fsS "http://127.0.0.1:${HOST_PORT}/api/health"
    echo ""
    docker compose ps
    exit 0
  fi
  sleep 2
done

echo "[ERROR] 健康检查超时，请查看容器日志："
docker compose logs --tail=60
exit 1
