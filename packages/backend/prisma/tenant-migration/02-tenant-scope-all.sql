-- ServHub 双模式改造 · 阶段 2 迁移脚本（PostgreSQL 生产库专用）
--
-- 前置条件（缺一不可）：
--   1) 已执行 01-add-tenant-columns.sql；
--   2) 已完成 pg_dump 全量备份与恢复演练；
--   3) 处于停机窗口，容器已停止（避免与启动时 prisma db push 并发 DDL）；
--   4) 仍为 single 模式（DEPLOY_MODE 未设为 multi）。
--
-- 本脚本做什么：
--   A. 为全部业务表补 tenantId 可空列（幂等）；
--   B. 把历史数据回填为内置租户 _default；
--   C. 建 tenantId 索引（multi 模式过滤的性能前提）；
--   D. 业务唯一键从「全库唯一」改为「租户内唯一」。
--
-- 为什么 D 必须做：不改唯一键，第二个租户建同名角色/同工号会 500，
-- employeeNo 甚至会静默改掉别人的员工数据。
--
-- 为什么安全：
--   - 加可空列在 PG 中不重写表，仅更新 catalog；
--   - 现有数据在单列上本就唯一，复合唯一必然不冲突（约束只放宽）；
--   - single 模式不注入查询过滤，执行后线上行为完全不变。
--
-- 回滚见文件末尾。

BEGIN;

