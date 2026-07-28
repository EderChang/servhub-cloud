INSERT INTO "BiDashboardDefinition" (
  "id",
  "key",
  "name",
  "description",
  "icon",
  "color",
  "primaryMetric",
  "metrics",
  "isActive",
  "isSystem",
  "createdById",
  "createdAt",
  "updatedAt"
)
SELECT
  'system-bi-overview',
  'overview',
  '数据纵览',
  '聚合所有业务看板的数据集和数据明细',
  'dashboard',
  '#08979c',
  NULL,
  NULL,
  true,
  true,
  NULL,
  CURRENT_TIMESTAMP,
  CURRENT_TIMESTAMP
WHERE NOT EXISTS (
  SELECT 1 FROM "BiDashboardDefinition" WHERE "key" = 'overview'
);
