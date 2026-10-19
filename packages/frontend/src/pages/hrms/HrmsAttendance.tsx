import { useCallback, useEffect, useMemo, useState } from 'react';
import { Alert,
  Avatar,
  Button,
  Card,
  Col,
  DatePicker,
  Divider,
  Empty,
  Form,
  Input,
  InputNumber,
  message,
  Modal,
  Popconfirm,
  Progress,
  Row,
  Space,
  Statistic,
  Switch,
  Table,
  Tabs,
  Tag,
  TimePicker,
  Tooltip,
  Typography,
  Upload,
  type TableColumnsType, } from 'antd';
import {
  CalendarOutlined,
  ClockCircleOutlined,
  DeleteOutlined,
  DownloadOutlined,
  EditOutlined,
  FileExcelOutlined,
  PlusOutlined,
  ReloadOutlined,
  SafetyCertificateOutlined,
  SaveOutlined,
  SettingOutlined,
  TeamOutlined,
  UploadOutlined,
  UserAddOutlined,
} from '@ant-design/icons';
import dayjs, { type Dayjs } from 'dayjs';
import {
  hrmsApi,
  type HrmsAttendanceLog,
  type HrmsAttendanceStatus,
  type HrmsEmployee,
  type HrmsMonthlyStats,
  type HrmsOnlineBoard,
  type HrmsOperationAudit,
  type HrmsAuditAction,
  type HrmsSchedule,
  type HrmsShiftTemplate,
} from '../../api';
import { useAuthStore } from '../../stores/auth';
import './hrms.css';
import ServhubSelect from '../../components/ServhubSelect';

const { Title, Text } = Typography;
const { RangePicker } = DatePicker;

const statusMeta: Record<
  HrmsAttendanceStatus,
  { text: string; color: string; tag: string }
> = {
  online: { text: '签入', color: '#22a06b', tag: 'success' },
  away: { text: '离开', color: '#d9a514', tag: 'warning' },
  break: { text: '小休', color: '#d9a514', tag: 'gold' },
  lunch: { text: '饭点', color: '#fa8c16', tag: 'orange' },
  meeting: { text: '会议', color: '#1677ff', tag: 'blue' },
  coaching: { text: '辅导', color: '#722ed1', tag: 'purple' },
  training: { text: '培训', color: '#13c2c2', tag: 'cyan' },
  offline: { text: '离线', color: '#98a2b3', tag: 'default' },
};

const getStatusMeta = (status: HrmsAttendanceStatus) => statusMeta[status] ?? statusMeta.offline;

const auditActionMeta: Record<HrmsAuditAction, { text: string; color: string }> = {
  page_view: { text: '访问页面', color: 'blue' },
  interaction: { text: '页面操作', color: 'cyan' },
  check_in: { text: '签到', color: 'green' },
  recheck_in: { text: '重新签入', color: 'geekblue' },
  check_out: { text: '主动签退', color: 'default' },
  inactivity_checkout: { text: '无操作签退', color: 'orange' },
};

