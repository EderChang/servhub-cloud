-- 客服运营：质检、项目合同、绩效结算与数据风控

CREATE TABLE "QualityInspectionTemplate" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "name" TEXT NOT NULL,
  "description" TEXT,
  "passingScore" REAL NOT NULL DEFAULT 80,
  "criteria" TEXT NOT NULL DEFAULT '[]',
  "isActive" BOOLEAN NOT NULL DEFAULT true,
  "createdById" TEXT,
  "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" DATETIME NOT NULL
);
CREATE UNIQUE INDEX "QualityInspectionTemplate_name_key" ON "QualityInspectionTemplate"("name");
CREATE INDEX "QualityInspectionTemplate_isActive_idx" ON "QualityInspectionTemplate"("isActive");

CREATE TABLE "QualityInspection" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "templateId" TEXT NOT NULL,
  "agentId" TEXT NOT NULL,
  "inspectorId" TEXT,
  "ticketId" TEXT,
  "period" TEXT NOT NULL,
  "inspectedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "scores" TEXT NOT NULL DEFAULT '{}',
  "totalScore" REAL NOT NULL,
  "passed" BOOLEAN NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'completed',
  "findings" TEXT,
  "improvementAction" TEXT,
  "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" DATETIME NOT NULL,
  CONSTRAINT "QualityInspection_templateId_fkey" FOREIGN KEY ("templateId") REFERENCES "QualityInspectionTemplate" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE INDEX "QualityInspection_agentId_period_idx" ON "QualityInspection"("agentId", "period");
CREATE INDEX "QualityInspection_templateId_inspectedAt_idx" ON "QualityInspection"("templateId", "inspectedAt");
CREATE INDEX "QualityInspection_ticketId_idx" ON "QualityInspection"("ticketId");
CREATE INDEX "QualityInspection_passed_inspectedAt_idx" ON "QualityInspection"("passed", "inspectedAt");

CREATE TABLE "ServiceProject" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "code" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "customerName" TEXT NOT NULL,
  "ownerId" TEXT,
  "status" TEXT NOT NULL DEFAULT 'planning',
  "budget" REAL NOT NULL DEFAULT 0,
  "startDate" DATETIME,
  "endDate" DATETIME,
  "description" TEXT,
  "createdById" TEXT,
  "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" DATETIME NOT NULL
);
CREATE UNIQUE INDEX "ServiceProject_code_key" ON "ServiceProject"("code");
CREATE INDEX "ServiceProject_status_idx" ON "ServiceProject"("status");
CREATE INDEX "ServiceProject_ownerId_idx" ON "ServiceProject"("ownerId");
CREATE INDEX "ServiceProject_endDate_idx" ON "ServiceProject"("endDate");

CREATE TABLE "ServiceContract" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "projectId" TEXT,
  "contractNo" TEXT NOT NULL,
  "title" TEXT NOT NULL,
  "customerName" TEXT NOT NULL,
  "amount" REAL NOT NULL DEFAULT 0,
  "status" TEXT NOT NULL DEFAULT 'draft',
  "signedAt" DATETIME,
  "startDate" DATETIME,
  "endDate" DATETIME,
  "renewalNoticeDays" INTEGER NOT NULL DEFAULT 30,
  "notes" TEXT,
  "createdById" TEXT,
  "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" DATETIME NOT NULL,
  CONSTRAINT "ServiceContract_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "ServiceProject" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "ServiceContract_contractNo_key" ON "ServiceContract"("contractNo");
CREATE INDEX "ServiceContract_projectId_idx" ON "ServiceContract"("projectId");
CREATE INDEX "ServiceContract_status_idx" ON "ServiceContract"("status");
CREATE INDEX "ServiceContract_endDate_idx" ON "ServiceContract"("endDate");

