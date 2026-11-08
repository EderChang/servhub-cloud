import { useCallback, useEffect, useRef, useState } from 'react';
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

  const notesRef = useRef<HTMLDivElement | null>(null);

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

  const loadHr = useCallback(async () => {
    setHrLoading(true);
    try {
      setHr(await workbenchApi.hr());
    } catch {
      setHr((current) => current);
    } finally {
      setHrLoading(false);
    }
  }, []);

  const loadTodos = useCallback(async () => {
    setTodosLoading(true);
    try {
      setTodos(await workbenchApi.todos(8));
    } catch {
      setTodos((current) => current);
    } finally {
      setTodosLoading(false);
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
      void loadHr();
      void loadTodos();
    };
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, [loadHr, loadTodos]);

  /** 15s 轻轮询：待办与通知动态（与通知中心保持一致的心跳） */
  useEffect(() => {
    const timer = window.setInterval(() => {
      void loadTodos();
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
    notesRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    window.setTimeout(() => {
      const trigger = notesRef.current?.querySelector<HTMLElement>('.wb-note__add-trigger');
      trigger?.click();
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

      <div className="wb-overview servhub-fade-up">
        <StatCard
          title="待办工单"
          value={pendingTickets}
          suffix="单"
          loading={todosLoading || (loading && !todos)}
          trend={overdueTickets > 0 ? `逾期 ${overdueTickets} 单` : '无逾期'}
          onClick={() => navigate('/tickets')}
        />
        <StatCard
          title="待我审批"
          value={pendingApprovals}
          suffix="项"
          loading={todosLoading || (loading && !todos)}
          trend={pendingApprovals > 0 ? '等待处理' : '全部已处理'}
          onClick={() => navigate('/approval')}
        />
        <StatCard
          title="本月出勤率"
          value={attendanceRate != null ? attendanceRate : '—'}
          suffix={attendanceRate != null ? '%' : ''}
          loading={attendanceLoading || (loading && !attendance)}
          trend={lateDays > 0 ? `迟到 ${lateDays} 天` : '无迟到'}
        />
        <StatCard
          title="我的日程"
          value={schedules.length}
          suffix="项"
          loading={loading && schedules.length === 0}
          trend={pendingSchedules > 0 ? `待完成 ${pendingSchedules} 项` : '全部完成'}
        />
      </div>

      <div className="wb-grid">
        {/* 第一排：考勤 + 日程 */}
        <div className="wb-span-7">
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
        </div>

        <div className="wb-span-5">
          <SchedulePanel
            schedules={schedules}
            loading={loading && schedules.length === 0}
            onCreate={createSchedule}
            onToggle={toggleSchedule}
            onDelete={deleteSchedule}
          />
        </div>

        {/* 第二排：待办 + 通知 */}
        <div className="wb-span-5">
          <TodoPanel todos={todos} loading={todosLoading || (loading && !todos)} />
        </div>

        <div className="wb-span-7">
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
        </div>

        <div className="wb-span-4">
          <WeekSchedulePanel
            items={hr?.week ?? []}
            loading={hrLoading && !hr}
            hasEmployee={Boolean(hr?.hasEmployee)}
          />
        </div>

        <div className="wb-span-4">
          <LeavePanel
            hr={hr}
            loading={hrLoading && !hr}
            canManageTypes={canManageLeaveTypes}
            onManageTypes={() => setLeaveTypeOpen(true)}
            onRefresh={afterLeave}
            onOpenApprovals={() => navigate('/approval')}
          />
        </div>

        <div className="wb-span-4">
          <PayrollPanel hr={hr} loading={hrLoading && !hr} />
        </div>

        <div className="wb-span-5">
          <KnowledgePanel items={knowledge} loading={loading && knowledge.length === 0} />
        </div>

        <div className="wb-span-7" ref={notesRef}>
          <NotesPanel
            items={notes}
            loading={notesLoading || (loading && notes.length === 0)}
            onCreate={createNote}
            onUpdate={updateNote}
            onRemove={removeNote}
            onRefresh={() => void loadNotes()}
          />
        </div>
      </div>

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
