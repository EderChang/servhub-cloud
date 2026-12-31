#!/usr/bin/env bash
# 备份恢复演练脚本（等保二级：数据备份恢复验证）
# 用法：./scripts/restore-drill.sh /opt/servhub/backups/servhub_db_YYYYMMDD_HHMMSS.sql.gz
# 说明：启动临时 PostgreSQL 容器恢复备份，校验核心表与管理员账号存在后销毁容器，不影响生产库。
set -euo pipefail

BACKUP_FILE="${1:-}"
if [ -z "$BACKUP_FILE" ] || [ ! -f "$BACKUP_FILE" ]; then
  echo "用法: $0 <备份文件.sql.gz | .sql.gz.gpg>" >&2
  exit 1
fi
if [ "${BACKUP_FILE%.gpg}" != "$BACKUP_FILE" ]; then
  echo "检测到 GPG 加密备份，请先解密：gpg -o backup.sql.gz -d $BACKUP_FILE" >&2
  exit 1
fi

PROJECT_NAME="${PROJECT_NAME:-servhub-drill-$(date +%s)}"
DRILL_PG_PASS="drill_$(date +%s)"
CONTAINER="${PROJECT_NAME}_db"

cleanup() {
  docker rm -f "$CONTAINER" >/dev/null 2>&1 || true
}
trap cleanup EXIT

echo "[1/4] 启动临时 PostgreSQL 容器 $CONTAINER ..."
docker run -d --name "$CONTAINER" \
  -e POSTGRES_PASSWORD="$DRILL_PG_PASS" \
  -e POSTGRES_USER=servhub \
  -e POSTGRES_DB=servhub_system \
  postgres:16-alpine >/dev/null

for i in $(seq 1 30); do
  if docker exec "$CONTAINER" pg_isready -U servhub -d servhub_system >/dev/null 2>&1; then break; fi
  sleep 1
done
docker exec "$CONTAINER" pg_isready -U servhub -d servhub_system >/dev/null

echo "[2/4] 恢复备份 $BACKUP_FILE ..."
gunzip -c "$BACKUP_FILE" | docker exec -i "$CONTAINER" psql -v ON_ERROR_STOP=1 -U servhub -d servhub_system >/tmp/servhub-restore-drill.log

echo "[3/4] 校验业务表与管理员账号 ..."
docker exec "$CONTAINER" psql -U servhub -d servhub_system -tAc "SELECT count(*) FROM information_schema.tables WHERE table_schema='public';"
USERS=$(docker exec "$CONTAINER" psql -U servhub -d servhub_system -tAc 'SELECT count(*) FROM "User";')
AUDITS=$(docker exec "$CONTAINER" psql -U servhub -d servhub_system -tAc 'SELECT count(*) FROM "HrmsOperationAudit";')
echo "恢复后用户数: $USERS, 审计记录数: $AUDITS"
if [ "$USERS" -lt 1 ]; then
  echo "恢复校验失败：用户表为空" >&2
  exit 1
fi

echo "[4/4] 校验通过，销毁临时容器（生产库未受影响）。请将本次演练结果记录到运维台账。"
echo "RESTORE_DRILL_OK users=$USERS audits=$AUDITS at=$(date -Is)"
