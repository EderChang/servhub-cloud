-- Add source ownership and real synchronization state.
ALTER TABLE "BiDataset" ADD COLUMN "apiSourceId" TEXT REFERENCES "BiApiSource"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "BiApiSource" ADD COLUMN "lastSyncCount" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "BiApiSource" ADD COLUMN "lastError" TEXT;

CREATE INDEX "BiDataset_apiSourceId_idx" ON "BiDataset"("apiSourceId");

-- Custom dashboard definitions share the existing dashboardType storage key.
CREATE TABLE "BiDashboardDefinition" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "key" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "description" TEXT,
  "icon" TEXT NOT NULL DEFAULT 'bar-chart',
  "color" TEXT NOT NULL DEFAULT '#1677ff',
  "primaryMetric" TEXT,
  "metrics" TEXT,
  "isActive" BOOLEAN NOT NULL DEFAULT true,
  "isSystem" BOOLEAN NOT NULL DEFAULT false,
  "createdById" TEXT,
  "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" DATETIME NOT NULL
);

CREATE UNIQUE INDEX "BiDashboardDefinition_key_key" ON "BiDashboardDefinition"("key");
CREATE INDEX "BiDashboardDefinition_isActive_idx" ON "BiDashboardDefinition"("isActive");
CREATE INDEX "BiDashboardDefinition_isSystem_idx" ON "BiDashboardDefinition"("isSystem");

INSERT INTO "BiDashboardDefinition"
  ("id", "key", "name", "description", "icon", "color", "primaryMetric", "metrics", "isActive", "isSystem", "createdAt", "updatedAt")
VALUES
  ('bi-dashboard-operation', 'operation', '运营看板', '交易、流量与订单运营指标', 'fund', '#1677ff', 'gmv',
   '[{"field":"gmv","title":"总成交金额","color":"#1677ff","aliases":["销售额","成交金额","支付金额","净销售额","下单金额"]},{"field":"orders","title":"成交订单","color":"#52c41a","aliases":["订单数","成交订单数","支付子订单数","支付父订单数","销售量"]},{"field":"impressions","title":"展现量","color":"#722ed1","aliases":["展现量","浏览量","商品浏览量"]},{"field":"clicks","title":"点击量","color":"#fa8c16","aliases":["点击量","访客数","商品访客数"]}]',
   true, true, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  ('bi-dashboard-service', 'service', '客服看板', '客服服务与转化指标', 'customer-service', '#52c41a', 'orders',
   '[{"field":"orders","title":"成交订单","color":"#52c41a","aliases":["订单数","成交订单数","支付子订单数","支付父订单数"]},{"field":"gmv","title":"总成交金额","color":"#1677ff","aliases":["销售额","成交金额","支付金额","净销售额"]},{"field":"conversions","title":"转化数","color":"#722ed1","aliases":["转化数","销售人数","支付买家数"]},{"field":"clicks","title":"点击量","color":"#fa8c16","aliases":["点击量","访客数","咨询人数"]}]',
   true, true, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  ('bi-dashboard-ad', 'ad', '投放看板', '广告投放与转化指标', 'bar-chart', '#722ed1', 'spend',
   '[{"field":"spend","title":"总花费","color":"#722ed1","aliases":["花费","消耗","推广花费","全站推广花费"]},{"field":"gmv","title":"总成交金额","color":"#1677ff","aliases":["成交金额","销售额","支付金额"]},{"field":"clicks","title":"点击量","color":"#fa8c16","aliases":["点击量","点击数","访客数"]},{"field":"impressions","title":"展现量","color":"#52c41a","aliases":["展现量","曝光量","浏览量"]}]',
   true, true, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP);
