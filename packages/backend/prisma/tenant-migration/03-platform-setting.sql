-- ServHub 平台控制台 · 阶段 4 迁移（PostgreSQL 生产库专用）
--
-- 新增平台级配置表 PlatformSetting：
--   保存运行模式（键 platform.deploy_mode）等与租户无关的平台配置。
--   归属 PLATFORM_MODELS，不参与租户过滤，single / multi 两种模式下都可读写。
--
-- 何时执行：部署本版本前。表不存在时后端会自动回落到环境变量 DEPLOY_MODE，
--   因此漏执行不会导致启动失败，但界面上的「切换运行模式」会不可用。
--
-- 幂等：可重复执行。回滚见文件末尾。

BEGIN;

CREATE TABLE IF NOT EXISTS "PlatformSetting" (
  "id"        TEXT NOT NULL,
  "key"       TEXT NOT NULL,
  "value"     TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "PlatformSetting_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "PlatformSetting_key_key"
  ON "PlatformSetting"("key");

COMMIT;

-- 验证：
-- SELECT "key", "value" FROM "PlatformSetting";
-- 期望：初次部署时为空；在界面切换模式后出现 platform.deploy_mode = multi|single

-- 回滚（会丢失已保存的运行模式，后端回落到 .env 的 DEPLOY_MODE）：
-- DROP TABLE IF EXISTS "PlatformSetting";
