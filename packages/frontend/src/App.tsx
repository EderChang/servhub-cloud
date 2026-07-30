import { useEffect, useState } from 'react';
import {
  BrowserRouter,
  Navigate,
  Route,
  Routes,
  useParams,
} from 'react-router-dom';
import { ConfigProvider, Result, Spin } from 'antd';
import zhCN from 'antd/locale/zh_CN';
import { useAuthStore } from './stores/auth';
import { licenseApi } from './api';
import Login from './pages/Login';
import Activation from './pages/Activation';
import MainLayout from './layouts/MainLayout';
import Dashboard from './pages/Dashboard';
import TicketList from './pages/tickets/TicketList';
import TicketDetail from './pages/tickets/TicketDetail';
import TicketEdit from './pages/tickets/TicketEdit';
import EntityList from './pages/entities/EntityList';
import EntityBuilder from './pages/entities/EntityBuilder';
import WorkflowList from './pages/workflows/WorkflowList';
import WorkflowEdit from './pages/workflows/WorkflowEdit';
import UserList from './pages/users/UserList';
import UserEdit from './pages/users/UserEdit';
import RoleList from './pages/roles/RoleList';
import RoleEdit from './pages/roles/RoleEdit';
import TeamList from './pages/teams/TeamList';
import ApiUserList from './pages/api-users/ApiUserList';
import ApiUserEdit from './pages/api-users/ApiUserEdit';
import Settings from './pages/settings/Settings';
import Profile from './pages/Profile';
import NotFound from './pages/NotFound';
import RecordList from './pages/records/RecordList';
import RecordDetail from './pages/records/RecordDetail';
import RecordEdit from './pages/records/RecordEdit';
import OperationDashboard from './pages/bi/OperationDashboard';
import ServiceDashboard from './pages/bi/ServiceDashboard';
import AdDashboard from './pages/bi/AdDashboard';
import BiConfig from './pages/bi/BiConfig';
import CustomDashboard from './pages/bi/CustomDashboard';
import OverviewDashboard from './pages/bi/OverviewDashboard';
import IframePage from './pages/iframe/IframePage';
import HrmsPrediction from './pages/hrms/HrmsPrediction';
import HrmsDataSources from './pages/hrms/HrmsDataSources';
import HrmsAttendance from './pages/hrms/HrmsAttendance';
import HrmsAuditLog from './pages/hrms/HrmsAuditLog';
import NotificationList from './pages/notifications/NotificationList';
function ProtectedRoute({ children }: { children: React.ReactNode }) {
  const { isAuthenticated, loading } = useAuthStore();
  if (loading) {
    return (
      <div style={{ height: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
        <Spin size="large" tip="加载中..." />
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
  children,
}: {
  entity: string;
  action: string;
  children: React.ReactNode;
}) {
  const { hasPermission, hasRole } = useAuthStore();
  if (hasRole('admin')) return <>{children}</>;
  if (!hasPermission(entity, action)) {
    return (
      <Result
        status="403"
        title="无权访问"
        subTitle="当前角色未获得此功能权限，请联系管理员在角色权限中授权。"
      />
    );
  }
  return <>{children}</>;
}

function RequireRecordPermission({
  action,
  children,
}: {
  action: string;
  children: React.ReactNode;
}) {
  const { entityName } = useParams<{ entityName: string }>();
  if (!entityName) return <Navigate to="/dashboard" replace />;
  return (
    <RequirePermission entity={entityName} action={action}>
      {children}
    </RequirePermission>
  );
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
          setIsLicensed(s.activated && s.status === 'active');
        })
        .catch(() => {
          if (!active) return;
          setIsLicensed(false);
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
        <Spin size="large" tip="检查系统授权..." />
      </div>
    );
  }

  if (!isLicensed) {
    return <Navigate to="/activate" replace />;
  }

  return <>{children}</>;
}

export default function App() {
  const init = useAuthStore((s) => s.init);

  useEffect(() => {
    init();
  }, [init]);

  return (
    <ConfigProvider
      locale={zhCN}
      getPopupContainer={() => document.body}
    >
      <BrowserRouter>
        <Routes>
          <Route path="/activate" element={<Activation />} />
          <Route path="/login" element={<Login />} />
          <Route
            path="/"
            element={
              <LicenseGate>
                <ProtectedRoute>
                  <MainLayout />
                </ProtectedRoute>
              </LicenseGate>
            }
          >
            <Route index element={<Navigate to="/dashboard" replace />} />
            <Route path="dashboard" element={<RequirePermission entity="Dashboard" action="read"><Dashboard /></RequirePermission>} />
            {}
            <Route path="tickets" element={<RequirePermission entity="Ticket" action="read"><TicketList /></RequirePermission>} />
            <Route path="tickets/new" element={<RequirePermission entity="Ticket" action="create"><TicketEdit /></RequirePermission>} />
            <Route path="tickets/:id" element={<RequirePermission entity="Ticket" action="read"><TicketDetail /></RequirePermission>} />
            <Route path="tickets/:id/edit" element={<RequirePermission entity="Ticket" action="update"><TicketEdit /></RequirePermission>} />
            {}
            <Route path="entities" element={<RequirePermission entity="Entity" action="read"><EntityList /></RequirePermission>} />
            <Route path="entities/:id" element={<RequirePermission entity="Entity" action="read"><EntityBuilder /></RequirePermission>} />
            <Route path="entities/new" element={<RequirePermission entity="Entity" action="create"><EntityBuilder /></RequirePermission>} />
            {}
            <Route path="workflows" element={<RequirePermission entity="Workflow" action="read"><WorkflowList /></RequirePermission>} />
            <Route path="workflows/new" element={<RequirePermission entity="Workflow" action="create"><WorkflowEdit /></RequirePermission>} />
            <Route path="workflows/:id" element={<RequirePermission entity="Workflow" action="read"><WorkflowEdit /></RequirePermission>} />
            {}
            <Route path="users" element={<RequirePermission entity="User" action="read"><UserList /></RequirePermission>} />
            <Route path="users/new" element={<RequirePermission entity="User" action="create"><UserEdit /></RequirePermission>} />
            <Route path="users/:id" element={<RequirePermission entity="User" action="read"><UserEdit /></RequirePermission>} />
            <Route path="users/:id/edit" element={<RequirePermission entity="User" action="update"><UserEdit /></RequirePermission>} />
            {}
            <Route path="roles" element={<RequirePermission entity="Role" action="read"><RoleList /></RequirePermission>} />
            <Route path="roles/new" element={<RequirePermission entity="Role" action="create"><RoleEdit /></RequirePermission>} />
            <Route path="roles/:id" element={<RequirePermission entity="Role" action="read"><RoleEdit /></RequirePermission>} />
            <Route path="roles/:id/edit" element={<RequirePermission entity="Role" action="update"><RoleEdit /></RequirePermission>} />
            {}
            <Route path="teams" element={<RequirePermission entity="Team" action="read"><TeamList /></RequirePermission>} />
            {}
            <Route path="api-users" element={<RequirePermission entity="ApiUser" action="read"><ApiUserList /></RequirePermission>} />
            <Route path="api-users/new" element={<RequirePermission entity="ApiUser" action="create"><ApiUserEdit /></RequirePermission>} />
            <Route path="api-users/:id" element={<RequirePermission entity="ApiUser" action="read"><ApiUserEdit /></RequirePermission>} />
            {}
            <Route path="settings" element={<RequirePermission entity="Setting" action="read"><Settings /></RequirePermission>} />
            <Route path="profile" element={<Profile />} />
            <Route path="notifications" element={<RequirePermission entity="Notification" action="read"><NotificationList /></RequirePermission>} />
            {}
            <Route path="record/:entityName" element={<RequireRecordPermission action="read"><RecordList /></RequireRecordPermission>} />
            <Route path="record/:entityName/new" element={<RequireRecordPermission action="create"><RecordEdit /></RequireRecordPermission>} />
            <Route path="record/:entityName/:id" element={<RequireRecordPermission action="read"><RecordDetail /></RequireRecordPermission>} />
            <Route path="record/:entityName/:id/edit" element={<RequireRecordPermission action="update"><RecordEdit /></RequireRecordPermission>} />
            {}
            <Route path="bi/overview" element={<RequirePermission entity="BiDashboard" action="read"><OverviewDashboard /></RequirePermission>} />
            <Route path="bi/operation" element={<RequirePermission entity="BiDashboard" action="read"><OperationDashboard /></RequirePermission>} />
            <Route path="bi/service" element={<RequirePermission entity="BiDashboard" action="read"><ServiceDashboard /></RequirePermission>} />
            <Route path="bi/ad" element={<RequirePermission entity="BiDashboard" action="read"><AdDashboard /></RequirePermission>} />
            <Route path="bi/custom/:dashboardType" element={<RequirePermission entity="BiDashboard" action="read"><CustomDashboard /></RequirePermission>} />
            <Route path="bi/config" element={<RequirePermission entity="BiConfig" action="read"><BiConfig /></RequirePermission>} />
            {}
            <Route path="hrms" element={<Navigate to="/hrms/prediction" replace />} />
            <Route path="hrms/prediction" element={<RequirePermission entity="HrmsPrediction" action="read"><HrmsPrediction /></RequirePermission>} />
            <Route path="hrms/data-sources" element={<RequirePermission entity="HrmsDataSource" action="read"><HrmsDataSources /></RequirePermission>} />
            <Route path="hrms/attendance" element={<RequirePermission entity="HrmsAttendance" action="read"><HrmsAttendance /></RequirePermission>} />
            <Route path="hrms/audits" element={<RequirePermission entity="HrmsAudit" action="read"><HrmsAuditLog /></RequirePermission>} />
            {}
            <Route path="iframe/:pageKey" element={<IframePage />} />
          </Route>
          <Route path="*" element={<NotFound />} />
        </Routes>
      </BrowserRouter>
    </ConfigProvider>
  );
}
