PRAGMA foreign_keys=OFF;

CREATE TABLE "HrmsEmployee" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "name" TEXT NOT NULL,
    "employeeNo" TEXT,
    "department" TEXT,
    "employmentType" TEXT NOT NULL DEFAULT 'outsourced',
    "userId" TEXT,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "HrmsEmployee_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "HrmsEmployee_employeeNo_key" ON "HrmsEmployee"("employeeNo");
CREATE UNIQUE INDEX "HrmsEmployee_userId_key" ON "HrmsEmployee"("userId");
CREATE INDEX "HrmsEmployee_name_isActive_idx" ON "HrmsEmployee"("name", "isActive");
CREATE INDEX "HrmsEmployee_department_isActive_idx" ON "HrmsEmployee"("department", "isActive");

INSERT INTO "HrmsEmployee" (
    "id",
    "name",
    "employeeNo",
    "department",
    "employmentType",
    "userId",
    "isActive",
    "createdAt",
    "updatedAt"
)
SELECT
    "id",
    CASE
        WHEN trim(COALESCE("lastName", '') || COALESCE("firstName", '')) <> ''
        THEN trim(COALESCE("lastName", '') || COALESCE("firstName", ''))
        ELSE "username"
    END,
    "username",
    NULL,
    'internal',
    "id",
    CASE WHEN "deletedAt" IS NULL AND "status" = 'active' THEN true ELSE false END,
    "createdAt",
    "updatedAt"
FROM "User";

CREATE TABLE "new_HrmsSchedule" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "employeeId" TEXT NOT NULL,
    "userId" TEXT,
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
    CONSTRAINT "HrmsSchedule_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "HrmsEmployee" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "HrmsSchedule_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "HrmsSchedule_shiftTemplateId_fkey" FOREIGN KEY ("shiftTemplateId") REFERENCES "HrmsShiftTemplate" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);

INSERT INTO "new_HrmsSchedule" (
    "id",
    "employeeId",
    "userId",
    "shiftTemplateId",
    "workDate",
    "startAt",
    "endAt",
    "scheduledMinutes",
    "expectedMinutes",
    "status",
    "note",
    "createdAt",
    "updatedAt"
)
SELECT
    "id",
    "userId",
    "userId",
    "shiftTemplateId",
    "workDate",
    "startAt",
    "endAt",
    "scheduledMinutes",
    "expectedMinutes",
    "status",
    "note",
    "createdAt",
    "updatedAt"
FROM "HrmsSchedule";

DROP TABLE "HrmsSchedule";
ALTER TABLE "new_HrmsSchedule" RENAME TO "HrmsSchedule";

CREATE UNIQUE INDEX "HrmsSchedule_employeeId_workDate_key" ON "HrmsSchedule"("employeeId", "workDate");
CREATE INDEX "HrmsSchedule_employeeId_workDate_idx" ON "HrmsSchedule"("employeeId", "workDate");
CREATE INDEX "HrmsSchedule_userId_workDate_idx" ON "HrmsSchedule"("userId", "workDate");
CREATE INDEX "HrmsSchedule_workDate_status_idx" ON "HrmsSchedule"("workDate", "status");
CREATE INDEX "HrmsSchedule_shiftTemplateId_idx" ON "HrmsSchedule"("shiftTemplateId");

PRAGMA foreign_key_check;
PRAGMA foreign_keys=ON;
