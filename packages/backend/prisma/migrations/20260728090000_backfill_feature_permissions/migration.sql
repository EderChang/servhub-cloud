-- Preserve access to modules that were visible to all authenticated roles before
-- feature-level permissions were introduced. This migration runs only once;
-- administrators can revoke any of these permissions afterwards.
INSERT OR IGNORE INTO "RolePermission" ("id", "roleId", "entity", "action", "scope")
SELECT
    lower(hex(randomblob(16))),
    role."id",
    permission."entity",
    permission."action",
    role."dataScope"
FROM "Role" AS role
CROSS JOIN (
    SELECT 'Dashboard' AS "entity", 'read' AS "action"
    UNION ALL SELECT 'Notification', 'read'
    UNION ALL SELECT 'Notification', 'update'
    UNION ALL SELECT 'BiDashboard', 'read'
    UNION ALL SELECT 'BiDashboardLayout', 'read'
    UNION ALL SELECT 'HrmsPrediction', 'read'
    UNION ALL SELECT 'HrmsPrediction', 'create'
    UNION ALL SELECT 'HrmsDataSource', 'read'
    UNION ALL SELECT 'HrmsAttendance', 'read'
) AS permission;
