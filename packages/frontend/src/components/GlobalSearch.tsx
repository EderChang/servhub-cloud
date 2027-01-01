import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useI18n } from '../i18n';
import { Button, Empty, Input, Modal, Spin, Tag, Tooltip, Typography } from 'antd';
import type { InputRef } from 'antd';
import { BookOutlined, EnterOutlined, SearchOutlined } from '@ant-design/icons';
import { useNavigate } from 'react-router-dom';
import { knowledgeApi, type KnowledgeListItem } from '../api';
import { useAuthStore } from '../stores/auth';
import { formatDateTime } from '../utils';

const { Text } = Typography;

export interface SearchFeature {
  key: string;
  /** 菜单上的名字 */
  label: string;
  /** 跳转地址（菜单 key 就是路由） */
  path: string;
  /** 一级分组名，用于展示层级 */
  group: string;
  /** 完整面包屑，例如「运营管理 / 质检」 */
  breadcrumb: string;
  /** 额外检索关键词（别名、功能说明，例如「打卡 工时 排班」） */
  keywords?: string[];
  /** 可选的权限校验：不填沿用菜单已有的权限过滤 */
  permission?: { entity: string; action: string };
}

/**
 * 侧边菜单之外的功能入口（页面内页签、二级模块与常用操作）。
 * 全局搜索需要覆盖「所有功能」，而不仅是出现在侧栏的一级菜单；
 * 这些入口按路由直达，同时标注权限项，无权限的用户不会搜到。
 */
