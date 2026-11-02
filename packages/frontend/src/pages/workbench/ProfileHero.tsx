import { Button, Tag, Tooltip } from 'antd';
import {
  CheckCircleFilled,
  ClockCircleOutlined,
  FileTextOutlined,
  LoginOutlined,
  PlusOutlined,
  RightOutlined,
} from '@ant-design/icons';
import { useNavigate } from 'react-router-dom';
import type { WorkbenchAttendance, WorkbenchProfile } from '../../api';
import { formatClock, formatMinutes } from './format';

interface ProfileHeroProps {
  profile: WorkbenchProfile | null;
  attendance: WorkbenchAttendance | null;
  canCompose: boolean;
  onCompose: () => void;
  onAddNote: () => void;
}


const ROLE_LABEL: Record<string, string> = {
  admin: '管理员',
  manager: '主管',
  agent: '客服',
  hrms_employee: '员工',
};

export default function ProfileHero({
  profile,
  attendance,
  canCompose,
  onCompose,
  onAddNote,
}: ProfileHeroProps) {
  const navigate = useNavigate();
  const today = attendance?.self.today;
  const month = attendance?.self.month;

  const name = profile?.name || '—';
  const initial = name.slice(0, 1).toUpperCase();

  return (
    <section className="wb-hero">
      <div className="wb-hero__avatar">
        {profile?.avatar ? <img src={profile.avatar} alt={name} /> : initial}
      </div>

      <div className="wb-hero__main">
        <div className="wb-hero__name-row">
          <span className="wb-hero__name">{name}</span>
          {(profile?.roles ?? []).slice(0, 3).map((role) => (
            <Tag key={role} bordered={false} color={role === 'admin' ? 'blue' : undefined}>
              {ROLE_LABEL[role] ?? role}
            </Tag>
          ))}
          {profile && !profile.roles.length && (
            <Tag bordered={false}>普通用户</Tag>
          )}
        </div>
        <div className="wb-hero__meta">
          <span>{profile?.departmentName || '未分配部门'}</span>
          {profile?.positionName && (
            <>
              <i>·</i>
              <span>{profile.positionName}</span>
            </>
          )}
          {profile?.employeeNo && (
            <>
              <i>·</i>
              <span>工号 {profile.employeeNo}</span>
            </>
          )}
          {(profile?.teams ?? []).length > 0 && (
            <>
              <i>·</i>
              <span>{(profile?.teams ?? []).map((team) => team.name).join(' / ')}</span>
            </>
          )}
        </div>
      </div>

      <div className="wb-hero__side">
        <div className="wb-hero__stat">
          <span className="wb-hero__stat-label">今日状态</span>
          <span className="wb-hero__stat-value" style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            {today?.online ? (
              <>
                <CheckCircleFilled style={{ color: 'var(--servhub-success, #34a853)', fontSize: 13 }} />
                已打卡 {formatClock(today.checkInAt)}
              </>
            ) : today?.checkedIn ? (
              <>
                <ClockCircleOutlined style={{ fontSize: 13 }} />
                已签退
              </>
            ) : (
              <span style={{ color: 'var(--servhub-warning, #fbbc05)' }}>未打卡</span>
            )}
          </span>
        </div>
        <div className="wb-hero__stat">
          <span className="wb-hero__stat-label">今日工时</span>
          <span className="wb-hero__stat-value">{formatMinutes(today?.todayMinutes)}</span>
        </div>
        <div className="wb-hero__stat">
          <span className="wb-hero__stat-label">本月出勤率</span>
          <span className="wb-hero__stat-value">
            {month?.attendanceRate == null ? '—' : `${month.attendanceRate}%`}
          </span>
        </div>
      </div>

      <div className="wb-hero__actions">
        <Button type="primary" icon={<LoginOutlined />} onClick={() => navigate('/employee')}>
          去打卡
        </Button>
        <Tooltip title="写一条便签">
          <Button icon={<PlusOutlined />} onClick={onAddNote}>
            便签
          </Button>
        </Tooltip>
        {canCompose && (
          <Button icon={<FileTextOutlined />} onClick={onCompose}>
            发布通知
          </Button>
        )}
        <Button type="text" icon={<RightOutlined />} onClick={() => navigate('/knowledge')}>
          知识库
        </Button>
      </div>
    </section>
  );
}
