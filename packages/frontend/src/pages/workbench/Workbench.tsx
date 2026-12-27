import { useCallback, useEffect, useState } from 'react';
import { message } from 'antd';
import { useNavigate } from 'react-router-dom';
import {
  announcementsApi,
  workbenchApi,
  type AnnouncementActiveItem,
  type WorkbenchAttendance,
  type WorkbenchHr,
  type WorkbenchKnowledgeItem,
  type WorkbenchNote,
  type WorkbenchProfile,
  type WorkbenchSchedule,
  type WorkbenchTodos,
} from '../../api';
import { useAuthStore } from '../../stores/auth';
import StatCard from '../../components/ui/StatCard';
import ProfileHero from './ProfileHero';
import TodoPanel from './TodoPanel';
import AttendancePanel from './AttendancePanel';
import WeekSchedulePanel from './WeekSchedulePanel';
import LeavePanel from './LeavePanel';
import LeaveTypeSettings from './LeaveTypeSettings';
import PayrollPanel from './PayrollPanel';
import SchedulePanel from './SchedulePanel';
import AnnouncementPanel from './AnnouncementPanel';
import KnowledgePanel from './KnowledgePanel';
import NotesPanel from './NotesPanel';
import AnnouncementComposer from './AnnouncementComposer';
import ClockModal from './ClockModal';
import FreeDashboard from './FreeDashboard';
import './workbench.css';

type AttendanceScope = 'self' | 'department';

