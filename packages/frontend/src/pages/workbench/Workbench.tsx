import { useCallback, useEffect, useRef, useState } from 'react';
import { message } from 'antd';
import { useNavigate } from 'react-router-dom';
import {
  announcementsApi,
  workbenchApi,
  type AnnouncementActiveItem,
  type AnnouncementPendingItem,
  type WorkbenchAttendance,
  type WorkbenchKnowledgeItem,
  type WorkbenchNote,
  type WorkbenchProfile,
  type WorkbenchSchedule,
  type WorkbenchTodos,
} from '../../api';
import { useAuthStore } from '../../stores/auth';
import ProfileHero from './ProfileHero';
import TodoPanel from './TodoPanel';
import AttendancePanel from './AttendancePanel';
import SchedulePanel from './SchedulePanel';
import AnnouncementPanel from './AnnouncementPanel';
import KnowledgePanel from './KnowledgePanel';
import NotesPanel from './NotesPanel';
import AnnouncementComposer from './AnnouncementComposer';
import AnnouncementGate from './AnnouncementGate';
import './workbench.css';

type AttendanceScope = 'self' | 'department';

export default function Workbench() {
  const navigate = useNavigate();
  const { hasPermission, hasRole } = useAuthStore();
  const isAdmin = hasRole('admin');

  const [profile, setProfile] = useState<WorkbenchProfile | null>(null);
  const [todos, setTodos] = useState<WorkbenchTodos | null>(null);
  const [attendance, setAttendance] = useState<WorkbenchAttendance | null>(null);
  const [knowledge, setKnowledge] = useState<WorkbenchKnowledgeItem[]>([]);
  const [schedules, setSchedules] = useState<WorkbenchSchedule[]>([]);
  const [notes, setNotes] = useState<WorkbenchNote[]>([]);
  const [announcements, setAnnouncements] = useState<AnnouncementActiveItem[]>([]);
  const [pending, setPending] = useState<AnnouncementPendingItem[]>([]);

  const [loading, setLoading] = useState(true);
  const [todosLoading, setTodosLoading] = useState(false);
  const [attendanceLoading, setAttendanceLoading] = useState(false);
  const [notesLoading, setNotesLoading] = useState(false);
  const [composerOpen, setComposerOpen] = useState(false);

  const [scope, setScope] = useState<AttendanceScope>('self');
  const [departmentId, setDepartmentId] = useState<string | undefined>(undefined);

  const notesRef = useRef<HTMLDivElement | null>(null);

  const canCompose = isAdmin || hasPermission('Announcement', 'create');
  const canManage = isAdmin || hasPermission('Announcement', 'read');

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
        // 后端可能因权限不足把 scope 降级为 self
        if (data.scope !== nextScope) setScope(data.scope);
      } catch {
        setAttendance((current) => current);
      } finally {
        setAttendanceLoading(false);
      }
    },
    [],
  );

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
    const [activeRes, pendingRes] = await Promise.allSettled([
      announcementsApi.active(20),
      announcementsApi.pending(),
    ]);
    if (activeRes.status === 'fulfilled') setAnnouncements(activeRes.value);
    if (pendingRes.status === 'fulfilled') setPending(pendingRes.value);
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
    const [profileRes, todosRes, attRes, kbRes, scheduleRes, noteRes] = await Promise.allSettled([
      workbenchApi.profile(),
      workbenchApi.todos(8),
      workbenchApi.attendance({ scope: 'self' }),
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
    if (kbRes.status === 'fulfilled') setKnowledge(kbRes.value);
    if (scheduleRes.status === 'fulfilled') setSchedules(scheduleRes.value);
    if (noteRes.status === 'fulfilled') setNotes(noteRes.value);

    await loadAnnouncements();
    setLoading(false);
  }, [loadAnnouncements]);

  useEffect(() => {
    void loadInitial();
  }, [loadInitial]);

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
      // 置顶的排前面，其余按更新时间倒序（与后端一致）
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

  return (
    <div className="wb-page">
      <ProfileHero
        profile={profile}
        attendance={attendance}
        canCompose={canCompose}
        onCompose={() => setComposerOpen(true)}
        onAddNote={addNote}
      />

      <div className="wb-grid">
        <div className="wb-span-5">
          <TodoPanel todos={todos} loading={todosLoading || (loading && !todos)} />
        </div>

        <div className="wb-span-7">
          <AttendancePanel
            data={attendance}
            loading={attendanceLoading || (loading && !attendance)}
            scope={scope}
            departmentId={departmentId}
            onChangeScope={onChangeScope}
          />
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

        <div className="wb-span-5">
          <SchedulePanel
            schedules={schedules}
            loading={loading && schedules.length === 0}
            onCreate={createSchedule}
            onToggle={toggleSchedule}
            onDelete={deleteSchedule}
          />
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

      <AnnouncementGate items={pending} onAck={ack} onRefresh={() => void loadAnnouncements()} />
    </div>
  );
}
