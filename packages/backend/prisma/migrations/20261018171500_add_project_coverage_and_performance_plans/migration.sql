-- 项目每日覆盖服务时间 + 运营管理与 HRMS 项目双向同步 + 团队绩效方案

-- HrmsProject: 每日覆盖服务时间与运营管理项目关联
ALTER TABLE "HrmsProject" ADD COLUMN "coverageStartTime" TEXT;
ALTER TABLE "HrmsProject" ADD COLUMN "coverageEndTime" TEXT;
ALTER TABLE "HrmsProject" ADD COLUMN "coverageDays" TEXT NOT NULL DEFAULT '1,2,3,4,5';
ALTER TABLE "HrmsProject" ADD COLUMN "serviceProjectId" TEXT;
CREATE UNIQUE INDEX "HrmsProject_serviceProjectId_key" ON "HrmsProject"("serviceProjectId");

-- ServiceProject: 覆盖服务时间镜像字段与 HRMS 项目关联
ALTER TABLE "ServiceProject" ADD COLUMN "coverageStartTime" TEXT;
ALTER TABLE "ServiceProject" ADD COLUMN "coverageEndTime" TEXT;
ALTER TABLE "ServiceProject" ADD COLUMN "coverageDays" TEXT NOT NULL DEFAULT '1,2,3,4,5';
ALTER TABLE "ServiceProject" ADD COLUMN "hrmsProjectId" TEXT;
CREATE UNIQUE INDEX "ServiceProject_hrmsProjectId_key" ON "ServiceProject"("hrmsProjectId");

-- PerformancePlan: 按团队的绩效方案（基础/奖励金额 + 专属规则组）
CREATE TABLE "PerformancePlan" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "name" TEXT NOT NULL,
  "description" TEXT,
  "teamId" TEXT,
  "baseAmount" REAL NOT NULL DEFAULT 0,
  "bonusAmount" REAL NOT NULL DEFAULT 0,
  "isActive" BOOLEAN NOT NULL DEFAULT true,
  "sortOrder" INTEGER NOT NULL DEFAULT 0,
  "createdById" TEXT,
  "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" DATETIME NOT NULL
);
CREATE UNIQUE INDEX "PerformancePlan_name_key" ON "PerformancePlan"("name");
CREATE INDEX "PerformancePlan_teamId_idx" ON "PerformancePlan"("teamId");
CREATE INDEX "PerformancePlan_isActive_idx" ON "PerformancePlan"("isActive");

-- PerformanceRule: 归属绩效方案（为空为全局规则）
ALTER TABLE "PerformanceRule" ADD COLUMN "planId" TEXT;
CREATE INDEX "PerformanceRule_planId_idx" ON "PerformanceRule"("planId");

-- PerformanceSettlement: 团队与方案快照
ALTER TABLE "PerformanceSettlement" ADD COLUMN "teamId" TEXT;
ALTER TABLE "PerformanceSettlement" ADD COLUMN "teamName" TEXT;
ALTER TABLE "PerformanceSettlement" ADD COLUMN "planId" TEXT;
ALTER TABLE "PerformanceSettlement" ADD COLUMN "planName" TEXT;
CREATE INDEX "PerformanceSettlement_teamId_idx" ON "PerformanceSettlement"("teamId");
