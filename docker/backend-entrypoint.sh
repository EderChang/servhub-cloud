#!/bin/sh
set -eu

schema_path="/app/packages/backend/prisma/schema.prisma"
state_path="/app/data/prisma-schema.sha256"
sync_mode="${PRISMA_SCHEMA_SYNC:-auto}"

if [ "$sync_mode" != "off" ]; then
  schema_hash="$(sha256sum "$schema_path" | awk '{print $1}')"
  previous_hash=""
  if [ -f "$state_path" ]; then
    previous_hash="$(tr -d '\r\n' < "$state_path")"
  fi

  if [ "$sync_mode" = "always" ] || [ "$schema_hash" != "$previous_hash" ]; then
    echo "Prisma schema 已变化，开始同步数据库结构..."
    npx --no-install prisma db push --schema="$schema_path"
    state_tmp="${state_path}.tmp"
    printf '%s\n' "$schema_hash" > "$state_tmp"
    mv "$state_tmp" "$state_path"
  else
    echo "Prisma schema 未变化，跳过数据库结构同步。"
  fi
fi

exec "$@"
