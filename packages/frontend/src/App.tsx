import { Suspense, lazy, useEffect, useState, type ComponentType } from 'react';
import {
  BrowserRouter,
  Navigate,
  Route,
  Routes,
  useParams,
  useSearchParams,
} from 'react-router-dom';
import { ConfigProvider, Result, Spin } from 'antd';
import zhCN from 'antd/locale/zh_CN';
import enUS from 'antd/locale/en_US';
import { translate, useI18n } from './i18n';
import RuntimeTranslator from './i18n/RuntimeTranslator';
import { useAuthStore } from './stores/auth';
import { licenseApi } from './api';
import { iframePermissionKey } from './permissions/catalog';
import Login from './pages/Login';
import Activation from './pages/Activation';
import TodoPage from './pages/todos/TodoPage';
import MainLayout from './layouts/MainLayout';
import SessionSecurityGuard from './components/SessionSecurityGuard';
import ErrorBoundary from './components/ErrorBoundary';
import { getServhubPopupContainer } from './utils/popupContainer';
import { ProjectProvider } from './pages/hrms/ProjectContext';

/** 发版后旧页面引用的 chunk 可能已下线：懒加载失败时自动刷新一次获取最新入口，30 秒内不重复刷新 */
const CHUNK_RELOAD_KEY = 'servhub.chunk.reloadAt';
function lazyWithRetry<T extends ComponentType<any>>(factory: () => Promise<{ default: T }>) {
  return lazy(async () => {
    try {
      return await factory();
    } catch (error) {
      const message = String((error as Error)?.message ?? error);
      if (/Failed to fetch dynamically imported module|Importing a module script failed|error loading dynamically imported module|Loading chunk .* failed/i.test(message)) {
        const last = Number(sessionStorage.getItem(CHUNK_RELOAD_KEY) || '0');
        if (Date.now() - last > 30_000) {
          sessionStorage.setItem(CHUNK_RELOAD_KEY, String(Date.now()));
          window.location.reload();
          return new Promise<{ default: T }>(() => {});
        }
      }
      throw error;
    }
  });
}
const HrmsManagement = lazyWithRetry(() => import('./pages/hrms/HrmsManagement'));
const TicketList = lazyWithRetry(() => import('./pages/tickets/TicketList'));
const TicketDetail = lazyWithRetry(() => import('./pages/tickets/TicketDetail'));
const TicketEdit = lazyWithRetry(() => import('./pages/tickets/TicketEdit'));
const TicketRouting = lazyWithRetry(() => import('./pages/tickets/TicketRouting'));
const TicketConsole = lazyWithRetry(() => import('./pages/tickets/TicketConsole'));
const EntityList = lazyWithRetry(() => import('./pages/entities/EntityList'));
const EntityBuilder = lazyWithRetry(() => import('./pages/entities/EntityBuilder'));
const WorkflowList = lazyWithRetry(() => import('./pages/workflows/WorkflowList'));
const WorkflowEdit = lazyWithRetry(() => import('./pages/workflows/WorkflowEdit'));
const UserList = lazyWithRetry(() => import('./pages/users/UserList'));
const UserEdit = lazyWithRetry(() => import('./pages/users/UserEdit'));
const RoleList = lazyWithRetry(() => import('./pages/roles/RoleList'));
const RoleEdit = lazyWithRetry(() => import('./pages/roles/RoleEdit'));
const TeamList = lazyWithRetry(() => import('./pages/teams/TeamList'));
const ApiUserList = lazyWithRetry(() => import('./pages/api-users/ApiUserList'));
const ApiUserEdit = lazyWithRetry(() => import('./pages/api-users/ApiUserEdit'));
const Settings = lazyWithRetry(() => import('./pages/settings/Settings'));
const TenantManagement = lazyWithRetry(() => import('./pages/tenants/TenantManagement'));
const Profile = lazyWithRetry(() => import('./pages/Profile'));
const NotFound = lazyWithRetry(() => import('./pages/NotFound'));
const RecordList = lazyWithRetry(() => import('./pages/records/RecordList'));
const RecordDetail = lazyWithRetry(() => import('./pages/records/RecordDetail'));
const RecordEdit = lazyWithRetry(() => import('./pages/records/RecordEdit'));
const IframePage = lazyWithRetry(() => import('./pages/iframe/IframePage'));
const HrmsPrediction = lazyWithRetry(() => import('./pages/hrms/HrmsPrediction'));
const HrmsDataSources = lazyWithRetry(() => import('./pages/hrms/HrmsDataSources'));
const HrmsAuditLog = lazyWithRetry(() => import('./pages/hrms/HrmsAuditLog'));
const HrmsSelf = lazyWithRetry(() => import('./pages/hrms/HrmsSelf'));
const NotificationList = lazyWithRetry(() => import('./pages/notifications/NotificationList'));
const ApprovalCenter = lazyWithRetry(() => import('./pages/approval/ApprovalCenter'));
const KnowledgeBase = lazyWithRetry(() => import('./pages/knowledge/KnowledgeBase'));
const GuideCenter = lazyWithRetry(() => import('./pages/guide/GuideCenter'));
const FlowDetail = lazyWithRetry(() => import('./pages/guide/FlowDetail'));
const GuideDesign = lazyWithRetry(() => import('./pages/guide/GuideDesign'));
const TrainingAcademyHome = lazyWithRetry(() => import('./pages/training/AcademyHome'));
const TrainingCourseList = lazyWithRetry(() => import('./pages/training/CourseList'));
const TrainingCourseDetail = lazyWithRetry(() => import('./pages/training/CourseDetail'));
const TrainingPractice = lazyWithRetry(() => import('./pages/training/Practice'));
const TrainingExamList = lazyWithRetry(() => import('./pages/training/ExamList'));
const TrainingExamTake = lazyWithRetry(() => import('./pages/training/ExamTake'));
const TrainingScenarioList = lazyWithRetry(() => import('./pages/training/ScenarioList'));
const TrainingScenarioPlay = lazyWithRetry(() => import('./pages/training/ScenarioPlay'));
const TrainingProgress = lazyWithRetry(() => import('./pages/training/Progress'));
const TrainingAchievements = lazyWithRetry(() => import('./pages/training/Achievements'));
const TrainingLeaderboard = lazyWithRetry(() => import('./pages/training/Leaderboard'));
const TrainingCommunity = lazyWithRetry(() => import('./pages/training/Community'));
const TrainingAdmin = lazyWithRetry(() => import('./pages/training/TrainingAdmin'));
const TrainingMyTasks = lazyWithRetry(() => import('./pages/training/TrainingStudentExtra').then((m) => ({ default: m.MyTasksPage })));
const TrainingMyCertificates = lazyWithRetry(() => import('./pages/training/TrainingStudentExtra').then((m) => ({ default: m.MyCertificatesPage })));
const TrainingSurveys = lazyWithRetry(() => import('./pages/training/TrainingStudentExtra').then((m) => ({ default: m.SurveysPage })));
const CostComparison = lazyWithRetry(() => import('./pages/cost-comparison/CostComparison'));
const CostComparisonTrend = lazyWithRetry(() => import('./pages/cost-comparison/CostComparisonTrend'));
const AnalysisDashboard = lazyWithRetry(() => import('./pages/analysis/AnalysisDashboard'));
const ProjectWorkspacePanel = lazyWithRetry(() => import('./pages/customer-operations/ProjectWorkspacePanel'));
const ProjectsPanel = lazyWithRetry(() => import('./pages/customer-operations/ProjectsPanel'));
const QualityPanel = lazyWithRetry(() => import('./pages/customer-operations/QualityPanel'));
const PerformancePanel = lazyWithRetry(() => import('./pages/customer-operations/PerformancePanel'));
const RiskPanel = lazyWithRetry(() => import('./pages/customer-operations/RiskPanel'));
const Workbench = lazyWithRetry(() => import('./pages/workbench/Workbench'));
// 在线咨询：客户咨询窗口（免登录）与客服接待窗口
const ConsultWindow = lazyWithRetry(() => import('./pages/livechat/ConsultWindow'));
const AgentConsole = lazyWithRetry(() => import('./pages/livechat/AgentConsole'));
const ServiceReports = lazyWithRetry(() => import('./pages/livechat/ServiceReports'));
const AnnouncementManage = lazyWithRetry(() => import('./pages/workbench/AnnouncementManage'));
// BI 中心（DataEase 风格：数据源 → 数据集 → 图表 → 仪表板/大屏 → 分享）
import './pages/bi-center/bi-center.css';
const BiCenterWorkbench = lazyWithRetry(() => import('./pages/bi-center/Workbench'));
const BiCenterConnectors = lazyWithRetry(() => import('./pages/bi-center/ConnectorList'));
const BiCenterTables = lazyWithRetry(() => import('./pages/bi-center/TableList'));
const BiCenterTableDesigner = lazyWithRetry(() => import('./pages/bi-center/TableDesigner'));
const BiCenterCharts = lazyWithRetry(() => import('./pages/bi-center/ChartList'));
const BiCenterChartDesigner = lazyWithRetry(() => import('./pages/bi-center/ChartDesigner'));
const BiCenterBoards = lazyWithRetry(() => import('./pages/bi-center/BoardList'));
const BiCenterBoardDesigner = lazyWithRetry(() => import('./pages/bi-center/BoardDesigner'));
const BiCenterInsight = lazyWithRetry(() => import('./pages/bi-center/InsightWorkbench'));
const BiCenterShares = lazyWithRetry(() => import('./pages/bi-center/ShareList'));
const BiCenterPublicShare = lazyWithRetry(() => import('./pages/bi-center/PublicShare'));
/** 旧运营管理单页地址 /operations/manage?page=xxx → 左侧二级菜单对应子页面 */
function LegacyOperationsRedirect() {
  const [search] = useSearchParams();
  const page = search.get('page') || 'workspace';
  const map: Record<string, string> = {
    workspace: 'workspace',
    overview: 'workspace',
    quality: 'quality',
    projects: 'projects',
    performance: 'performance',
    risk: 'risk',
  };
  return <Navigate to={`/operations/${map[page] || 'workspace'}`} replace />;
}

