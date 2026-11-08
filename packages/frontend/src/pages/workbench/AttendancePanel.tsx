import { ClockPanelIcon } from '../../components/ui/StatIcons';
import { useState } from 'react';
import { Avatar, Button, Empty, Progress, Segmented, Select, Tag, Tooltip } from 'antd';
import { ArrowRightOutlined, LoginOutlined, TeamOutlined, UserOutlined } from '@ant-design/icons';
import { useNavigate } from 'react-router-dom';
import type { WorkbenchAttendance, WorkbenchHr } from '../../api';
import { formatClock, formatHours, formatMinutes, initials } from './format';
import AttendanceDetailDrawer from './AttendanceDetailDrawer';

interface AttendancePanelProps {
  data: WorkbenchAttendance | null;
  hr?: WorkbenchHr | null;
  loading: boolean;
  scope: 'self' | 'department';
  departmentId?: string;
  canViewDetail?: boolean;
  onClock: () => void;
  onChangeScope: (scope: 'self' | 'department', departmentId?: string) => void;
}

const STATUS_META: Record<string, { label: string; color: string }> = {
  online: { label: '在线', color: 'var(--servhub-success, #34a853)' },
  offline: { label: '已离线', color: 'var(--servhub-muted-foreground, #7f8d9f)' },
  not_checked_in: { label: '未打卡', color: 'var(--servhub-warning, #fbbc05)' },
};