const DEEP_FEATURE_SHORTCUTS: SearchFeature[] = [
  { key: '/hrms/manage/overview', label: '人事总览', path: '/hrms/manage/overview', group: 'HRMS', breadcrumb: 'HRMS / 人事管理 / 人事总览', keywords: ['人员总览', '人力看板', '组织概览'], permission: { entity: 'HrmsManagement', action: 'read' } },
  { key: '/hrms/manage/projects', label: '项目管理（人事）', path: '/hrms/manage/projects', group: 'HRMS', breadcrumb: 'HRMS / 人事管理 / 项目管理', keywords: ['排班项目', '人事项目', '项目分配'], permission: { entity: 'HrmsManagement', action: 'read' } },
  { key: '/hrms/manage/employees', label: '员工管理', path: '/hrms/manage/employees', group: 'HRMS', breadcrumb: 'HRMS / 人事管理 / 员工管理', keywords: ['花名册', '员工档案', '入职', '工号', '账号同步'], permission: { entity: 'HrmsManagement', action: 'read' } },
  { key: '/hrms/manage/departments', label: '部门管理', path: '/hrms/manage/departments', group: 'HRMS', breadcrumb: 'HRMS / 人事管理 / 部门管理', keywords: ['组织架构', '部门'], permission: { entity: 'HrmsManagement', action: 'read' } },
  { key: '/hrms/manage/positions', label: '岗位管理', path: '/hrms/manage/positions', group: 'HRMS', breadcrumb: 'HRMS / 人事管理 / 岗位管理', keywords: ['岗位', '底薪', '职级'], permission: { entity: 'HrmsManagement', action: 'read' } },
  { key: '/hrms/manage/schedules', label: '排班管理', path: '/hrms/manage/schedules', group: 'HRMS', breadcrumb: 'HRMS / 人事管理 / 排班管理', keywords: ['排班表', '班次', '导入排班', '轮班'], permission: { entity: 'HrmsManagement', action: 'read' } },
  { key: '/hrms/manage/attendance', label: '考勤管理', path: '/hrms/manage/attendance', group: 'HRMS', breadcrumb: 'HRMS / 人事管理 / 考勤管理', keywords: ['打卡', '迟到', '工时', '在线看板', '上下线明细', '考勤申诉', '补卡', '加班'], permission: { entity: 'HrmsManagement', action: 'read' } },
  { key: '/hrms/manage/leaves', label: '请假管理', path: '/hrms/manage/leaves', group: 'HRMS', breadcrumb: 'HRMS / 人事管理 / 请假管理', keywords: ['年假', '病假', '事假', '假期余额'], permission: { entity: 'HrmsManagement', action: 'read' } },
  { key: '/hrms/manage/payrolls', label: '工资管理', path: '/hrms/manage/payrolls', group: 'HRMS', breadcrumb: 'HRMS / 人事管理 / 工资管理', keywords: ['薪酬', '工资条', '五险一金', '社保', '公积金', '个税', '发放'], permission: { entity: 'HrmsManagement', action: 'read' } },
  { key: '/hrms/manage/performance', label: '绩效管理', path: '/hrms/manage/performance', group: 'HRMS', breadcrumb: 'HRMS / 人事管理 / 绩效管理', keywords: ['绩效评分', '考核', '奖金'], permission: { entity: 'HrmsManagement', action: 'read' } },
  { key: '/hrms/manage/reports', label: '报表中心（人事）', path: '/hrms/manage/reports', group: 'HRMS', breadcrumb: 'HRMS / 人事管理 / 报表中心', keywords: ['人事报表', '导出', '花名册导出'], permission: { entity: 'HrmsManagement', action: 'read' } },
  { key: '/hrms/manage/settings', label: '人事设置', path: '/hrms/manage/settings', group: 'HRMS', breadcrumb: 'HRMS / 人事管理 / 人事设置', keywords: ['考勤设置', '打卡截图', '工时模式', '社保比例'], permission: { entity: 'HrmsManagement', action: 'read' } },
  { key: '/hrms/self', label: '员工自助', path: '/hrms/self', group: 'HRMS', breadcrumb: 'HRMS / 员工自助', keywords: ['我的工资条', '工资条确认', '补卡', '加班申请', '出差', '外勤', '考勤申诉', '假期余额', '年假', '我的合同'] },
  { key: '/hrms/prediction', label: '人力测算', path: '/hrms/prediction', group: 'HRMS', breadcrumb: 'HRMS / 人力测算', keywords: ['人力预测', '排班人力', 'Erlang C', '电商客服', '呼叫中心'], permission: { entity: 'HrmsPrediction', action: 'read' } },
  { key: '/hrms/data-sources', label: '数据接入（人力测算）', path: '/hrms/data-sources', group: 'HRMS', breadcrumb: 'HRMS / 数据接入', keywords: ['BI 数据集', '测算数据源'], permission: { entity: 'HrmsDataSource', action: 'read' } },
  { key: '/hrms/audits', label: '员工操作日志', path: '/hrms/audits', group: 'HRMS', breadcrumb: 'HRMS / 员工操作日志', keywords: ['审计', '操作记录'], permission: { entity: 'HrmsAudit', action: 'read' } },
  { key: '/cost-comparison', label: '成本测算中心', path: '/cost-comparison', group: 'HRMS', breadcrumb: 'HRMS / 成本测算中心', keywords: ['人力成本', '自营外包', '成本对比'], permission: { entity: 'CostComparison', action: 'read' } },
  { key: '/cost-comparison/trend', label: '月份成本对比', path: '/cost-comparison/trend', group: 'HRMS', breadcrumb: 'HRMS / 月份成本对比', keywords: ['成本趋势', '月度成本'], permission: { entity: 'CostComparison', action: 'read' } },
  { key: '/workbench', label: '工作台首页', path: '/', group: '工作台', breadcrumb: '工作台', keywords: ['首页', '我的考勤', '我的待办', '我的薪酬', '我的班表', '我的请假'] },
  { key: '/todos', label: '待办任务', path: '/todos', group: '工作协作', breadcrumb: '工作协作 / 待办任务', keywords: ['待办', '任务', '我的待办'], permission: { entity: 'Dashboard', action: 'read' } },
  { key: '/approval', label: '审批中心', path: '/approval', group: '工作协作', breadcrumb: '工作协作 / 审批中心', keywords: ['审批', '待我审批', '我发起的'], permission: { entity: 'Approval', action: 'read' } },
  { key: '/knowledge', label: '知识库', path: '/knowledge', group: '工作协作', breadcrumb: '工作协作 / 知识库', keywords: ['文档', '知识', '搜索文档'], permission: { entity: 'KnowledgeBase', action: 'read' } },
  { key: '/tickets/new', label: '新建工单', path: '/tickets/new', group: '实体与工单', breadcrumb: '实体与工单 / 工单 / 新建工单', keywords: ['工单', 'OCR 识别', '新建'], permission: { entity: 'Ticket', action: 'create' } },
  { key: '/tickets/routing', label: '工单路由', path: '/tickets/routing', group: '实体与工单', breadcrumb: '实体与工单 / 工单 / 工单路由', keywords: ['工单路由', '自动派单', '路由规则', '自动分配'], permission: { entity: 'Ticket', action: 'read' } },
  { key: '/tickets', label: '工单列表', path: '/tickets', group: '实体与工单', breadcrumb: '实体与工单 / 工单', keywords: ['工单中心', '工单处理'], permission: { entity: 'Ticket', action: 'read' } },
  { key: '/operations/workspace', label: '项目工作台', path: '/operations/workspace', group: '运营管理', breadcrumb: '运营管理 / 项目工作台', keywords: ['项目看板', '健康度', '里程碑', '项目任务'], permission: { entity: 'ProjectContract', action: 'read' } },
  { key: '/operations/projects', label: '项目与合同', path: '/operations/projects', group: '运营管理', breadcrumb: '运营管理 / 项目与合同', keywords: ['项目', '合同', '里程碑', '任务', '项目成员', '工时登记'], permission: { entity: 'ProjectContract', action: 'read' } },
  { key: '/operations/quality', label: '项目质检考核', path: '/operations/quality', group: '运营管理', breadcrumb: '运营管理 / 项目质检考核', keywords: ['质检', '质量检查'], permission: { entity: 'QualityInspection', action: 'read' } },
  { key: '/operations/performance', label: '绩效与结算', path: '/operations/performance', group: '运营管理', breadcrumb: '运营管理 / 绩效与结算', keywords: ['项目绩效', '结算', '扣款规则'], permission: { entity: 'PerformanceSettlement', action: 'read' } },
  { key: '/operations/risk', label: '数据风控', path: '/operations/risk', group: '运营管理', breadcrumb: '运营管理 / 数据风控', keywords: ['风险', 'SLA', '风控待办'], permission: { entity: 'RiskControl', action: 'read' } },
  { key: '/bi-center', label: 'BI 工作台', path: '/bi-center', group: '数据看板', breadcrumb: '数据看板 / BI 工作台', keywords: ['数据看板', '仪表板', '图表', 'BI'], permission: { entity: 'BiDashboard', action: 'read' } },
  { key: '/bi-center/connectors', label: '数据源（BI）', path: '/bi-center/connectors', group: '数据看板', breadcrumb: '数据看板 / 数据源', keywords: ['数据连接', '数据库', 'API 数据源'], permission: { entity: 'BiDashboard', action: 'read' } },
  { key: '/bi-center/tables', label: '数据集（BI）', path: '/bi-center/tables', group: '数据看板', breadcrumb: '数据看板 / 数据集', keywords: ['数据表', '导入 Excel'], permission: { entity: 'BiDashboard', action: 'read' } },
  { key: '/bi-center/charts', label: '图表（BI）', path: '/bi-center/charts', group: '数据看板', breadcrumb: '数据看板 / 图表', keywords: ['可视化', '图表设计'], permission: { entity: 'BiDashboard', action: 'read' } },
  { key: '/bi-center/boards', label: '仪表板（BI）', path: '/bi-center/boards', group: '数据看板', breadcrumb: '数据看板 / 仪表板', keywords: ['看板', '大屏'], permission: { entity: 'BiDashboard', action: 'read' } },
  { key: '/bi-center/insight', label: '数据洞察（BI）', path: '/bi-center/insight', group: '数据看板', breadcrumb: '数据看板 / 数据洞察', keywords: ['数据洞察', '取数', '即席分析', '自助取数', '数据查询'], permission: { entity: 'BiDashboard', action: 'read' } },
  { key: '/bi-center/shares', label: '分享管理（BI）', path: '/bi-center/shares', group: '数据看板', breadcrumb: '数据看板 / 分享管理', keywords: ['分享链接', '公开分享'], permission: { entity: 'BiDashboard', action: 'read' } },
  { key: '/analysis', label: '项目效能看板', path: '/analysis', group: '效能分析', breadcrumb: '效能分析 / 项目效能看板', keywords: ['效能', 'KPI', '分析'], permission: { entity: 'Analysis', action: 'read' } },
  { key: '/livechat-reports', label: '在线客服看板', path: '/livechat-reports', group: '效能分析', breadcrumb: '效能分析 / 在线客服看板', keywords: ['客服', '报表', '会话', '满意度', '首响'], permission: { entity: 'LiveChat', action: 'read' } },
  { key: '/training', label: '培训学院首页', path: '/training', group: '培训学院', breadcrumb: '培训学院 / 学院首页', keywords: ['培训', '学习'] },
  { key: '/training/courses', label: '课程学习', path: '/training/courses', group: '培训学院', breadcrumb: '培训学院 / 课程学习', keywords: ['课程', '学习'] },
  { key: '/training/practice', label: '刷题练习', path: '/training/practice', group: '培训学院', breadcrumb: '培训学院 / 刷题练习', keywords: ['题库', '练习'] },
  { key: '/training/exams', label: '认证考试', path: '/training/exams', group: '培训学院', breadcrumb: '培训学院 / 认证考试', keywords: ['考试', '认证'] },
  { key: '/training/scenarios', label: '实战演练', path: '/training/scenarios', group: '培训学院', breadcrumb: '培训学院 / 实战演练', keywords: ['演练', '话术'] },
  { key: '/training/progress', label: '我的成长', path: '/training/progress', group: '培训学院', breadcrumb: '培训学院 / 我的成长', keywords: ['学习进度'] },
  { key: '/training/achievements', label: '成就徽章', path: '/training/achievements', group: '培训学院', breadcrumb: '培训学院 / 成就徽章', keywords: ['徽章', '成就'] },
  { key: '/training/community', label: '学习社区', path: '/training/community', group: '培训学院', breadcrumb: '培训学院 / 学习社区', keywords: ['社区', '讨论'] },
  { key: '/training/leaderboard', label: '排行榜', path: '/training/leaderboard', group: '培训学院', breadcrumb: '培训学院 / 排行榜', keywords: ['排名', '榜单'] },
  { key: '/training/certificates', label: '我的证书', path: '/training/certificates', group: '培训学院', breadcrumb: '培训学院 / 我的证书', keywords: ['证书', '电子证书'] },
  { key: '/training/tasks', label: '我的培训任务', path: '/training/tasks', group: '培训学院', breadcrumb: '培训学院 / 我的培训任务', keywords: ['培训任务'] },
  { key: '/training/admin', label: '培训管理', path: '/training/admin', group: '培训学院', breadcrumb: '培训学院 / 培训管理', keywords: ['课程管理', '题库管理', '培训后台'], permission: { entity: 'Training', action: 'read' } },
  { key: '/users', label: '用户管理', path: '/users', group: '管理', breadcrumb: '管理 / 用户管理', keywords: ['账号', '用户', '重置密码'], permission: { entity: 'User', action: 'read' } },
  { key: '/roles', label: '角色权限', path: '/roles', group: '管理', breadcrumb: '管理 / 角色权限', keywords: ['权限', '角色', '功能权限'], permission: { entity: 'Role', action: 'read' } },
  { key: '/teams', label: '团队管理', path: '/teams', group: '管理', breadcrumb: '管理 / 团队管理', keywords: ['团队', '成员'], permission: { entity: 'Team', action: 'read' } },
  { key: '/api-users', label: 'API 用户', path: '/api-users', group: '管理', breadcrumb: '管理 / API 用户', keywords: ['API', '接口账号'], permission: { entity: 'ApiUser', action: 'read' } },
  { key: '/workflows', label: '工作流', path: '/workflows', group: '管理', breadcrumb: '管理 / 工作流', keywords: ['自动化', '工作流'], permission: { entity: 'Workflow', action: 'read' } },
  { key: '/settings', label: '系统设置', path: '/settings', group: '管理', breadcrumb: '管理 / 系统设置', keywords: ['导航设置', 'OCR 识别', '水印', '邮件', '附件', '清理', '会话安全', '双因素'], permission: { entity: 'Setting', action: 'read' } },
  { key: '/entities', label: '实体管理', path: '/entities', group: '实体', breadcrumb: '实体 / 实体管理', keywords: ['实体', '字段', '表单布局', 'OCR 映射'], permission: { entity: 'Entity', action: 'read' } },
  { key: '/guide', label: '流程中心', path: '/guide', group: '工作协作', breadcrumb: '工作协作 / 流程中心', keywords: ['流程助手', '引导', '流程编排'], permission: { entity: 'GuideFlow', action: 'read' } },
];