-- ── A. 补 tenantId 列 ─────────────────────────────────────────
ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "tenantId" TEXT;
ALTER TABLE "Role" ADD COLUMN IF NOT EXISTS "tenantId" TEXT;
ALTER TABLE "UserRole" ADD COLUMN IF NOT EXISTS "tenantId" TEXT;
ALTER TABLE "RolePermission" ADD COLUMN IF NOT EXISTS "tenantId" TEXT;
ALTER TABLE "Team" ADD COLUMN IF NOT EXISTS "tenantId" TEXT;
ALTER TABLE "TeamMember" ADD COLUMN IF NOT EXISTS "tenantId" TEXT;
ALTER TABLE "EntityDef" ADD COLUMN IF NOT EXISTS "tenantId" TEXT;
ALTER TABLE "FieldDef" ADD COLUMN IF NOT EXISTS "tenantId" TEXT;
ALTER TABLE "LayoutDef" ADD COLUMN IF NOT EXISTS "tenantId" TEXT;
ALTER TABLE "Record" ADD COLUMN IF NOT EXISTS "tenantId" TEXT;
ALTER TABLE "Workflow" ADD COLUMN IF NOT EXISTS "tenantId" TEXT;
ALTER TABLE "WorkflowAction" ADD COLUMN IF NOT EXISTS "tenantId" TEXT;
ALTER TABLE "WorkflowLog" ADD COLUMN IF NOT EXISTS "tenantId" TEXT;
ALTER TABLE "ApiUser" ADD COLUMN IF NOT EXISTS "tenantId" TEXT;
ALTER TABLE "ApiUserScope" ADD COLUMN IF NOT EXISTS "tenantId" TEXT;
ALTER TABLE "Activity" ADD COLUMN IF NOT EXISTS "tenantId" TEXT;
ALTER TABLE "Attachment" ADD COLUMN IF NOT EXISTS "tenantId" TEXT;
ALTER TABLE "Comment" ADD COLUMN IF NOT EXISTS "tenantId" TEXT;
ALTER TABLE "Notification" ADD COLUMN IF NOT EXISTS "tenantId" TEXT;
ALTER TABLE "Announcement" ADD COLUMN IF NOT EXISTS "tenantId" TEXT;
ALTER TABLE "WorkbenchNote" ADD COLUMN IF NOT EXISTS "tenantId" TEXT;
ALTER TABLE "WorkbenchSchedule" ADD COLUMN IF NOT EXISTS "tenantId" TEXT;
ALTER TABLE "BrowserPushSubscription" ADD COLUMN IF NOT EXISTS "tenantId" TEXT;
ALTER TABLE "TicketReminderRule" ADD COLUMN IF NOT EXISTS "tenantId" TEXT;
ALTER TABLE "UserPresence" ADD COLUMN IF NOT EXISTS "tenantId" TEXT;
ALTER TABLE "RefreshToken" ADD COLUMN IF NOT EXISTS "tenantId" TEXT;
ALTER TABLE "TwoFactorChallenge" ADD COLUMN IF NOT EXISTS "tenantId" TEXT;
ALTER TABLE "ApprovalFlow" ADD COLUMN IF NOT EXISTS "tenantId" TEXT;
ALTER TABLE "ApprovalInstance" ADD COLUMN IF NOT EXISTS "tenantId" TEXT;
ALTER TABLE "KnowledgeDoc" ADD COLUMN IF NOT EXISTS "tenantId" TEXT;
ALTER TABLE "KnowledgeIntegration" ADD COLUMN IF NOT EXISTS "tenantId" TEXT;
ALTER TABLE "Setting" ADD COLUMN IF NOT EXISTS "tenantId" TEXT;
ALTER TABLE "BiShop" ADD COLUMN IF NOT EXISTS "tenantId" TEXT;
ALTER TABLE "BiFieldMapping" ADD COLUMN IF NOT EXISTS "tenantId" TEXT;
ALTER TABLE "BiDimensionMapping" ADD COLUMN IF NOT EXISTS "tenantId" TEXT;
ALTER TABLE "BiDataset" ADD COLUMN IF NOT EXISTS "tenantId" TEXT;
ALTER TABLE "BiDataRecord" ADD COLUMN IF NOT EXISTS "tenantId" TEXT;
ALTER TABLE "BiDashboardLayout" ADD COLUMN IF NOT EXISTS "tenantId" TEXT;
ALTER TABLE "BiSetting" ADD COLUMN IF NOT EXISTS "tenantId" TEXT;
ALTER TABLE "BiAnomalyRule" ADD COLUMN IF NOT EXISTS "tenantId" TEXT;
ALTER TABLE "BiApiSource" ADD COLUMN IF NOT EXISTS "tenantId" TEXT;
ALTER TABLE "BiDashboardDefinition" ADD COLUMN IF NOT EXISTS "tenantId" TEXT;
ALTER TABLE "HrmsDataBinding" ADD COLUMN IF NOT EXISTS "tenantId" TEXT;
ALTER TABLE "HrmsPredictionSetting" ADD COLUMN IF NOT EXISTS "tenantId" TEXT;
ALTER TABLE "HrmsPredictionRun" ADD COLUMN IF NOT EXISTS "tenantId" TEXT;
ALTER TABLE "CostComparisonSetting" ADD COLUMN IF NOT EXISTS "tenantId" TEXT;
ALTER TABLE "CostComparisonRun" ADD COLUMN IF NOT EXISTS "tenantId" TEXT;
ALTER TABLE "HrmsShiftTemplate" ADD COLUMN IF NOT EXISTS "tenantId" TEXT;
ALTER TABLE "HrmsEmployee" ADD COLUMN IF NOT EXISTS "tenantId" TEXT;
ALTER TABLE "HrmsSchedule" ADD COLUMN IF NOT EXISTS "tenantId" TEXT;
ALTER TABLE "HrmsProject" ADD COLUMN IF NOT EXISTS "tenantId" TEXT;
ALTER TABLE "HrmsDepartment" ADD COLUMN IF NOT EXISTS "tenantId" TEXT;
ALTER TABLE "HrmsPosition" ADD COLUMN IF NOT EXISTS "tenantId" TEXT;
ALTER TABLE "HrmsLeaveType" ADD COLUMN IF NOT EXISTS "tenantId" TEXT;
ALTER TABLE "HrmsLeave" ADD COLUMN IF NOT EXISTS "tenantId" TEXT;
ALTER TABLE "HrmsPayroll" ADD COLUMN IF NOT EXISTS "tenantId" TEXT;
ALTER TABLE "HrmsPerformanceRule" ADD COLUMN IF NOT EXISTS "tenantId" TEXT;
ALTER TABLE "HrmsPerformance" ADD COLUMN IF NOT EXISTS "tenantId" TEXT;
ALTER TABLE "HrmsAttendanceSession" ADD COLUMN IF NOT EXISTS "tenantId" TEXT;
ALTER TABLE "HrmsAttendanceSetting" ADD COLUMN IF NOT EXISTS "tenantId" TEXT;
ALTER TABLE "HrmsOperationAudit" ADD COLUMN IF NOT EXISTS "tenantId" TEXT;
ALTER TABLE "SystemLicense" ADD COLUMN IF NOT EXISTS "tenantId" TEXT;
ALTER TABLE "SlaPolicy" ADD COLUMN IF NOT EXISTS "tenantId" TEXT;
ALTER TABLE "WorkHoursSetting" ADD COLUMN IF NOT EXISTS "tenantId" TEXT;
ALTER TABLE "AnalysisCustomField" ADD COLUMN IF NOT EXISTS "tenantId" TEXT;
ALTER TABLE "AnalysisDashboardLayout" ADD COLUMN IF NOT EXISTS "tenantId" TEXT;
ALTER TABLE "AnalysisKpiSetting" ADD COLUMN IF NOT EXISTS "tenantId" TEXT;
ALTER TABLE "QualityInspectionTemplate" ADD COLUMN IF NOT EXISTS "tenantId" TEXT;
ALTER TABLE "QualityInspection" ADD COLUMN IF NOT EXISTS "tenantId" TEXT;
ALTER TABLE "ServiceProject" ADD COLUMN IF NOT EXISTS "tenantId" TEXT;
ALTER TABLE "ServiceContract" ADD COLUMN IF NOT EXISTS "tenantId" TEXT;
ALTER TABLE "PerformanceRule" ADD COLUMN IF NOT EXISTS "tenantId" TEXT;
ALTER TABLE "PerformancePlan" ADD COLUMN IF NOT EXISTS "tenantId" TEXT;
ALTER TABLE "PerformanceSettlement" ADD COLUMN IF NOT EXISTS "tenantId" TEXT;
ALTER TABLE "RiskRule" ADD COLUMN IF NOT EXISTS "tenantId" TEXT;
ALTER TABLE "RiskEvent" ADD COLUMN IF NOT EXISTS "tenantId" TEXT;
ALTER TABLE "TrainingCourse" ADD COLUMN IF NOT EXISTS "tenantId" TEXT;
ALTER TABLE "TrainingLesson" ADD COLUMN IF NOT EXISTS "tenantId" TEXT;
ALTER TABLE "TrainingQuestion" ADD COLUMN IF NOT EXISTS "tenantId" TEXT;
ALTER TABLE "TrainingExam" ADD COLUMN IF NOT EXISTS "tenantId" TEXT;
ALTER TABLE "TrainingAttempt" ADD COLUMN IF NOT EXISTS "tenantId" TEXT;
ALTER TABLE "TrainingScenario" ADD COLUMN IF NOT EXISTS "tenantId" TEXT;
ALTER TABLE "TrainingScenarioRecord" ADD COLUMN IF NOT EXISTS "tenantId" TEXT;
ALTER TABLE "TrainingLessonProgress" ADD COLUMN IF NOT EXISTS "tenantId" TEXT;
ALTER TABLE "TrainingXpLog" ADD COLUMN IF NOT EXISTS "tenantId" TEXT;
ALTER TABLE "TrainingBadge" ADD COLUMN IF NOT EXISTS "tenantId" TEXT;
ALTER TABLE "TrainingUserBadge" ADD COLUMN IF NOT EXISTS "tenantId" TEXT;
ALTER TABLE "TrainingPathPref" ADD COLUMN IF NOT EXISTS "tenantId" TEXT;
ALTER TABLE "TrainingPost" ADD COLUMN IF NOT EXISTS "tenantId" TEXT;
ALTER TABLE "TrainingComment" ADD COLUMN IF NOT EXISTS "tenantId" TEXT;

