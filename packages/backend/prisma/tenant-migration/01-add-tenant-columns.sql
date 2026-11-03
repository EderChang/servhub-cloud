-- ServHub 双模式改造 · 阶段 1 迁移脚本（PostgreSQL 生产库专用）
--
-- 执行前必须：
--   1) 全量备份数据库（pg_dump）与 .env.production / license_data 卷；
--   2) 确认 DEPLOY_MODE 仍为 single，本脚本执行期间不切换模式；
--   3) 在停机窗口内执行，避免与容器启动时的 prisma db push 并发 DDL。
--
-- 设计约束：
--   - 只做「加可空列 + 回填 + 建索引」，不设 NOT NULL、不改唯一键、不删列；
--   - 全部语句幂等，可重复执行；回滚只需 DROP COLUMN（本文件末尾给出回滚语句，默认注释）；
--   - single 模式不注入查询过滤，因此本脚本执行后线上行为完全不变；
--   - 本地 SQLite 由 prisma db push 自动处理，无需执行本脚本。
--
-- 阶段 2（本脚本之后、切换 multi 之前）另行处理：
--   复合唯一键改造、单例配置表主键租户化、进程内缓存 key 加租户前缀、
--   BI 行级可见性校验、迁移链从 db push 切到 migrate deploy。

BEGIN;

-- ── 平台级元数据表 ──────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS "Tenant" (
  "id"        TEXT NOT NULL,
  "code"      TEXT NOT NULL,
  "name"      TEXT NOT NULL,
  "status"    TEXT NOT NULL DEFAULT 'active',
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "Tenant_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "Tenant_code_key" ON "Tenant"("code");

CREATE TABLE IF NOT EXISTS "TenantSubscription" (
  "id"         TEXT NOT NULL,
  "tenantId"   TEXT NOT NULL,
  "plan"       TEXT NOT NULL DEFAULT 'trial',
  "seatsLimit" INTEGER NOT NULL DEFAULT 0,
  "modules"    TEXT NOT NULL DEFAULT '[]',
  "status"     TEXT NOT NULL DEFAULT 'active',
  "expiresAt"  TIMESTAMP(3),
  "createdAt"  TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt"  TIMESTAMP(3) NOT NULL,
  CONSTRAINT "TenantSubscription_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "TenantSubscription_tenantId_key" ON "TenantSubscription"("tenantId");

-- 内置租户：single 模式下所有数据的归属
INSERT INTO "Tenant" ("id", "code", "name", "status", "updatedAt")
VALUES ('_default', '_default', '默认实例', 'active', CURRENT_TIMESTAMP)
ON CONFLICT ("id") DO NOTHING;

-- ── 第一批租户化业务表：加可空列 ─────────────────────────────────
ALTER TABLE "User"              ADD COLUMN IF NOT EXISTS "tenantId" TEXT;
ALTER TABLE "Role"              ADD COLUMN IF NOT EXISTS "tenantId" TEXT;
ALTER TABLE "Team"              ADD COLUMN IF NOT EXISTS "tenantId" TEXT;
ALTER TABLE "Setting"           ADD COLUMN IF NOT EXISTS "tenantId" TEXT;
ALTER TABLE "BiSetting"         ADD COLUMN IF NOT EXISTS "tenantId" TEXT;
ALTER TABLE "SystemLicense"     ADD COLUMN IF NOT EXISTS "tenantId" TEXT;
ALTER TABLE "BiShop"            ADD COLUMN IF NOT EXISTS "tenantId" TEXT;
ALTER TABLE "ApiUser"           ADD COLUMN IF NOT EXISTS "tenantId" TEXT;
ALTER TABLE "ServiceProject"    ADD COLUMN IF NOT EXISTS "tenantId" TEXT;
ALTER TABLE "ServiceContract"   ADD COLUMN IF NOT EXISTS "tenantId" TEXT;
ALTER TABLE "HrmsEmployee"      ADD COLUMN IF NOT EXISTS "tenantId" TEXT;
ALTER TABLE "Record"            ADD COLUMN IF NOT EXISTS "tenantId" TEXT;

-- ── 回填历史数据 ─────────────────────────────────────────────────
UPDATE "User"              SET "tenantId" = '_default' WHERE "tenantId" IS NULL;
UPDATE "Role"              SET "tenantId" = '_default' WHERE "tenantId" IS NULL;
UPDATE "Team"              SET "tenantId" = '_default' WHERE "tenantId" IS NULL;
UPDATE "Setting"           SET "tenantId" = '_default' WHERE "tenantId" IS NULL;
UPDATE "BiSetting"         SET "tenantId" = '_default' WHERE "tenantId" IS NULL;
UPDATE "SystemLicense"     SET "tenantId" = '_default' WHERE "tenantId" IS NULL;
UPDATE "BiShop"            SET "tenantId" = '_default' WHERE "tenantId" IS NULL;
UPDATE "ApiUser"           SET "tenantId" = '_default' WHERE "tenantId" IS NULL;
UPDATE "ServiceProject"    SET "tenantId" = '_default' WHERE "tenantId" IS NULL;
UPDATE "ServiceContract"   SET "tenantId" = '_default' WHERE "tenantId" IS NULL;
UPDATE "HrmsEmployee"      SET "tenantId" = '_default' WHERE "tenantId" IS NULL;
UPDATE "Record"            SET "tenantId" = '_default' WHERE "tenantId" IS NULL;

-- ── 索引（multi 模式按租户过滤的性能前提）───────────────────────
CREATE INDEX IF NOT EXISTS "User_tenantId_idx"              ON "User"("tenantId");
CREATE INDEX IF NOT EXISTS "Role_tenantId_idx"              ON "Role"("tenantId");
CREATE INDEX IF NOT EXISTS "Team_tenantId_idx"              ON "Team"("tenantId");
CREATE INDEX IF NOT EXISTS "Setting_tenantId_idx"           ON "Setting"("tenantId");
CREATE INDEX IF NOT EXISTS "BiSetting_tenantId_idx"         ON "BiSetting"("tenantId");
CREATE INDEX IF NOT EXISTS "SystemLicense_tenantId_idx"     ON "SystemLicense"("tenantId");
CREATE INDEX IF NOT EXISTS "BiShop_tenantId_idx"            ON "BiShop"("tenantId");
CREATE INDEX IF NOT EXISTS "ApiUser_tenantId_idx"           ON "ApiUser"("tenantId");
CREATE INDEX IF NOT EXISTS "ServiceProject_tenantId_idx"    ON "ServiceProject"("tenantId");
CREATE INDEX IF NOT EXISTS "ServiceContract_tenantId_idx"   ON "ServiceContract"("tenantId");
CREATE INDEX IF NOT EXISTS "HrmsEmployee_tenantId_idx"      ON "HrmsEmployee"("tenantId");
CREATE INDEX IF NOT EXISTS "Record_tenantId_idx"            ON "Record"("tenantId");

COMMIT;

-- 回滚（仅在确认未切换 multi、且新写入数据可丢弃时执行）：
-- ALTER TABLE "User" DROP COLUMN "tenantId"; ... 其余 11 张表同理；
-- DROP TABLE IF EXISTS "TenantSubscription"; DROP TABLE IF EXISTS "Tenant";
