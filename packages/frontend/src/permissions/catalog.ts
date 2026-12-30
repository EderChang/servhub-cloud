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
  /** 动作的业务化名称，缺省用 ACTION_LABELS 的通用名称 */
  actionLabels?: Partial<Record<PermissionAction, string>>;
  /** 动作的具体能力说明，在权限矩阵中悬停展示 */
  actionHints?: Partial<Record<PermissionAction, string>>;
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
  { key: 'HrmsManagement', label: '人事管理后台', group: 'HRMS', description: '管理组织、员工、排班、考勤、请假、工资与绩效（数据范围需为 团队/全部 才能生效）', actions: [...MANAGE, 'export'], usesDataScope: true },
  { key: 'Notification', label: '通知中心', group: '工作台', description: '查看和处理系统通知', actions: ['read', 'update'] },
  { key: 'Entity', label: '实体管理', group: '实体与工单', description: '创建实体、字段、布局及实体配置', actions: MANAGE },
  { key: 'Attachment', label: '附件', group: '实体与工单', description: '上传、查看和删除实体附件', actions: ['create', 'read', 'delete'] },
  { key: 'Comment', label: '评论与协作', group: '实体与工单', description: '查看、添加、编辑和删除记录评论', actions: MANAGE },
  { key: 'Activity', label: '活动记录', group: '实体与工单', description: '查看实体和工单的操作活动', actions: READ },
  { key: 'Workflow', label: '工作流', group: '自动化', description: '配置、启停和删除工作流', actions: MANAGE },
  { key: 'BiDashboard', label: '数据看板', group: '数据看板', description: '查看和维护运营、项目及自定义看板', actions: [...MANAGE, 'export', 'share'] },
  { key: 'BiDashboardLayout', label: '看板实体与布局', group: '数据看板', description: '维护自定义看板入口、布局和默认配置', actions: MANAGE },
  { key: 'BiShop', label: '店铺管理', group: '数据看板', description: '维护看板使用的店铺和平台信息', actions: MANAGE },
  { key: 'BiApiSource', label: '第三方数据源', group: '数据看板', description: '配置、测试和同步第三方 API 数据源', actions: MANAGE },
  { key: 'Analysis', label: '项目效能分析', group: '数据看板', description: '查看效能分析看板，配置 KPI、SLA 策略、工时与自定义计算字段', actions: MANAGE },
  { key: 'HrmsPrediction', label: '人力测算', group: 'HRMS', description: '查看历史数据并执行人力测算', actions: ['read', 'create', 'update'] },
  { key: 'HrmsDataSource', label: 'HRMS 数据接入', group: 'HRMS', description: '配置并同步人力测算数据来源', actions: MANAGE },
  { key: 'HrmsAttendance', label: '考勤与工时', group: 'HRMS', description: '查看在线状态、工时统计和上下线明细', actions: ['read', 'update', 'export'] },
  { key: 'HrmsSchedule', label: '排班管理', group: 'HRMS', description: '维护员工档案、班次和排班导入', actions: [...MANAGE, 'export'] },
  { key: 'HrmsAudit', label: '员工操作日志', group: 'HRMS', description: '查看员工页面访问、操作和签到签退审计', actions: ['read'] },
  { key: 'CostComparison', label: '成本测算中心', group: 'HRMS', description: '配置参数及自定义成本结构，测算自营与外包人员成本，支持按月保存、对比和快照', actions: ['read', 'update', 'create', 'export'] },
  { key: 'CustomerOperationsDashboard', label: '项目运营总览', group: '项目运营', description: '查看质检、响应、工单、满意度、风险、人力、工时综合看板', actions: ['read'] },
  { key: 'QualityInspection', label: '项目质检考核', group: '项目运营', description: '维护质检模板、成员评分和质检达成数据', actions: MANAGE },
  { key: 'ProjectContract', label: '项目与合同', group: '项目运营', description: '维护服务项目、合同金额和续约提醒', actions: MANAGE },
  { key: 'PerformanceSettlement', label: '绩效与结算', group: '项目运营', description: '配置绩效扣分扣款规则、计算绩效并完成结算', actions: MANAGE },
  { key: 'RiskControl', label: '数据风控', group: '项目运营', description: '配置 BI 字段、工单 SLA 等风险规则并处理风险待办', actions: MANAGE },
  { key: 'Ticket', label: '工单中心', group: '实体与工单', description: '查看与处理客户工单', actions: ['create', 'read', 'update', 'delete'], usesDataScope: true },
  { key: 'Todo', label: '待办任务', group: '工作协作', description: '查看和处理自己的待办（下发待办需要 Todo 创建权限）', actions: ['create', 'read', 'update', 'delete'] },
  { key: 'Announcement', label: '公告通知', group: '工作台', description: '发布公告并管理确认情况', actions: MANAGE },
  { key: 'Dashboard', label: '工作台仪表盘', group: '工作台', description: '查看首页考勤、日程、待办等仪表盘数据', actions: READ },
  { key: 'User', label: '用户管理', group: '系统管理', description: '维护系统账号及角色分配', actions: [...MANAGE, 'assign'] },
  { key: 'Role', label: '角色权限', group: '系统管理', description: '维护角色及其功能、数据权限', actions: MANAGE },
  { key: 'Team', label: '团队管理', group: '系统管理', description: '维护团队及团队成员', actions: [...MANAGE, 'assign'] },
  { key: 'ApiUser', label: 'API 用户', group: '系统管理', description: '维护外部 API 账号及访问范围', actions: MANAGE },
  { key: 'Setting', label: '系统设置', group: '系统管理', description: '维护导航、附件、提醒和其他系统设置', actions: ['read', 'update'] },
  { key: 'Approval', label: '审批中心', group: '工作协作', description: '发起、查看和处理分级审批申请与流程', actions: ['create', 'read', 'update', 'delete'], usesDataScope: true },
  {
    key: 'LiveChat',
    label: '在线接待',
    group: '工作协作',
    description:
      '查看咨询会话与接待报表、接入接待并回复、发起工单、维护快捷回复和咨询窗口配置；是否在线接单由签到状态决定',
    actions: ['create', 'read', 'update', 'delete'],
    actionLabels: {
      create: '新建快捷回复',
      read: '会话与报表',
      update: '接待与回复',
      delete: '删除快捷回复',
    },
    actionHints: {
      create: '新建快捷回复话术',
      read: '查看咨询会话列表与聊天记录、接待 KPI、客服报表与数据明细、客户字段配置、接待设置',
      update: '接入会话、发送回复、转接与结束会话、发起工单并关联工单、修改咨询窗口字段与接待设置',
      delete: '删除已有快捷回复',
    },
  },
  { key: 'KnowledgeBase', label: '知识库', group: '工作协作', description: '创建和维护知识库文档与文件夹结构', actions: ['create', 'read', 'update', 'delete'], usesDataScope: true },
  { key: 'Training', label: '培训学院管理', group: '工作协作', description: '管理培训课程、题库、试卷与学习者数据', actions: MANAGE },
  { key: 'GuideFlow', label: '流程编排', group: '工作协作', description: '配置并下发标准工作流程，查看执行情况', actions: MANAGE },
];