function formatDuration(seconds: number) {
  const safe = Math.max(0, Math.floor(seconds));
  const hours = Math.floor(safe / 3600);
  const minutes = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;
  return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

function formatMinutes(minutes: number) {
  const safe = Math.max(0, Math.round(minutes));
  return `${Math.floor(safe / 60)}小时${safe % 60}分`;
}

function employeeInitial(name: string) {
  return name.trim().slice(-2) || '员工';
}

export default function HrmsAttendance() {
  const isAdmin = useAuthStore((state) => state.hasRole('admin'));
  const canCreateSchedule = useAuthStore((state) =>
    state.hasPermission('HrmsSchedule', 'create'),
  );
  const canUpdateSchedule = useAuthStore((state) =>
    state.hasPermission('HrmsSchedule', 'update'),
  );
  const canDeleteSchedule = useAuthStore((state) =>
    state.hasPermission('HrmsSchedule', 'delete'),
  );
  const canExportAttendance = useAuthStore((state) =>
    state.hasPermission('HrmsAttendance', 'export'),
  );
  const canExportSchedule = useAuthStore((state) =>
    state.hasPermission('HrmsSchedule', 'export'),
  );
  const [loading, setLoading] = useState(true);
  const [actionLoading, setActionLoading] = useState(false);
  const [clock, setClock] = useState(() => dayjs());
  const [board, setBoard] = useState<HrmsOnlineBoard | null>(null);
  const [boardLoadedAt, setBoardLoadedAt] = useState(() => Date.now());
  const [employees, setEmployees] = useState<HrmsEmployee[]>([]);
  const [shifts, setShifts] = useState<HrmsShiftTemplate[]>([]);
  const [schedules, setSchedules] = useState<HrmsSchedule[]>([]);
  const [stats, setStats] = useState<HrmsMonthlyStats | null>(null);
  const [logs, setLogs] = useState<HrmsAttendanceLog[]>([]);
  const [audits, setAudits] = useState<HrmsOperationAudit[]>([]);
  const [auditAction, setAuditAction] = useState<HrmsAuditAction>();
  const [auditRange, setAuditRange] = useState<[Dayjs, Dayjs]>(() => [
    dayjs().subtract(6, 'day'),
    dayjs(),
  ]);
  const [inactivityMinutes, setInactivityMinutes] = useState(15);
  const [settingSaving, setSettingSaving] = useState(false);
  const [teamId, setTeamId] = useState<string>();
  const [userId, setUserId] = useState<string>();
  const [scheduleMonth, setScheduleMonth] = useState(() => dayjs());
  const [statsMonth, setStatsMonth] = useState(() => dayjs());
  const [logRange, setLogRange] = useState<[Dayjs, Dayjs]>(() => [
    dayjs().startOf('month'),
    dayjs(),
  ]);
  const [scheduleModalOpen, setScheduleModalOpen] = useState(false);
  const [editingSchedule, setEditingSchedule] = useState<HrmsSchedule | null>(null);
  const [employeeModalOpen, setEmployeeModalOpen] = useState(false);
  const [employeeSaving, setEmployeeSaving] = useState(false);
  const [importModalOpen, setImportModalOpen] = useState(false);
  const [importFile, setImportFile] = useState<File>();
  const [importing, setImporting] = useState(false);
  const [importErrors, setImportErrors] = useState<
    Array<{ row: number; message: string }>
  >([]);
  const [shiftModalOpen, setShiftModalOpen] = useState(false);
  const [shiftSaving, setShiftSaving] = useState(false);
  const [scheduleForm] = Form.useForm();
  const [employeeForm] = Form.useForm();
  const [shiftForm] = Form.useForm();

  const teamOptions = useMemo(() => {
    const map = new Map<string, string>();
    employees.forEach((employee) =>
      employee.teams.forEach((team) => map.set(team.id, team.name)),
    );
    return Array.from(map, ([value, label]) => ({ value, label }));
  }, [employees]);

  const employeeOptions = useMemo(
    () =>
      employees
        .filter((employee) => !teamId || employee.teams.some((team) => team.id === teamId))
        .map((employee) => ({
          value: employee.id,
          label: `${employee.name}（${
            employee.username
              ? `账号：${employee.username}`
              : employee.employeeNo || (employee.employmentType === 'outsourced' ? '外包' : '内部')
          }）`,
        })),
    [employees, teamId],
  );

  const filters = useMemo(
    () => ({ teamId, userId }),
    [teamId, userId],
  );

  const loadPresence = useCallback(async () => {
    const nextBoard = await hrmsApi.getOnlineBoard(teamId);
    setBoard(nextBoard);
    setBoardLoadedAt(Date.now());
  }, [teamId]);

  const loadSchedules = useCallback(async () => {
    setSchedules(
      await hrmsApi.getSchedules({
        month: scheduleMonth.format('YYYY-MM'),
        ...filters,
      }),
    );
  }, [filters, scheduleMonth]);

  const loadStats = useCallback(async () => {
    setStats(
      await hrmsApi.getMonthlyStats({
        month: statsMonth.format('YYYY-MM'),
        ...filters,
      }),
    );
  }, [filters, statsMonth]);

  const loadLogs = useCallback(async () => {
    const result = await hrmsApi.getAttendanceLogs({
      startDate: logRange[0].format('YYYY-MM-DD'),
      endDate: logRange[1].format('YYYY-MM-DD'),
      ...filters,
    });
    setLogs(result.items);
  }, [filters, logRange]);

  const loadAudits = useCallback(async () => {
    if (!isAdmin) return;
    const result = await hrmsApi.getOperationAudits({
      startDate: auditRange[0].format('YYYY-MM-DD'),
      endDate: auditRange[1].format('YYYY-MM-DD'),
      actionType: auditAction,
      ...filters,
      limit: 500,
    });
    setAudits(result.items);
  }, [auditAction, auditRange, filters, isAdmin]);

  const loadAttendanceSetting = useCallback(async () => {
    if (!isAdmin) return;
    const setting = await hrmsApi.getAttendanceSetting();
    setInactivityMinutes(setting.inactivityMinutes);
  }, [isAdmin]);

  const loadBase = useCallback(async () => {
    setLoading(true);
    try {
      const [nextEmployees, nextShifts] = await Promise.all([
        hrmsApi.getAttendanceEmployees(),
        hrmsApi.getShiftTemplates(),
      ]);
      setEmployees(nextEmployees);
      setShifts(nextShifts);
      await Promise.all([loadPresence(), loadSchedules(), loadStats(), loadLogs()]);
    } finally {
      setLoading(false);
    }
  }, [loadLogs, loadPresence, loadSchedules, loadStats]);

  const reloadEmployees = useCallback(async () => {
    setEmployees(await hrmsApi.getAttendanceEmployees());
  }, []);

  useEffect(() => {
    void loadBase();
  }, [loadBase]);

  useEffect(() => {
    if (!isAdmin) return;
    void Promise.all([loadAudits(), loadAttendanceSetting()]);
  }, [isAdmin, loadAttendanceSetting, loadAudits]);

  useEffect(() => {
    const timer = window.setInterval(() => setClock(dayjs()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    const timer = window.setInterval(() => void loadPresence(), 15_000);
    return () => window.clearInterval(timer);
  }, [loadPresence]);

  useEffect(() => {
    const refresh = () => void Promise.all([loadPresence(), loadLogs(), loadStats()]);
    window.addEventListener('hrms-attendance-changed', refresh);
    return () => window.removeEventListener('hrms-attendance-changed', refresh);
  }, [loadLogs, loadPresence, loadStats]);

  const openScheduleModal = (schedule?: HrmsSchedule | null, preset?: { employeeId?: string; workDate?: string }) => {
    setEditingSchedule(schedule ?? null);
    if (schedule) {
      scheduleForm.setFieldsValue({
        employeeId: schedule.employeeId,
        shiftTemplateId: schedule.shiftTemplateId,
        workDate: dayjs(schedule.workDate),
        expectedHours: schedule.expectedMinutes / 60,
        status: schedule.status,
        note: schedule.note,
      });
    } else {
      scheduleForm.resetFields();
      scheduleForm.setFieldsValue({
        employeeId: preset?.employeeId,
        workDate: preset?.workDate ? dayjs(preset.workDate) : dayjs(),
        shiftTemplateId: shifts.find((item) => item.isActive)?.id,
        status: 'scheduled',
      });
    }
    setScheduleModalOpen(true);
  };

  const saveSchedule = async () => {
    const values = await scheduleForm.validateFields();
    setActionLoading(true);
    try {
      const data = {
        employeeId: values.employeeId,
        shiftTemplateId: values.shiftTemplateId,
        workDate: values.workDate.format('YYYY-MM-DD'),
        expectedMinutes:
          values.expectedHours === undefined
            ? undefined
            : Math.round(values.expectedHours * 60),
        status: values.status,
        note: values.note,
      };
      if (editingSchedule) {
        await hrmsApi.updateSchedule(editingSchedule.id, data);
      } else {
        await hrmsApi.createSchedule(data);
      }
      message.success(editingSchedule ? '排班已更新' : '排班已创建');
      setScheduleModalOpen(false);
      await Promise.all([loadSchedules(), loadStats(), loadPresence()]);
    } finally {
      setActionLoading(false);
    }
  };

  const deleteSchedule = async (id: string) => {
    await hrmsApi.deleteSchedule(id);
    message.success('排班已删除');
    await Promise.all([loadSchedules(), loadStats()]);
  };

  const createEmployee = async () => {
    const values = await employeeForm.validateFields();
    setEmployeeSaving(true);
    try {
      await hrmsApi.createAttendanceEmployee(values);
      message.success('员工档案已新增，可直接用于排班');
      employeeForm.resetFields();
      employeeForm.setFieldValue('employmentType', 'outsourced');
      await Promise.all([reloadEmployees(), loadStats()]);
    } finally {
      setEmployeeSaving(false);
    }
  };

  const deactivateEmployee = async (id: string) => {
    await hrmsApi.deleteAttendanceEmployee(id);
    message.success('员工档案已停用，历史排班仍保留');
    if (userId === id) setUserId(undefined);
    await Promise.all([reloadEmployees(), loadSchedules(), loadStats()]);
  };

  const downloadScheduleTemplate = async () => {
    const blob = await hrmsApi.downloadScheduleImportTemplate();
    const url = window.URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `排班导入模板-${dayjs().format('YYYYMMDD')}.xlsx`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => window.URL.revokeObjectURL(url), 1000);
  };

  const importSchedules = async () => {
    if (!importFile) {
      message.warning('请先选择 Excel 文件');
      return;
    }
    setImporting(true);
    setImportErrors([]);
    try {
      const result = await hrmsApi.importSchedules(importFile);
      setImportErrors(result.errors);
      message.success(
        `导入完成：新增 ${result.created} 条，更新 ${result.updated} 条${
          result.skipped ? `，跳过 ${result.skipped} 条` : ''
        }`,
      );
      setImportFile(undefined);
      await Promise.all([loadSchedules(), loadStats()]);
      if (result.errors.length === 0) setImportModalOpen(false);
    } finally {
      setImporting(false);
    }
  };

  const createShift = async () => {
    const values = await shiftForm.validateFields();
    setShiftSaving(true);
    try {
      await hrmsApi.createShiftTemplate({
        name: values.name,
        startTime: values.startTime.format('HH:mm'),
        endTime: values.endTime.format('HH:mm'),
        breakMinutes: values.breakMinutes ?? 0,
        color: values.color || '#1677ff',
      });
      message.success('班次已新增');
      shiftForm.resetFields();
      setShifts(await hrmsApi.getShiftTemplates());
    } finally {
      setShiftSaving(false);
    }
  };

  const toggleShift = async (shift: HrmsShiftTemplate, checked: boolean) => {
    await hrmsApi.updateShiftTemplate(shift.id, { isActive: checked });
    setShifts(await hrmsApi.getShiftTemplates());
  };

  const exportLogs = async () => {
    const blob = await hrmsApi.exportAttendanceLogs({
      startDate: logRange[0].format('YYYY-MM-DD'),
      endDate: logRange[1].format('YYYY-MM-DD'),
      ...filters,
    });
    const url = window.URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `HRMS上下线明细_${logRange[0].format('YYYYMMDD')}_${logRange[1].format('YYYYMMDD')}.xlsx`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => window.URL.revokeObjectURL(url), 1000);
    message.success('Excel 已导出');
  };

  const saveAttendanceSetting = async () => {
    setSettingSaving(true);
    try {
      const setting = await hrmsApi.updateAttendanceSetting(inactivityMinutes);
      setInactivityMinutes(setting.inactivityMinutes);
      message.success(`无操作 ${setting.inactivityMinutes} 分钟后将自动签退`);
    } finally {
      setSettingSaving(false);
    }
  };

  const liveOffset = Math.max(0, Math.floor((Date.now() - boardLoadedAt) / 1000));

  const onlineColumns: TableColumnsType<HrmsOnlineBoard['employees'][number]> = [
    {
      title: '员工',
      key: 'employee',
      width: 200,
      render: (_, item) => (
        <Space>
          <Avatar src={item.avatar}>{employeeInitial(item.name)}</Avatar>
          <div>
            <Text strong>{item.name}</Text>
            <div className="hrms-muted">{item.username}</div>
          </div>
        </Space>
      ),
    },
    {
      title: '团队/部门',
      key: 'teams',
      width: 180,
      render: (_, item) => item.teams.map((team) => team.name).join('、') || '—',
    },
    {
      title: '状态',
      dataIndex: 'status',
      width: 110,
      render: (status: HrmsAttendanceStatus) => (
        <span className="hrms-status-label">
          <span
            className="hrms-status-dot"
            style={{ background: getStatusMeta(status).color }}
          />
          {getStatusMeta(status).text}
        </span>
      ),
    },
    {
      title: '本次持续时长',
      key: 'live',
      width: 150,
      render: (_, item) =>
        item.status === 'offline'
          ? '—'
          : <Text className="hrms-duration">{formatDuration(item.liveSeconds + liveOffset)}</Text>,
    },
    {
      title: '今日累计',
      key: 'today',
      width: 150,
      render: (_, item) =>
        formatDuration(
          item.todaySeconds + (item.status !== 'offline' ? liveOffset : 0),
        ),
    },
    {
      title: '签到时间',
      dataIndex: 'checkInAt',
      width: 160,
      render: (value?: string | null) => (value ? dayjs(value).format('MM-DD HH:mm:ss') : '—'),
    },
  ];

  // 横排排班表：行=员工，列=日期
  const scheduleDays = useMemo(() => {
    const start = scheduleMonth.startOf('month');
    const end = scheduleMonth.endOf('month');
    const days: Dayjs[] = [];
    let d = start;
    while (d.isBefore(end) || d.isSame(end, 'day')) {
      days.push(d);
      d = d.add(1, 'day');
    }
    return days;
  }, [scheduleMonth]);

  const weekdayLabels = ['日', '一', '二', '三', '四', '五', '六'];

  const schedulePivotRows = useMemo(() => {
    const map = new Map<string, { employee: HrmsSchedule['employee']; days: Record<string, HrmsSchedule | null> }>();
    for (const s of schedules) {
      const empId = s.employeeId;
      if (!map.has(empId)) {
        map.set(empId, { employee: s.employee, days: {} });
      }
      const dateKey = dayjs(s.workDate).format('YYYY-MM-DD');
      map.get(empId)!.days[dateKey] = s;
    }
    return Array.from(map.values());
  }, [schedules]);

  const scheduleColumns: TableColumnsType<any> = [
    {
      title: '员工',
      dataIndex: 'employeeName',
      key: 'employee',
      fixed: 'left',
      width: 140,
      render: (_, row: any) => (
        <Space size={4}>
          <span style={{ fontWeight: 500 }}>{row.employee?.name ?? '—'}</span>
          {row.employee?.employmentType === 'outsourced' && (
            <Tag color="orange" style={{ margin: 0, fontSize: 10 }}>外包</Tag>
          )}
        </Space>
      ),
    },
    ...scheduleDays.map((d) => {
      const dateStr = d.format('YYYY-MM-DD');
      const weekday = weekdayLabels[d.day()];
      const isWeekend = d.day() === 0 || d.day() === 6;
      return {
        title: (
          <div style={{ textAlign: 'center', lineHeight: 1.4 }}>
            <div style={{ fontSize: 13, fontWeight: 600 }}>{d.format('D')}</div>
            <div style={{ fontSize: 11, color: isWeekend ? '#ff4d4f' : '#999' }}>{weekday}</div>
          </div>
        ),
        dataIndex: dateStr,
        key: dateStr,
        width: 52,
        align: 'center' as const,
        onCell: (row: any) => ({
          onClick: () => {
            if (!canCreateSchedule && !canUpdateSchedule && !canDeleteSchedule) return;
            const sch: HrmsSchedule | null = row.days?.[dateStr] ?? null;
            if (sch) {
              if (canUpdateSchedule || canDeleteSchedule) openScheduleModal(sch);
            } else if (canCreateSchedule && row.employee?.id) {
              openScheduleModal(null, { employeeId: row.employee.id, workDate: dateStr });
            }
          },
          style: {
            cursor:
              canCreateSchedule || canUpdateSchedule || canDeleteSchedule
                ? 'pointer'
                : 'default',
            padding: '4px 2px',
          },
        }),
        render: (_: any, row: any) => {
          const sch: HrmsSchedule | null = row.days?.[dateStr] ?? null;
          const canEdit = canCreateSchedule || canUpdateSchedule || canDeleteSchedule;
          if (!sch) {
            return (
              <Tooltip
                title={
                  canCreateSchedule && row.employee?.id
                    ? `点击新增 ${row.employee.name} ${dateStr} 的排班`
                    : undefined
                }
              >
                <span
                  style={{
                    color: 'var(--servhub-border, #d9d9d9)',
                    fontSize: 11,
                  }}
                >
                  {canCreateSchedule && row.employee?.id ? '＋' : '—'}
                </span>
              </Tooltip>
            );
          }
          const color = sch.shiftTemplate?.color ?? '#98a2b3';
          const isCancelled = sch.status === 'cancelled';
          const startTime = dayjs(sch.startAt).format('HH:mm');
          const endTime = dayjs(sch.endAt).format('HH:mm');
          const shiftName = sch.shiftTemplate?.name ?? '自定义';
          return (
            <Tooltip
              title={
                <div>
                  <div>{shiftName}</div>
                  <div>{startTime} - {endTime}</div>
                  <div>排班: {Math.floor(sch.scheduledMinutes / 60)}h{sch.scheduledMinutes % 60 > 0 ? `${sch.scheduledMinutes % 60}m` : ''}</div>
                  {sch.note && <div>备注: {sch.note}</div>}
                  {(canUpdateSchedule || canDeleteSchedule) && <div style={{ marginTop: 4, color: '#69b1ff' }}>点击编辑 / 右键删除</div>}
                </div>
              }
            >
              <div
                style={{
                  background: isCancelled ? 'transparent' : color + '22',
                  border: `1px solid ${isCancelled ? 'var(--servhub-border, #d9d9d9)' : color + '88'}`,
                  borderRadius: 4,
                  padding: '2px 0',
                  fontSize: 11,
                  color: isCancelled ? '#bbb' : undefined,
                  textDecoration: isCancelled ? 'line-through' : 'none',
                  whiteSpace: 'nowrap',
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                }}
              >
                {shiftName}
              </div>
            </Tooltip>
          );
        },
      };
    }),
  ];

  const statColumns: TableColumnsType<HrmsMonthlyStats['rows'][number]> = [
    { title: '员工', dataIndex: 'name', width: 150 },
    {
      title: '团队/部门',
      key: 'teams',
      width: 170,
      render: (_, item) =>
        item.department || item.teams.map((team) => team.name).join('、') || '—',
    },
    { title: '排班天数', dataIndex: 'scheduleDays', width: 100 },
    {
      title: '在线时长',
      dataIndex: 'actualMinutes',
      width: 140,
      render: formatMinutes,
    },
    {
      title: '排班时长',
      dataIndex: 'scheduledMinutes',
      width: 140,
      render: formatMinutes,
    },
    {
      title: '应出勤时长',
      dataIndex: 'expectedMinutes',
      width: 140,
      render: formatMinutes,
    },
    {
      title: '请假时长',
      dataIndex: 'leaveMinutes',
      width: 120,
      render: (value?: number) => (value ? formatMinutes(value) : '—'),
    },
    {
      title: '达成率',
      dataIndex: 'attendanceRate',
      width: 180,
      render: (value: number | null) =>
        value === null ? '—' : <Progress percent={Math.min(value, 100)} size="small" format={() => `${value}%`} />,
    },
    {
      title: '工时差异',
      dataIndex: 'varianceMinutes',
      width: 130,
      render: (value: number) => (
        <Text type={value < 0 ? 'danger' : value > 0 ? 'success' : undefined}>
          {value > 0 ? '+' : ''}
          {formatMinutes(Math.abs(value))}
        </Text>
      ),
    },
  ];

  const logColumns: TableColumnsType<HrmsAttendanceLog> = [
    { title: '员工', key: 'name', width: 150, render: (_, item) => item.user.name },
    {
      title: '团队/部门',
      key: 'teams',
      width: 170,
      render: (_, item) => item.user.teams.map((team) => team.name).join('、') || '—',
    },
    {
      title: '签到时间',
      dataIndex: 'checkInAt',
      width: 180,
      render: (value: string) => dayjs(value).format('YYYY-MM-DD HH:mm:ss'),
    },
    {
      title: '签退时间',
      dataIndex: 'checkOutAt',
      width: 180,
      render: (value?: string | null) => (value ? dayjs(value).format('YYYY-MM-DD HH:mm:ss') : '进行中'),
    },
    {
      title: '时长',
      dataIndex: 'durationSeconds',
      width: 130,
      render: formatDuration,
    },
    {
      title: '状态',
      dataIndex: 'status',
      width: 100,
      render: (status: HrmsAttendanceStatus) => (
        <Tag color={getStatusMeta(status).tag}>{getStatusMeta(status).text}</Tag>
      ),
    },
    {
      title: '签退方式',
      dataIndex: 'checkoutReason',
      width: 170,
      render: (value?: string | null) =>
        value === 'heartbeat_timeout'
          ? '心跳超时自动签退'
          : value === 'inactivity_timeout'
            ? '无操作自动签退'
          : value === 'manual'
            ? '员工签退'
            : value === 'admin'
              ? '管理员签退'
              : '—',
    },
    {
      title: '关联班次',
      key: 'shift',
      width: 130,
      render: (_, item) => item.schedule?.shiftTemplate?.name ?? '—',
    },
  ];

  const auditColumns: TableColumnsType<HrmsOperationAudit> = [
    {
      title: '员工',
      key: 'employee',
      width: 150,
      render: (_, item) => (
        <div>
          <Text strong>{item.user.name}</Text>
          <div className="hrms-muted">{item.user.username}</div>
        </div>
      ),
    },
    {
      title: '团队/部门',
      key: 'teams',
      width: 170,
      render: (_, item) => item.user.teams.map((team) => team.name).join('、') || '—',
    },
    {
      title: '操作类型',
      dataIndex: 'actionType',
      width: 130,
      render: (value: HrmsAuditAction) => (
        <Tag color={auditActionMeta[value]?.color}>
          {auditActionMeta[value]?.text ?? value}
        </Tag>
      ),
    },
    {
      title: '页面',
      dataIndex: 'route',
      width: 220,
      ellipsis: true,
      render: (value?: string | null) => value || '—',
    },
    {
      title: '操作对象',
      dataIndex: 'target',
      width: 220,
      ellipsis: true,
      render: (value?: string | null) => value || '—',
    },
    {
      title: 'IP 地址',
      dataIndex: 'ipAddress',
      width: 130,
      render: (value?: string | null) => value || '—',
    },
    {
      title: '时间',
      dataIndex: 'createdAt',
      width: 180,
      render: (value: string) => dayjs(value).format('YYYY-MM-DD HH:mm:ss'),
    },
  ];

  const filterBar = (
    <Space wrap>
      <ServhubSelect
        allowClear
        placeholder="全部团队"
        value={teamId}
        style={{ width: 160 }}
        options={teamOptions}
        onChange={(value) => {
          setTeamId(value);
          setUserId(undefined);
        }}
      />
      <ServhubSelect
        allowClear
        showSearch
        optionFilterProp="label"
        placeholder="全部员工"
        value={userId}
        style={{ width: 200 }}
        options={employeeOptions}
        onChange={setUserId}
      />
    </Space>
  );

  const onlineTab = (
    <>
      <div className="hrms-attendance-summary">
        <div><span className="hrms-status-dot online" />签入 <strong>{board?.summary.online ?? 0}</strong></div>
        <div><span className="hrms-status-dot away" />离开 <strong>{board?.summary.away ?? 0}</strong></div>
        <div>小休 <strong>{board?.summary.break ?? 0}</strong></div>
        <div>饭点 <strong>{board?.summary.lunch ?? 0}</strong></div>
        <div>会议 <strong>{board?.summary.meeting ?? 0}</strong></div>
        <div>辅导 <strong>{board?.summary.coaching ?? 0}</strong></div>
        <div><span className="hrms-status-dot offline" />离线 <strong>{board?.summary.offline ?? 0}</strong></div>
        <div>员工总数 <strong>{board?.summary.total ?? 0}</strong></div>
      </div>
      <div className="hrms-section-heading">
        {filterBar}
        <Button icon={<ReloadOutlined />} onClick={() => void loadPresence()}>刷新</Button>
      </div>
      <Table
        rowKey="id"
        columns={onlineColumns}
        dataSource={board?.employees ?? []}
        loading={loading}
        pagination={{ pageSize: 20, showSizeChanger: false }}
        scroll={{ x: 1030 }}
      />
    </>
  );

  const scheduleTab = (
    <>
      <div className="hrms-section-heading">
        <Space wrap>
          <DatePicker
            picker="month"
            value={scheduleMonth}
            onChange={(value) => value && setScheduleMonth(value)}
          />
          {filterBar}
        </Space>
        <Space wrap>
          {canCreateSchedule && (
            <Button icon={<UserAddOutlined />} onClick={() => setEmployeeModalOpen(true)}>
              员工档案
            </Button>
          )}
          {canCreateSchedule && (
            <Button icon={<UploadOutlined />} onClick={() => {
              setImportErrors([]);
              setImportModalOpen(true);
            }}>
              导入排班
            </Button>
          )}
          {(canCreateSchedule || canUpdateSchedule || canDeleteSchedule) && (
            <Button icon={<SettingOutlined />} onClick={() => setShiftModalOpen(true)}>
              班次设置
            </Button>
          )}
          {canCreateSchedule && (
            <Button type="primary" icon={<PlusOutlined />} onClick={() => openScheduleModal()}>
              新增排班
            </Button>
          )}
        </Space>
      </div>
      <Table
        rowKey={(row) => row.employee?.id ?? Math.random().toString()}
        columns={scheduleColumns}
        dataSource={schedulePivotRows}
        loading={loading}
        pagination={false}
        scroll={{ x: 140 + scheduleDays.length * 52 }}
        size="small"
        bordered
      />
    </>
  );

  const statsTab = (
    <>
      <div className="hrms-section-heading">
        <Space wrap>
          <DatePicker
            picker="month"
            value={statsMonth}
            onChange={(value) => value && setStatsMonth(value)}
          />
          {filterBar}
        </Space>
        <Button icon={<ReloadOutlined />} onClick={() => void loadStats()}>刷新统计</Button>
      </div>
      <div className="hrms-stat-grid hrms-attendance-stat-grid">
        <Card size="small"><Statistic title="在线时长" value={stats ? formatMinutes(stats.totals.actualMinutes) : '—'} /></Card>
        <Card size="small"><Statistic title="排班时长" value={stats ? formatMinutes(stats.totals.scheduledMinutes) : '—'} /></Card>
        <Card size="small"><Statistic title="应出勤时长" value={stats ? formatMinutes(stats.totals.expectedMinutes) : '—'} /></Card>
        <Card size="small"><Statistic title="工时达成率" value={stats?.totals.attendanceRate ?? 0} suffix="%" precision={1} /></Card>
      </div>
      <Table
        rowKey="employeeId"
        columns={statColumns}
        dataSource={stats?.rows ?? []}
        loading={loading}
        pagination={{ pageSize: 20, showSizeChanger: false }}
        scroll={{ x: 1100 }}
      />
    </>
  );

  const logTab = (
    <>
      <div className="hrms-section-heading">
        <Space wrap>
          <RangePicker
            value={logRange}
            onChange={(value) => value && setLogRange([value[0]!, value[1]!])}
          />
          {filterBar}
        </Space>
        <Space>
          <Button icon={<ReloadOutlined />} onClick={() => void loadLogs()}>刷新</Button>
          {canExportAttendance && (
            <Button type="primary" icon={<DownloadOutlined />} onClick={() => void exportLogs()}>
              导出 Excel
            </Button>
          )}
        </Space>
      </div>
      <Table
        rowKey="id"
        columns={logColumns}
        dataSource={logs}
        loading={loading}
        pagination={{ pageSize: 20, showSizeChanger: false }}
        scroll={{ x: 1150 }}
      />
    </>
  );

  const auditTab = (
    <>
      <div className="hrms-audit-setting">
        <div>
          <Text strong>无操作自动签退</Text>
          <div className="hrms-muted">
            员工签到后连续无操作达到该时长，将自动签退并锁定页面，重新签入后恢复访问。
          </div>
        </div>
        <Space>
          <InputNumber
            min={1}
            max={480}
            value={inactivityMinutes}
            suffix="分钟"
            onChange={(value) => setInactivityMinutes(value ?? 15)}
          />
          <Button
            type="primary"
            icon={<SaveOutlined />}
            loading={settingSaving}
            onClick={() => void saveAttendanceSetting()}
          >
            保存设置
          </Button>
        </Space>
      </div>
      <div className="hrms-section-heading">
        <Space wrap>
          <RangePicker
            value={auditRange}
            onChange={(value) => value && setAuditRange([value[0]!, value[1]!])}
          />
          {filterBar}
          <ServhubSelect
            allowClear
            placeholder="全部操作"
            value={auditAction}
            style={{ width: 150 }}
            options={Object.entries(auditActionMeta).map(([value, item]) => ({
              value,
              label: item.text,
            }))}
            onChange={setAuditAction}
          />
        </Space>
        <Button icon={<ReloadOutlined />} onClick={() => void loadAudits()}>
          刷新审计
        </Button>
      </div>
      <Table
        rowKey="id"
        columns={auditColumns}
        dataSource={audits}
        loading={loading}
        pagination={{ pageSize: 20, showSizeChanger: true }}
        scroll={{ x: 1200 }}
      />
    </>
  );

  return (
    <div className="hrms-page">
      <div className="hrms-page-header">
        <div>
          <Title level={3} className="hrms-page-title">考勤排班</Title>
          <Text className="hrms-page-subtitle">
            在线状态、员工排班与月度工时统一管理
          </Text>
        </div>
        <Text type="secondary">{clock.format('YYYY-MM-DD HH:mm:ss')}</Text>
      </div>

      <Tabs
        className="hrms-attendance-tabs"
        items={[
          { key: 'online', label: <span><TeamOutlined /> 在线看板</span>, children: onlineTab },
          { key: 'schedule', label: <span><CalendarOutlined /> 排班管理</span>, children: scheduleTab },
          { key: 'stats', label: <span><ClockCircleOutlined /> 工时统计</span>, children: statsTab },
          { key: 'logs', label: <span><DownloadOutlined /> 上下线明细</span>, children: logTab },
          ...(isAdmin
            ? [{
                key: 'audits',
                label: <span><SafetyCertificateOutlined /> 操作审计</span>,
                children: auditTab,
              }]
            : []),
        ]}
      />

      <Modal
        title="排班员工档案"
        width={900}
        open={employeeModalOpen}
        onCancel={() => setEmployeeModalOpen(false)}
        footer={<Button onClick={() => setEmployeeModalOpen(false)}>关闭</Button>}
      >
        <Alert
          showIcon
          type="info"
          message="员工档案不等于系统账号"
          description="外包或临时员工只创建排班档案，不会获得登录账号；已有账号员工由系统自动同步。"
          style={{ marginBottom: 16 }}
        />
        <Form
          form={employeeForm}
          layout="vertical"
          initialValues={{ employmentType: 'outsourced' }}
        >
          <Row gutter={12} align="bottom">
            <Col xs={24} md={6}>
              <Form.Item
                name="name"
                label="员工姓名"
                rules={[{ required: true, message: '请输入员工姓名' }]}
              >
                <Input placeholder="用于排班和导入匹配" maxLength={50} />
              </Form.Item>
            </Col>
            <Col xs={12} md={5}>
              <Form.Item name="employeeNo" label="员工编号">
                <Input placeholder="可选，需唯一" maxLength={50} />
              </Form.Item>
            </Col>
            <Col xs={12} md={5}>
              <Form.Item name="department" label="团队/部门">
                <Input placeholder="例如：外包客服组" maxLength={100} />
              </Form.Item>
            </Col>
            <Col xs={12} md={4}>
              <Form.Item name="employmentType" label="人员类型">
                <ServhubSelect
                  options={[
                    { value: 'outsourced', label: '外包员工' },
                    { value: 'internal', label: '内部员工' },
                  ]}
                />
              </Form.Item>
            </Col>
            <Col xs={12} md={4}>
              <Form.Item label=" ">
                <Button
                  type="primary"
                  block
                  icon={<UserAddOutlined />}
                  loading={employeeSaving}
                  onClick={() => void createEmployee()}
                >
                  新增员工
                </Button>
              </Form.Item>
            </Col>
          </Row>
        </Form>
        <Divider style={{ margin: '4px 0 16px' }} />
        <Table
          rowKey="id"
          size="small"
          dataSource={employees}
          pagination={{ pageSize: 8, showSizeChanger: false }}
          columns={[
            { title: '姓名', dataIndex: 'name', width: 130 },
            {
              title: '类型',
              dataIndex: 'employmentType',
              width: 100,
              render: (value) => (
                <Tag color={value === 'outsourced' ? 'orange' : 'blue'}>
                  {value === 'outsourced' ? '外包' : '内部'}
                </Tag>
              ),
            },
            { title: '员工编号', dataIndex: 'employeeNo', width: 120, render: (value) => value || '—' },
            {
              title: '团队/部门',
              key: 'department',
              render: (_, item) =>
                item.department || item.teams.map((team) => team.name).join('、') || '—',
            },
            {
              title: '账号',
              dataIndex: 'username',
              width: 130,
              render: (value) => value || <Text type="secondary">无账号</Text>,
            },
            {
              title: '操作',
              key: 'action',
              width: 90,
              render: (_, item) =>
                item.userId ? (
                  <Text type="secondary">自动同步</Text>
                ) : canDeleteSchedule ? (
                  <Popconfirm
                    title="停用该员工档案？"
                    description="历史排班不会被删除。"
                    onConfirm={() => void deactivateEmployee(item.id)}
                  >
                    <Button type="link" danger size="small">停用</Button>
                  </Popconfirm>
                ) : '—',
            },
          ]}
        />
      </Modal>

      <Modal
        title="导入排班"
        open={importModalOpen}
        onCancel={() => {
          setImportModalOpen(false);
          setImportFile(undefined);
          setImportErrors([]);
        }}
        onOk={() => void importSchedules()}
        confirmLoading={importing}
        okText="开始导入"
        destroyOnHidden
      >
        <Alert
          type="info"
          showIcon
          message="按日期 + 员工姓名匹配"
          description="同一员工同一天已有排班时会更新；员工姓名和班次名称必须与系统内完全一致。"
          style={{ marginBottom: 16 }}
        />
        <Space style={{ marginBottom: 12 }}>
          {canExportSchedule && (
            <Button icon={<FileExcelOutlined />} onClick={() => void downloadScheduleTemplate()}>
              下载 Excel 模板
            </Button>
          )}
          <Text type="secondary">支持 .xlsx、.xls，最大 10MB</Text>
        </Space>
        <Upload.Dragger
          accept=".xlsx,.xls"
          maxCount={1}
          beforeUpload={(file) => {
            if (!/\.(xlsx|xls)$/i.test(file.name)) {
              message.error('请上传 .xlsx 或 .xls 格式的排班文件');
              return Upload.LIST_IGNORE;
            }
            setImportFile(file);
            setImportErrors([]);
            return false;
          }}
          onRemove={() => {
            setImportFile(undefined);
            return true;
          }}
        >
          <p className="ant-upload-drag-icon"><UploadOutlined /></p>
          <p className="ant-upload-text">点击或拖拽排班文件到此处</p>
          <p className="ant-upload-hint">必填列：日期、员工姓名、班次</p>
        </Upload.Dragger>
        {importErrors.length > 0 && (
          <Alert
            type="warning"
            showIcon
            message={`${importErrors.length} 行未导入`}
            description={
              <div style={{ maxHeight: 160, overflow: 'auto' }}>
                {importErrors.slice(0, 20).map((error) => (
                  <div key={`${error.row}-${error.message}`}>
                    第 {error.row} 行：{error.message}
                  </div>
                ))}
              </div>
            }
            style={{ marginTop: 12 }}
          />
        )}
      </Modal>

      <Modal
        title={editingSchedule ? '编辑排班' : '新增排班'}
        open={scheduleModalOpen}
        onCancel={() => setScheduleModalOpen(false)}
        onOk={() => void saveSchedule()}
        confirmLoading={actionLoading}
        okText="保存排班"
      >
        <Form form={scheduleForm} layout="vertical">
          <Row gutter={12}>
            <Col span={12}>
              <Form.Item name="employeeId" label="员工" rules={[{ required: true }]}>
                <ServhubSelect showSearch optionFilterProp="label" options={employeeOptions} />
              </Form.Item>
            </Col>
            <Col span={12}>
              <Form.Item name="workDate" label="排班日期" rules={[{ required: true }]}>
                <DatePicker style={{ width: '100%' }} />
              </Form.Item>
            </Col>
          </Row>
          <Row gutter={12}>
            <Col span={12}>
              <Form.Item name="shiftTemplateId" label="班次" rules={[{ required: true }]}>
                <ServhubSelect
                  options={shifts.filter((item) => item.isActive).map((item) => ({
                    value: item.id,
                    label: `${item.name} ${item.startTime}-${item.endTime}`,
                  }))}
                />
              </Form.Item>
            </Col>
            <Col span={12}>
              <Form.Item name="expectedHours" label="应出勤小时（默认按班次）">
                <InputNumber min={0} max={24} step={0.5} style={{ width: '100%' }} />
              </Form.Item>
            </Col>
          </Row>
          {editingSchedule && (
            <Form.Item name="status" label="状态">
              <ServhubSelect options={[
                { value: 'scheduled', label: '已排班' },
                { value: 'completed', label: '已完成' },
                { value: 'cancelled', label: '已取消' },
              ]} />
            </Form.Item>
          )}
          <Form.Item name="note" label="备注">
            <Input.TextArea rows={3} maxLength={300} />
          </Form.Item>
        </Form>
      </Modal>

      <Modal
        title="班次设置"
        width={820}
        open={shiftModalOpen}
        onCancel={() => setShiftModalOpen(false)}
        footer={<Button onClick={() => setShiftModalOpen(false)}>关闭</Button>}
      >
        {canCreateSchedule && (
          <Form form={shiftForm} layout="vertical" className="hrms-shift-form">
            <Row gutter={10} align="bottom">
            <Col xs={24} md={6}>
              <Form.Item name="name" label="班次名称" rules={[{ required: true }]}>
                <Input placeholder="例如：客服白班" />
              </Form.Item>
            </Col>
            <Col xs={12} md={5}>
              <Form.Item name="startTime" label="开始时间" rules={[{ required: true }]}>
                <TimePicker format="HH:mm" minuteStep={5} style={{ width: '100%' }} />
              </Form.Item>
            </Col>
            <Col xs={12} md={5}>
              <Form.Item name="endTime" label="结束时间" rules={[{ required: true }]}>
                <TimePicker format="HH:mm" minuteStep={5} style={{ width: '100%' }} />
              </Form.Item>
            </Col>
            <Col xs={12} md={4}>
              <Form.Item name="breakMinutes" label="休息分钟" initialValue={0}>
                <InputNumber min={0} max={480} style={{ width: '100%' }} />
              </Form.Item>
            </Col>
            <Col xs={12} md={4}>
              <Form.Item label=" ">
                <Button type="primary" block loading={shiftSaving} onClick={() => void createShift()}>
                  新增
                </Button>
              </Form.Item>
            </Col>
            </Row>
          </Form>
        )}
        {shifts.length === 0 ? (
          <Empty />
        ) : (
          <Table
            rowKey="id"
            size="small"
            pagination={false}
            dataSource={shifts}
            columns={[
              {
                title: '班次',
                key: 'name',
                render: (_, item) => (
                  <Space>
                    <span className="hrms-shift-swatch" style={{ background: item.color }} />
                    {item.name}
                  </Space>
                ),
              },
              { title: '时间', key: 'time', render: (_, item) => `${item.startTime} - ${item.endTime}` },
              { title: '休息', dataIndex: 'breakMinutes', render: (value) => `${value}分钟` },
              {
                title: '启用',
                dataIndex: 'isActive',
                render: (value, item) => (
                  <Switch
                    checked={value}
                    disabled={!canUpdateSchedule}
                    onChange={(checked) => void toggleShift(item, checked)}
                  />
                ),
              },
            ]}
          />
        )}
      </Modal>
    </div>
  );
}
