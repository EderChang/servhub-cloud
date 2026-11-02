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
import type { WorkbenchAttendance, WorkbenchHr, WorkbenchProfile } from '../../api';
import { formatClock, formatMinutes } from './format';
import AvatarUploader from './AvatarUploader';

interface ProfileHeroProps {
  profile: WorkbenchProfile | null;
  attendance: WorkbenchAttendance | null;
  hr: WorkbenchHr | null;
  canCompose: boolean;
  onCompose: () => void;
  onAddNote: () => void;
  onClock: () => void;
  onAvatarUpdated: (avatar: string | null) => void;
}

const ROLE_LABEL: Record<string, string> = {
  admin: '管理员',
  manager: '主管',
  agent: '客服',
  hrms_employee: '员工',
};

/** 顶部个人卡片：问候语 + 头像（可点击上传）+ 今日考勤摘要 + 快捷入口 */
export default function ProfileHero({
  profile,
  attendance,
  hr,
  canCompose,
  onCompose,
  onAddNote,
  onClock,
  onAvatarUpdated,
}: ProfileHeroProps) {
  const navigate = useNavigate();
  const today = attendance?.self.today ?? null;
  const month = attendance?.self.month;
  const name = profile?.name || profile?.username || '同事';
  const departmentName =
    profile?.departmentName || hr?.employee?.departmentName || '未分配部门';
  const positionName = profile?.positionName || hr?.employee?.positionName || '';
  const employeeNo = profile?.employeeNo || hr?.employee?.employeeNo || '';

  const checkedIn = Boolean(hr?.today?.checkedIn ?? today?.checkedIn);
  const online = Boolean(hr?.today?.online ?? today?.online);
  const checkInAt = hr?.today?.checkInAt ?? today?.checkInAt ?? null;
  const todayMinutes = hr?.today?.minutes ?? today?.todayMinutes ?? 0;
  const onLeave = hr?.today?.leaveName ?? null;

  return (
    <section className="wb-hero">
      <AvatarUploader
        avatar={profile?.avatar}
        name={name}
        size={64}
        onUpdated={onAvatarUpdated}
      />

      <div className="wb-hero__main">
        <div className="wb-hero__greeting">
          您好，<span className="wb-hero__greeting-name">{name}</span>，欢迎回来
        </div>
        <div className="wb-hero__meta">
          {(profile?.roles ?? []).slice(0, 3).map((role) => (
            <Tag key={role} bordered={false} color={role === 'admin' ? 'blue' : undefined}>
              {ROLE_LABEL[role] ?? role}
            </Tag>
          ))}
          <span>{departmentName}</span>
          {positionName && (
            <>
              <i>·</i>
              <span>{positionName}</span>
            </>
          )}
          {employeeNo && (
            <>
              <i>·</i>
              <span>工号 {employeeNo}</span>
            </>
          )}
          {(profile?.teams ?? []).length > 0 && (
            <>
              <i>·</i>
              <span>{profile?.teams.map((team) => team.name).join(' / ')}</span>
            </>
          )}
        </div>
      </div>

      <div className="wb-hero__side">
        <div className="wb-hero__stat">
          <span className="wb-hero__stat-label">今日状态</span>
          <span className="wb-hero__stat-value wb-hero__stat-value--inline">
            {onLeave ? (
              <span className="wb-hero__stat-leave">{onLeave}</span>
            ) : online ? (
              <>
                <CheckCircleFilled style={{ color: 'var(--servhub-success, #34a853)', fontSize: 13 }} />
                已打卡 {formatClock(checkInAt)}
              </>
            ) : checkedIn ? (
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
          <span className="wb-hero__stat-value">{formatMinutes(todayMinutes)}</span>
        </div>
        <div className="wb-hero__stat">
          <span className="wb-hero__stat-label">本月出勤率</span>
          <span className="wb-hero__stat-value">
            {month?.attendanceRate == null ? '—' : `${month.attendanceRate}%`}
          </span>
        </div>
      </div>

      <div className="wb-hero__actions">
        <Button type="primary" icon={<LoginOutlined />} onClick={onClock}>
          {online ? '打卡 / 签退' : '打卡'}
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
