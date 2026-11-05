-- 流程编排（GuideFlow）权限授予
-- 新装环境的角色权限是逐条显式记录的，不跑这个脚本管理员也看不到「流程编排」入口。
-- 幂等：可重复执行。
--
-- 用法：
--   docker exec -i servhub_db psql -U servhub -d servhub_system < packages/backend/scripts/guide-permissions.sql

-- 1) 管理员：完整管理权限
INSERT INTO "RolePermission" ("id", "tenantId", "roleId", "entity", "action", "scope")
SELECT md5(random()::text || clock_timestamp()::text || r.id || a.action),
       r."tenantId",
       r.id,
       'GuideFlow',
       a.action,
       'all'
FROM "Role" r
CROSS JOIN (VALUES ('create'), ('read'), ('update'), ('delete')) AS a(action)
WHERE r.name = 'admin'
  AND NOT EXISTS (
    SELECT 1 FROM "RolePermission" p
    WHERE p."roleId" = r.id AND p.entity = 'GuideFlow' AND p.action = a.action
  );

-- 2) 其他角色：只给读权限（能看下发的流程、能记录执行进度）
INSERT INTO "RolePermission" ("id", "tenantId", "roleId", "entity", "action", "scope")
SELECT md5(random()::text || clock_timestamp()::text || r.id),
       r."tenantId",
       r.id,
       'GuideFlow',
       'read',
       'all'
FROM "Role" r
WHERE r.name <> 'admin'
  AND NOT EXISTS (
    SELECT 1 FROM "RolePermission" p
    WHERE p."roleId" = r.id AND p.entity = 'GuideFlow' AND p.action = 'read'
  );

SELECT r.name AS role, p.action
FROM "RolePermission" p
JOIN "Role" r ON r.id = p."roleId"
WHERE p.entity = 'GuideFlow'
ORDER BY r.name, p.action;