-- ── B. 回填内置租户 ───────────────────────────────────────────
INSERT INTO "Tenant" ("id", "code", "name", "status", "updatedAt")
VALUES ('_default', '_default', '默认实例', 'active', CURRENT_TIMESTAMP)
ON CONFLICT ("id") DO NOTHING;
UPDATE "User" SET "tenantId" = '_default' WHERE "tenantId" IS NULL;
UPDATE "Role" SET "tenantId" = '_default' WHERE "tenantId" IS NULL;
UPDATE "UserRole" SET "tenantId" = '_default' WHERE "tenantId" IS NULL;
UPDATE "RolePermission" SET "tenantId" = '_default' WHERE "tenantId" IS NULL;
UPDATE "Team" SET "tenantId" = '_default' WHERE "tenantId" IS NULL;
UPDATE "TeamMember" SET "tenantId" = '_default' WHERE "tenantId" IS NULL;
UPDATE "EntityDef" SET "tenantId" = '_default' WHERE "tenantId" IS NULL;
UPDATE "FieldDef" SET "tenantId" = '_default' WHERE "tenantId" IS NULL;
UPDATE "LayoutDef" SET "tenantId" = '_default' WHERE "tenantId" IS NULL;
UPDATE "Record" SET "tenantId" = '_default' WHERE "tenantId" IS NULL;
UPDATE "Workflow" SET "tenantId" = '_default' WHERE "tenantId" IS NULL;
UPDATE "WorkflowAction" SET "tenantId" = '_default' WHERE "tenantId" IS NULL;
UPDATE "WorkflowLog" SET "tenantId" = '_default' WHERE "tenantId" IS NULL;
UPDATE "ApiUser" SET "tenantId" = '_default' WHERE "tenantId" IS NULL;
UPDATE "ApiUserScope" SET "tenantId" = '_default' WHERE "tenantId" IS NULL;
UPDATE "Activity" SET "tenantId" = '_default' WHERE "tenantId" IS NULL;
UPDATE "Attachment" SET "tenantId" = '_default' WHERE "tenantId" IS NULL;
UPDATE "Comment" SET "tenantId" = '_default' WHERE "tenantId" IS NULL;
UPDATE "Notification" SET "tenantId" = '_default' WHERE "tenantId" IS NULL;
UPDATE "Announcement" SET "tenantId" = '_default' WHERE "tenantId" IS NULL;
UPDATE "WorkbenchNote" SET "tenantId" = '_default' WHERE "tenantId" IS NULL;
UPDATE "WorkbenchSchedule" SET "tenantId" = '_default' WHERE "tenantId" IS NULL;
UPDATE "BrowserPushSubscription" SET "tenantId" = '_default' WHERE "tenantId" IS NULL;
UPDATE "TicketReminderRule" SET "tenantId" = '_default' WHERE "tenantId" IS NULL;
UPDATE "UserPresence" SET "tenantId" = '_default' WHERE "tenantId" IS NULL;
UPDATE "RefreshToken" SET "tenantId" = '_default' WHERE "tenantId" IS NULL;
UPDATE "TwoFactorChallenge" SET "tenantId" = '_default' WHERE "tenantId" IS NULL;
UPDATE "ApprovalFlow" SET "tenantId" = '_default' WHERE "tenantId" IS NULL;
UPDATE "ApprovalInstance" SET "tenantId" = '_default' WHERE "tenantId" IS NULL;
UPDATE "KnowledgeDoc" SET "tenantId" = '_default' WHERE "tenantId" IS NULL;
UPDATE "KnowledgeIntegration" SET "tenantId" = '_default' WHERE "tenantId" IS NULL;
UPDATE "Setting" SET "tenantId" = '_default' WHERE "tenantId" IS NULL;
UPDATE "BiShop" SET "tenantId" = '_default' WHERE "tenantId" IS NULL;
UPDATE "BiFieldMapping" SET "tenantId" = '_default' WHERE "tenantId" IS NULL;
UPDATE "BiDimensionMapping" SET "tenantId" = '_default' WHERE "tenantId" IS NULL;
UPDATE "BiDataset" SET "tenantId" = '_default' WHERE "tenantId" IS NULL;
UPDATE "BiDataRecord" SET "tenantId" = '_default' WHERE "tenantId" IS NULL;
UPDATE "BiDashboardLayout" SET "tenantId" = '_default' WHERE "tenantId" IS NULL;
UPDATE "BiSetting" SET "tenantId" = '_default' WHERE "tenantId" IS NULL;
UPDATE "BiAnomalyRule" SET "tenantId" = '_default' WHERE "tenantId" IS NULL;
UPDATE "BiApiSource" SET "tenantId" = '_default' WHERE "tenantId" IS NULL;
UPDATE "BiDashboardDefinition" SET "tenantId" = '_default' WHERE "tenantId" IS NULL;
UPDATE "HrmsDataBinding" SET "tenantId" = '_default' WHERE "tenantId" IS NULL;
UPDATE "HrmsPredictionSetting" SET "tenantId" = '_default' WHERE "tenantId" IS NULL;
UPDATE "HrmsPredictionRun" SET "tenantId" = '_default' WHERE "tenantId" IS NULL;
UPDATE "CostComparisonSetting" SET "tenantId" = '_default' WHERE "tenantId" IS NULL;
UPDATE "CostComparisonRun" SET "tenantId" = '_default' WHERE "tenantId" IS NULL;
UPDATE "HrmsShiftTemplate" SET "tenantId" = '_default' WHERE "tenantId" IS NULL;
UPDATE "HrmsEmployee" SET "tenantId" = '_default' WHERE "tenantId" IS NULL;
UPDATE "HrmsSchedule" SET "tenantId" = '_default' WHERE "tenantId" IS NULL;
UPDATE "HrmsProject" SET "tenantId" = '_default' WHERE "tenantId" IS NULL;
UPDATE "HrmsDepartment" SET "tenantId" = '_default' WHERE "tenantId" IS NULL;
UPDATE "HrmsPosition" SET "tenantId" = '_default' WHERE "tenantId" IS NULL;
UPDATE "HrmsLeaveType" SET "tenantId" = '_default' WHERE "tenantId" IS NULL;
UPDATE "HrmsLeave" SET "tenantId" = '_default' WHERE "tenantId" IS NULL;
UPDATE "HrmsPayroll" SET "tenantId" = '_default' WHERE "tenantId" IS NULL;
UPDATE "HrmsPerformanceRule" SET "tenantId" = '_default' WHERE "tenantId" IS NULL;
UPDATE "HrmsPerformance" SET "tenantId" = '_default' WHERE "tenantId" IS NULL;
UPDATE "HrmsAttendanceSession" SET "tenantId" = '_default' WHERE "tenantId" IS NULL;
UPDATE "HrmsAttendanceSetting" SET "tenantId" = '_default' WHERE "tenantId" IS NULL;
UPDATE "HrmsOperationAudit" SET "tenantId" = '_default' WHERE "tenantId" IS NULL;
UPDATE "SystemLicense" SET "tenantId" = '_default' WHERE "tenantId" IS NULL;
UPDATE "SlaPolicy" SET "tenantId" = '_default' WHERE "tenantId" IS NULL;
UPDATE "WorkHoursSetting" SET "tenantId" = '_default' WHERE "tenantId" IS NULL;
UPDATE "AnalysisCustomField" SET "tenantId" = '_default' WHERE "tenantId" IS NULL;
UPDATE "AnalysisDashboardLayout" SET "tenantId" = '_default' WHERE "tenantId" IS NULL;
UPDATE "AnalysisKpiSetting" SET "tenantId" = '_default' WHERE "tenantId" IS NULL;
UPDATE "QualityInspectionTemplate" SET "tenantId" = '_default' WHERE "tenantId" IS NULL;
UPDATE "QualityInspection" SET "tenantId" = '_default' WHERE "tenantId" IS NULL;
UPDATE "ServiceProject" SET "tenantId" = '_default' WHERE "tenantId" IS NULL;
UPDATE "ServiceContract" SET "tenantId" = '_default' WHERE "tenantId" IS NULL;
UPDATE "PerformanceRule" SET "tenantId" = '_default' WHERE "tenantId" IS NULL;
UPDATE "PerformancePlan" SET "tenantId" = '_default' WHERE "tenantId" IS NULL;
UPDATE "PerformanceSettlement" SET "tenantId" = '_default' WHERE "tenantId" IS NULL;
UPDATE "RiskRule" SET "tenantId" = '_default' WHERE "tenantId" IS NULL;
UPDATE "RiskEvent" SET "tenantId" = '_default' WHERE "tenantId" IS NULL;
UPDATE "TrainingCourse" SET "tenantId" = '_default' WHERE "tenantId" IS NULL;
UPDATE "TrainingLesson" SET "tenantId" = '_default' WHERE "tenantId" IS NULL;
UPDATE "TrainingQuestion" SET "tenantId" = '_default' WHERE "tenantId" IS NULL;
UPDATE "TrainingExam" SET "tenantId" = '_default' WHERE "tenantId" IS NULL;
UPDATE "TrainingAttempt" SET "tenantId" = '_default' WHERE "tenantId" IS NULL;
UPDATE "TrainingScenario" SET "tenantId" = '_default' WHERE "tenantId" IS NULL;
UPDATE "TrainingScenarioRecord" SET "tenantId" = '_default' WHERE "tenantId" IS NULL;
UPDATE "TrainingLessonProgress" SET "tenantId" = '_default' WHERE "tenantId" IS NULL;
UPDATE "TrainingXpLog" SET "tenantId" = '_default' WHERE "tenantId" IS NULL;
UPDATE "TrainingBadge" SET "tenantId" = '_default' WHERE "tenantId" IS NULL;
UPDATE "TrainingUserBadge" SET "tenantId" = '_default' WHERE "tenantId" IS NULL;
UPDATE "TrainingPathPref" SET "tenantId" = '_default' WHERE "tenantId" IS NULL;
UPDATE "TrainingPost" SET "tenantId" = '_default' WHERE "tenantId" IS NULL;
UPDATE "TrainingComment" SET "tenantId" = '_default' WHERE "tenantId" IS NULL;