export function iframePermissionKey(pageKey: string) {
  return `Iframe:${pageKey}`;
}

/**
 * 合并权限资源：
 * 1. 系统预置目录（catalog.ts 维护中文标签）；
 * 2. 动态业务实体与嵌入网页；
 * 3. 后端 /roles/permission-catalog 自动扫描结果 —— 任何新模块只要挂了
 *    @RequirePermissions 就会被收录，漏配中文标签时也能出现在矩阵里，
 *    保证「新增功能自动进权限清单」。
 */
export function buildPermissionResources(
  entities: EntityDef[],
  iframePages: IframePageSetting[],
  scanned?: Array<{ entity: string; actions: string[] }>,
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

  (scanned ?? []).forEach(({ entity, actions }) => {
    if (known.has(entity)) {
      // 已在目录里的实体，把后端实际用到但目录没列的动作补上
      const hit = resources.find((r) => r.key === entity);
      if (hit) {
        actions.forEach((a) => {
          if (!hit.actions.includes(a as PermissionAction)) {
            hit.actions.push(a as PermissionAction);
          }
        });
      }
      return;
    }
    known.add(entity);
    resources.push({
      key: entity,
      label: entity,
      group: '自动发现',
      description: '由后端自动扫描收录的功能权限（可正常授予）',
      actions: actions as PermissionAction[],
      usesDataScope: true,
    });
  });

  return resources;
}
