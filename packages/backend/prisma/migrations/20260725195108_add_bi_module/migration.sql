-- CreateTable
CREATE TABLE "BiDashboard" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "layout" TEXT,
    "isDefault" BOOLEAN NOT NULL DEFAULT false,
    "createdById" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL
);

-- CreateTable
CREATE TABLE "BiWidget" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "dashboardId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "widgetType" TEXT NOT NULL,
    "dataSource" TEXT NOT NULL,
    "config" TEXT,
    "position" TEXT,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "BiWidget_dashboardId_fkey" FOREIGN KEY ("dashboardId") REFERENCES "BiDashboard" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "BiUploadDataset" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "fileName" TEXT,
    "rowCount" INTEGER NOT NULL DEFAULT 0,
    "fieldConfig" TEXT,
    "createdById" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL
);

-- CreateTable
CREATE TABLE "BiUploadRecord" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "datasetId" TEXT NOT NULL,
    "dateValue" DATETIME,
    "entityKey" TEXT,
    "entityName" TEXT,
    "groupKey" TEXT,
    "data" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "BiUploadRecord_datasetId_fkey" FOREIGN KEY ("datasetId") REFERENCES "BiUploadDataset" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "BiAnomalyRule" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "dashboardId" TEXT,
    "fieldKey" TEXT NOT NULL,
    "ruleName" TEXT NOT NULL,
    "conditionType" TEXT NOT NULL DEFAULT 'change_percent',
    "threshold" REAL NOT NULL DEFAULT 25,
    "direction" TEXT NOT NULL DEFAULT 'both',
    "minValue" REAL NOT NULL DEFAULT 0,
    "isEnabled" BOOLEAN NOT NULL DEFAULT true,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL
);

-- CreateIndex
CREATE INDEX "BiDashboard_isDefault_idx" ON "BiDashboard"("isDefault");

-- CreateIndex
CREATE INDEX "BiWidget_dashboardId_idx" ON "BiWidget"("dashboardId");

-- CreateIndex
CREATE INDEX "BiUploadDataset_createdAt_idx" ON "BiUploadDataset"("createdAt");

-- CreateIndex
CREATE INDEX "BiUploadRecord_datasetId_dateValue_idx" ON "BiUploadRecord"("datasetId", "dateValue");

-- CreateIndex
CREATE INDEX "BiUploadRecord_datasetId_entityKey_idx" ON "BiUploadRecord"("datasetId", "entityKey");

-- CreateIndex
CREATE INDEX "BiUploadRecord_datasetId_groupKey_idx" ON "BiUploadRecord"("datasetId", "groupKey");

-- CreateIndex
CREATE INDEX "BiAnomalyRule_dashboardId_idx" ON "BiAnomalyRule"("dashboardId");