/** 从 antd MenuItem 的 label（可能是 <Link>text</Link>）里取出纯文本 */
function reactNodeText(node: unknown): string {
  if (node === null || node === undefined || typeof node === 'boolean') return '';
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(reactNodeText).join('');
  if (typeof node === 'object' && 'props' in (node as Record<string, unknown>)) {
    return reactNodeText((node as { props?: { children?: unknown } }).props?.children);
  }
  return '';
}

/**
 * 把侧边菜单拍平成可搜索的功能清单。
 * 直接复用 MainLayout 构造好的 menuItems，因此导航设置里的改名/隐藏、
 * 以及按权限过滤的结果都会自动同步，不需要维护第二份菜单表。
 */
export function flattenMenuFeatures(items: unknown[], trail: string[] = []): SearchFeature[] {
  const out: SearchFeature[] = [];
  for (const raw of items ?? []) {
    if (!raw || typeof raw !== 'object') continue;
    const item = raw as { key?: unknown; label?: unknown; children?: unknown[] };
    const key = String(item.key ?? '');
    const label = reactNodeText(item.label).trim();
    if (Array.isArray(item.children) && item.children.length > 0) {
      out.push(...flattenMenuFeatures(item.children, [...trail, label].filter(Boolean)));
      continue;
    }
    if (!key.startsWith('/')) continue;
    out.push({
      key,
      label: label || key,
      path: key,
      group: trail[0] ?? '',
      breadcrumb: [...trail, label].filter(Boolean).join(' / ') || label,
    });
  }
  return out;
}