-- ── C. 租户索引 ───────────────────────────────────────────────
CREATE INDEX IF NOT EXISTS "User_tenantId_idx" ON "User"("tenantId");
CREATE INDEX IF NOT EXISTS "Role_tenantId_idx" ON "Role"("tenantId");
CREATE INDEX IF NOT EXISTS "UserRole_tenantId_idx" ON "UserRole"("tenantId");
CREATE INDEX IF NOT EXISTS "RolePermission_tenantId_idx" ON "RolePermission"("tenantId");
CREATE INDEX IF NOT EXISTS "Team_tenantId_idx" ON "Team"("tenantId");
CREATE INDEX IF NOT EXISTS "TeamMember_tenantId_idx" ON "TeamMember"("tenantId");
CREATE INDEX IF NOT EXISTS "EntityDef_tenantId_idx" ON "EntityDef"("tenantId");
CREATE INDEX IF NOT EXISTS "FieldDef_tenantId_idx" ON "FieldDef"("tenantId");
CREATE INDEX IF NOT EXISTS "LayoutDef_tenantId_idx" ON "LayoutDef"("tenantId");
CREATE INDEX IF NOT EXISTS "Record_tenantId_idx" ON "Record"("tenantId");
CREATE INDEX IF NOT EXISTS "Workflow_tenantId_idx" ON "Workflow"("tenantId");
CREATE INDEX IF NOT EXISTS "WorkflowAction_tenantId_idx" ON "WorkflowAction"("tenantId");
CREATE INDEX IF NOT EXISTS "WorkflowLog_tenantId_idx" ON "WorkflowLog"("tenantId");
CREATE INDEX IF NOT EXISTS "ApiUser_tenantId_idx" ON "ApiUser"("tenantId");
CREATE INDEX IF NOT EXISTS "ApiUserScope_tenantId_idx" ON "ApiUserScope"("tenantId");
CREATE INDEX IF NOT EXISTS "Activity_tenantId_idx" ON "Activity"("tenantId");
CREATE INDEX IF NOT EXISTS "Attachment_tenantId_idx" ON "Attachment"("tenantId");
CREATE INDEX IF NOT EXISTS "Comment_tenantId_idx" ON "Comment"("tenantId");
CREATE INDEX IF NOT EXISTS "Notification_tenantId_idx" ON "Notification"("tenantId");
CREATE INDEX IF NOT EXISTS "Announcement_tenantId_idx" ON "Announcement"("tenantId");
CREATE INDEX IF NOT EXISTS "WorkbenchNote_tenantId_idx" ON "WorkbenchNote"("tenantId");
CREATE INDEX IF NOT EXISTS "WorkbenchSchedule_tenantId_idx" ON "WorkbenchSchedule"("tenantId");
CREATE INDEX IF NOT EXISTS "BrowserPushSubscription_tenantId_idx" ON "BrowserPushSubscription"("tenantId");
CREATE INDEX IF NOT EXISTS "TicketReminderRule_tenantId_idx" ON "TicketReminderRule"("tenantId");
CREATE INDEX IF NOT EXISTS "UserPresence_tenantId_idx" ON "UserPresence"("tenantId");
CREATE INDEX IF NOT EXISTS "RefreshToken_tenantId_idx" ON "RefreshToken"("tenantId");
CREATE INDEX IF NOT EXISTS "TwoFactorChallenge_tenantId_idx" ON "TwoFactorChallenge"("tenantId");
CREATE INDEX IF NOT EXISTS "ApprovalFlow_tenantId_idx" ON "ApprovalFlow"("tenantId");
CREATE INDEX IF NOT EXISTS "ApprovalInstance_tenantId_idx" ON "ApprovalInstance"("tenantId");
CREATE INDEX IF NOT EXISTS "KnowledgeDoc_tenantId_idx" ON "KnowledgeDoc"("tenantId");
CREATE INDEX IF NOT EXISTS "KnowledgeIntegration_tenantId_idx" ON "KnowledgeIntegration"("tenantId");
CREATE INDEX IF NOT EXISTS "Setting_tenantId_idx" ON "Setting"("tenantId");
CREATE INDEX IF NOT EXISTS "BiShop_tenantId_idx" ON "BiShop"("tenantId");
CREATE INDEX IF NOT EXISTS "BiFieldMapping_tenantId_idx" ON "BiFieldMapping"("tenantId");
CREATE INDEX IF NOT EXISTS "BiDimensionMapping_tenantId_idx" ON "BiDimensionMapping"("tenantId");
CREATE INDEX IF NOT EXISTS "BiDataset_tenantId_idx" ON "BiDataset"("tenantId");
CREATE INDEX IF NOT EXISTS "BiDataRecord_tenantId_idx" ON "BiDataRecord"("tenantId");
CREATE INDEX IF NOT EXISTS "BiDashboardLayout_tenantId_idx" ON "BiDashboardLayout"("tenantId");
CREATE INDEX IF NOT EXISTS "BiSetting_tenantId_idx" ON "BiSetting"("tenantId");
CREATE INDEX IF NOT EXISTS "BiAnomalyRule_tenantId_idx" ON "BiAnomalyRule"("tenantId");
CREATE INDEX IF NOT EXISTS "BiApiSource_tenantId_idx" ON "BiApiSource"("tenantId");
CREATE INDEX IF NOT EXISTS "BiDashboardDefinition_tenantId_idx" ON "BiDashboardDefinition"("tenantId");
CREATE INDEX IF NOT EXISTS "HrmsDataBinding_tenantId_idx" ON "HrmsDataBinding"("tenantId");
CREATE INDEX IF NOT EXISTS "HrmsPredictionSetting_tenantId_idx" ON "HrmsPredictionSetting"("tenantId");
CREATE INDEX IF NOT EXISTS "HrmsPredictionRun_tenantId_idx" ON "HrmsPredictionRun"("tenantId");
CREATE INDEX IF NOT EXISTS "CostComparisonSetting_tenantId_idx" ON "CostComparisonSetting"("tenantId");
CREATE INDEX IF NOT EXISTS "CostComparisonRun_tenantId_idx" ON "CostComparisonRun"("tenantId");
CREATE INDEX IF NOT EXISTS "HrmsShiftTemplate_tenantId_idx" ON "HrmsShiftTemplate"("tenantId");
CREATE INDEX IF NOT EXISTS "HrmsEmployee_tenantId_idx" ON "HrmsEmployee"("tenantId");
CREATE INDEX IF NOT EXISTS "HrmsSchedule_tenantId_idx" ON "HrmsSchedule"("tenantId");
CREATE INDEX IF NOT EXISTS "HrmsProject_tenantId_idx" ON "HrmsProject"("tenantId");
CREATE INDEX IF NOT EXISTS "HrmsDepartment_tenantId_idx" ON "HrmsDepartment"("tenantId");
CREATE INDEX IF NOT EXISTS "HrmsPosition_tenantId_idx" ON "HrmsPosition"("tenantId");
CREATE INDEX IF NOT EXISTS "HrmsLeaveType_tenantId_idx" ON "HrmsLeaveType"("tenantId");
CREATE INDEX IF NOT EXISTS "HrmsLeave_tenantId_idx" ON "HrmsLeave"("tenantId");
CREATE INDEX IF NOT EXISTS "HrmsPayroll_tenantId_idx" ON "HrmsPayroll"("tenantId");
CREATE INDEX IF NOT EXISTS "HrmsPerformanceRule_tenantId_idx" ON "HrmsPerformanceRule"("tenantId");
CREATE INDEX IF NOT EXISTS "HrmsPerformance_tenantId_idx" ON "HrmsPerformance"("tenantId");
CREATE INDEX IF NOT EXISTS "HrmsAttendanceSession_tenantId_idx" ON "HrmsAttendanceSession"("tenantId");
CREATE INDEX IF NOT EXISTS "HrmsAttendanceSetting_tenantId_idx" ON "HrmsAttendanceSetting"("tenantId");
CREATE INDEX IF NOT EXISTS "HrmsOperationAudit_tenantId_idx" ON "HrmsOperationAudit"("tenantId");
CREATE INDEX IF NOT EXISTS "SystemLicense_tenantId_idx" ON "SystemLicense"("tenantId");
CREATE INDEX IF NOT EXISTS "SlaPolicy_tenantId_idx" ON "SlaPolicy"("tenantId");
CREATE INDEX IF NOT EXISTS "WorkHoursSetting_tenantId_idx" ON "WorkHoursSetting"("tenantId");
CREATE INDEX IF NOT EXISTS "AnalysisCustomField_tenantId_idx" ON "AnalysisCustomField"("tenantId");
CREATE INDEX IF NOT EXISTS "AnalysisDashboardLayout_tenantId_idx" ON "AnalysisDashboardLayout"("tenantId");
CREATE INDEX IF NOT EXISTS "AnalysisKpiSetting_tenantId_idx" ON "AnalysisKpiSetting"("tenantId");
CREATE INDEX IF NOT EXISTS "QualityInspectionTemplate_tenantId_idx" ON "QualityInspectionTemplate"("tenantId");
CREATE INDEX IF NOT EXISTS "QualityInspection_tenantId_idx" ON "QualityInspection"("tenantId");
CREATE INDEX IF NOT EXISTS "ServiceProject_tenantId_idx" ON "ServiceProject"("tenantId");
CREATE INDEX IF NOT EXISTS "ServiceContract_tenantId_idx" ON "ServiceContract"("tenantId");
CREATE INDEX IF NOT EXISTS "PerformanceRule_tenantId_idx" ON "PerformanceRule"("tenantId");
CREATE INDEX IF NOT EXISTS "PerformancePlan_tenantId_idx" ON "PerformancePlan"("tenantId");
CREATE INDEX IF NOT EXISTS "PerformanceSettlement_tenantId_idx" ON "PerformanceSettlement"("tenantId");
CREATE INDEX IF NOT EXISTS "RiskRule_tenantId_idx" ON "RiskRule"("tenantId");
CREATE INDEX IF NOT EXISTS "RiskEvent_tenantId_idx" ON "RiskEvent"("tenantId");
CREATE INDEX IF NOT EXISTS "TrainingCourse_tenantId_idx" ON "TrainingCourse"("tenantId");
CREATE INDEX IF NOT EXISTS "TrainingLesson_tenantId_idx" ON "TrainingLesson"("tenantId");
CREATE INDEX IF NOT EXISTS "TrainingQuestion_tenantId_idx" ON "TrainingQuestion"("tenantId");
CREATE INDEX IF NOT EXISTS "TrainingExam_tenantId_idx" ON "TrainingExam"("tenantId");
CREATE INDEX IF NOT EXISTS "TrainingAttempt_tenantId_idx" ON "TrainingAttempt"("tenantId");
CREATE INDEX IF NOT EXISTS "TrainingScenario_tenantId_idx" ON "TrainingScenario"("tenantId");
CREATE INDEX IF NOT EXISTS "TrainingScenarioRecord_tenantId_idx" ON "TrainingScenarioRecord"("tenantId");
CREATE INDEX IF NOT EXISTS "TrainingLessonProgress_tenantId_idx" ON "TrainingLessonProgress"("tenantId");
CREATE INDEX IF NOT EXISTS "TrainingXpLog_tenantId_idx" ON "TrainingXpLog"("tenantId");
CREATE INDEX IF NOT EXISTS "TrainingBadge_tenantId_idx" ON "TrainingBadge"("tenantId");
CREATE INDEX IF NOT EXISTS "TrainingUserBadge_tenantId_idx" ON "TrainingUserBadge"("tenantId");
CREATE INDEX IF NOT EXISTS "TrainingPathPref_tenantId_idx" ON "TrainingPathPref"("tenantId");
CREATE INDEX IF NOT EXISTS "TrainingPost_tenantId_idx" ON "TrainingPost"("tenantId");
CREATE INDEX IF NOT EXISTS "TrainingComment_tenantId_idx" ON "TrainingComment"("tenantId");