CREATE TABLE "PerformanceRule" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "name" TEXT NOT NULL,
  "metricKey" TEXT NOT NULL,
  "comparator" TEXT NOT NULL DEFAULT 'gte',
  "targetValue" REAL NOT NULL,
  "unitValue" REAL NOT NULL DEFAULT 1,
  "deductionPoints" REAL NOT NULL DEFAULT 0,
  "deductionAmount" REAL NOT NULL DEFAULT 0,
  "maxDeductionPoints" REAL,
  "maxDeductionAmount" REAL,
  "isEnabled" BOOLEAN NOT NULL DEFAULT true,
  "sortOrder" INTEGER NOT NULL DEFAULT 0,
  "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" DATETIME NOT NULL
);
CREATE UNIQUE INDEX "PerformanceRule_name_key" ON "PerformanceRule"("name");
CREATE INDEX "PerformanceRule_metricKey_isEnabled_idx" ON "PerformanceRule"("metricKey", "isEnabled");

CREATE TABLE "PerformanceSettlement" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "period" TEXT NOT NULL,
  "agentId" TEXT NOT NULL,
  "agentName" TEXT NOT NULL,
  "metrics" TEXT NOT NULL DEFAULT '{}',
  "details" TEXT NOT NULL DEFAULT '[]',
  "baseAmount" REAL NOT NULL DEFAULT 0,
  "bonusAmount" REAL NOT NULL DEFAULT 0,
  "deductionPoints" REAL NOT NULL DEFAULT 0,
  "deductionAmount" REAL NOT NULL DEFAULT 0,
  "payableAmount" REAL NOT NULL DEFAULT 0,
  "status" TEXT NOT NULL DEFAULT 'draft',
  "generatedById" TEXT,
  "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" DATETIME NOT NULL
);
CREATE UNIQUE INDEX "PerformanceSettlement_period_agentId_key" ON "PerformanceSettlement"("period", "agentId");
CREATE INDEX "PerformanceSettlement_period_status_idx" ON "PerformanceSettlement"("period", "status");
CREATE INDEX "PerformanceSettlement_agentId_idx" ON "PerformanceSettlement"("agentId");

CREATE TABLE "RiskRule" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "name" TEXT NOT NULL,
  "sourceType" TEXT NOT NULL,
  "sourceConfig" TEXT NOT NULL DEFAULT '{}',
  "operator" TEXT NOT NULL DEFAULT 'gt',
  "threshold" REAL NOT NULL,
  "severity" TEXT NOT NULL DEFAULT 'medium',
  "messageTemplate" TEXT,
  "isEnabled" BOOLEAN NOT NULL DEFAULT true,
  "sortOrder" INTEGER NOT NULL DEFAULT 0,
  "createdById" TEXT,
  "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" DATETIME NOT NULL
);
CREATE UNIQUE INDEX "RiskRule_name_key" ON "RiskRule"("name");
CREATE INDEX "RiskRule_sourceType_isEnabled_idx" ON "RiskRule"("sourceType", "isEnabled");

CREATE TABLE "RiskEvent" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "ruleId" TEXT,
  "fingerprint" TEXT NOT NULL,
  "title" TEXT NOT NULL,
  "severity" TEXT NOT NULL,
  "sourceType" TEXT NOT NULL,
  "metricKey" TEXT,
  "currentValue" REAL,
  "threshold" REAL,
  "message" TEXT NOT NULL,
  "sourceRef" TEXT,
  "status" TEXT NOT NULL DEFAULT 'open',
  "occurredAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "acknowledgedAt" DATETIME,
  "resolvedAt" DATETIME,
  "updatedAt" DATETIME NOT NULL,
  CONSTRAINT "RiskEvent_ruleId_fkey" FOREIGN KEY ("ruleId") REFERENCES "RiskRule" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "RiskEvent_fingerprint_key" ON "RiskEvent"("fingerprint");
CREATE INDEX "RiskEvent_status_severity_idx" ON "RiskEvent"("status", "severity");
CREATE INDEX "RiskEvent_ruleId_occurredAt_idx" ON "RiskEvent"("ruleId", "occurredAt");
CREATE INDEX "RiskEvent_sourceType_occurredAt_idx" ON "RiskEvent"("sourceType", "occurredAt");