interface GlobalSearchProps {
  features: SearchFeature[];
  compact?: boolean;
}

/**
 * 页眉全局搜索：一个入口同时搜「功能菜单」和「知识库」。
 *
 * - ⌘K / Ctrl+K 唤起；↑↓ 选择，Enter 打开，Esc 关闭
 * - 功能：复用侧边菜单（已按权限过滤），回车直接跳转
 * - 知识：调用 /knowledge 列表接口（标题+正文+分类+标签），回车进知识库并打开该篇
 */
export default function GlobalSearch({ features, compact }: GlobalSearchProps) {
  const { t } = useI18n();
  const navigate = useNavigate();
  const hasPermission = useAuthStore((state) => state.hasPermission);
  const hasRole = useAuthStore((state) => state.hasRole);
  const canReadKnowledge = hasPermission('KnowledgeBase', 'read');

  const [open, setOpen] = useState(false);
  const [keyword, setKeyword] = useState('');
  const [docs, setDocs] = useState<KnowledgeListItem[]>([]);
  const [docLoading, setDocLoading] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef<InputRef>(null);

  const close = useCallback(() => {
    setOpen(false);
    setKeyword('');
    setDocs([]);
    setActiveIndex(0);
  }, []);

  const openSearch = useCallback(() => {
    setOpen(true);
    setActiveIndex(0);
  }, []);

  // ⌘K / Ctrl+K
  useEffect(() => {
    const handler = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        setOpen((prev) => (prev ? false : true));
        setKeyword('');
        setDocs([]);
        setActiveIndex(0);
      }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, []);

  useEffect(() => {
    if (open) {
      const timer = window.setTimeout(() => inputRef.current?.focus(), 30);
      return () => window.clearTimeout(timer);
    }
    return undefined;
  }, [open]);

  // 知识库检索（防抖）
  useEffect(() => {
    if (!open) return undefined;
    const kw = keyword.trim();
    if (!kw || !canReadKnowledge) {
      setDocs([]);
      setDocLoading(false);
      return undefined;
    }
    let cancelled = false;
    const timer = window.setTimeout(() => {
      setDocLoading(true);
      knowledgeApi
        .list({ search: kw, pageSize: 6, page: 1 })
        .then((result) => {
          if (!cancelled) setDocs(result.items ?? []);
        })
        .catch(() => {
          if (!cancelled) setDocs([]);
        })
        .finally(() => {
          if (!cancelled) setDocLoading(false);
        });
    }, 250);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [keyword, open, canReadKnowledge]);

  // 合并侧边菜单与页面内深层功能入口，按权限过滤并去重
  const allFeatures = useMemo(() => {
    const isAdmin = hasRole('admin');
    const map = new Map<string, SearchFeature>();
    features.forEach((item) => map.set(item.path, item));
    DEEP_FEATURE_SHORTCUTS.forEach((item) => {
      if (item.permission && !isAdmin && !hasPermission(item.permission.entity, item.permission.action)) return;
      if (!map.has(item.path)) map.set(item.path, item);
    });
    return Array.from(map.values());
  }, [features, hasPermission, hasRole]);

  const featureHits = useMemo(() => {
    const kw = keyword.trim().toLowerCase();
    const matched = kw
      ? allFeatures.filter((item) =>
          item.breadcrumb.toLowerCase().includes(kw) ||
          item.path.toLowerCase().includes(kw) ||
          item.label.toLowerCase().includes(kw) ||
          (item.keywords ?? []).some((word) => word.toLowerCase().includes(kw)),
        )
      : allFeatures;
    return matched.slice(0, 12);
  }, [allFeatures, keyword]);

  const total = featureHits.length + docs.length;

  const go = useCallback(
    (index: number) => {
      if (index < featureHits.length) {
        const target = featureHits[index];
        close();
        navigate(target.path);
        return;
      }
      const doc = docs[index - featureHits.length];
      if (doc) {
        close();
        navigate(`/knowledge?doc=${doc.id}`);
      }
    },
    [close, docs, featureHits, navigate],
  );

  const handleKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      setActiveIndex((prev) => (total === 0 ? 0 : (prev + 1) % total));
      return;
    }
    if (event.key === 'ArrowUp') {
      event.preventDefault();
      setActiveIndex((prev) => (total === 0 ? 0 : (prev - 1 + total) % total));
      return;
    }
    if (event.key === 'Enter') {
      event.preventDefault();
      go(activeIndex);
      return;
    }
    if (event.key === 'Escape') {
      event.preventDefault();
      close();
    }
  };

  const itemStyle = (selected: boolean): React.CSSProperties => ({
    display: 'flex',
    alignItems: 'center',
    gap: 8,
    padding: '9px 12px',
    borderRadius: 8,
    cursor: 'pointer',
    background: selected ? 'rgba(22, 119, 255,0.08)' : undefined,
  });

  return (
    <>
      {compact ? (
        <Tooltip title={t('搜索全部功能与知识库（⌘K）')}>
          <Button type="text" icon={<SearchOutlined />} aria-label={t('搜索')} onClick={openSearch} />
        </Tooltip>
      ) : (
        <Button
          type="text"
          aria-label={t('搜索全部功能与知识库')}
          onClick={openSearch}
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 6,
            color: 'var(--servhub-muted-foreground, #8c8c8c)',
            paddingInline: 8,
          }}
        >
          <SearchOutlined />
          <span style={{ fontSize: 13 }}>{t('搜索')}</span>
          <Tag
            bordered={false}
            style={{ marginInlineStart: 2, fontSize: 11, lineHeight: '16px', color: 'inherit' }}
          >
            ⌘K
          </Tag>
        </Button>
      )}

      <Modal
        open={open}
        onCancel={close}
        footer={null}
        closable={false}
        width={640}
        destroyOnHidden
        styles={{ body: { padding: 0 } }}
        style={{ top: 90 }}
      >
        <div style={{ borderBottom: '1px solid var(--servhub-border, #f0f0f0)' }}>
          <Input
            ref={inputRef}
            variant="borderless"
            size="large"
            value={keyword}
            onChange={(event) => {
              setKeyword(event.target.value);
              setActiveIndex(0);
            }}
            onKeyDown={handleKeyDown}
            placeholder={t('搜索功能、页面与知识库文档…')}
            prefix={<SearchOutlined style={{ color: 'var(--servhub-muted-foreground)' }} />}
            suffix={
              <Tag bordered={false} style={{ fontSize: 11, color: 'var(--servhub-muted-foreground)' }}>
                ESC
              </Tag>
            }
            style={{ padding: '12px 14px' }}
          />
        </div>

        <div style={{ maxHeight: 420, overflow: 'auto', padding: 8 }}>
          {total === 0 && !docLoading ? (
            <Empty
              image={Empty.PRESENTED_IMAGE_SIMPLE}
              description={
                <span style={{ fontSize: 12 }}>
                  {keyword.trim() ? t('没有匹配的功能或知识') : t('输入关键词，例如「考勤」「工资」「权限」「工单」')}
                </span>
              }
              style={{ padding: '24px 0' }}
            />
          ) : null}

          {featureHits.length > 0 && (
            <>
              <div style={{ padding: '6px 12px', fontSize: 12, color: 'var(--servhub-muted-foreground)' }}>
                {t('功能')}
              </div>
              {featureHits.map((item, index) => (
                <div
                  key={item.key}
                  style={itemStyle(activeIndex === index)}
                  onMouseEnter={() => setActiveIndex(index)}
                  onClick={() => go(index)} role="button" tabIndex={0} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.currentTarget.click(); } }}
                >
                  <span
                    style={{
                      width: 22,
                      height: 22,
                      borderRadius: 6,
                      background: 'rgba(22, 119, 255,0.1)',
                      color: '#0085d0',
                      display: 'inline-flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      fontSize: 12,
                      flexShrink: 0,
                    }}
                  >
                    <SearchOutlined />
                  </span>
                  <div style={{ minWidth: 0, flex: 1 }}>
                    <div style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      {t(item.label)}
                    </div>
                    {item.group && item.group !== item.label && (
                      <div style={{ fontSize: 12, color: 'var(--servhub-muted-foreground)' }}>
                        {t(item.breadcrumb)}
                      </div>
                    )}
                  </div>
                  {activeIndex === index && (
                    <EnterOutlined style={{ color: 'var(--servhub-muted-foreground)', fontSize: 12 }} />
                  )}
                </div>
              ))}
            </>
          )}

          {canReadKnowledge && (docLoading || docs.length > 0) && (
            <>
              <div
                style={{
                  padding: '6px 12px',
                  fontSize: 12,
                  color: 'var(--servhub-muted-foreground)',
                  display: 'flex',
                  alignItems: 'center',
                  gap: 6,
                }}
              >
                <BookOutlined /> {t('知识库')}
                {docLoading && <Spin size="small" />}
              </div>
              {docs.map((doc, offset) => {
                const index = featureHits.length + offset;
                return (
                  <div
                    key={doc.id}
                    style={itemStyle(activeIndex === index)}
                    onMouseEnter={() => setActiveIndex(index)}
                    onClick={() => go(index)} role="button" tabIndex={0} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.currentTarget.click(); } }}
                  >
                    <div style={{ minWidth: 0, flex: 1 }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                        <span
                          style={{
                            overflow: 'hidden',
                            textOverflow: 'ellipsis',
                            whiteSpace: 'nowrap',
                            fontWeight: 500,
                          }}
                        >
                          {doc.title}
                        </span>
                        {doc.category && (
                          <Tag bordered={false} style={{ margin: 0, fontSize: 11 }}>
                            {doc.category}
                          </Tag>
                        )}
                      </div>
                      <div
                        style={{
                          fontSize: 12,
                          color: 'var(--servhub-muted-foreground)',
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                          whiteSpace: 'nowrap',
                        }}
                      >
                        {doc.excerpt || t('暂无摘要')}
                      </div>
                    </div>
                    <span style={{ fontSize: 11, color: 'var(--servhub-muted-foreground)', flexShrink: 0 }}>
                      {formatDateTime(doc.updatedAt)}
                    </span>
                  </div>
                );
              })}
            </>
          )}
        </div>

        <div
          style={{
            borderTop: '1px solid var(--servhub-border, #f0f0f0)',
            padding: '8px 12px',
            display: 'flex',
            alignItems: 'center',
            gap: 12,
            fontSize: 12,
            color: 'var(--servhub-muted-foreground)',
          }}
        >
          <span>↑↓ {t('选择')}</span>
          <span>Enter {t('打开')}</span>
          <span>Esc {t('关闭')}</span>
          {keyword.trim() && canReadKnowledge && (
            <Text
              style={{ marginLeft: 'auto', fontSize: 12, cursor: 'pointer', color: '#0085d0' }}
              onClick={() => {
                close();
                navigate('/knowledge');
              }}
            >
              {t('在知识库中查看')}
            </Text>
          )}
        </div>
      </Modal>
    </>
  );
}
