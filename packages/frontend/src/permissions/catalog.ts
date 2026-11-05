import type { EntityDef, IframePageSetting } from '../api';

export const PERMISSION_ACTIONS = [
  'create',
  'read',
  'update',
  'delete',
  'export',
  'assign',
  'share',
] as const;

export type PermissionAction = (typeof PERMISSION_ACTIONS)[number];

export interface PermissionResource {
  key: string;
  label: string;
  group: string;
  description: string;
  actions: PermissionAction[];
  usesDataScope?: boolean;
}

const READ: PermissionAction[] = ['read'];
const MANAGE: PermissionAction[] = ['create', 'read', 'update', 'delete'];
const RECORDS: PermissionAction[] = [
  'create',
  'read',
  'update',
  'delete',
  'export',
  'assign',
  'share',
];

export const SYSTEM_PERMISSION_RESOURCES: PermissionResource[] = [
  { key: 'HrmsManagement', label: '人事管理后台', group: 'HRMS', description: '管理组织、员工、排班、考勤、请假、工资与绩效（需全局范围）', actions: [...MANAGE, 'export'], usesDataScope: true },
  { key: 'Notification', label: '通知中心', group: '工作台', description: '查看和处理系统通知', actions: ['read', 'update'] },
  { key: 'Entity', label: '实体管理', group: '实体与工单', description: '创建实体、字段、布局及实体配置', actions: MANAGE },
  { key: 'Attachment', label: '附件', group: '实体与工单', description: '上传、查看和删除实体附件', actions: ['create', 'read', 'delete'] },
  { key: 'Comment', label: '评论与协作', group: '实体与工单', description: '查看、添加、编辑和删除记录评论', actions: MANAGE },
  { key: 'Activity', label: '活动记录', group: '实体与工单', description: '查看实体和工单的操作活动', actions: READ },
  { key: 'Workflow', label: '工作流', group: '自动化', description: '配置、启停和删除工作流', actions: MANAGE },
  { key: 'BiDashboard', label: '数据看板', group: '数据看板', description: '查看和维护运营、客服及自定义看板', actions: [...MANAGE, 'export', 'share'] },
  { key: 'BiDashboardLayout', label: '看板实体与布局', group: '数据看板', description: '维护自定义看板入口、布局和默认配置', actions: MANAGE },
  { key: 'BiShop', label: '店铺管理', group: '数据看板', description: '维护看板使用的店铺和平台信息', actions: MANAGE },
  { key: 'BiDataset', label: '数据集管理', group: '数据看板', description: '上传、查看、导出和删除看板数据集', actions: [...MANAGE, 'export'] },
  { key: 'BiDataRecord', label: '看板数据明细', group: '数据看板', description: '查看、编辑、删除和导出数据明细', actions: ['read', 'update', 'delete', 'export'] },
  { key: 'BiConfig', label: '数据配置', group: '数据看板', description: '配置字段映射、指标、异常规则和看板实体', actions: MANAGE },
  { key: 'BiApiSource', label: '第三方数据源', group: '数据看板', description: '配置、测试和同步第三方 API 数据源', actions: MANAGE },
  { key: 'HrmsPrediction', label: '人力测算', group: 'HRMS', description: '查看历史数据并执行人力测算', actions: ['read', 'create', 'update'] },
  { key: 'HrmsDataSource', label: 'HRMS 数据接入', group: 'HRMS', description: '配置并同步人力测算数据来源', actions: MANAGE },
  { key: 'HrmsAttendance', label: '考勤与工时', group: 'HRMS', description: '查看在线状态、工时统计和上下线明细', actions: ['read', 'update', 'export'] },
  { key: 'HrmsSchedule', label: '排班管理', group: 'HRMS', description: '维护员工档案、班次和排班导入', actions: [...MANAGE, 'export'] },
  { key: 'HrmsAudit', label: '员工操作日志', group: 'HRMS', description: '查看员工页面访问、操作和签到签退审计', actions: ['read'] },
  { key: 'CostComparison', label: '成本测算中心', group: 'HRMS', description: '配置参数及自定义成本结构，测算自营与外包客服成本，支持按月保存、对比和快照', actions: ['read', 'update', 'create', 'export'] },
  { key: 'CustomerOperationsDashboard', label: '客服运营总览', group: '客服运营', description: '查看质检、响应、工单、满意度、风险、人力、工时综合看板', actions: ['read'] },
  { key: 'QualityInspection', label: '客服质检考核', group: '客服运营', description: '维护质检模板、客服评分和质检达成数据', actions: MANAGE },
  { key: 'ProjectContract', label: '项目与合同', group: '客服运营', description: '维护客服项目、合同金额和续约提醒', actions: MANAGE },
  { key: 'PerformanceSettlement', label: '绩效与结算', group: '客服运营', description: '配置绩效扣分扣款规则、计算绩效并完成结算', actions: MANAGE },
  { key: 'RiskControl', label: '数据风控', group: '客服运营', description: '配置 BI 字段、工单 SLA 等风险规则并处理风险待办', actions: MANAGE },
  { key: 'User', label: '用户管理', group: '系统管理', description: '维护系统账号及角色分配', actions: [...MANAGE, 'assign'] },
  { key: 'Role', label: '角色权限', group: '系统管理', description: '维护角色及其功能、数据权限', actions: MANAGE },
  { key: 'Team', label: '团队管理', group: '系统管理', description: '维护团队及团队成员', actions: [...MANAGE, 'assign'] },
  { key: 'ApiUser', label: 'API 用户', group: '系统管理', description: '维护外部 API 账号及访问范围', actions: MANAGE },
  { key: 'Setting', label: '系统设置', group: '系统管理', description: '维护导航、附件、提醒和其他系统设置', actions: ['read', 'update'] },
  { key: 'Approval', label: '审批中心', group: '工作协作', description: '发起、查看和处理分级审批申请与流程', actions: ['create', 'read', 'update', 'delete'], usesDataScope: true },
  { key: 'KnowledgeBase', label: '知识库', group: '工作协作', description: '创建和维护知识库文档与文件夹结构', actions: ['create', 'read', 'update', 'delete'], usesDataScope: true },
  { key: 'Training', label: '培训学院管理', group: '工作协作', description: '管理培训课程、题库、试卷与学习者数据', actions: MANAGE },
  { key: 'GuideFlow', label: '流程编排', group: '工作协作', description: '配置并下发客服标准流程，查看执行情况', actions: MANAGE },
];

export function iframePermissionKey(pageKey: string) {
  return `Iframe:${pageKey}`;
}

export function buildPermissionResources(
  entities: EntityDef[],
  iframePages: IframePageSetting[],
): PermissionResource[] {
  const resources = [...SYSTEM_PERMISSION_RESOURCES];
  const known = new Set(resources.map((item) => item.key));

  entities.forEach((entity) => {
    if (known.has(entity.name)) return;
    known.add(entity.name);
    resources.push({
      key: entity.name,
      label: entity.labelPlural || entity.label || entity.name,
      group: '业务实体',
      description: `管理“${entity.label || entity.name}”的数据记录`,
      actions: RECORDS,
      usesDataScope: true,
    });
  });

  iframePages.forEach((page) => {
    const key = iframePermissionKey(page.key);
    if (known.has(key)) return;
    known.add(key);
    resources.push({
      key,
      label: page.name,
      group: '嵌入网页',
      description: `访问嵌入网页 /iframe/${page.key}`,
      actions: READ,
    });
  });

  return resources;
}