-- ── D. 业务唯一键 → 租户内唯一 ─────────────────────────────────
DROP INDEX IF EXISTS "User_username_key";
CREATE UNIQUE INDEX IF NOT EXISTS "User_tenantId_username_key" ON "User"("tenantId", "username");
DROP INDEX IF EXISTS "User_email_key";
CREATE UNIQUE INDEX IF NOT EXISTS "User_tenantId_email_key" ON "User"("tenantId", "email");
DROP INDEX IF EXISTS "Role_name_key";
CREATE UNIQUE INDEX IF NOT EXISTS "Role_tenantId_name_key" ON "Role"("tenantId", "name");
DROP INDEX IF EXISTS "Team_name_key";
CREATE UNIQUE INDEX IF NOT EXISTS "Team_tenantId_name_key" ON "Team"("tenantId", "name");
DROP INDEX IF EXISTS "EntityDef_name_key";
CREATE UNIQUE INDEX IF NOT EXISTS "EntityDef_tenantId_name_key" ON "EntityDef"("tenantId", "name");
DROP INDEX IF EXISTS "ApprovalFlow_code_key";
CREATE UNIQUE INDEX IF NOT EXISTS "ApprovalFlow_tenantId_code_key" ON "ApprovalFlow"("tenantId", "code");
DROP INDEX IF EXISTS "KnowledgeIntegration_type_key";
CREATE UNIQUE INDEX IF NOT EXISTS "KnowledgeIntegration_tenantId_type_key" ON "KnowledgeIntegration"("tenantId", "type");
DROP INDEX IF EXISTS "Setting_key_key";
CREATE UNIQUE INDEX IF NOT EXISTS "Setting_tenantId_key_key" ON "Setting"("tenantId", "key");
DROP INDEX IF EXISTS "BiShop_shopKey_key";
CREATE UNIQUE INDEX IF NOT EXISTS "BiShop_tenantId_shopKey_key" ON "BiShop"("tenantId", "shopKey");
DROP INDEX IF EXISTS "BiDashboardDefinition_key_key";
CREATE UNIQUE INDEX IF NOT EXISTS "BiDashboardDefinition_tenantId_key_key" ON "BiDashboardDefinition"("tenantId", "key");
DROP INDEX IF EXISTS "HrmsEmployee_employeeNo_key";
CREATE UNIQUE INDEX IF NOT EXISTS "HrmsEmployee_tenantId_employeeNo_key" ON "HrmsEmployee"("tenantId", "employeeNo");
DROP INDEX IF EXISTS "HrmsDepartment_name_key";
CREATE UNIQUE INDEX IF NOT EXISTS "HrmsDepartment_tenantId_name_key" ON "HrmsDepartment"("tenantId", "name");
DROP INDEX IF EXISTS "HrmsPosition_name_key";
CREATE UNIQUE INDEX IF NOT EXISTS "HrmsPosition_tenantId_name_key" ON "HrmsPosition"("tenantId", "name");
DROP INDEX IF EXISTS "HrmsLeaveType_code_key";
CREATE UNIQUE INDEX IF NOT EXISTS "HrmsLeaveType_tenantId_code_key" ON "HrmsLeaveType"("tenantId", "code");
DROP INDEX IF EXISTS "AnalysisCustomField_name_key";
CREATE UNIQUE INDEX IF NOT EXISTS "AnalysisCustomField_tenantId_name_key" ON "AnalysisCustomField"("tenantId", "name");
DROP INDEX IF EXISTS "QualityInspectionTemplate_name_key";
CREATE UNIQUE INDEX IF NOT EXISTS "QualityInspectionTemplate_tenantId_name_key" ON "QualityInspectionTemplate"("tenantId", "name");
DROP INDEX IF EXISTS "ServiceProject_code_key";
CREATE UNIQUE INDEX IF NOT EXISTS "ServiceProject_tenantId_code_key" ON "ServiceProject"("tenantId", "code");
DROP INDEX IF EXISTS "ServiceContract_contractNo_key";
CREATE UNIQUE INDEX IF NOT EXISTS "ServiceContract_tenantId_contractNo_key" ON "ServiceContract"("tenantId", "contractNo");
DROP INDEX IF EXISTS "PerformanceRule_name_key";
CREATE UNIQUE INDEX IF NOT EXISTS "PerformanceRule_tenantId_name_key" ON "PerformanceRule"("tenantId", "name");
DROP INDEX IF EXISTS "PerformancePlan_name_key";
CREATE UNIQUE INDEX IF NOT EXISTS "PerformancePlan_tenantId_name_key" ON "PerformancePlan"("tenantId", "name");
DROP INDEX IF EXISTS "RiskRule_name_key";
CREATE UNIQUE INDEX IF NOT EXISTS "RiskRule_tenantId_name_key" ON "RiskRule"("tenantId", "name");
DROP INDEX IF EXISTS "RiskEvent_fingerprint_key";
CREATE UNIQUE INDEX IF NOT EXISTS "RiskEvent_tenantId_fingerprint_key" ON "RiskEvent"("tenantId", "fingerprint");
DROP INDEX IF EXISTS "TrainingCourse_slug_key";
CREATE UNIQUE INDEX IF NOT EXISTS "TrainingCourse_tenantId_slug_key" ON "TrainingCourse"("tenantId", "slug");
DROP INDEX IF EXISTS "TrainingScenario_slug_key";
CREATE UNIQUE INDEX IF NOT EXISTS "TrainingScenario_tenantId_slug_key" ON "TrainingScenario"("tenantId", "slug");
DROP INDEX IF EXISTS "TrainingBadge_key_key";
CREATE UNIQUE INDEX IF NOT EXISTS "TrainingBadge_tenantId_key_key" ON "TrainingBadge"("tenantId", "key");

