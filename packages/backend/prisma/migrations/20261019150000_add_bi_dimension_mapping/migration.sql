-- BI 维度字段映射：店铺名称 / 客服名称 / 客服工号 可指定表格列
CREATE TABLE IF NOT EXISTS "BiDimensionMapping" (
    "id" TEXT NOT NULL,
    "dashboardType" TEXT NOT NULL,
    "projectId" TEXT NOT NULL DEFAULT '',
    "dimension" TEXT NOT NULL,
    "sourceField" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "BiDimensionMapping_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "BiDimensionMapping_dashboardType_projectId_dimension_key"
    ON "BiDimensionMapping"("dashboardType", "projectId", "dimension");

CREATE INDEX IF NOT EXISTS "BiDimensionMapping_dashboardType_idx"
    ON "BiDimensionMapping"("dashboardType");