function ProtectedRoute({ children }: { children: React.ReactNode }) {
  const { isAuthenticated, loading } = useAuthStore();
  if (loading) {
    return (
      <div style={{ height: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
        <Spin size="large" tip={translate('加载中...')}><span /></Spin>
      </div>
    );
  }
  if (!isAuthenticated) {
    return <Navigate to="/login" replace />;
  }
  return <>{children}</>;
}
function RequirePermission({
  entity,
  action,
  minScope,
  children,
}: {
  entity: string;
  action: string;
  /** 要求权限项（或角色默认）数据范围至少达到 team/all；不足时给出明确指引而非放行后 403 */
  minScope?: 'team' | 'all';
  children: React.ReactNode;
}) {
  const { hasPermission, hasScopedPermission, hasRole } = useAuthStore();
  if (hasRole('admin')) return <>{children}</>;
  if (!hasPermission(entity, action)) {
    return (
      <Result
        status="403"
        title={translate('无权访问')}
        subTitle={translate('当前角色未获得此功能权限，请联系管理员在角色权限中授权。')}
      />
    );
  }
  if (minScope && !hasScopedPermission(entity, action, minScope)) {
    return (
      <Result
        status="403"
        title={translate('数据范围不足')}
        subTitle={translate('此功能需要将对应权限的数据范围设为「{scope}」或更高。请管理员在「角色权限」编辑页中，为该权限项或角色默认数据范围调整范围后保存。', { scope: minScope === 'all' ? translate('全部') : translate('团队') })}
      />
    );
  }
  return <>{children}</>;
}

function RequireAnyPermission({
  entities,
  children,
}: {
  entities: string[];
  children: React.ReactNode;
}) {
  const { hasPermission, hasRole } = useAuthStore();
  if (hasRole('admin') || entities.some((entity) => hasPermission(entity, 'read'))) {
    return <>{children}</>;
  }
  return (
    <Result
      status="403"
      title={translate('无权访问')}
      subTitle={translate('当前角色未获得此功能权限，请联系管理员在角色权限中授权。')}
    />
  );
}

function RequireRecordPermission({
  action,
  children,
}: {
  action: string;
  children: React.ReactNode;
}) {
  const { entityName } = useParams<{ entityName: string }>();
  if (!entityName) return <Navigate to="/" replace />;
  return (
    <RequirePermission entity={entityName} action={action}>
      {children}
    </RequirePermission>
  );
}

function RequireIframePermission({ children }: { children: React.ReactNode }) {
  const { pageKey } = useParams<{ pageKey: string }>();
  if (!pageKey) return <Navigate to="/" replace />;
  return (
    <RequirePermission entity={iframePermissionKey(pageKey)} action="read">
      {children}
    </RequirePermission>
  );
}

/**
 * 首页：个人工作台。
 * 所有角色（含 hrms_employee）统一进入工作台，原员工门户已合并至此，不再单独存在。
 */
function AuthenticatedHome() {
  return <Workbench />;
}

function LicenseGate({ children }: { children: React.ReactNode }) {
  const [licenseChecked, setLicenseChecked] = useState(false);
  const [isLicensed, setIsLicensed] = useState(true);

  useEffect(() => {
    let active = true;

    const checkLicense = () => {
      licenseApi.getStatus()
        .then((s) => {
          if (!active) return;
          // 开源免费版（10 个有效账号以内）与商业授权均可进入系统；
          // 仅授权配置被篡改锁定等需要维护介入的状态才跳转激活页。
          const usable =
            (s.activated && s.status === 'active')
            || s.edition === 'free'
            || s.status === 'free';
          setIsLicensed(usable);
        })
        .catch(() => {
          if (!active) return;
          // 状态接口异常时按免费版放行，避免授权服务不可用导致整套系统无法登录
          setIsLicensed(true);
        })
        .finally(() => {
          if (active) setLicenseChecked(true);
        });
    };
    checkLicense();
    const interval = setInterval(checkLicense, 30_000);

    return () => {
      active = false;
      clearInterval(interval);
    };
  }, []);

  if (!licenseChecked) {
    return (
      <div style={{ height: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
        <Spin size="large" tip={translate('检查系统授权...')}><span /></Spin>
      </div>
    );
  }

  if (!isLicensed) {
    return <Navigate to="/activate" replace />;
  }

  return <>{children}</>;
}

export default function App() {
  const { locale } = useI18n();
  const init = useAuthStore((s) => s.init);

  useEffect(() => {
    void init();
  }, [init]);

  return (
    <ConfigProvider
      locale={locale === 'en-US' ? enUS : zhCN}
      getPopupContainer={getServhubPopupContainer}
    >
      <RuntimeTranslator />
      <ProjectProvider><BrowserRouter basename={import.meta.env.BASE_URL.replace(/\/$/, '') || undefined} future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
        <ErrorBoundary>
        <Suspense fallback={<div style={{ textAlign: 'center', padding: '80px 0' }}><Spin size="large" /></div>}>
          <Routes>
            <Route path="/activate" element={<Activation />} />
            <Route path="/login" element={<Login />} />
            <Route path="/employee" element={<Navigate to="/" replace />} />
            {/* BI 中心公开分享页（免登录，只读展示看板发布快照） */}
            <Route path="/bi-center/share/:token" element={<BiCenterPublicShare />} />
            {/* 客户咨询窗口：免登录，供官网 iframe / 独立页接入 */}
            <Route path="/consult" element={<ConsultWindow />} />
            {/* 在线接待「固定窗口」：页眉图钉弹窗只渲染接待台本身，不套主框架（避免整站再嵌一层） */}
            <Route
              path="/livechat-embed"
              element={
                <ProtectedRoute>
                  <RequirePermission entity="LiveChat" action="read">
                    <div className="lc-embed-shell">
                      <AgentConsole />
                    </div>
                  </RequirePermission>
                </ProtectedRoute>
              }
            />
            <Route
              path="/"
              element={
                <LicenseGate>
                  <ProtectedRoute>
                    <SessionSecurityGuard>
                      <MainLayout />
                    </SessionSecurityGuard>
                  </ProtectedRoute>
                </LicenseGate>
              }
            >
              <Route index element={<AuthenticatedHome />} />
              <Route path="dashboard" element={<Navigate to="/" replace />} />
              <Route path="tickets" element={<RequirePermission entity="Ticket" action="read"><TicketList /></RequirePermission>} />
              <Route path="tickets/console" element={<RequirePermission entity="Ticket" action="read"><TicketConsole /></RequirePermission>} />
              <Route path="tickets/new" element={<RequirePermission entity="Ticket" action="create"><TicketEdit /></RequirePermission>} />
              <Route path="tickets/routing" element={<RequirePermission entity="Ticket" action="read"><TicketRouting /></RequirePermission>} />
              <Route path="tickets/:id" element={<RequirePermission entity="Ticket" action="read"><TicketDetail /></RequirePermission>} />
              <Route path="tickets/:id/edit" element={<RequirePermission entity="Ticket" action="update"><TicketEdit /></RequirePermission>} />
              <Route path="entities" element={<RequirePermission entity="Entity" action="read"><EntityList /></RequirePermission>} />
              <Route path="entities/:id" element={<RequirePermission entity="Entity" action="read"><EntityBuilder /></RequirePermission>} />
              <Route path="entities/new" element={<RequirePermission entity="Entity" action="create"><EntityBuilder /></RequirePermission>} />
              <Route path="workflows" element={<RequirePermission entity="Workflow" action="read"><WorkflowList /></RequirePermission>} />
              <Route path="workflows/new" element={<RequirePermission entity="Workflow" action="create"><WorkflowEdit /></RequirePermission>} />
              <Route path="workflows/:id" element={<RequirePermission entity="Workflow" action="read"><WorkflowEdit /></RequirePermission>} />
              <Route path="users" element={<RequirePermission entity="User" action="read"><UserList /></RequirePermission>} />
              <Route path="users/new" element={<RequirePermission entity="User" action="create"><UserEdit /></RequirePermission>} />
              <Route path="users/:id" element={<RequirePermission entity="User" action="read"><UserEdit /></RequirePermission>} />
              <Route path="users/:id/edit" element={<RequirePermission entity="User" action="update"><UserEdit /></RequirePermission>} />
              <Route path="roles" element={<RequirePermission entity="Role" action="read"><RoleList /></RequirePermission>} />
              <Route path="roles/new" element={<RequirePermission entity="Role" action="create"><RoleEdit /></RequirePermission>} />
              <Route path="roles/:id" element={<RequirePermission entity="Role" action="read"><RoleEdit /></RequirePermission>} />
              <Route path="roles/:id/edit" element={<RequirePermission entity="Role" action="update"><RoleEdit /></RequirePermission>} />
              <Route path="teams" element={<RequirePermission entity="Team" action="read"><TeamList /></RequirePermission>} />
              <Route path="api-users" element={<RequirePermission entity="ApiUser" action="read"><ApiUserList /></RequirePermission>} />
              <Route path="api-users/new" element={<RequirePermission entity="ApiUser" action="create"><ApiUserEdit /></RequirePermission>} />
              <Route path="api-users/:id" element={<RequirePermission entity="ApiUser" action="read"><ApiUserEdit /></RequirePermission>} />
              <Route path="settings" element={<RequirePermission entity="Setting" action="read"><Settings /></RequirePermission>} />
            <Route path="tenants" element={<RequirePermission entity="User" action="read"><TenantManagement /></RequirePermission>} />
              <Route path="profile" element={<Profile />} />
              <Route path="notifications" element={<RequirePermission entity="Notification" action="read"><NotificationList /></RequirePermission>} />
              <Route path="announcements" element={<RequirePermission entity="Announcement" action="read"><AnnouncementManage /></RequirePermission>} />
              <Route path="approval" element={<RequirePermission entity="Approval" action="read"><ApprovalCenter /></RequirePermission>} />
              <Route path="todos" element={<TodoPage />} />
              <Route path="livechat" element={<RequirePermission entity="LiveChat" action="read"><AgentConsole /></RequirePermission>} />
              <Route path="livechat-reports" element={<RequirePermission entity="LiveChat" action="read"><ServiceReports /></RequirePermission>} />
              <Route path="knowledge" element={<RequirePermission entity="KnowledgeBase" action="read"><KnowledgeBase /></RequirePermission>} />
              <Route path="guide" element={<RequirePermission entity="GuideFlow" action="read"><GuideCenter /></RequirePermission>} />
              <Route path="guide/admin" element={<RequirePermission entity="GuideFlow" action="update"><GuideCenter /></RequirePermission>} />
              <Route path="guide/flow/:id" element={<RequirePermission entity="GuideFlow" action="read"><FlowDetail /></RequirePermission>} />
              <Route path="guide/design/:id" element={<RequirePermission entity="GuideFlow" action="update"><GuideDesign /></RequirePermission>} />
              {/* 培训学院：学习端登录即可，管理端需要 Training 权限 */}
              <Route path="training" element={<TrainingAcademyHome />} />
              <Route path="training/courses" element={<TrainingCourseList />} />
              <Route path="training/courses/:id" element={<TrainingCourseDetail />} />
              <Route path="training/practice" element={<TrainingPractice />} />
              <Route path="training/exams" element={<TrainingExamList />} />
              <Route path="training/exams/:id" element={<TrainingExamTake />} />
              <Route path="training/scenarios" element={<TrainingScenarioList />} />
              <Route path="training/scenarios/:id" element={<TrainingScenarioPlay />} />
              <Route path="training/progress" element={<TrainingProgress />} />
              <Route path="training/achievements" element={<TrainingAchievements />} />
              <Route path="training/leaderboard" element={<TrainingLeaderboard />} />
              <Route path="training/community" element={<TrainingCommunity />} />
              <Route path="training/tasks" element={<TrainingMyTasks />} />
              <Route path="training/certificates" element={<TrainingMyCertificates />} />
              <Route path="training/surveys" element={<TrainingSurveys />} />
              <Route path="training/admin" element={<RequirePermission entity="Training" action="update"><TrainingAdmin /></RequirePermission>} />
              <Route path="record/:entityName" element={<RequireRecordPermission action="read"><RecordList /></RequireRecordPermission>} />
              <Route path="record/:entityName/new" element={<RequireRecordPermission action="create"><RecordEdit /></RequireRecordPermission>} />
              <Route path="record/:entityName/:id" element={<RequireRecordPermission action="read"><RecordDetail /></RequireRecordPermission>} />
              <Route path="record/:entityName/:id/edit" element={<RequireRecordPermission action="update"><RecordEdit /></RequireRecordPermission>} />
              {/* 旧版 BI 中心已下线：历史书签 /bi/* 统一重定向到新版 BI 工作台 */}
              <Route path="bi/*" element={<Navigate to="/bi-center" replace />} />
              {/* BI 中心（DataEase 风格） */}
              <Route path="bi-center" element={<RequirePermission entity="BiDashboard" action="read"><BiCenterWorkbench /></RequirePermission>} />
              <Route path="bi-center/connectors" element={<RequirePermission entity="BiDashboard" action="read"><BiCenterConnectors /></RequirePermission>} />
              <Route path="bi-center/tables" element={<RequirePermission entity="BiDashboard" action="read"><BiCenterTables /></RequirePermission>} />
              <Route path="bi-center/tables/:id" element={<RequirePermission entity="BiDashboard" action="read"><BiCenterTableDesigner /></RequirePermission>} />
              <Route path="bi-center/charts" element={<RequirePermission entity="BiDashboard" action="read"><BiCenterCharts /></RequirePermission>} />
              <Route path="bi-center/charts/:id" element={<RequirePermission entity="BiDashboard" action="read"><BiCenterChartDesigner /></RequirePermission>} />
              <Route path="bi-center/boards" element={<RequirePermission entity="BiDashboard" action="read"><BiCenterBoards /></RequirePermission>} />
              <Route path="bi-center/boards/:id" element={<RequirePermission entity="BiDashboard" action="read"><BiCenterBoardDesigner /></RequirePermission>} />
              <Route path="bi-center/insight" element={<RequirePermission entity="BiDashboard" action="read"><BiCenterInsight /></RequirePermission>} />
              <Route path="bi-center/shares" element={<RequirePermission entity="BiDashboard" action="read"><BiCenterShares /></RequirePermission>} />
              <Route path="hrms" element={<Navigate to="/hrms/manage/projects" replace />} />
              <Route path="hrms/manage/:section" element={<RequirePermission entity="HrmsManagement" action="read" minScope="team"><HrmsManagement /></RequirePermission>} />
              <Route path="hrms/self" element={<HrmsSelf />} />
              <Route path="hrms/prediction" element={<RequirePermission entity="HrmsPrediction" action="read"><HrmsPrediction /></RequirePermission>} />
              <Route path="hrms/data-sources" element={<RequirePermission entity="HrmsDataSource" action="read"><HrmsDataSources /></RequirePermission>} />
              <Route path="hrms/audits" element={<RequirePermission entity="HrmsAudit" action="read"><HrmsAuditLog /></RequirePermission>} />
              <Route path="cost-comparison" element={<RequirePermission entity="CostComparison" action="read"><CostComparison /></RequirePermission>} />
              <Route path="cost-comparison/trend" element={<RequirePermission entity="CostComparison" action="read"><CostComparisonTrend /></RequirePermission>} />
              <Route path="analysis" element={<RequirePermission entity="Analysis" action="read"><AnalysisDashboard /></RequirePermission>} />
              <Route path="operations" element={<Navigate to="/operations/workspace" replace />} />
              {/* 运营管理（项目管理）左侧二级菜单：5 个独立子页面 */}
              <Route
                path="operations/workspace"
                element={(
                  <RequireAnyPermission entities={[
                    'QualityInspection',
                    'ProjectContract',
                    'PerformanceSettlement',
                    'RiskControl',
                  ]}>
                    <ProjectWorkspacePanel />
                  </RequireAnyPermission>
                )}
              />
              <Route
                path="operations/projects"
                element={<RequirePermission entity="ProjectContract" action="read"><ProjectsPanel /></RequirePermission>}
              />
              <Route
                path="operations/quality"
                element={<RequirePermission entity="QualityInspection" action="read"><QualityPanel /></RequirePermission>}
              />
              <Route
                path="operations/performance"
                element={<RequirePermission entity="PerformanceSettlement" action="read"><PerformancePanel /></RequirePermission>}
              />
              <Route
                path="operations/risk"
                element={<RequirePermission entity="RiskControl" action="read"><RiskPanel /></RequirePermission>}
              />
              {/* 兼容旧地址：/operations/manage?page=xxx 与旧页签入口统一跳到对应子页面 */}
              <Route path="operations/manage" element={<LegacyOperationsRedirect />} />
              <Route path="operations/overview" element={<Navigate to="/operations/workspace" replace />} />
              <Route path="iframe/:pageKey" element={<RequireIframePermission><IframePage /></RequireIframePermission>} />
            </Route>
            <Route path="*" element={<NotFound />} />
          </Routes>
        </Suspense>
        </ErrorBoundary>
      </BrowserRouter></ProjectProvider>
    </ConfigProvider>
  );
}
