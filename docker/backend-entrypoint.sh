#!/bin/sh
set -eu

schema_path="/app/packages/backend/prisma/schema.prisma"
state_path="/app/data/prisma-schema.sha256"
# 默认值 always：每次启动都做一次 prisma db push（幂等，表结构一致时秒级返回）。
# 这彻底解决了"hash 缓存没变化但核心表实际缺失 → 跳过 push → 功能缺表崩溃"的问题。
# 如需关闭可在 compose 环境变量里设 PRISMA_SCHEMA_SYNC=off 。
sync_mode="${PRISMA_SCHEMA_SYNC:-always}"

if [ "$sync_mode" != "off" ]; then
  schema_hash="$(sha256sum "$schema_path" | awk '{print $1}')"
  mkdir -p "$(dirname "$state_path")"
  previous_hash=""
  if [ -f "$state_path" ]; then
    previous_hash="$(tr -d '\r\n' < "$state_path")"
  fi

  if [ "$sync_mode" = "always" ] || [ "$schema_hash" != "$previous_hash" ]; then
    echo "[prisma-sync] mode=${sync_mode}; running prisma db push..."
    if npx --no-install prisma db push --schema="$schema_path"; then
      state_tmp="${state_path}.tmp"
      printf '%s\n' "$schema_hash" > "$state_tmp"
      mv "$state_tmp" "$state_path"
      echo "[prisma-sync] done."
    else
      echo "[prisma-sync][WARN] prisma db push failed; startup continues but features depending on missing tables will fail." >&2
    fi
  else
    echo "[prisma-sync] schema hash unchanged and sync_mode != always; skip."
  fi
fi

exec "$@"
