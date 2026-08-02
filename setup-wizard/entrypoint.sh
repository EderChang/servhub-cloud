#!/bin/sh
set -eu
# 检查 /var/run/docker.sock 是否存在（必须）
if [ ! -S /var/run/docker.sock ]; then
  echo "[wizard-entrypoint] FATAL: 未挂载 /var/run/docker.sock。请按 compose 里的方式挂载宿主机 docker socket。"
  exit 1
fi
# 确保项目根目录存在
if [ ! -d "${PROJECT_ROOT:-/app/project}" ]; then
  echo "[wizard-entrypoint] WARNING: PROJECT_ROOT ($PROJECT_ROOT) 不存在。"
  mkdir -p "$PROJECT_ROOT"
fi
# 1) 启动 nginx（守护进程）
nginx
# 2) 启动 setup-backend（前台）
echo "[wizard-entrypoint] 启动 setup-backend (port $WIZARD_BACKEND_PORT) -> project root $PROJECT_ROOT"
exec node /app/setup-backend.js
