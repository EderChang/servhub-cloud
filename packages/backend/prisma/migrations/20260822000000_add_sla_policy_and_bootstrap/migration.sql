-- 2026-08-22: 补建 SlaPolicy 表 + 确保 WorkHoursSetting 默认行存在
-- 这是一个幂等兜底 migration：如果已使用 prisma db push 建过表，IF NOT EXISTS 会跳过

-- -------------------------------------------------------------
-- Table: SlaPolicy（SLA 策略：按工单类型/优先级配置响应和解决时限）
-- -------------------------------------------------------------
CREATE TABLE IF NOT EXISTS "SlaPolicy" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "name" TEXT NOT NULL,
    "ticketType" TEXT,
    "priority" TEXT,
    "teamId" TEXT,
    "responseTargetMins" INTEGER NOT NULL,
    "resolveTargetMins" INTEGER NOT NULL,
    "useWorkHours" BOOLEAN NOT NULL DEFAULT 1,
    "isActive" BOOLEAN NOT NULL DEFAULT 1,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS "SlaPolicy_teamId_idx" ON "SlaPolicy"("teamId");
CREATE INDEX IF NOT EXISTS "SlaPolicy_ticketType_priority_idx" ON "SlaPolicy"("ticketType", "priority");

-- -------------------------------------------------------------
-- Table: WorkHoursSetting（工作时间设置：SLA 工作时间计时依据）
-- -------------------------------------------------------------
CREATE TABLE IF NOT EXISTS "WorkHoursSetting" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "workdays" TEXT NOT NULL DEFAULT '[1,2,3,4,5]',
    "dailyStartTime" TEXT NOT NULL DEFAULT '09:00',
    "dailyEndTime" TEXT NOT NULL DEFAULT '18:00',
    "breakMinutes" INTEGER NOT NULL DEFAULT 0,
    "holidays" TEXT NOT NULL DEFAULT '[]',
    "extraWorkdays" TEXT NOT NULL DEFAULT '[]',
    "timezone" TEXT NOT NULL DEFAULT 'Asia/Shanghai',
    "updatedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- -------------------------------------------------------------
-- 默认行 WorkHoursSetting id='default'
-- 注意：Prisma 模型里的 @default("default") 只在 create 时生效，DB 层必须手动插入
-- -------------------------------------------------------------
INSERT OR IGNORE INTO "WorkHoursSetting"("id", "workdays", "dailyStartTime", "dailyEndTime", "breakMinutes", "holidays", "extraWorkdays", "timezone", "updatedAt")
VALUES ('default', '[1,2,3,4,5]', '09:00', '18:00', 0, '[]', '[]', 'Asia/Shanghai', CURRENT_TIMESTAMP);
