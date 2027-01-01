#!/bin/sh
# 权利人发布标记：部署新版前在 data 卷写入时间戳，后端启动校验产物档案不一致时凭此标记放行一次。
# 用法：在服务器项目目录执行 sh scripts/mark-release.sh，然后 10 分钟内完成容器重启。
set -eu
PROJECT_NAME="${SERVHUB_PROJECT_NAME:-servhub}"
CONTAINER="${SERVHUB_BACKEND_CONTAINER:-${PROJECT_NAME}_backend}"

docker exec "$CONTAINER" sh -c 'mkdir -p /app/data && printf "%s" "$(date +%s000)" > /app/data/license-release-marker && chmod 600 /app/data/license-release-marker'
echo "已写入权利人发布标记，请在 10 分钟内完成容器重启"
