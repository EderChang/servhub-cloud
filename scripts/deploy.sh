#!/bin/sh
# 标准部署流程：合并远端代码 → 写权利人发布标记 → 重建镜像 → 重启容器。
# 跳过标记会导致配置锁把产物变化判为篡改，全站锁定（详见 docs/维护手册.md 第 414 行）。
# 用法：在服务器项目目录执行 sh scripts/deploy.sh [backend|frontend|all]
set -eu
cd "$(git rev-parse --show-toplevel)"

SERVICES="${1:-all}"
if [ "$SERVICES" = "all" ]; then SVC_ARGS=""; else SVC_ARGS="$SERVICES"; fi

# 1) 合并 deploy-incoming（如存在）
if git show-ref --verify --quiet refs/heads/deploy-incoming; then
  git merge --ff-only deploy-incoming
  git branch -D deploy-incoming
fi

# 2) 写权利人发布标记（10 分钟内完成重启）
sh scripts/mark-release.sh

# 3) 构建并重启
if [ -f .env.production ]; then
  docker compose --project-name servhub --env-file .env.production -f docker-compose.yml build $SVC_ARGS
  docker compose --project-name servhub --env-file .env.production -f docker-compose.yml up -d
else
  docker compose --project-name servhub -f docker-compose.yml build $SVC_ARGS
  docker compose --project-name servhub -f docker-compose.yml up -d
fi

echo "部署完成。容器内校验：docker exec servhub_backend node -e \"...\" （见 docs/维护手册.md）"
