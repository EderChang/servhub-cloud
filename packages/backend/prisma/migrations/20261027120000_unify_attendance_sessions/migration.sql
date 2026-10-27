-- 统一考勤体系：门户打卡（HrmsDailyAttendance）合并进签到会话（HrmsAttendanceSession）
-- 说明：本仓库实际部署以 `prisma db push` 为准（见 package.json），db push 不执行本文件；
-- 该路径下旧表数据由后端启动任务 migrateLegacyDailyAttendance 幂等合并并删表。
-- 本文件用于 `prisma migrate deploy` 路径，两种路径最终状态一致。

-- 1) 重建 HrmsAttendanceSession：userId 允许为空（历史打卡员工可能没有系统账号），
--    新增 employeeId / source / GPS / 打卡照片 / 考勤判定字段
PRAGMA foreign_keys=OFF;

CREATE TABLE "HrmsAttendanceSession_new" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "userId" TEXT,
  "employeeId" TEXT,
  "scheduleId" TEXT,
  "source" TEXT NOT NULL DEFAULT 'system',
  "checkInAt" DATETIME NOT NULL,
  "lastHeartbeatAt" DATETIME NOT NULL,
  "lastActivityAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "checkOutAt" DATETIME,
  "status" TEXT NOT NULL DEFAULT 'online',
  "statusStartedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "excludedSeconds" INTEGER NOT NULL DEFAULT 0,
  "durationSeconds" INTEGER NOT NULL DEFAULT 0,
  "autoCheckedOut" BOOLEAN NOT NULL DEFAULT false,
  "checkoutReason" TEXT,
  "latitude" REAL,
  "longitude" REAL,
  "accuracy" REAL,
  "distance" REAL,
  "inRange" BOOLEAN NOT NULL DEFAULT false,
  "checkInImage" TEXT,
  "checkOutImage" TEXT,
  "attendanceStatus" TEXT NOT NULL DEFAULT 'normal',
  "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" DATETIME NOT NULL,
  CONSTRAINT "HrmsAttendanceSession_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "HrmsAttendanceSession_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "HrmsEmployee" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT "HrmsAttendanceSession_scheduleId_fkey" FOREIGN KEY ("scheduleId") REFERENCES "HrmsSchedule" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);

INSERT INTO "HrmsAttendanceSession_new" (
  "id", "userId", "scheduleId", "checkInAt", "lastHeartbeatAt", "lastActivityAt",
  "checkOutAt", "status", "statusStartedAt", "excludedSeconds", "durationSeconds",
  "autoCheckedOut", "checkoutReason", "createdAt", "updatedAt"
)
SELECT
  "id", "userId", "scheduleId", "checkInAt", "lastHeartbeatAt", "lastActivityAt",
  "checkOutAt", "status", "statusStartedAt", "excludedSeconds", "durationSeconds",
  "autoCheckedOut", "checkoutReason", "createdAt", "updatedAt"
FROM "HrmsAttendanceSession";

DROP TABLE "HrmsAttendanceSession";
ALTER TABLE "HrmsAttendanceSession_new" RENAME TO "HrmsAttendanceSession";

CREATE INDEX "HrmsAttendanceSession_userId_checkInAt_idx" ON "HrmsAttendanceSession"("userId", "checkInAt");
CREATE INDEX "HrmsAttendanceSession_employeeId_checkInAt_idx" ON "HrmsAttendanceSession"("employeeId", "checkInAt");
CREATE INDEX "HrmsAttendanceSession_status_checkOutAt_idx" ON "HrmsAttendanceSession"("status", "checkOutAt");
CREATE INDEX "HrmsAttendanceSession_lastHeartbeatAt_idx" ON "HrmsAttendanceSession"("lastHeartbeatAt");
CREATE INDEX "HrmsAttendanceSession_lastActivityAt_idx" ON "HrmsAttendanceSession"("lastActivityAt");
CREATE INDEX "HrmsAttendanceSession_scheduleId_idx" ON "HrmsAttendanceSession"("scheduleId");

PRAGMA foreign_keys=ON;

-- 2) 历史门户打卡合并（幂等：id 固定为 legacy- 前缀，重复执行不会重复插入）
INSERT OR IGNORE INTO "HrmsAttendanceSession" (
  "id", "userId", "employeeId", "scheduleId", "source",
  "checkInAt", "lastHeartbeatAt", "lastActivityAt", "checkOutAt",
  "status", "statusStartedAt", "excludedSeconds", "durationSeconds",
  "autoCheckedOut", "checkoutReason",
  "latitude", "longitude", "accuracy", "distance", "inRange",
  "checkInImage", "checkOutImage", "attendanceStatus",
  "createdAt", "updatedAt"
)
SELECT
  'legacy-' || d."id",
  e."userId",
  d."employeeId",
  NULL,
  'portal',
  d."checkInAt",
  d."checkInAt",
  d."checkInAt",
  d."checkOutAt",
  CASE WHEN d."checkOutAt" IS NULL THEN 'online' ELSE 'offline' END,
  d."checkInAt",
  0,
  CASE WHEN d."checkOutAt" IS NULL THEN 0
       ELSE MAX(0, CAST((julianday(d."checkOutAt") - julianday(d."checkInAt")) * 86400 AS INTEGER)) END,
  0,
  CASE WHEN d."checkOutAt" IS NULL THEN NULL ELSE 'manual' END,
  d."latitude", d."longitude", d."accuracy", d."distance", d."inRange",
  d."checkInImage", d."checkOutImage",
  COALESCE(d."status", 'normal'),
  CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
FROM "HrmsDailyAttendance" d
LEFT JOIN "HrmsEmployee" e ON e."id" = d."employeeId"
WHERE d."checkInAt" IS NOT NULL;

-- 3) 删除旧门户打卡表
DROP TABLE IF EXISTS "HrmsDailyAttendance";

-- 4) HrmsOperationAudit.userId 允许为空（外包员工门户打卡、系统回填等场景没有操作人）
PRAGMA foreign_keys=OFF;

CREATE TABLE "HrmsOperationAudit_new" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "userId" TEXT,
  "sessionId" TEXT,
  "actionType" TEXT NOT NULL,
  "route" TEXT,
  "target" TEXT,
  "metadata" TEXT,
  "ipAddress" TEXT,
  "userAgent" TEXT,
  "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "HrmsOperationAudit_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "HrmsOperationAudit_sessionId_fkey" FOREIGN KEY ("sessionId") REFERENCES "HrmsAttendanceSession" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);

INSERT INTO "HrmsOperationAudit_new" ("id", "userId", "sessionId", "actionType", "route", "target", "metadata", "ipAddress", "userAgent", "createdAt")
SELECT "id", "userId", "sessionId", "actionType", "route", "target", "metadata", "ipAddress", "userAgent", "createdAt"
FROM "HrmsOperationAudit";

DROP TABLE "HrmsOperationAudit";
ALTER TABLE "HrmsOperationAudit_new" RENAME TO "HrmsOperationAudit";

CREATE INDEX "HrmsOperationAudit_userId_createdAt_idx" ON "HrmsOperationAudit"("userId", "createdAt");
CREATE INDEX "HrmsOperationAudit_sessionId_createdAt_idx" ON "HrmsOperationAudit"("sessionId", "createdAt");
CREATE INDEX "HrmsOperationAudit_actionType_createdAt_idx" ON "HrmsOperationAudit"("actionType", "createdAt");

PRAGMA foreign_keys=ON;