export default function Workbench() {
  const navigate = useNavigate();
  const { hasPermission, hasRole } = useAuthStore();
  const isAdmin = hasRole('admin');

  const [profile, setProfile] = useState<WorkbenchProfile | null>(null);
  const [todos, setTodos] = useState<WorkbenchTodos | null>(null);
  const [attendance, setAttendance] = useState<WorkbenchAttendance | null>(null);
  const [hr, setHr] = useState<WorkbenchHr | null>(null);
  const [knowledge, setKnowledge] = useState<WorkbenchKnowledgeItem[]>([]);
  const [schedules, setSchedules] = useState<WorkbenchSchedule[]>([]);
  const [notes, setNotes] = useState<WorkbenchNote[]>([]);
  const [announcements, setAnnouncements] = useState<AnnouncementActiveItem[]>([]);

  const [loading, setLoading] = useState(true);
  const [todosLoading, setTodosLoading] = useState(false);
  const [attendanceLoading, setAttendanceLoading] = useState(false);
  const [hrLoading, setHrLoading] = useState(false);
  const [notesLoading, setNotesLoading] = useState(false);
  const [composerOpen, setComposerOpen] = useState(false);
  const [clockOpen, setClockOpen] = useState(false);
  const [leaveTypeOpen, setLeaveTypeOpen] = useState(false);

  const [scope, setScope] = useState<AttendanceScope>('self');
  const [departmentId, setDepartmentId] = useState<string | undefined>(undefined);

  const canCompose = isAdmin || hasPermission('Announcement', 'create');
  const canManage = isAdmin || hasPermission('Announcement', 'read');
  const canManageLeaveTypes = isAdmin || hasPermission('HrmsManagement', 'update');
  const canViewAttendanceDetail =
    isAdmin ||
    hasPermission('HrmsAttendance', 'read') ||
    hasPermission('HrmsManagement', 'read');

  /** 考勤：scope / 部门变化时单独刷新 */
  const loadAttendance = useCallback(
    async (nextScope: AttendanceScope, nextDepartmentId?: string) => {
      setAttendanceLoading(true);
      try {
        const data = await workbenchApi.attendance({
          scope: nextScope,
          departmentId:
            nextScope === 'department' ? nextDepartmentId ?? undefined : undefined,
        });
        setAttendance(data);
        if (data.scope !== nextScope) setScope(data.scope);
      } catch {
        setAttendance((current) => current);
      } finally {
        setAttendanceLoading(false);
      }
    },
    [],
  );

  /** silent=true 用于「静默刷新」：保留旧内容直到新数据到达，不切 loading 骨架。
      切回窗口 / 定时轮询时若把卡片切成 Skeleton，高度与结构会跳一下，
      看起来就像卡片尺寸变形；首屏加载仍走普通分支显示骨架。 */
  const loadHr = useCallback(async (silent = false) => {
    if (!silent) setHrLoading(true);
    try {
      setHr(await workbenchApi.hr());
    } catch {
      setHr((current) => current);
    } finally {
      if (!silent) setHrLoading(false);
    }
  }, []);

  const loadTodos = useCallback(async (silent = false) => {
    if (!silent) setTodosLoading(true);
    try {
      setTodos(await workbenchApi.todos(8));
    } catch {
      setTodos((current) => current);
    } finally {
      if (!silent) setTodosLoading(false);
    }
  }, []);

  const loadNotes = useCallback(async () => {
    setNotesLoading(true);
    try {
      setNotes(await workbenchApi.notes());
    } catch {
      setNotes((current) => current);
    } finally {
      setNotesLoading(false);
    }
  }, []);

  const loadAnnouncements = useCallback(async () => {
    try {
      setAnnouncements(await announcementsApi.active(20));
    } catch {
      // 忽略：无公告权限时保持空列表
    }
  }, []);

  const loadSchedules = useCallback(async () => {
    try {
      setSchedules(await workbenchApi.schedules());
    } catch {
      setSchedules((current) => current);
    }
  }, []);

  const loadInitial = useCallback(async () => {
    setLoading(true);
    const [profileRes, todosRes, attRes, hrRes, kbRes, scheduleRes, noteRes] =
      await Promise.allSettled([
        workbenchApi.profile(),
        workbenchApi.todos(8),
        workbenchApi.attendance({ scope: 'self' }),
        workbenchApi.hr(),
        workbenchApi.knowledge(6),
        workbenchApi.schedules(),
        workbenchApi.notes(),
      ]);

    if (profileRes.status === 'fulfilled') setProfile(profileRes.value);
    if (todosRes.status === 'fulfilled') setTodos(todosRes.value);
    if (attRes.status === 'fulfilled') {
      setAttendance(attRes.value);
      if (attRes.value.scope !== 'self') setScope(attRes.value.scope);
    }
    if (hrRes.status === 'fulfilled') setHr(hrRes.value);
    if (kbRes.status === 'fulfilled') setKnowledge(kbRes.value);
    if (scheduleRes.status === 'fulfilled') setSchedules(scheduleRes.value);
    if (noteRes.status === 'fulfilled') setNotes(noteRes.value);

    await loadAnnouncements();
    setLoading(false);
  }, [loadAnnouncements]);

  useEffect(() => {
    void loadInitial();
  }, [loadInitial]);

  /** 切回页面时刷新：人事管理里审批过的请假、补录的排班能立即体现 */
  useEffect(() => {
    const onFocus = () => {
      // 静默刷新：不切 loading 骨架，卡片保持原有内容与尺寸
      void loadHr(true);
      void loadTodos(true);
    };
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, [loadHr, loadTodos]);

  /** 15s 轻轮询：待办与通知动态（与通知中心保持一致的心跳） */
  useEffect(() => {
    const timer = window.setInterval(() => {
      // 心跳同样静默：避免每 15 秒把待办卡闪成一次骨架
      void loadTodos(true);
      void loadAnnouncements();
    }, 15_000);
    return () => window.clearInterval(timer);
  }, [loadTodos, loadAnnouncements]);

  const onChangeScope = (nextScope: AttendanceScope, nextDepartmentId?: string) => {
    setScope(nextScope);
    if (nextDepartmentId) setDepartmentId(nextDepartmentId);
    void loadAttendance(nextScope, nextDepartmentId ?? departmentId);
  };

  const ack = async (id: string) => {
    await announcementsApi.ack(id);
    await loadAnnouncements();
  };

  const createSchedule = async (data: { title: string; note?: string; startAt: string }) => {
    await workbenchApi.createSchedule(data);
    await loadSchedules();
  };

  const toggleSchedule = async (id: string, done: boolean) => {
    await workbenchApi.updateSchedule(id, { done });
    await loadSchedules();
  };

  const deleteSchedule = async (id: string) => {
    await workbenchApi.removeSchedule(id);
    await loadSchedules();
  };

  const createNote = async (content: string, color: string) => {
    await workbenchApi.createNote({ content, color });
    await loadNotes();
  };

  const updateNote = async (
    id: string,
    data: { content?: string; color?: string; pinned?: boolean },
  ) => {
    const updated = await workbenchApi.updateNote(id, data);
    setNotes((current) => {
      const next = current.map((note) => (note.id === id ? updated : note));
      return next.sort((a, b) => {
        if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
        return new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime();
      });
    });
  };

  const removeNote = async (id: string) => {
    await workbenchApi.removeNote(id);
    setNotes((current) => current.filter((note) => note.id !== id));
  };

  const addNote = () => {
    // 卡片改为自由画布后按 data-wb-card 定位，不再依赖固定的栅格 ref
    const card = document.querySelector<HTMLElement>('[data-wb-card="notes"]');
    card?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    window.setTimeout(() => {
      card?.querySelector<HTMLElement>('.wb-note__add-trigger')?.click();
    }, 320);
  };

  /** 打卡成功后同步刷新考勤与员工数据（工时/状态立即更新） */
  const afterClock = () => {
    void loadHr();
    void loadAttendance(scope, departmentId);
  };

  /** 请假提交/撤回后：班表、考勤、工资口径都可能变化 */
  const afterLeave = async () => {
    await Promise.all([loadHr(), loadAttendance(scope, departmentId)]);
  };

  const pendingTickets = todos?.tickets.total ?? 0;
  const overdueTickets = todos?.tickets.overdue ?? 0;
  const pendingApprovals = todos?.approvals.total ?? 0;
  const attendanceRate = attendance?.self.month.attendanceRate ?? null;
  const lateDays = attendance?.self.month.lateDays ?? 0;
  const pendingSchedules = schedules.filter((item) => !item.done).length;

  return (
    <div className="wb-page">
      <ProfileHero
        profile={profile}
        attendance={attendance}
        hr={hr}
        canCompose={canCompose}
        onCompose={() => setComposerOpen(true)}
        onAddNote={addNote}
        onClock={() => setClockOpen(true)}
        onAvatarUpdated={(avatar) =>
          setProfile((current) => (current ? { ...current, avatar } : current))
        }
      />

      {/* 全部卡片纳入自由画布：可拖放、可无级缩放，位置与尺寸按租户隔离持久化。
          蓝图中的 col/span 仅用于生成首屏默认布局，之后完全由用户布局决定。 */}
      <FreeDashboard
        items={[
          {
            id: 'stat-tickets', label: '待办工单', col: 0, span: 3, y: 0, h: 118,
            node: (
              <StatCard
                title="待办工单"
                value={pendingTickets}
                suffix="单"
                loading={todosLoading || (loading && !todos)}
                trend={overdueTickets > 0 ? `逾期 ${overdueTickets} 单` : '无逾期'}
                onClick={() => navigate('/tickets')}
              />
            ),
          },
          {
            id: 'stat-approvals', label: '待我审批', col: 3, span: 3, y: 0, h: 118,
            node: (
              <StatCard
                title="待我审批"
                value={pendingApprovals}
                suffix="项"
                loading={todosLoading || (loading && !todos)}
                trend={pendingApprovals > 0 ? '等待处理' : '全部已处理'}
                onClick={() => navigate('/approval')}
              />
            ),
          },
          {
            id: 'stat-attendance', label: '本月出勤率', col: 6, span: 3, y: 0, h: 118,
            node: (
              <StatCard
                title="本月出勤率"
                value={attendanceRate != null ? attendanceRate : '—'}
                suffix={attendanceRate != null ? '%' : undefined}
                loading={attendanceLoading || (loading && !attendance)}
                trend={lateDays > 0 ? `迟到 ${lateDays} 天` : '无迟到'}
              />
            ),
          },
          {
            id: 'stat-schedules', label: '我的日程', col: 9, span: 3, y: 0, h: 118,
            node: (
              <StatCard
                title="我的日程"
                value={schedules.length}
                suffix="项"
                loading={loading && schedules.length === 0}
                trend={pendingSchedules > 0 ? `待完成 ${pendingSchedules} 项` : '全部完成'}
              />
            ),
          },
          {
            id: 'attendance', label: '考勤', col: 0, span: 7, y: 128, h: 320,
            node: (
              <AttendancePanel
                data={attendance}
                hr={hr}
                loading={attendanceLoading || (loading && !attendance)}
                scope={scope}
                departmentId={departmentId}
                canViewDetail={canViewAttendanceDetail}
                onClock={() => setClockOpen(true)}
                onChangeScope={onChangeScope}
              />
            ),
          },
          {
            id: 'schedule', label: '日程', col: 7, span: 5, y: 128, h: 320,
            node: (
              <SchedulePanel
                schedules={schedules}
                loading={loading && schedules.length === 0}
                onCreate={createSchedule}
                onToggle={toggleSchedule}
                onDelete={deleteSchedule}
              />
            ),
          },
          {
            id: 'todos', label: '我的待办', col: 0, span: 5, y: 458, h: 320,
            node: <TodoPanel todos={todos} loading={todosLoading || (loading && !todos)} />,
          },
          {
            id: 'announcements', label: '通知动态', col: 5, span: 7, y: 458, h: 320,
            node: (
              <AnnouncementPanel
                items={announcements}
                loading={loading && announcements.length === 0}
                canCompose={canCompose}
                canManage={canManage}
                onOpenCompose={() => setComposerOpen(true)}
                onOpenManage={() => navigate('/announcements')}
                onAck={ack}
                onRefresh={() => void loadAnnouncements()}
              />
            ),
          },
          {
            id: 'week', label: '我的班表', col: 0, span: 4, y: 788, h: 270,
            node: (
              <WeekSchedulePanel
                items={hr?.week ?? []}
                loading={hrLoading && !hr}
                hasEmployee={Boolean(hr?.hasEmployee)}
              />
            ),
          },
          {
            id: 'leave', label: '请假', col: 4, span: 4, y: 788, h: 270,
            node: (
              <LeavePanel
                hr={hr}
                loading={hrLoading && !hr}
                canManageTypes={canManageLeaveTypes}
                onManageTypes={() => setLeaveTypeOpen(true)}
                onRefresh={afterLeave}
                onOpenApprovals={() => navigate('/approval')}
              />
            ),
          },
          {
            id: 'payroll', label: '薪酬', col: 8, span: 4, y: 788, h: 270,
            node: <PayrollPanel hr={hr} loading={hrLoading && !hr} />,
          },
          {
            id: 'knowledge', label: '知识库', col: 0, span: 5, y: 1068, h: 310,
            node: <KnowledgePanel items={knowledge} loading={loading && knowledge.length === 0} />,
          },
          {
            id: 'notes', label: '便签', col: 5, span: 7, y: 1068, h: 310,
            node: (
              <NotesPanel
                items={notes}
                loading={notesLoading || (loading && notes.length === 0)}
                onCreate={createNote}
                onUpdate={updateNote}
                onRemove={removeNote}
                onRefresh={() => void loadNotes()}
              />
            ),
          },
        ]}
      />

      <AnnouncementComposer
        open={composerOpen}
        onClose={() => setComposerOpen(false)}
        onCreated={() => {
          void loadAnnouncements();
          message.success('已下发，员工登录后会收到提醒');
        }}
      />

      <ClockModal
        open={clockOpen}
        hr={hr}
        onClose={() => setClockOpen(false)}
        onDone={afterClock}
      />

      <LeaveTypeSettings
        open={leaveTypeOpen}
        types={hr?.leaveTypes ?? []}
        onClose={() => setLeaveTypeOpen(false)}
        onRefresh={async () => {
          await loadHr();
        }}
      />
    </div>
  );
}
