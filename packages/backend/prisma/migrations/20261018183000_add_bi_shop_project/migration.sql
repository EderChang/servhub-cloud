-- BI 中心项目模式：店铺归属项目（项目下可挂多个店铺）

ALTER TABLE "BiShop" ADD COLUMN "projectId" TEXT;
CREATE INDEX "BiShop_projectId_idx" ON "BiShop"("projectId");