COMMIT;

-- ── 验证 ─────────────────────────────────────────────────────
-- SELECT indexname FROM pg_indexes WHERE indexname LIKE '%_tenantId_%_key';  -- 应返回 25 条
-- SELECT count(*) FROM "User" WHERE "tenantId" IS NULL;  -- 应为 0

-- ── 回滚（仅在确认未切 multi 时执行）─────────────────────────
-- DROP INDEX IF EXISTS "User_tenantId_username_key"; CREATE UNIQUE INDEX "User_username_key" ON "User"("username");
-- DROP INDEX IF EXISTS "User_tenantId_email_key"; CREATE UNIQUE INDEX "User_email_key" ON "User"("email");
-- DROP INDEX IF EXISTS "Role_tenantId_name_key"; CREATE UNIQUE INDEX "Role_name_key" ON "Role"("name");
-- DROP INDEX IF EXISTS "Team_tenantId_name_key"; CREATE UNIQUE INDEX "Team_name_key" ON "Team"("name");
-- DROP INDEX IF EXISTS "EntityDef_tenantId_name_key"; CREATE UNIQUE INDEX "EntityDef_name_key" ON "EntityDef"("name");
-- DROP INDEX IF EXISTS "ApprovalFlow_tenantId_code_key"; CREATE UNIQUE INDEX "ApprovalFlow_code_key" ON "ApprovalFlow"("code");
-- DROP INDEX IF EXISTS "KnowledgeIntegration_tenantId_type_key"; CREATE UNIQUE INDEX "KnowledgeIntegration_type_key" ON "KnowledgeIntegration"("type");
-- DROP INDEX IF EXISTS "Setting_tenantId_key_key"; CREATE UNIQUE INDEX "Setting_key_key" ON "Setting"("key");
-- DROP INDEX IF EXISTS "BiShop_tenantId_shopKey_key"; CREATE UNIQUE INDEX "BiShop_shopKey_key" ON "BiShop"("shopKey");
-- DROP INDEX IF EXISTS "BiDashboardDefinition_tenantId_key_key"; CREATE UNIQUE INDEX "BiDashboardDefinition_key_key" ON "BiDashboardDefinition"("key");
-- DROP INDEX IF EXISTS "HrmsEmployee_tenantId_employeeNo_key"; CREATE UNIQUE INDEX "HrmsEmployee_employeeNo_key" ON "HrmsEmployee"("employeeNo");
-- DROP INDEX IF EXISTS "HrmsDepartment_tenantId_name_key"; CREATE UNIQUE INDEX "HrmsDepartment_name_key" ON "HrmsDepartment"("name");
-- DROP INDEX IF EXISTS "HrmsPosition_tenantId_name_key"; CREATE UNIQUE INDEX "HrmsPosition_name_key" ON "HrmsPosition"("name");
-- DROP INDEX IF EXISTS "HrmsLeaveType_tenantId_code_key"; CREATE UNIQUE INDEX "HrmsLeaveType_code_key" ON "HrmsLeaveType"("code");
-- DROP INDEX IF EXISTS "AnalysisCustomField_tenantId_name_key"; CREATE UNIQUE INDEX "AnalysisCustomField_name_key" ON "AnalysisCustomField"("name");
-- DROP INDEX IF EXISTS "QualityInspectionTemplate_tenantId_name_key"; CREATE UNIQUE INDEX "QualityInspectionTemplate_name_key" ON "QualityInspectionTemplate"("name");
-- DROP INDEX IF EXISTS "ServiceProject_tenantId_code_key"; CREATE UNIQUE INDEX "ServiceProject_code_key" ON "ServiceProject"("code");
-- DROP INDEX IF EXISTS "ServiceContract_tenantId_contractNo_key"; CREATE UNIQUE INDEX "ServiceContract_contractNo_key" ON "ServiceContract"("contractNo");
-- DROP INDEX IF EXISTS "PerformanceRule_tenantId_name_key"; CREATE UNIQUE INDEX "PerformanceRule_name_key" ON "PerformanceRule"("name");
-- DROP INDEX IF EXISTS "PerformancePlan_tenantId_name_key"; CREATE UNIQUE INDEX "PerformancePlan_name_key" ON "PerformancePlan"("name");
-- DROP INDEX IF EXISTS "RiskRule_tenantId_name_key"; CREATE UNIQUE INDEX "RiskRule_name_key" ON "RiskRule"("name");
-- DROP INDEX IF EXISTS "RiskEvent_tenantId_fingerprint_key"; CREATE UNIQUE INDEX "RiskEvent_fingerprint_key" ON "RiskEvent"("fingerprint");
-- DROP INDEX IF EXISTS "TrainingCourse_tenantId_slug_key"; CREATE UNIQUE INDEX "TrainingCourse_slug_key" ON "TrainingCourse"("slug");
-- DROP INDEX IF EXISTS "TrainingScenario_tenantId_slug_key"; CREATE UNIQUE INDEX "TrainingScenario_slug_key" ON "TrainingScenario"("slug");
-- DROP INDEX IF EXISTS "TrainingBadge_tenantId_key_key"; CREATE UNIQUE INDEX "TrainingBadge_key_key" ON "TrainingBadge"("key");
