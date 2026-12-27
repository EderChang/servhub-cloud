#!/usr/bin/env bash
# ServHub 自动备份脚本（等保二级：数据备份与恢复 / 审计记录定期备份）
# 用法：BACKUP_DIR=/opt/servhub/backups ./scripts/backup.sh
# 建议 crontab：0 2 * * * BACKUP_DIR=/opt/servhub/backups /opt/servhub/scripts/backup.sh >> /var/log/servhub-backup.log 2>&1
# 异地备份：将产物同步到只读对象存储/异地主机（如 rclone / rsync / scp）
set -euo pipefail

PROJECT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$PROJECT_DIR"

ENV_FILE="${ENV_FILE:-.env.production}"
PROJECT_NAME="${PROJECT_NAME:-servhub}"
BACKUP_DIR="${BACKUP_DIR:-$PROJECT_DIR/backups}"
RETENTION_DAYS="${BACKUP_RETENTION_DAYS:-180}" # 至少保留 6 个月，覆盖日志留存要求
STAMP="$(date +%Y%m%d_%H%M%S)"
mkdir -p "$BACKUP_DIR"

# 读取数据库账号/库名（避免硬编码）
if [ -f "$ENV_FILE" ]; then
  # shellcheck disable=SC1090
  set -a; source "$ENV_FILE"; set +a
fi
DB_USER="${POSTGRES_USER:-servhub}"
DB_NAME="${POSTGRES_DB:-servhub_system}"

compose() {
  docker compose --project-name "$PROJECT_NAME" --env-file "$ENV_FILE" "$@"
}

echo "[$(date -Is)] 开始备份 -> $BACKUP_DIR"

DB_FILE="$BACKUP_DIR/servhub_db_${STAMP}.sql.gz"
compose exec -T db pg_dump -U "$DB_USER" "$DB_NAME" | gzip -9 > "$DB_FILE"

UPLOAD_FILE="$BACKUP_DIR/servhub_uploads_${STAMP}.tar.gz"
docker run --rm -v "${PROJECT_NAME}_uploads:/data:ro" -v "$BACKUP_DIR":/backup alpine \
  tar czf "/backup/$(basename "$UPLOAD_FILE")" -C /data .

LICENSE_FILE="$BACKUP_DIR/servhub_license_${STAMP}.tar.gz"
if docker volume inspect "${PROJECT_NAME}_license_data" >/dev/null 2>&1; then
  docker run --rm -v "${PROJECT_NAME}_license_data:/data:ro" -v "$BACKUP_DIR":/backup alpine \
    tar czf "/backup/$(basename "$LICENSE_FILE")" -C /data .
fi

CONFIG_FILE="$BACKUP_DIR/servhub_config_${STAMP}.tar.gz"
tar czf "$CONFIG_FILE" "$ENV_FILE" 2>/dev/null || true

# 可选：GPG 加密（设置 BACKUP_GPG_RECIPIENT 后对备份文件加密并删除明文）
if [ -n "${BACKUP_GPG_RECIPIENT:-}" ] && command -v gpg >/dev/null 2>&1; then
  for f in "$DB_FILE" "$UPLOAD_FILE" "$CONFIG_FILE"; do
    [ -f "$f" ] && gpg --yes --batch --trust-model always -r "$BACKUP_GPG_RECIPIENT" -o "${f}.gpg" "$f" && rm -f "$f"
  done
fi

# 计算校验和，便于恢复前验证完整性
( cd "$BACKUP_DIR" && ls -1 servhub_*_${STAMP}* | xargs shasum -a 256 > "checksums_${STAMP}.txt" )

# 清理超期本地备份（保留至少 180 天）
find "$BACKUP_DIR" -maxdepth 1 -type f \( -name 'servhub_db_*' -o -name 'servhub_uploads_*' -o -name 'servhub_license_*' -o -name 'servhub_config_*' -o -name 'checksums_*' \) \
  -mtime "+${RETENTION_DAYS}" -delete 2>/dev/null || true

echo "[$(date -Is)] 备份完成：$DB_FILE / $UPLOAD_FILE / $CONFIG_FILE"
echo "提示：请将备份目录同步至异地/只读存储，并定期执行恢复演练（详见 docs/维护手册.md）"
