-- 数据集直接挂项目（上传时选择），店铺真实维度来自上传表格字段
ALTER TABLE "BiDataset" ADD COLUMN IF NOT EXISTS "projectId" TEXT;
CREATE INDEX IF NOT EXISTS "BiDataset_projectId_idx" ON "BiDataset"("projectId");

-- 由上传流程按项目自动创建的承载店铺标记
ALTER TABLE "BiShop" ADD COLUMN IF NOT EXISTS "autoCreated" BOOLEAN NOT NULL DEFAULT false;