export default function AttendancePanel({
  data,
  hr,
  loading,
  scope,
  departmentId,
  canViewDetail,
  onClock,
  onChangeScope,
}: AttendancePanelProps) {
  const navigate = useNavigate();
  const [detailOpen, setDetailOpen] = useState(false);
  const canSwitch = Boolean(data?.canSwitch);
  const departments = data?.departments ?? [];
  const department = data?.department ?? null;
  const month = data?.self.month;
  const schedule = hr?.today?.schedule ?? null;
  const onLeave = hr?.today?.leaveName ?? null;

  return (
    <section className="wb-card">
      <div className="wb-card__head">
        <span className="wb-card__head-icon"><ClockPanelIcon /></span>
        <span className="wb-card__title">考勤</span>
        <div className="wb-card__extra">
          {canSwitch ? (
            <Segmented
              size="small"
              value={scope}
              onChange={(value) => onChangeScope(value as 'self' | 'department', departmentId)}
              options={[
                { label: '个人', value: 'self', icon: <UserOutlined /> },
                { label: '部门', value: 'department', icon: <TeamOutlined /> },
              ]}
            />
          ) : (
            <Tag bordered={false}>个人</Tag>
          )}
        </div>
      </div>

      <div className="wb-card__body">
        {scope === 'department' && department ? (
          <>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 12, flexWrap: 'wrap' }}>
              <Select
                size="small"
                value={department.id}
                style={{ minWidth: 160 }}
                onChange={(value) => onChangeScope('department', value)}
                options={departments.map((item) => ({
                  value: item.id,
                  label: `${item.name}（${item.headcount} 人）`,
                }))}
              />
              <span style={{ fontSize: 12, color: 'var(--servhub-muted-foreground)' }}>
                {department.month} 月度汇总
              </span>
            </div>

            <div className="wb-att__stats" style={{ gridTemplateColumns: 'repeat(4, minmax(0, 1fr))' }}>
              <div className="wb-att__stat">
                <div className="wb-att__stat-label">部门人数</div>
                <div className="wb-att__stat-value">{department.headcount}</div>
              </div>
              <div className="wb-att__stat">
                <div className="wb-att__stat-label">今日在线</div>
                <div className="wb-att__stat-value" style={{ color: 'var(--servhub-success, #34a853)' }}>
                  {department.online}
                </div>
              </div>
              <div className="wb-att__stat">
                <div className="wb-att__stat-label">月度出勤率</div>
                <div className="wb-att__stat-value">
                  {department.summary.attendanceRate == null ? '—' : `${department.summary.attendanceRate}%`}
                </div>
              </div>
              <div className="wb-att__stat">
                <div className="wb-att__stat-label">累计工时</div>
                <div className="wb-att__stat-value">{formatHours(department.summary.actualMinutes)}</div>
              </div>
            </div>

            <div className="wb-att__members">
              {department.members.length === 0 ? (
                <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="该部门暂无在职成员" />
              ) : (
                department.members.map((member) => {
                  const meta = STATUS_META[member.todayStatus] ?? STATUS_META.not_checked_in;
                  return (
                    <div key={member.employeeId} className="wb-att__member">
                      <Avatar size={28} src={member.avatar || undefined}>
                        {initials(member.name)}
                      </Avatar>
                      <div className="wb-att__member-main">
                        <div className="wb-att__member-name">{member.name || member.employeeNo || '未命名'}</div>
                        <div className="wb-att__member-sub">
                          本月 {formatHours(member.actualMinutes)}
                          {member.lateDays > 0 ? ` · 迟到 ${member.lateDays} 次` : ''}
                        </div>
                      </div>
                      <Tooltip title={`本月出勤率 ${member.attendanceRate ?? '—'}%`}>
                        <div className="wb-att__rate">
                          <Progress
                            percent={member.attendanceRate ?? 0}
                            size="small"
                            showInfo={false}
                            strokeColor={
                              (member.attendanceRate ?? 0) >= 90
                                ? 'var(--servhub-success, #34a853)'
                                : (member.attendanceRate ?? 0) >= 70
                                  ? 'var(--servhub-warning, #fbbc05)'
                                  : 'var(--servhub-error, #ea4335)'
                            }
                          />
                          <span style={{ fontSize: 11, color: meta.color }}>{meta.label}</span>
                        </div>
                      </Tooltip>
                    </div>
                  );
                })
              )}
            </div>
          </>
        ) : (
          <>
            <div className="wb-att__hero">
              <div style={{ flex: 1, minWidth: 0 }}>
                <div className="wb-att__shift">
                  {onLeave ? (
                    <span className="wb-att__leave-tag">{onLeave}</span>
                  ) : schedule ? (
                    <>
                      <span className="wb-att__shift-dot" style={{ background: schedule.color }} />
                      今日班次 {schedule.shiftName}
                      {schedule.startTime && schedule.endTime && (
                        <span className="wb-att__shift-time">
                          {schedule.startTime} - {schedule.endTime}
                        </span>
                      )}
                    </>
                  ) : (
                    '今日未排班'
                  )}
                </div>
                <div className="wb-att__first">
                  <span className="wb-att__first-label">首次打卡</span>
                  <span className="wb-att__clock">
                    {data?.self.today.checkedIn ? formatClock(data.self.today.checkInAt) : '--:--'}
                  </span>
                  {data?.self.today.checkOutAt && (
                    <span className="wb-att__first-label">
                      签退 {formatClock(data.self.today.checkOutAt)}
                    </span>
                  )}
                </div>
                <div className="wb-att__hint">
                  {data?.self.today.online
                    ? '已签到，正在计时'
                    : data?.self.today.checkedIn
                      ? '今日已签退'
                      : '今天还没有打卡'}
                  {hr?.today?.checkedIn && !hr?.today?.hasCheckInImage && (
                    <Tag
                      bordered={false}
                      color="warning"
                      style={{ marginLeft: 6 }}
                      onClick={onClock}
                    >
                      缺上班截图，点此补传
                    </Tag>
                  )}
                </div>
              </div>
              <div style={{ textAlign: 'right' }}>
                <div className="wb-att__stat-label">今日工时</div>
                <div className="wb-att__stat-value">{formatMinutes(data?.self.today.todayMinutes)}</div>
                <Button
                  type="primary"
                  size="small"
                  icon={<LoginOutlined />}
                  style={{ marginTop: 8 }}
                  onClick={onClock}
                >
                  {data?.self.today.online ? '签退' : '打卡'}
                </Button>
              </div>
            </div>

            <div className="wb-att__stats">
              <div className="wb-att__stat">
                <div className="wb-att__stat-label">本月工时</div>
                <div className="wb-att__stat-value">{formatMinutes(month?.actualMinutes)}</div>
              </div>
              <div className="wb-att__stat">
                <div className="wb-att__stat-label">出勤率</div>
                <div className="wb-att__stat-value">
                  {month?.attendanceRate == null ? '—' : `${month.attendanceRate}%`}
                </div>
              </div>
              <div className="wb-att__stat">
                <div className="wb-att__stat-label">迟到次数</div>
                <div
                  className="wb-att__stat-value"
                  style={{ color: (month?.lateDays ?? 0) > 0 ? 'var(--servhub-warning, #fbbc05)' : undefined }}
                >
                  {month?.lateDays ?? 0}
                </div>
              </div>
            </div>

            {!data?.self.hasEmployee && (
              <div style={{ marginTop: 10, fontSize: 12, color: 'var(--servhub-muted-foreground)' }}>
                还没有员工档案，打卡与月度统计可能不完整，可联系人事补充。
              </div>
            )}
          </>
        )}
      </div>

      <div className="wb-card__foot">
        <span>{scope === 'department' ? '部门考勤按本月汇总' : `${month?.month ?? ''} 个人考勤`}</span>
        <span style={{ display: 'inline-flex', gap: 4 }}>
          <Button type="link" size="small" onClick={() => setDetailOpen(true)}>
            考勤明细 <ArrowRightOutlined />
          </Button>
          {canViewDetail && (
            <Button
              type="link"
              size="small"
              onClick={() => navigate('/hrms/manage/attendance')}
              loading={loading}
            >
              部门管理
            </Button>
          )}
        </span>
      </div>

      <AttendanceDetailDrawer
        open={detailOpen}
        month={month?.month}
        onClose={() => setDetailOpen(false)}
        onClock={() => {
          setDetailOpen(false);
          onClock();
        }}
      />
    </section>
  );
}
