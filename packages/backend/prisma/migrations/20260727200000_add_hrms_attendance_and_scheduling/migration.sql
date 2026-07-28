-- HRMS shift templates
CREATE TABLE "HrmsShiftTemplate" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "name" TEXT NOT NULL,
    "startTime" TEXT NOT NULL,
    "endTime" TEXT NOT NULL,
    "breakMinutes" INTEGER NOT NULL DEFAULT 0,
    "color" TEXT NOT NULL DEFAULT '#1677ff',
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL
);

-- Employee schedules
CREATE TABLE "HrmsSchedule" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "userId" TEXT NOT NULL,
    "shiftTemplateId" TEXT,
    "workDate" DATETIME NOT NULL,
    "startAt" DATETIME NOT NULL,
    "endAt" DATETIME NOT NULL,
    "scheduledMinutes" INTEGER NOT NULL,
    "expectedMinutes" INTEGER NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'scheduled',
    "note" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "HrmsSchedule_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "HrmsSchedule_shiftTemplateId_fkey" FOREIGN KEY ("shiftTemplateId") REFERENCES "HrmsShiftTemplate" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);

-- Attendance sessions
CREATE TABLE "HrmsAttendanceSession" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "userId" TEXT NOT NULL,
    "scheduleId" TEXT,
    "checkInAt" DATETIME NOT NULL,
    "lastHeartbeatAt" DATETIME NOT NULL,
    "checkOutAt" DATETIME,
    "status" TEXT NOT NULL DEFAULT 'online',
    "durationSeconds" INTEGER NOT NULL DEFAULT 0,
    "autoCheckedOut" BOOLEAN NOT NULL DEFAULT false,
    "checkoutReason" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "HrmsAttendanceSession_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "HrmsAttendanceSession_scheduleId_fkey" FOREIGN KEY ("scheduleId") REFERENCES "HrmsSchedule" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE INDEX "HrmsShiftTemplate_isActive_idx" ON "HrmsShiftTemplate"("isActive");
CREATE INDEX "HrmsSchedule_userId_workDate_idx" ON "HrmsSchedule"("userId", "workDate");
CREATE INDEX "HrmsSchedule_workDate_status_idx" ON "HrmsSchedule"("workDate", "status");
CREATE INDEX "HrmsSchedule_shiftTemplateId_idx" ON "HrmsSchedule"("shiftTemplateId");
CREATE INDEX "HrmsAttendanceSession_userId_checkInAt_idx" ON "HrmsAttendanceSession"("userId", "checkInAt");
CREATE INDEX "HrmsAttendanceSession_status_checkOutAt_idx" ON "HrmsAttendanceSession"("status", "checkOutAt");
CREATE INDEX "HrmsAttendanceSession_lastHeartbeatAt_idx" ON "HrmsAttendanceSession"("lastHeartbeatAt");
CREATE INDEX "HrmsAttendanceSession_scheduleId_idx" ON "HrmsAttendanceSession"("scheduleId");
