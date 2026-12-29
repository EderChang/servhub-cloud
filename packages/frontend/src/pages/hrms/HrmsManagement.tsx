import { useCallback, useEffect, useRef, useState } from 'react';
import { Alert, Button, Card, Checkbox, Col, DatePicker, Dropdown, Empty, Form, Image, Input, InputNumber, message, Modal, Popconfirm, Progress, Row, Select, Space, Spin, Statistic, Switch, Table, Tabs, Tag, Tooltip, Typography, type TableColumnsType, type TableProps } from 'antd';
import { DeleteOutlined, DownloadOutlined, EditOutlined, LockOutlined, PlusOutlined, ReloadOutlined, SaveOutlined, UploadOutlined } from '@ant-design/icons';
import { useNavigate, useParams } from 'react-router-dom';
import dayjs from 'dayjs';
import ReactECharts from 'echarts-for-react';
import { COVERAGE_MODE_OPTIONS, WEEKDAY_OPTIONS, coverageModeText } from '../../utils/coverage';
import { hrmsApi, settingsApi, teamsApi, usersApi, type HrmsAttendanceLog, type HrmsMonthlyStats, type HrmsOnlineBoard } from '../../api';
import { joinFullName, splitFullName } from '../../utils';
import { extrasRequest, managementRequest, type Snapshot, type Employee, type Payroll, type Attendance, type Project, type Shift } from './management-api';
import { EmployeeProfileDrawer, HolidayAndLockPanel, LeaveBalancePanel, PayrollConfigButton, PerformanceReviewButton } from './HrmsExtrasPanels';
import { useProject } from './ProjectContext';
import AttendanceScreenshot from '../../components/AttendanceScreenshot';
import HelpTip from '../../components/HelpTip';
import HrmsRulesCard from '../customer-operations/HrmsRulesCard';
import './management.css';

const titles: Record<string, string> = { overview: '人事总览', projects: '项目管理', employees: '员工管理', departments: '部门管理', positions: '岗位管理', schedules: '排班管理', attendance: '考勤管理', leaves: '请假管理', payrolls: '工资管理', performance: '绩效管理', reports: '报表中心', settings: '人事设置' };
const workspaceGroups: Array<{ key: string; label: string; sections: string[] }> = [
  { key: 'overview', label: '人事总览', sections: ['overview'] },
  { key: 'organization', label: '组织与人员', sections: ['projects', 'employees', 'departments', 'positions'] },
  { key: 'attendance', label: '排班与考勤', sections: ['schedules', 'attendance', 'leaves'] },
  { key: 'compensation', label: '薪酬与绩效', sections: ['payrolls', 'performance'] },
  { key: 'insights', label: '分析与报表', sections: ['reports'] },
  { key: 'settings', label: '设置与审计', sections: ['settings'] },
];
const states: Record<string, string> = { active: '运营中', paused: '暂停', completed: '结束', pending: '待审批', approved: '通过', rejected: '拒绝', draft: '草稿', confirmed: '已确认', paid: '已发放', normal: '正常', late: '迟到', off_schedule: '非排班日' };
const leaveTypes = { annual: '年假', sick: '病假', personal: '事假' };
const attendanceStatusLabels: Record<string, string> = { online: '在线', away: '离开', break: '小休', lunch: '饭点', meeting: '会议', coaching: '辅导', training: '培训', offline: '离线' };
const checkoutReasonLabels: Record<string, string> = { manual: '手动签退', heartbeat_timeout: '心跳超时', inactivity_timeout: '无操作超时', day_end_timeout: '跨天自动签退', admin: '管理员签退' };
const weekdayLabels = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
const cash = (value: number) => value.toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const moneyFields = ['baseSalary', 'overtime', 'bonus', 'deduction', 'insurance', 'tax'] as const;
const moneyLabels: Record<string, string> = { baseSalary: '基本工资', overtime: '加班费', bonus: '奖金', deduction: '扣款', insurance: '社保', tax: '个税', netSalary: '实发工资' };
type EditRecord = Record<string, unknown> & { id?: string };
const toRecord = (value: object) => value as EditRecord;
export default function HrmsManagement() {
  const { section = 'projects' } = useParams();
  const navigate = useNavigate();
  const { projectId, setProjectId, month, setMonth } = useProject();
  const [snapshot, setSnapshot] = useState<Snapshot>();
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [search, setSearch] = useState('');
  const [departmentId, setDepartmentId] = useState<string>();
  const [status, setStatus] = useState<string>();
  const [leaveType, setLeaveType] = useState<string>();
  const [date, setDate] = useState<string>();
  const [editor, setEditor] = useState<{ kind: string; record?: EditRecord }>();
  const [profileEmployeeId, setProfileEmployeeId] = useState<string | null>(null);
  // 人员姓名录入方式：系统设置里开关「分开填写姓与名」，默认合并为一个姓名输入框
  const [nameSplitEnabled, setNameSplitEnabled] = useState(false);
  // 考勤分区子页与实时数据（原「考勤排班」页的看板/明细/工时统计能力并入此处）
  const [attendanceTab, setAttendanceTab] = useState('daily');
  const [onlineBoard, setOnlineBoard] = useState<HrmsOnlineBoard>();
  const [onlineLoading, setOnlineLoading] = useState(false);
  const [logs, setLogs] = useState<{ range: { start: string; end: string }; items: HrmsAttendanceLog[] }>();
  const [logsLoading, setLogsLoading] = useState(false);
  const [monthlyStats, setMonthlyStats] = useState<HrmsMonthlyStats>();
  const [statsLoading, setStatsLoading] = useState(false);
  const [workHoursMode, setWorkHoursMode] = useState<'session_based' | 'first_last_check'>('session_based');
  const [inactivityMinutes, setInactivityMinutes] = useState(30);
  // 项目与班次左右布局：左侧选中项目、右侧该项目班次；班次跨项目取数，不受页头项目筛选影响
  const [projectFocus, setProjectFocus] = useState<string>();
  const [projectKeyword, setProjectKeyword] = useState('');
  const [allShifts, setAllShifts] = useState<Shift[]>([]);
  const [projectStats, setProjectStats] = useState<{ employees: Record<string, number>; shifts: Record<string, number> }>({ employees: {}, shifts: {} });
  // 员工-项目绑定：按项目筛选 + 批量改派
  const [employeeProject, setEmployeeProject] = useState<string>();
  const [selectedEmployees, setSelectedEmployees] = useState<string[]>([]);
  // 项目成员绑定：团队成员或个人，保存时按差集改派
  const [memberProject, setMemberProject] = useState<Project | null>(null);
  const [memberIds, setMemberIds] = useState<string[]>([]);
  const [memberInitialIds, setMemberInitialIds] = useState<string[]>([]);
  const [boundTeams, setBoundTeams] = useState<string[]>([]);
  const [teamOptions, setTeamOptions] = useState<Array<{ value: string; label: string }>>([]);
  // 员工可关联的系统账号：让人员档案与用户账号一一对应
  const [accountOptions, setAccountOptions] = useState<Array<{ value: string; label: string }>>([]);
  const [memberSaving, setMemberSaving] = useState(false);
  // 绩效批量录入弹窗：values[employeeId][indicatorKey] = 分数
  const [batchScoresOpen, setBatchScoresOpen] = useState(false);
  const [batchValues, setBatchValues] = useState<Record<string, Record<string, number | null>>>({});
  const [form] = Form.useForm();
  const [settingsForm] = Form.useForm();
  const inputRef = useRef<HTMLInputElement>(null);
  const excelInputRef = useRef<HTMLInputElement>(null);
  const sequence = useRef(0);
  const logsCacheKey = useRef('');
  const statsCacheKey = useRef('');
  const load = useCallback(async () => {
    const current = ++sequence.current;
    setLoading(true); setError('');
    try {
      // 考勤分区只拉取考勤所需数据（精简快照），其余分区保持完整快照
      const data = await managementRequest<Snapshot>('snapshot', 'GET', undefined, {
        projectId,
        month,
        ...(section === 'attendance' ? { section } : {}),
      });
      if (current === sequence.current) { setSnapshot(data); settingsForm.setFieldsValue(data.settings); }
    }
    catch (err) { if (current === sequence.current) setError((err as Error).message); }
    finally { if (current === sequence.current) setLoading(false); }
  }, [projectId, month, section, settingsForm]);
  useEffect(() => { void load(); }, [load]);
  // 读取人员姓名填写方式（系统设置 → 考勤设置 → 人员姓名填写）：仅员工分区需要
  useEffect(() => {
    if (section !== 'employees') return undefined;
    let cancelled = false;
    void settingsApi.getPersonnel()
      .then((result) => { if (!cancelled) setNameSplitEnabled(Boolean(result.nameSplitEnabled)); })
      .catch(() => { /* 无权限或接口失败时按默认合并姓名处理 */ });
    return () => { cancelled = true; };
  }, [section]);
  // 加载系统账号，供员工表单手动关联（留空时按工号自动开通）：仅员工分区需要
  useEffect(() => {
    if (section !== 'employees') return undefined;
    let cancelled = false;
    void usersApi.listAll()
      .then(users => {
        if (cancelled) return;
        setAccountOptions(users.map(user => ({
          value: user.id,
          label: `${(user.lastName ?? '') + (user.firstName ?? '')}`.trim() + `（${user.username}）`,
        })));
      })
      .catch(() => { if (!cancelled) setAccountOptions([]); });
    return () => { cancelled = true; };
  }, [section]);
  useEffect(() => { setSearch(''); setStatus(undefined); setDate(undefined); setLeaveType(undefined); setAttendanceTab('daily'); }, [section]);
  // 考勤分区的实时数据：在线看板按 15 秒静默刷新（不闪 loading），明细与月度统计按月加载并缓存
  useEffect(() => {
    if (section !== 'attendance') return undefined;
    if (attendanceTab === 'online') {
      let cancelled = false;
      const fetchOnline = async (showLoading: boolean) => {
        if (showLoading) setOnlineLoading(true);
        try {
          const board = await hrmsApi.getOnlineBoard();
          if (!cancelled) setOnlineBoard(board);
        } catch { /* HTTP client displays errors. */ } finally {
          if (showLoading && !cancelled) setOnlineLoading(false);
        }
      };
      void fetchOnline(true);
      const timer = window.setInterval(() => void fetchOnline(false), 15000);
      return () => { cancelled = true; window.clearInterval(timer); };
    }
    if (attendanceTab === 'logs') {
      if (logsCacheKey.current === month) return undefined;
      const range = { start: dayjs(`${month}-01`).format('YYYY-MM-DD'), end: dayjs(`${month}-01`).endOf('month').format('YYYY-MM-DD') };
      void (async () => {
        setLogsLoading(true);
        try {
          const result = await hrmsApi.getAttendanceLogs({ startDate: range.start, endDate: range.end });
          setLogs(result);
          logsCacheKey.current = month;
        } catch { /* HTTP client displays errors. */ } finally { setLogsLoading(false); }
      })();
      return undefined;
    }
    if (attendanceTab === 'stats') {
      if (statsCacheKey.current === month) return undefined;
      void (async () => {
        setStatsLoading(true);
        try {
          const result = await hrmsApi.getMonthlyStats({ month });
          setMonthlyStats(result);
          statsCacheKey.current = month;
        } catch { /* HTTP client displays errors. */ } finally { setStatsLoading(false); }
      })();
      return undefined;
    }
    return undefined;
  }, [section, attendanceTab, month]);
  // 人事设置里的工时口径与自动签退参数（原「考勤排班」页设置并入此处）
  useEffect(() => {
    if (section !== 'settings') return;
    void (async () => {
      try { setWorkHoursMode((await hrmsApi.getWorkHoursCalculationMode()).mode); } catch { /* HTTP client displays errors. */ }
      try { setInactivityMinutes((await hrmsApi.getAttendanceSetting()).inactivityMinutes ?? 30); } catch { /* HTTP client displays errors. */ }
    })();
  }, [section]);
  // 项目与班次左右布局需要跨项目的全部班次：单独取一次，避免页头项目筛选把其他项目的班次过滤掉
  useEffect(() => {
    if (section !== 'projects') return;
    void Promise.all([
      managementRequest<Shift[]>('shifts'),
      managementRequest<{ employees: Record<string, number>; shifts: Record<string, number> }>('projects/summary'),
    ]).then(([shifts, stats]) => { setAllShifts(shifts); setProjectStats(stats); }).catch(() => undefined);
  }, [section, snapshot]);
  const run = async (action: () => Promise<unknown>) => {
    setBusy(true);
    try { await action(); message.success('操作成功'); await load(); return true; } catch { return false; } finally { setBusy(false); }
  };
  // 批量操作结果提示：成功人数 + 逐条失败原因
  const showBatchResult = (title: string, okCount: number, okLabel: string, failed: Array<{ employeeId: string; name?: string; message: string }>) => {
    Modal[failed.length ? 'warning' : 'success']({ title, content: <div><p>{okLabel} {okCount} 人</p>{failed.map(item => <p key={item.employeeId}>{item.name ?? item.employeeId}：{item.message}</p>)}</div> });
  };
  // 绩效批量录入：以「员工所属项目的当月考核规则」为准，逐行打分后一次提交
  const openBatchScores = () => {
    if (!snapshot) return;
    const values: Record<string, Record<string, number | null>> = {};
    for (const employee of snapshot.employees.filter(item => item.isActive && item.projectId && snapshot.rules.some(rule => rule.projectId === item.projectId))) {
      const rule = snapshot.rules.find(item => item.projectId === employee.projectId);
      const existing = snapshot.performances.find(item => item.employeeId === employee.id);
      values[employee.id] = Object.fromEntries((rule?.indicators ?? []).map(indicator => [indicator.key, existing?.scores?.[indicator.key] ?? null]));
    }
    if (!Object.keys(values).length) { message.warning('没有可录入的员工：请先配置项目考核规则并分配员工'); return; }
    setBatchValues(values); setBatchScoresOpen(true);
  };
  const saveBatchScores = async () => {
    if (!snapshot) return;
    const items = Object.entries(batchValues).map(([employeeId, scores]) => ({ employeeId, month, scores })).filter(item => Object.values(item.scores).every(value => value !== null && value !== undefined));
    if (!items.length) { message.warning('请至少完整填写一名员工的全部指标'); return; }
    setBusy(true);
    try {
      const result = await managementRequest<{ saved: number; failed: Array<{ employeeId: string; message: string }> }>('performances/batch', 'POST', { items });
      showBatchResult('批量录入完成', result.saved, '已保存', result.failed.map(item => ({ ...item, name: snapshot.employees.find(employee => employee.id === item.employeeId)?.name })));
      setBatchScoresOpen(false);
      await load();
    } catch { /* HTTP client displays errors. */ } finally { setBusy(false); }
  };
  const openEditor = (kind: string, record?: object) => {
    form.resetFields();
    const initial: EditRecord = { projectId, month, parentId: null, headcount: 0, dailyHours: 8, restRule: '6work1rest', noLateToEarly: true, budgetHours: 0, minimumPerShift: 0, color: '#0085d0', status: 'active', gender: 'unknown', employmentType: 'internal', isActive: true, breakMinutes: 0, sortOrder: 0, level: 1, baseSalary: 0, bonusBase: 0, coefficient: 1, workingDays: 22, isFixed: false, isRest: false, startTime: '09:00', endTime: '18:00', indicators: [{ key: 'quality', name: '质量', weight: 100 }], ...toRecord(record ?? {}) };
    // 库里的 null（如旧员工没有工号）不能直接当表单值：控件会变成 null，提交时又原样回传，
    // 后端 schema 里可选但不可为 null 的字段就会报「Expected string, received null」
    for (const key of Object.keys(initial)) if (initial[key] === null) delete initial[key];
    for (const key of ['startDate', 'hireDate', 'endDate']) if (initial[key]) initial[key] = dayjs(String(initial[key]).slice(0, 10));
    if (kind === 'schedules') initial.date = dayjs(`${month}-01`);
    // 员工姓名分开填写：把已存的完整姓名拆成姓 / 名两个字段，供表单编辑
    if (kind === 'employees' && nameSplitEnabled) {
      const { surname, givenName } = splitFullName(String(initial.name ?? ''));
      initial._surname = surname;
      initial._givenName = givenName;
      delete initial.name;
    }
    // 每日覆盖服务时间：星期字符串转多选数组
    if (kind === 'projects') {
      initial.coverageDays = String(initial.coverageDays ?? '1,2,3,4,5').split(',');
      initial.coverageMode = initial.coverageMode || 'custom';
    }
    form.setFieldsValue(initial); setEditor({ kind, record: record ? toRecord(record) : undefined });
  };
  const save = async () => {
    if (!editor) return;
    let data: EditRecord;
    try { data = await form.validateFields(); } catch { return; }
    for (const key of ['startDate', 'hireDate', 'endDate', 'date']) if (dayjs.isDayjs(data[key])) data[key] = data[key].format('YYYY-MM-DD');
    // 每日覆盖服务时间：星期多选数组转逗号分隔字符串；空时间串置空（后端按“均为空不校验”处理）
    if (Array.isArray(data.coverageDays)) data.coverageDays = (data.coverageDays as unknown as string[]).slice().sort((a, b) => String(a).localeCompare(String(b))).join(',');
    // 休息日不再由项目指定：轮休模式由排班轮转，自定义星期时未选中的星期即休息日
    if (data.coverageMode !== undefined) data.coverageRestDays = null;
    for (const key of ['coverageStartTime', 'coverageEndTime']) if (data[key] === '') data[key] = null;
    const { kind, record } = editor;
    // 员工姓名分开填写：提交前把「姓 + 名」合并回 name，并移除临时字段
    if (kind === 'employees' && nameSplitEnabled) {
      data.name = joinFullName(String(data._surname ?? ''), String(data._givenName ?? ''));
      delete data._surname;
      delete data._givenName;
    }
    const ok = await run(async () => {
      if (kind === 'password') return managementRequest(`employees/${record!.id}/password`, 'POST', data);
      if (kind === 'schedules') {
        const ids = data.employeeIds as string[];
        return managementRequest('schedules/batch', 'PATCH', { items: ids.map(employeeId => ({ employeeId, date: data.date, shiftId: data.shiftId, isFixed: data.isFixed, note: data.note || null, status: data.status || undefined })) });
      }
      if (kind === 'scores') return managementRequest('performances', 'POST', { ...data, month });
      if (kind === 'rules') return managementRequest('rules', 'POST', { ...data, month });
      return managementRequest(`${kind}${record?.id ? `/${record.id}` : ''}`, record?.id ? 'PATCH' : 'POST', data);
    });
    if (ok) setEditor(undefined);
  };
  const exportCsv = async (kind: string, template = false) => {
    const { request } = await import('../../api/client');
    try { const blob = await request<Blob>({ url: `/hrms/management/csv/${kind}`, responseType: 'blob', params: { projectId, month, template } });
      const nameMap: Record<string, string> = { employees: '员工花名册', schedules: '排班明细', payrolls: '工资表', attendance: '考勤明细' };
      const url = URL.createObjectURL(blob); const link = document.createElement('a'); link.href = url; link.download = template ? `${kind}-${month}-template.csv` : `${nameMap[kind] ?? kind}_${month}.xlsx`; link.click(); URL.revokeObjectURL(url);
    } catch { /* HTTP client displays errors. */ }
  };
  const importCsv = async (file?: File) => {
    if (!file) return;
    const data = new FormData(); data.append('file', file);
    await run(async () => {
      const result = await managementRequest<{ imported: number; errors: string[] }>(`csv/${section}`, 'POST', data, { projectId, month });
      Modal.info({ title: `导入 ${result.imported} 行`, content: result.errors.length ? <div>{result.errors.map(text => <p key={text}>{text}</p>)}</div> : '全部导入成功' });
    });
  };
  // 排班 Excel 导入：竖版「日期+姓名+班次」/ 横版「姓名+日期列」双格式，替代旧考勤排班页导入
  const importScheduleExcel = async (file?: File) => {
    if (!file) return;
    const data = new FormData(); data.append('file', file);
    await run(async () => {
      const result = await managementRequest<{ totalRows: number; created: number; updated: number; skipped: number; errors: Array<{ row: number; message: string }> }>('schedules/import', 'POST', data);
      Modal.info({ title: `排班导入：共 ${result.totalRows} 行，新增 ${result.created}、更新 ${result.updated}、跳过 ${result.skipped}`, content: result.errors.length ? <div style={{ maxHeight: 260, overflow: 'auto' }}>{result.errors.map(item => <p key={`${item.row}-${item.message}`}>第 {item.row} 行：{item.message}</p>)}</div> : '全部导入成功' });
    });
  };
  const downloadScheduleTemplate = async () => {
    const { request } = await import('../../api/client');
    try {
      const blob = await request<Blob>({ url: '/hrms/management/schedules/import-template', responseType: 'blob' });
      const url = URL.createObjectURL(blob); const link = document.createElement('a'); link.href = url; link.download = 'schedule-import-template.xlsx'; link.click(); URL.revokeObjectURL(url);
    } catch { /* HTTP client displays errors. */ }
  };
  const operationColumn = (kind: string): TableColumnsType<EditRecord>[number] => ({ title: '操作', key: 'actions', width: 140, render: (_, record) => <Space><Tooltip title="编辑"><Button icon={<EditOutlined />} onClick={() => openEditor(kind, record)} /></Tooltip><Popconfirm title={kind === 'employees' ? '将员工标记离职并停用账号？' : '确认删除？有关联数据时无法删除。'} onConfirm={() => run(() => managementRequest(`${kind}/${record.id}`, 'DELETE'))}><Button danger icon={<DeleteOutlined />} /></Popconfirm>{kind === 'employees' && <Tooltip title="设置登录密码"><Button icon={<LockOutlined />} onClick={() => openEditor('password', record)} /></Tooltip>}</Space> });
  const employeeOptions = snapshot?.employees.filter(item => item.isActive).map(item => ({ value: item.id, label: `${item.employeeNo ?? ''} ${item.name}` })) ?? [];
  const options = (kind: 'projects' | 'departments' | 'positions' | 'shifts') => snapshot?.[kind].map(item => ({ value: item.id, label: item.name })) ?? [];
  // 请假类型来自可编辑的 HrmsLeaveType（与工作台「类型设置」同一份配置）
  const leaveTypeOptions = (snapshot?.leaveTypes ?? []).map(item => ({ value: item.id, label: item.name }));
  const leaveTypeName = (item: { typeId?: string | null; type?: string; typeName?: string }) => item.typeName || snapshot?.leaveTypes.find(type => type.id === item.typeId || type.code === item.type)?.name || item.type || '请假';
  const leaveTypeColor = (item: { typeId?: string | null; type?: string }) => snapshot?.leaveTypes.find(type => type.id === item.typeId || type.code === item.type)?.color ?? 'default';
  const field = (name: string | (string | number)[], label: string, control: React.ReactNode = <Input />, required = false) => <Form.Item key={String(name)} name={name} label={label} rules={required ? [{ required: true, message: `请填写${label}` }] : []}>{control}</Form.Item>;
  const number = (name: string, label: string, min = 0, max = 100000000) => field(name, label, <InputNumber min={min} max={max} style={{ width: '100%' }} />, true);
  const toggle = (name: string, label: string) => <Form.Item key={name} name={name} label={label} valuePropName="checked"><Switch /></Form.Item>;
  const editorFields = () => {
    const kind = editor?.kind;
    if (kind === 'password') return field('password', '新密码', <Input.Password autoComplete="new-password" />, true);
    if (kind === 'projects') return <>{field('name', '名称', undefined, true)}{field('shortName', '简称')}{field('customer', '客户')}{field('type', '类型')}{field('startDate', '开始日期', <DatePicker />)}{field('status', '状态', <Select options={['active', 'paused', 'completed'].map(value => ({ value, label: states[value] }))} />)}{field('color', '颜色', <Input type="color" />)}{field('description', '描述', <Input.TextArea />)}{field('restRule', '轮休规则（全覆盖模式生效）', <Select options={[{ value: '6work1rest', label: '六休一' }, { value: '5work2rest', label: '五休二' }]} />)}{toggle('noLateToEarly', '禁止晚接早')}{number('dailyHours', '每日工时', 1, 24)}{number('budgetHours', '月工时预算（0 为不限）')}{number('minimumPerShift', '每班最低人数')}<Typography.Title level={5}>每日覆盖服务时间要求</Typography.Title><Row gutter={[16, 8]}><Col xs={24} sm={12} md={6}>{field('coverageStartTime', '覆盖开始', <Input type="time" />)}</Col><Col xs={24} sm={12} md={6}>{field('coverageEndTime', '覆盖结束', <Input type="time" />)}</Col><Col xs={24} sm={12} md={6}>{field('coverageMode', '覆盖模式', <Select options={COVERAGE_MODE_OPTIONS} />)}</Col><Col xs={24} sm={12} md={6}><Form.Item noStyle shouldUpdate>{(() => {
              const mode = form.getFieldValue('coverageMode') ?? 'custom';
              if (mode === 'rest1') return <Alert type="info" showIcon message="六休一：每人每周工作 6 天、轮休 1 天，休息日由排班轮转" />;
              if (mode === 'rest2') return <Alert type="info" showIcon message="五休二：每人每周工作 5 天、轮休 2 天，休息日由排班轮转" />;
              if (mode === 'all') return <Alert type="info" showIcon message="全覆盖：每天都需要覆盖服务时间" />;
              return <Form.Item name="coverageDays" label="覆盖星期"><Checkbox.Group options={WEEKDAY_OPTIONS} /></Form.Item>;
            })()}</Form.Item></Col></Row><Typography.Text type="secondary">六休一/五休二按每人每周 6/5 天轮休排班，休息日不固定到星期，由系统轮转；自定义模式填写覆盖时间后只保留所选星期的排班；全覆盖表示每天都要有服务，人员按轮休规则轮班。填写覆盖时间后，自动生成与手动调整都要求当天在班班次完整覆盖该窗口，留空不校验。项目信息与运营管理-项目与合同保持同步。</Typography.Text></>;
    if (kind === 'employees') return <>{field('employeeNo', '工号（留空自动生成）')}{nameSplitEnabled ? <>{field('_surname', '姓', undefined, true)}{field('_givenName', '名', undefined, true)}</> : field('name', '姓名', undefined, true)}{field('userId', '关联系统账号', <Select allowClear showSearch optionFilterProp="label" placeholder="留空则按工号自动开通" options={accountOptions} />)}{field('gender', '性别', <Select options={[{ value: 'male', label: '男' }, { value: 'female', label: '女' }, { value: 'unknown', label: '未填写' }]} />)}{field('employmentType', '人员类型', <Select options={[{ value: 'internal', label: '内部员工' }, { value: 'outsourced', label: '外包员工' }]} />)}{field('phone', '手机号')}{field('email', '邮箱')}{field('projectId', '项目', <Select allowClear options={options('projects')} />)}{field('departmentId', '部门', <Select allowClear options={options('departments')} />)}{field('positionId', '岗位', <Select allowClear options={options('positions')} />)}{field('hireDate', '入职日期', <DatePicker />)}{field('shiftPreferences', '班次偏好', <Select mode="multiple" options={options('shifts')} />)}{toggle('isActive', '在职')}</>;
    if (kind === 'departments') return <>{field('name', '名称', undefined, true)}{field('parentId', '上级部门', <Select allowClear options={data.departments.filter(item => item.id !== editor?.record?.id).map(item => ({ value: item.id, label: item.name }))} />)}{field('managerId', '负责人', <Select allowClear options={employeeOptions} />)}{number('headcount', '编制人数（0 为不限制）', 0)}{number('sortOrder', '排序')}</>;
    if (kind === 'positions') return <>{field('name', '名称', undefined, true)}{number('level', '级别', 1)}{number('baseSalary', '底薪')}{field('description', '描述', <Input.TextArea />)}</>;
    if (kind === 'shifts') return <>{field('projectId', '项目（留空为公共班次）', <Select allowClear options={options('projects')} />)}{field('name', '班次名称', undefined, true)}{field('startTime', '开始时间', <Input type="time" />, true)}{field('endTime', '结束时间', <Input type="time" />, true)}{field('color', '颜色', <Input type="color" />, true)}{toggle('isRest', '休息班次')}{number('breakMinutes', '休息时长（分钟）', 0, 480)}{toggle('isActive', '启用')}</>;
    if (kind === 'schedules') return <>{field('employeeIds', '员工', <Select mode="multiple" options={employeeOptions} />, true)}{field('date', '日期', <DatePicker />, true)}{field('shiftId', '班次', <Select options={options('shifts')} />, true)}{toggle('isFixed', '固定班次')}{field('status', '状态', <Select allowClear options={[{ value: 'scheduled', label: '已排班' }, { value: 'completed', label: '已完成' }, { value: 'cancelled', label: '已取消' }]} />)}{field('note', '备注', <Input.TextArea rows={2} />)}</>;
    if (kind === 'leaves') return <>{field('employeeId', '员工', <Select options={employeeOptions} disabled={Boolean(editor?.record?.id)} />, true)}{field('typeId', '请假类型', <Select options={leaveTypeOptions} />, true)}{field('startDate', '开始日期', <DatePicker />, true)}{field('endDate', '结束日期', <DatePicker />, true)}{field('reason', '原因', <Input.TextArea rows={3} />, true)}<Alert type="info" showIcon message="提交后自动进入审批中心（部门负责人优先，未配置时管理员兜底）；审批通过会同步取消区间内排班，并在工资核算时按该类型的计薪规则扣减。只有待审批的请假可以修改。" /></>;
    if (kind === 'payrolls') return moneyFields.map(name => number(name, moneyLabels[name]));
    if (kind === 'rules') return <>{field('projectId', '项目', <Select options={options('projects')} />, true)}<Form.List name="indicators">{(fields, { add, remove }) => <>{fields.map(item => <div className="hrms-indicator" key={item.key}>{field([item.name, 'key'], 'Key', <Input />, true)}{field([item.name, 'name'], '名称', <Input />, true)}{field([item.name, 'weight'], '权重 %', <InputNumber min={0} max={100} />, true)}<Button aria-label="删除指标" icon={<DeleteOutlined />} onClick={() => remove(item.name)} /></div>)}<Button icon={<PlusOutlined />} onClick={() => add({ key: '', name: '', weight: 0 })}>添加指标</Button></>}</Form.List><Form.Item noStyle shouldUpdate>{() => <Typography.Text type={(form.getFieldValue('indicators') ?? []).reduce((sum: number, item: { weight?: number }) => sum + (item.weight ?? 0), 0) === 100 ? 'success' : 'danger'}>权重合计：{(form.getFieldValue('indicators') ?? []).reduce((sum: number, item: { weight?: number }) => sum + (item.weight ?? 0), 0)}%</Typography.Text>}</Form.Item>{number('bonusBase', '奖金基数')}{number('coefficient', '系数', 0, 100)}{number('workingDays', '应出勤天数', 1, 31)}</>;
    if (kind === 'scores') return <>{field('employeeId', '员工', <Select options={employeeOptions} />, true)}<Form.Item noStyle shouldUpdate>{() => { const employee = snapshot?.employees.find(item => item.id === form.getFieldValue('employeeId')); const rule = snapshot?.rules.find(item => item.projectId === employee?.projectId); return rule ? rule.indicators.map(item => field(['scores', item.key], `${item.name}（${item.weight}%）`, <InputNumber min={0} max={100} />, true)) : <Alert type="warning" message="该员工项目尚未配置本月规则" />; }}</Form.Item></>;
    return null;
  };
  if (!snapshot && loading) return <Spin />;
  if (!snapshot) return <Alert type="error" message={error || '无法加载 HRMS'} action={<Button onClick={() => void load()}>重试</Button>} />;
  const data = snapshot;
  const employees = data.employees.filter(item => (!search || `${item.name}${item.employeeNo}`.includes(search)) && (!departmentId || item.departmentId === departmentId) && (!employeeProject || item.projectId === employeeProject) && (!status || item.isActive === (status === 'active')));
  const departmentRows = data.departments.map(item => ({ ...item, manager: data.employees.find(employee => employee.id === item.managerId)?.name ?? '—', count: data.employees.filter(employee => employee.departmentId === item.id && employee.isActive).length })).sort((a, b) => b.count - a.count);
  const table = <T extends object>(rows: T[], columns: TableColumnsType<T>, scroll?: number, extra?: { rowSelection?: TableProps<T>['rowSelection'] }) => <Table<T> rowKey="id" loading={loading} dataSource={rows} columns={columns} size="small" pagination={{ pageSize: 15, showSizeChanger: true }} scroll={{ x: scroll ?? 'max-content' }} {...extra} />;
  const summary = <div className="hrms-metrics">{[['在职员工', data.summary.activeEmployees], ['待审批请假', data.summary.pendingLeaves], ['待确认工资', data.summary.pendingPayrolls], ['项目数', data.summary.projectCount], ['部门数', data.summary.departmentCount]].map(([title, value]) => <Statistic key={title} title={title} value={value} />)}</div>;
  const cssVar = (name: string, fallback: string) => {
    try { return getComputedStyle(document.documentElement).getPropertyValue(name).trim() || fallback; } catch { return fallback; }
  };
  const axisText = cssVar('--servhub-muted-foreground', '#667085');
  const gridLine = cssVar('--servhub-border', '#e5e7eb');
  const ratingColor: Record<string, string> = { A: 'green', B: 'blue', C: 'gold', D: 'red' };
  const chart = (title: string, labels: string[], values: number[], color = '#0085d0') => {
    const empty = !values.length || values.every(value => !value);
    return (
      <section className="hrms-chart">
        <Typography.Title level={5}>{title}</Typography.Title>
        {empty ? (
          <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="暂无数据" className="hrms-chart-empty" />
        ) : (
          <ReactECharts
            style={{ height: 230 }}
            option={{
              tooltip: { trigger: 'axis' },
              grid: { left: 50, right: 20, bottom: 45, top: 15 },
              xAxis: { type: 'category', data: labels, axisLabel: { interval: 0, color: axisText, rotate: labels.length > 6 ? 30 : 0 }, axisLine: { lineStyle: { color: gridLine } } },
              yAxis: { type: 'value', minInterval: 1, axisLabel: { color: axisText }, splitLine: { lineStyle: { color: gridLine } } },
              series: [{ type: 'bar', data: values, barMaxWidth: 36, itemStyle: { color, borderRadius: [4, 4, 0, 0] } }],
            }}
          />
        )}
      </section>
    );
  };
  const projectHeadcount = (projectIdValue: string) => data.employees.filter(item => item.projectId === projectIdValue && item.isActive).length;
  const overview = <>
    <div className="hrms-overview-head">
      <Typography.Title level={4}>人事总览</Typography.Title>
      <Typography.Text type="secondary">{month} · 组织、考勤、绩效与薪酬关键指标</Typography.Text>
    </div>
    {summary}
    {!data.projects.length && (
      <Alert
        type="info"
        showIcon
        message="还没有人事项目"
        description="人事项目用于组织排班、考勤覆盖与绩效核算。创建项目并分配员工后，排班、考勤、绩效与工资的数据才会完整。"
        action={<Button onClick={() => navigate('/hrms/manage/projects')}>去创建</Button>}
      />
    )}
    <div className="hrms-charts">
      {chart('部门在职人数', departmentRows.map(item => item.name), departmentRows.map(item => item.count), '#0085d0')}
      <section className="hrms-chart">
        <Typography.Title level={5}>项目人员分布</Typography.Title>
        {data.projects.length ? data.projects.map(project => (
          <div key={project.id} className="hrms-distribution">
            <span className="hrms-distribution-name"><span className="hrms-project-dot" style={{ background: project.color }} />{project.name}</span>
            <span>{projectHeadcount(project.id)} 人</span>
          </div>
        )) : <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="暂无项目" className="hrms-chart-empty" />}
      </section>
      {chart('性别分布', ['男', '女', '未填写'], [data.summary.male, data.summary.female, data.summary.activeEmployees - data.summary.male - data.summary.female], '#0098ad')}
      {chart(`绩效评级 · 平均 ${data.summary.averageScore} 分`, ['A', 'B', 'C', 'D'], ['A', 'B', 'C', 'D'].map(key => data.summary.ratings[key]), '#d08a0a')}
      {chart('月度实发工资', data.summary.payrollTrend.map(item => item.month), data.summary.payrollTrend.map(item => item.total), '#5e9a22')}
      {chart('当月考勤人次', ['正常', '迟到', '缺勤', '请假'], [data.summary.normal, data.summary.late, data.summary.absent, data.summary.leaveDays], '#a83a33')}
    </div>
  </>;
  const add = (kind = section) => <Button type="primary" icon={<PlusOutlined />} onClick={() => openEditor(kind)}>新增</Button>;
  const csvTools = (kind = section) => <Space><Button icon={<DownloadOutlined />} onClick={() => void exportCsv(kind)}>导出 Excel</Button>{kind === 'employees' && <><Button icon={<DownloadOutlined />} onClick={() => void exportCsv(kind, true)}>下载模板</Button><Button icon={<UploadOutlined />} onClick={() => inputRef.current?.click()}>导入 CSV</Button></>}</Space>;
  let content: React.ReactNode = overview;
  if (section === 'projects') {
    // 班次归属项目：左项目、右该项目班次，避免一长串表格里分不清班次属于谁
    const shiftSource = allShifts.length ? allShifts : data.shifts;
    const focused = data.projects.find(item => item.id === projectFocus) ?? data.projects.find(item => item.id === projectId) ?? data.projects[0];
    const shiftsOf = (id?: string) => shiftSource.filter(item => (item.projectId ?? null) === (id ?? null));
    const peopleOf = (id: string) => projectStats.employees[id] ?? 0;
    const shiftColumns: TableColumnsType<EditRecord> = [
      { title: '名称', dataIndex: 'name', render: (value, record) => <Tag color={String(record.color)}>{String(value)}</Tag> },
      { title: '开始', dataIndex: 'startTime' },
      { title: '结束', dataIndex: 'endTime' },
      { title: '休息班次', dataIndex: 'isRest', render: value => value ? '是' : '否' },
      { title: '休息时长', dataIndex: 'breakMinutes', render: value => value ? `${value} 分钟` : '—' },
      operationColumn('shifts'),
    ];
    content = <>
      <div className="hrms-split">
        <aside className="hrms-split-aside">
          <div className="hrms-split-head"><Typography.Text strong>项目 {data.projects.length} 个</Typography.Text>{add()}</div>
          <Input.Search allowClear placeholder="搜索项目 / 客户" value={projectKeyword} onChange={event => setProjectKeyword(event.target.value)} style={{ marginBottom: 8 }} />
          <div className="hrms-project-list">
            {data.projects.filter(item => !projectKeyword || `${item.name}${item.customer}`.includes(projectKeyword)).map(project => (
              <button key={project.id} type="button" className={`hrms-project-item${project.id === focused?.id ? ' is-active' : ''}`} onClick={() => setProjectFocus(project.id)}>
                <span className="hrms-project-dot" style={{ background: project.color }} />
                <span className="hrms-project-copy"><span className="hrms-project-name">{project.name}</span><span className="hrms-project-meta">{project.customer || '—'} · {peopleOf(project.id)} 人 · {shiftsOf(project.id).length} 班次</span></span>
                <Tag color={project.status === 'active' ? 'green' : project.status === 'paused' ? 'gold' : 'default'}>{states[project.status] ?? project.status}</Tag>
              </button>
            ))}
            {!data.projects.length && <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="还没有项目" />}
          </div>
        </aside>
        <section className="hrms-split-main">
          {focused ? <Card size="small" title={<Space><span className="hrms-project-dot" style={{ background: focused.color }} />{focused.name}</Space>} extra={<Space><Button icon={<EditOutlined />} onClick={() => openEditor('projects', focused)}>编辑项目</Button><Button onClick={() => {
              const initial = data.employees.filter(item => item.projectId === focused.id).map(item => item.id);
              setMemberProject(focused);
              setMemberIds(initial);
              setMemberInitialIds(initial);
              setBoundTeams([]);
              void teamsApi.list({ page: 1, pageSize: 200 }).then(res => setTeamOptions((res.items ?? []).map(team => ({ value: team.id, label: team.name })))).catch(() => setTeamOptions([]));
            }}>成员</Button></Space>}>
            <div className="hrms-project-facts">
              <span>客户：{focused.customer || '—'}</span>
              <span>每日工时：{focused.dailyHours} 小时</span>
              <span>月工时预算：{focused.budgetHours || '不限'}</span>
              <span>覆盖服务时间：{focused.coverageStartTime && focused.coverageEndTime ? `${focused.coverageStartTime}-${focused.coverageEndTime}（${coverageModeText(focused)}）` : '未设置'}</span>
              <span>在职人员：{peopleOf(focused.id)} 人</span>
            </div>
            <div className="hrms-split-subhead"><Typography.Title level={5}>本项目班次</Typography.Title><Button type="primary" icon={<PlusOutlined />} onClick={() => openEditor('shifts', { projectId: focused.id })}>新增班次</Button></div>
            {table(shiftsOf(focused.id).map(toRecord), shiftColumns)}
            <div className="hrms-split-subhead"><Typography.Title level={5}>公共班次</Typography.Title><Typography.Text type="secondary">不绑定项目，所有项目排班可选</Typography.Text></div>
            {table(shiftsOf(undefined).map(toRecord), shiftColumns)}
          </Card> : <Empty description="请选择左侧项目" />}
        </section>
      </div>
      <Modal
        open={Boolean(memberProject)}
        title={`项目成员 · ${memberProject?.name ?? ''}`}
        onCancel={() => setMemberProject(null)}
        confirmLoading={memberSaving}
        okText="保存"
        onOk={() => void (async () => {
          if (!memberProject) return;
          setMemberSaving(true);
          try {
            const added = memberIds.filter(id => !memberInitialIds.includes(id));
            const removed = memberInitialIds.filter(id => !memberIds.includes(id));
            if (added.length) await managementRequest('employees/projects', 'POST', { employeeIds: added, projectId: memberProject.id });
            if (removed.length) await managementRequest('employees/projects', 'POST', { employeeIds: removed, projectId: null });
            message.success(`已更新项目成员：新增 ${added.length} 人，移出 ${removed.length} 人`);
            setMemberProject(null);
            await load();
          } finally { setMemberSaving(false); }
        })()}
      >
        <Space direction="vertical" size={12} style={{ width: '100%' }}>
          <div>
            <Typography.Text type="secondary">按团队快速添加</Typography.Text>
            <Select
              mode="multiple"
              style={{ width: '100%', marginTop: 6 }}
              placeholder="选择一个或多个团队，自动加入其成员"
              value={boundTeams}
              options={teamOptions}
              onChange={(teamIds) => void (async () => {
                setBoundTeams(teamIds);
                const details = await Promise.all(teamIds.map(id => teamsApi.get(id).catch(() => null)));
                const userIds = new Set<string>();
                details.forEach(team => (team?.members ?? []).forEach((member: { userId?: string; id?: string }) => {
                  const userId = member?.userId ?? member?.id;
                  if (userId) userIds.add(userId);
                }));
                const employeeIds = data.employees.filter(item => item.userId && userIds.has(item.userId)).map(item => item.id);
                if (employeeIds.length) setMemberIds(prev => Array.from(new Set([...prev, ...employeeIds])));
              })()}
            />
          </div>
          <div>
            <Typography.Text type="secondary">项目成员（个人）</Typography.Text>
            <Select
              mode="multiple"
              showSearch
              optionFilterProp="label"
              style={{ width: '100%', marginTop: 6 }}
              placeholder="选择员工"
              value={memberIds}
              options={data.employees.map(item => ({ value: item.id, label: `${item.name}${item.employeeNo ? `（${item.employeeNo}）` : ''}` }))}
              onChange={setMemberIds}
            />
          </div>
          <Typography.Text type="secondary" style={{ fontSize: 12 }}>
            保存后会把选中人员归属到本项目，取消勾选的人员移出项目（暂不归属）。历史排班仍保留在原项目。
          </Typography.Text>
        </Space>
      </Modal>
    </>;
  }
  if (section === 'employees') content = <><Space wrap>{add()}{csvTools()}<Button onClick={() => void run(async () => { const result = await managementRequest<{ total: number; linked: number; failed: string[] }>('employees/sync-accounts', 'POST'); Modal[result.failed.length ? 'warning' : 'success']({ title: '账号同步完成', content: <div><p>员工 {result.total} 人，已开通/已对齐 {result.linked} 人</p>{result.failed.map(text => <p key={text}>{text}</p>)}</div> }); })}>同步账号</Button><Button onClick={() => void run(async () => { const result = await managementRequest<{ total: number; created: number; linked: number; updated: number; failed: string[] }>('employees/sync-users', 'POST'); Modal[result.failed.length ? 'warning' : 'success']({ title: '人员同步完成', content: <div><p>系统用户 {result.total} 个：新建人员 {result.created} 个，关联原有人员 {result.linked} 个，更新 {result.updated} 个</p>{result.failed.map(text => <p key={text}>{text}</p>)}<p style={{ color: '#8c8c8c' }}>同步只补姓名、工号、邮箱与在职状态，不会覆盖部门、项目、岗位。</p></div> }); })}>同步系统用户</Button><Input.Search placeholder="姓名 / 工号" value={search} onChange={event => setSearch(event.target.value)} style={{ width: 200 }} /><Select placeholder="项目" allowClear value={employeeProject} options={options('projects')} onChange={setEmployeeProject} style={{ width: 170 }} /><Select placeholder="部门" allowClear options={options('departments')} onChange={setDepartmentId} style={{ width: 150 }} /><Select placeholder="在职状态" allowClear options={[{ value: 'active', label: '在职' }, { value: 'inactive', label: '离职' }]} onChange={setStatus} style={{ width: 130 }} /><Dropdown disabled={!selectedEmployees.length} menu={{ items: [...data.projects.map(item => ({ key: item.id, label: item.name })), { type: 'divider' as const }, { key: '__none__', label: '移出项目（暂不归属）' }], onClick: ({ key }) => void run(async () => { const result = await managementRequest<{ count: number }>('employees/projects', 'POST', { employeeIds: selectedEmployees, projectId: key === '__none__' ? null : key }); setSelectedEmployees([]); message.success(`已更新 ${result.count} 人的项目`); }) }}><Button disabled={!selectedEmployees.length}>批量归属项目{selectedEmployees.length ? `（${selectedEmployees.length}）` : ''}</Button></Dropdown></Space><Typography.Text type="secondary">人员与项目的绑定以员工档案为准：排班按所属项目取班次与覆盖时间，工资与绩效按所属项目取考核规则。改派后历史排班仍留在原项目（报表按班次所属项目统计工时）。</Typography.Text>{table(employees.map(toRecord), [{ title: '工号', dataIndex: 'employeeNo' }, { title: '姓名', dataIndex: 'name' }, { title: '项目', render: (_, record) => (record.project as Employee['project'])?.name ?? '—' }, { title: '部门', render: (_, record) => (record.organization as Employee['organization'])?.name ?? '—' }, { title: '岗位', render: (_, record) => (record.position as Employee['position'])?.name ?? '—' }, { title: '手机号', dataIndex: 'phone' }, { title: '入职日期', dataIndex: 'hireDate', render: value => value?.slice(0, 10) }, { title: '状态', dataIndex: 'isActive', render: value => <Tag color={value ? 'green' : 'default'}>{value ? '在职' : '离职'}</Tag> }, { title: '登录账号', render: (_, record) => { const account = (record as { user?: { username?: string; status?: string } }).user; return account?.username ? <Tag color={account.status === 'active' ? 'blue' : 'default'}>{account.username}</Tag> : <Tag>未开通</Tag>; } }, { title: '档案', width: 90, render: (_, record) => <Button size="small" onClick={() => setProfileEmployeeId(String(record.id))}>档案</Button> }, operationColumn(section)], undefined, { rowSelection: { selectedRowKeys: selectedEmployees, onChange: keys => setSelectedEmployees(keys.map(String)), preserveSelectedRowKeys: true } })}</>;
  if (section === 'departments') content = <>{add()}{table(departmentRows.map(toRecord), [{ title: '部门', dataIndex: 'name' }, { title: '上级部门', dataIndex: 'parentId', render: (value: string) => data.departments.find(item => item.id === value)?.name ?? '—' }, { title: '负责人', dataIndex: 'manager' }, { title: '在职人数', dataIndex: 'count' }, { title: '编制', dataIndex: 'headcount', render: (value: number, record) => { const count = Number(record.count ?? 0); return value > 0 ? `${count} / ${value}${count > value ? '（超编）' : ''}` : `${count} / 不限`; } }, { title: '排序', dataIndex: 'sortOrder' }, operationColumn(section)])}</>;
  if (section === 'positions') content = <>{add()}{table(data.positions.map(item => toRecord({ ...item, count: data.employees.filter(employee => employee.isActive && employee.positionId === item.id).length })), [{ title: '岗位', dataIndex: 'name' }, { title: '级别', dataIndex: 'level' }, { title: '底薪', dataIndex: 'baseSalary', render: cash }, { title: '在职人数', dataIndex: 'count' }, { title: '描述', dataIndex: 'description' }, operationColumn(section)])}</>;
  if (section === 'schedules') {
    const project = data.projects.find(item => item.id === projectId);
    const days = dayjs(`${month}-01`).daysInMonth();
    content = <>{!data.projects.length && <Alert type="info" showIcon message="还没有人事项目" description="请先到「项目管理」创建项目、分配员工与班次，再回来排班。" action={<Button onClick={() => navigate('/hrms/manage/projects')}>去项目管理</Button>} />}<Space wrap><Button type="primary" loading={busy} disabled={!projectId} onClick={() => Modal.confirm({ title: '重新生成整月排班？固定班次将保留。', onOk: () => run(() => managementRequest('schedules/generate', 'POST', { projectId, month })) })}>自动生成</Button>{add('schedules')}{csvTools()}<Button icon={<UploadOutlined />} onClick={() => excelInputRef.current?.click()}>导入排班 Excel</Button><Button icon={<DownloadOutlined />} onClick={() => void downloadScheduleTemplate()}>下载排班模板</Button><Typography.Text>已排 {data.summary.scheduledHours} 小时 / 预算 {project?.budgetHours || '不限'}</Typography.Text>{project?.coverageStartTime && project?.coverageEndTime && <Typography.Text type="warning">覆盖服务时间要求：{project.coverageStartTime}-{project.coverageEndTime}（{coverageModeText(project)}），排班时当天在班班次须完整覆盖</Typography.Text>}</Space><div className="hrms-shift-legend"><span className="hrms-shift-legend-title">班次图例</span>{data.shifts.filter(shift => !shift.isRest).map(shift => <span key={shift.id} className="hrms-shift-legend-item"><i className="hrms-shift-swatch" style={{ background: shift.color }} />{shift.name} {shift.startTime}-{shift.endTime}</span>)}{data.shifts.some(shift => shift.isRest) && <span className="hrms-shift-legend-item"><i className="hrms-shift-swatch" style={{ background: '#a83a33' }} />休息班次</span>}<span className="hrms-shift-legend-hint">点击日期格可修改当天班次</span></div>{project?.budgetHours ? <Progress percent={Math.min(100, Math.round(data.summary.scheduledHours / project.budgetHours * 100))} /> : null}{table(data.employees.filter(item => item.isActive), [{ title: '员工', dataIndex: 'name', fixed: 'left', width: 110 }, ...Array.from({ length: days }, (_, index): TableColumnsType<Employee>[number] => {
      const current = dayjs(`${month}-01`).add(index, 'day');
      const isWeekend = current.day() === 0 || current.day() === 6;
      return { title: <span className={isWeekend ? 'hrms-schedule-weekend' : undefined}>{current.format('D')}日<br />{weekdayLabels[current.day()]}</span>, width: 76, render: (_, employee) => {
        const date = current.format('YYYY-MM-DD');
        const schedule = data.schedules.find(item => item.employeeId === employee.id && item.workDate.startsWith(date));
        const isRest = schedule?.shiftTemplate?.isRest;
        return <Button size="small" type={isRest ? 'primary' : 'text'} danger={isRest} style={isRest ? undefined : { color: schedule?.shiftTemplate?.color }} onClick={() => { openEditor('schedules'); form.setFieldsValue({ employeeIds: [employee.id], date: dayjs(date), shiftId: schedule?.shiftTemplate?.id, isFixed: schedule?.isFixed ?? false }); }}>{schedule?.shiftTemplate?.name ?? '—'}{schedule?.isFixed ? <LockOutlined /> : null}</Button>;
      } };
    })], 110 + days * 76)}<Typography.Title level={5}>每日覆盖</Typography.Title>{table(Array.from({ length: days }, (_, index) => { const date = `${month}-${String(index + 1).padStart(2, '0')}`; const schedules = data.schedules.filter(item => item.workDate.startsWith(date)); return { id: date, date, working: schedules.filter(item => item.expectedMinutes > 0).length, ...Object.fromEntries(data.shifts.map(shift => [shift.id, schedules.filter(item => item.shiftTemplate?.id === shift.id).length])) }; }), [{ title: '日期', dataIndex: 'date' }, ...data.shifts.map(shift => ({ title: shift.name, dataIndex: shift.id })), { title: '总上班人数', dataIndex: 'working' }])}</>;
  }
  if (section === 'attendance') {
    const exportAttendanceLogs = async () => {
      const range = { start: dayjs(`${month}-01`).format('YYYY-MM-DD'), end: dayjs(`${month}-01`).endOf('month').format('YYYY-MM-DD') };
      try {
        const blob = await hrmsApi.exportAttendanceLogs({ startDate: range.start, endDate: range.end });
        const url = URL.createObjectURL(blob); const link = document.createElement('a'); link.href = url; link.download = `attendance-logs-${month}.xlsx`; link.click(); URL.revokeObjectURL(url);
      } catch { /* HTTP client displays errors. */ }
    };
    const hours = (seconds: number) => `${Math.floor((seconds ?? 0) / 3600)} 小时 ${Math.floor(((seconds ?? 0) % 3600) / 60)} 分`;
    const dailyAttendance = <>{chart('当月考勤人次', ['正常', '迟到', '缺勤', '请假'], [data.summary.normal, data.summary.late, data.summary.absent, data.summary.leaveDays])}<Space wrap>{csvTools()}<DatePicker onChange={value => setDate(value?.format('YYYY-MM-DD'))} /><Select placeholder="部门" allowClear options={options('departments')} onChange={setDepartmentId} style={{ width: 160 }} /><Select placeholder="状态" allowClear options={['normal', 'late', 'off_schedule'].map(value => ({ value, label: states[value] }))} onChange={setStatus} style={{ width: 150 }} /></Space>{table(data.attendance.filter(item => (!date || item.date === date) && (!departmentId || item.employee?.departmentId === departmentId) && (!status || item.status === status)), [{ title: '员工', render: (_, item) => item.employee?.name }, { title: '日期', dataIndex: 'date' }, { title: '上班', dataIndex: 'checkInAt', render: value => value ? dayjs(value).format('HH:mm:ss') : '—' }, { title: '下班', dataIndex: 'checkOutAt', render: value => value ? dayjs(value).format('HH:mm:ss') : '—' }, { title: '状态', dataIndex: 'status', render: value => states[value] }, { title: '打卡方式', dataIndex: 'source', render: value => value === 'portal' ? '门户打卡' : '系统签到' }, { title: '距离 / 范围', render: (_, item) => item.distance == null ? '—' : `${item.distance.toFixed(0)} m / ${item.inRange ? '内' : '外'}` }, { title: '上班截图', width: 110, render: (_, record) => <AttendanceScreenshot has={record.hasCheckInImage} load={() => managementRequest<{ image: string | null }>(`attendance/${record.checkInSessionId}/image/in`)} emptyText="系统签到无照片" /> }, { title: '下班截图', width: 110, render: (_, record) => <AttendanceScreenshot has={record.hasCheckOutImage} load={() => managementRequest<{ image: string | null }>(`attendance/${record.checkOutSessionId}/image/out`)} emptyText="系统签到无照片" /> }])}</>;
    const onlineBoardPanel = <Space direction="vertical" size={12} style={{ width: '100%' }}><Space wrap><Typography.Text type="secondary">共 {onlineBoard?.summary.total ?? 0} 人：在线 {onlineBoard?.summary.online ?? 0}、离线 {onlineBoard?.summary.offline ?? 0}（{onlineBoard?.serverTime ? dayjs(onlineBoard.serverTime).format('HH:mm:ss') : '—'}，每 15 秒自动刷新）</Typography.Text><Button icon={<ReloadOutlined />} loading={onlineLoading} onClick={() => void hrmsApi.getOnlineBoard().then(setOnlineBoard)}>立即刷新</Button><Button icon={<DownloadOutlined />} onClick={() => void exportAttendanceLogs()}>导出明细 Excel</Button></Space><Table rowKey="userId" loading={onlineLoading} dataSource={onlineBoard?.employees ?? []} size="small" pagination={false} scroll={{ x: 'max-content' }} columns={[{ title: '工号', dataIndex: 'employeeNo', width: 110 }, { title: '姓名', dataIndex: 'name', width: 110 }, { title: '状态', dataIndex: 'status', render: (value: string) => <Tag color={value === 'online' ? 'green' : 'default'}>{attendanceStatusLabels[value] ?? value}</Tag> }, { title: '今日累计', dataIndex: 'todaySeconds', render: hours }, { title: '本次已在线', dataIndex: 'liveSeconds', render: hours }, { title: '签到时间', dataIndex: 'checkInAt', render: (value: string) => value ? dayjs(value).format('HH:mm:ss') : '—' }, { title: '最近操作', dataIndex: 'lastHeartbeatAt', render: (value: string) => value ? dayjs(value).format('HH:mm:ss') : '—' }]} /></Space>;
    const logsPanel = <Table rowKey="id" loading={logsLoading} dataSource={logs?.items ?? []} size="small" pagination={{ pageSize: 15, showSizeChanger: true }} scroll={{ x: 'max-content' }} columns={[{ title: '员工', render: (_, item) => item.user?.name ?? item.employee?.name ?? '—' }, { title: '打卡方式', dataIndex: 'source', render: (value: string) => value === 'portal' ? '门户打卡' : '系统签到' }, { title: '考勤判定', dataIndex: 'attendanceStatus', render: (value: string) => states[value] ?? '—' }, { title: '签到', dataIndex: 'checkInAt', render: (value: string) => value ? dayjs(value).format('MM-DD HH:mm:ss') : '—' }, { title: '签退', dataIndex: 'checkOutAt', render: (value: string) => value ? dayjs(value).format('MM-DD HH:mm:ss') : '—' }, { title: '时长', dataIndex: 'durationSeconds', render: hours }, { title: '签退方式', dataIndex: 'checkoutReason', render: (value: string) => value ? checkoutReasonLabels[value] ?? value : '—' }, { title: '自动签退', dataIndex: 'autoCheckedOut', render: (value: boolean) => value ? '是' : '否' }, { title: '上班截图', width: 110, render: (_, item) => <AttendanceScreenshot has={item.hasCheckInImage} load={() => managementRequest<{ image: string | null }>(`attendance/${item.id}/image/in`)} emptyText="无截图" /> }, { title: '下班截图', width: 110, render: (_, item) => <AttendanceScreenshot has={item.hasCheckOutImage} load={() => managementRequest<{ image: string | null }>(`attendance/${item.id}/image/out`)} emptyText="无截图" /> }]} />;
    const statsPanel = <><div className="hrms-metrics"><Statistic title="实际工时（小时）" value={((monthlyStats?.totals.actualMinutes ?? 0) / 60).toFixed(1)} /><Statistic title="排班工时（小时）" value={((monthlyStats?.totals.scheduledMinutes ?? 0) / 60).toFixed(1)} /><Statistic title="出勤率" value={monthlyStats?.totals.attendanceRate == null ? '—' : `${(monthlyStats.totals.attendanceRate * 100).toFixed(1)}%`} /></div><Table rowKey="employeeId" loading={statsLoading} dataSource={monthlyStats?.rows ?? []} size="small" pagination={{ pageSize: 15, showSizeChanger: true }} scroll={{ x: 'max-content' }} columns={[{ title: '工号', dataIndex: 'employeeNo', width: 110 }, { title: '姓名', dataIndex: 'name', width: 110 }, { title: '实际工时', dataIndex: 'actualMinutes', render: (value: number) => `${((value ?? 0) / 60).toFixed(1)} h` }, { title: '排班工时', dataIndex: 'scheduledMinutes', render: (value: number) => `${((value ?? 0) / 60).toFixed(1)} h` }, { title: '应出勤工时', dataIndex: 'expectedMinutes', render: (value: number) => `${((value ?? 0) / 60).toFixed(1)} h` }, { title: '请假时长', dataIndex: 'leaveMinutes', render: (value: number) => `${((value ?? 0) / 60).toFixed(1)} h` }, { title: '排班天数', dataIndex: 'scheduleDays' }, { title: '出勤率', dataIndex: 'attendanceRate', render: (value: number) => value == null ? '—' : `${(value * 100).toFixed(1)}%` }, { title: '工时差异', dataIndex: 'varianceMinutes', render: (value: number) => `${((value ?? 0) / 60).toFixed(1)} h` }]} /></>;
    const requestTypeLabels: Record<string, string> = { overtime: '加班', makeup: '补卡', trip: '出差', field: '外勤' };
    const requestRows = data.attendanceRequests ?? [];
    const appealRows = data.attendanceAppeals ?? [];
    const decide = (kind: 'attendance-requests' | 'attendance-appeals', id: string, next: 'approved' | 'rejected') => void run(() => extrasRequest(`${kind}/${id}/decide`, 'PATCH', { status: next }));
    const requestsPanel = <Space direction="vertical" size={12} style={{ width: '100%' }}>
      <Typography.Text type="secondary">员工在工作台或「员工自助」提交的加班、补卡、出差、外勤申请；审批通过后，加班时长计入工资，补卡/出差/外勤日期计入出勤。</Typography.Text>
      {requestRows.length === 0 ? <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="暂无考勤申请" /> : (
        <Table rowKey="id" size="small" dataSource={requestRows} pagination={{ pageSize: 12 }} scroll={{ x: 'max-content' }} columns={[
          { title: '员工', render: (_, item) => item.employee?.name ?? item.employeeId },
          { title: '类型', dataIndex: 'type', render: (value: string) => <Tag>{requestTypeLabels[value] ?? value}</Tag> },
          { title: '时间', render: (_, item) => `${dayjs(item.startAt).format('MM-DD HH:mm')} ~ ${dayjs(item.endAt).format('MM-DD HH:mm')}` },
          { title: '时长', render: (_, item) => item.type === 'overtime' ? `${item.hours} 小时` : '按日期' },
          { title: '原因', dataIndex: 'reason' },
          { title: '状态', dataIndex: 'status', render: (value: string) => states[value] ?? value },
          { title: '审批备注', dataIndex: 'decisionNote', render: (value: string) => value || '—' },
          { title: '操作', render: (_, item) => item.status === 'pending' ? <Space size={6}><Button size="small" type="primary" onClick={() => decide('attendance-requests', item.id, 'approved')}>通过</Button><Button size="small" danger onClick={() => decide('attendance-requests', item.id, 'rejected')}>驳回</Button></Space> : '—' },
        ]} />
      )}
    </Space>;
    const appealsPanel = <Space direction="vertical" size={12} style={{ width: '100%' }}>
      <Typography.Text type="secondary">员工对迟到、缺卡等考勤判定提交的申诉；通过后当天考勤状态修正为正常。</Typography.Text>
      {appealRows.length === 0 ? <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="暂无考勤申诉" /> : (
        <Table rowKey="id" size="small" dataSource={appealRows} pagination={{ pageSize: 12 }} scroll={{ x: 'max-content' }} columns={[
          { title: '员工', render: (_, item) => item.employee?.name ?? item.employeeId },
          { title: '申诉日期', dataIndex: 'date', render: (value: string) => dayjs(value).format('YYYY-MM-DD') },
          { title: '申诉原因', dataIndex: 'reason' },
          { title: '状态', dataIndex: 'status', render: (value: string) => states[value] ?? value },
          { title: '处理说明', dataIndex: 'handleNote', render: (value: string) => value || '—' },
          { title: '操作', render: (_, item) => item.status === 'pending' ? <Space size={6}><Button size="small" type="primary" onClick={() => decide('attendance-appeals', item.id, 'approved')}>通过并修正</Button><Button size="small" danger onClick={() => decide('attendance-appeals', item.id, 'rejected')}>驳回</Button></Space> : '—' },
        ]} />
      )}
    </Space>;
    content = <Tabs activeKey={attendanceTab} onChange={setAttendanceTab} items={[
      { key: 'daily', label: '打卡考勤', children: dailyAttendance },
      { key: 'online', label: '在线看板', children: onlineBoardPanel },
      { key: 'logs', label: '上下线明细', children: logsPanel },
      { key: 'stats', label: '月度工时统计', children: statsPanel },
      { key: 'requests', label: `考勤申请 ${requestRows.filter(item => item.status === 'pending').length}`, children: requestsPanel },
      { key: 'appeals', label: `考勤申诉 ${appealRows.filter(item => item.status === 'pending').length}`, children: appealsPanel },
    ]} />;
  }
  if (section === 'leaves') {
    // 与工作台「我的请假」同一份数据：这里通过/拒绝会同步审批中心与班表
    const typeFilterOptions = (data.leaveTypes ?? []).filter(type => type.isActive || data.leaves.some(leave => leave.typeId === type.id)).map(type => ({ value: type.id, label: type.name }));
    const rows = data.leaves.filter(item => (!status || item.status === status) && (!leaveType || item.typeId === leaveType));
    content = <>
      <LeaveBalancePanel year={Number(month.slice(0, 4))} balances={data.leaveBalances ?? []} onRefresh={() => load()} />
      <Space wrap>
        {add()}
        <Select placeholder="审批状态" allowClear value={status} options={['pending', 'approved', 'rejected', 'cancelled'].map(value => ({ value, label: states[value] ?? value }))} onChange={setStatus} style={{ width: 150 }} />
        <Select placeholder="请假类型" allowClear value={leaveType} options={typeFilterOptions} onChange={setLeaveType} style={{ width: 150 }} />
        <Typography.Text type="secondary">共 {rows.length} 条 · 待审批 {data.leaves.filter(item => item.status === 'pending').length} 条（含跨月与未来申请）</Typography.Text>
      </Space>
      {table(rows, [
        { title: '员工', width: 110, render: (_, item) => item.employee?.name },
        { title: '类型', width: 110, render: (_, item) => <Tag color={leaveTypeColor(item)}>{leaveTypeName(item)}</Tag> },
        { title: '区间', width: 200, render: (_, item) => `${item.startDate.slice(0, 10)} ~ ${item.endDate.slice(0, 10)}` },
        { title: '天数', width: 80, dataIndex: 'days', render: (value?: number) => value ?? '—' },
        { title: '原因', dataIndex: 'reason', ellipsis: true },
        { title: '审批来源', width: 110, render: (_, item) => item.approvalId ? <Tag color="blue">审批中心</Tag> : <Tag>人事直批</Tag> },
        { title: '状态', width: 100, dataIndex: 'status', render: (value: string) => <Tag color={value === 'approved' ? 'green' : value === 'rejected' ? 'red' : value === 'cancelled' ? 'default' : 'gold'}>{states[value] ?? value}</Tag> },
        { title: '审批时间', width: 170, dataIndex: 'approvedAt', render: (value?: string) => value ? dayjs(value).format('YYYY-MM-DD HH:mm') : '—' },
        { title: '操作', width: 190, render: (_, item) => <Space>
          {item.status === 'pending' && <>
            <Button size="small" type="primary" onClick={() => void run(() => managementRequest(`leaves/${item.id}`, 'PATCH', { status: 'approved' }))}>通过</Button>
            <Button size="small" danger onClick={() => void run(() => managementRequest(`leaves/${item.id}`, 'PATCH', { status: 'rejected' }))}>拒绝</Button>
            <Tooltip title="修改类型 / 区间 / 原因（仅待审批）"><Button size="small" icon={<EditOutlined />} onClick={() => openEditor('leaves', item)} /></Tooltip>
          </>}
          {item.status !== 'approved' && <Popconfirm title="删除这条申请？" onConfirm={() => run(() => managementRequest(`leaves/${item.id}`, 'DELETE'))}><Button size="small" icon={<DeleteOutlined />} /></Popconfirm>}
        </Space> },
      ])}
    </>;
  }
  const payrollRows = data.payrolls.filter(item => !status || item.status === status);
  const payrollTable = table(payrollRows, [{ title: '员工', render: (_, item) => item.employee?.name }, { title: '应发合计', dataIndex: 'grossSalary', render: cash }, { title: '请假扣款', dataIndex: 'leaveDeduction', render: (value: number) => cash(-(value ?? 0)) }, { title: '五险一金(个人)', dataIndex: 'insurance', render: cash }, { title: '个税', dataIndex: 'tax', render: cash }, { title: '实发工资', dataIndex: 'netSalary', render: cash }, { title: '状态', dataIndex: 'status', render: value => states[value] }, { title: '操作', render: (_, item: Payroll) => item.status === 'draft' ? <Space><Button icon={<EditOutlined />} onClick={() => openEditor('payrolls', item)} /><Popconfirm title="确认工资后不可修改，继续？" onConfirm={() => run(() => managementRequest(`payrolls/${item.id}/confirm`, 'POST'))}><Button>确认</Button></Popconfirm><Popconfirm title="删除这条工资草稿？" onConfirm={() => run(() => managementRequest(`payrolls/${item.id}`, 'DELETE'))}><Button danger icon={<DeleteOutlined />} /></Popconfirm></Space> : item.status === 'confirmed' ? <Popconfirm title="确认已完成发放？发放后员工可确认工资条。" onConfirm={() => run(() => extrasRequest(`payrolls/${item.id}/pay`, 'POST'))}><Button>标记已发放</Button></Popconfirm> : <Typography.Text type="secondary">{item.paidAt ? `已于 ${dayjs(item.paidAt).format('MM-DD')} 发放` : '已发放'}</Typography.Text> }]);
  if (section === 'payrolls') content = <><Space wrap><Button loading={busy} type="primary" onClick={() => void run(async () => { const result = await managementRequest<{ count: number; failed: Array<{ employeeId: string; name: string; message: string }> }>('payrolls/generate', 'POST', { projectId, month }); showBatchResult('工资草稿生成完成', result.count, '已生成', result.failed); })}>批量生成草稿</Button><PayrollConfigButton onSaved={() => load()} /><Popconfirm title="删除当前范围（项目+月份）下的全部工资草稿？已确认的工资不受影响。" onConfirm={() => void run(async () => { const result = await managementRequest<{ count: number }>('payrolls/drafts/clear', 'POST', { projectId, month }); message.success(`已删除 ${result.count} 条工资草稿`); })}><Button danger icon={<DeleteOutlined />} disabled={!payrollRows.some(item => item.status === 'draft')}>删除全部草稿</Button></Popconfirm>{csvTools()}<Select placeholder="状态" allowClear options={['draft', 'confirmed'].map(value => ({ value, label: states[value] }))} onChange={setStatus} style={{ width: 140 }} /></Space><div className="hrms-metrics">{[...moneyFields, 'netSalary' as const].map(key => <Statistic key={key} title={moneyLabels[key]} value={payrollRows.reduce((sum, item) => sum + item[key], 0)} precision={2} />)}</div>{payrollTable}</>;
  if (section === 'performance') content = <><Alert type="info" showIcon style={{ marginBottom: 12 }} message="绩效考核与规则统一在本页维护" description="「考核规则」页签维护指标权重、奖金基数、系数与应出勤天数；「绩效数据录入」支持打分与自评/上级评/复核；「工资核算」按规则与考勤生成工资。运营管理 → 绩效与结算 仍可查看同一套规则。" /><Tabs items={[{ key: 'rules', label: '考核规则', children: <HrmsRulesCard onChanged={() => void load()} /> }, { key: 'scores', label: '绩效数据录入', children: <><Space wrap>{add('scores')}<Button icon={<SaveOutlined />} onClick={openBatchScores}>批量录入</Button></Space>{table(data.performances, [{ title: '员工', render: (_, item) => item.employee?.name }, { title: '总分', dataIndex: 'totalScore' }, { title: '自评', dataIndex: 'selfTotalScore', render: (value: number) => value == null ? '—' : value.toFixed(1) }, { title: '上级评', dataIndex: 'managerTotalScore', render: (value: number) => value == null ? '—' : value.toFixed(1) }, { title: '复核', dataIndex: 'reviewScore', render: (value: number) => value == null ? '—' : value.toFixed(1) }, { title: '评级', dataIndex: 'rating', render: (value: string) => value ? <Tag color={ratingColor[value] ?? 'default'}>{value}</Tag> : '—' }, { title: '评估', render: (_, item) => { const emp = data.employees.find(row => row.id === item.employeeId); const rule = data.rules.find(row => row.projectId === emp?.projectId); return <PerformanceReviewButton employeeId={item.employeeId} employeeName={emp?.name ?? ''} month={item.month} indicators={rule?.indicators ?? []} performance={item as unknown as Record<string, unknown>} onDone={() => load()} />; } }, { title: '明细', render: (_, item) => { const employee = data.employees.find(row => row.id === item.employeeId); const rule = data.rules.find(row => row.projectId === employee?.projectId); return Object.entries((item.scores ?? {}) as Record<string, number>).map(([key, value]) => `${rule?.indicators.find(indicator => indicator.key === key)?.name ?? key} ${value}`).join(' / ') || '—'; } }, { title: '操作', render: (_, item) => <Space><Button icon={<EditOutlined />} onClick={() => openEditor('scores', item)} /><Popconfirm title="删除该条绩效评分？" onConfirm={() => run(() => managementRequest(`performances/${item.id}`, 'DELETE'))}><Button danger icon={<DeleteOutlined />} /></Popconfirm></Space> }])}</> }, { key: 'settle', label: '工资核算', children: <><Space wrap><Popconfirm title="按统一工资公式（出勤/加班/绩效/社保/个税）批量核算本月工资，覆盖现有草稿？" onConfirm={() => void run(async () => { const result = await managementRequest<{ settled: number; failed: Array<{ employeeId: string; name: string; message: string }> }>('performances/settle', 'POST', { month, projectId }); showBatchResult('工资核算完成', result.settled, '已核算', result.failed); })}><Button type="primary" icon={<SaveOutlined />}>批量核算本月工资</Button></Popconfirm></Space>{table(data.performances, [{ title: '员工', render: (_, item) => item.employee?.name }, { title: '绩效', dataIndex: 'totalScore' }, { title: '操作', render: (_, item) => <Popconfirm title="按已完成考勤核算，覆盖现有工资草稿？" onConfirm={() => run(async () => { const result = await managementRequest<{ settled: number; failed: Array<{ employeeId: string; name: string; message: string }> }>('performances/settle', 'POST', { month, employeeIds: [item.employeeId] }); showBatchResult('工资核算完成', result.settled, '已核算', result.failed); })}><Button icon={<SaveOutlined />}>核算并保存</Button></Popconfirm> }])}{payrollTable}</> }]} /> </>;
  if (section === 'reports') {
    const reportDefs = [
      { kind: 'employees', title: '员工花名册', desc: 'Excel 报表：工号、姓名、项目/部门/岗位、入职日期与联系方式' },
      { kind: 'schedules', title: '排班明细', desc: 'Excel 报表：按项目与月份导出员工每日班次月历' },
      { kind: 'payrolls', title: '工资表', desc: 'Excel 报表：应发、请假扣款、五险一金、个税与实发，含合计行' },
      { kind: 'attendance', title: '考勤明细', desc: 'Excel 报表：员工每日上下班时间、考勤状态与打卡方式' },
    ];
    const projectRows = data.projects.map(item => ({
      id: item.id,
      name: item.name,
      count: data.employees.filter(employee => employee.projectId === item.id && employee.isActive).length,
      budget: item.budgetHours,
      hours: data.schedules.filter(schedule => (schedule.shiftTemplate?.projectId ?? data.employees.find(employee => employee.id === schedule.employeeId)?.projectId) === item.id).reduce((sum, schedule) => sum + schedule.expectedMinutes / 60, 0),
    }));
    const positionRows = data.positions.map(item => ({
      id: item.id,
      name: item.name,
      count: data.employees.filter(employee => employee.isActive && employee.positionId === item.id).length,
    }));
    const nowMs = Date.now();
    const employeeName = (id: string) => data.employees.find(employee => employee.id === id)?.name ?? '—';
    const expiringContracts = (data.contracts ?? [])
      .filter(item => item.status === 'active' && new Date(item.endDate).getTime() - nowMs <= 60 * 86400000)
      .map(item => ({ id: item.id, employeeName: employeeName(item.employeeId), contractNo: item.contractNo, endDate: item.endDate, days: Math.ceil((new Date(item.endDate).getTime() - nowMs) / 86400000) }));
    const probationEnding = data.employees
      .filter(item => item.isActive && item.probationEndDate && new Date(item.probationEndDate).getTime() - nowMs <= 30 * 86400000 && !item.regularDate)
      .map(item => ({ id: item.id, name: item.name, probationEndDate: item.probationEndDate, days: Math.ceil((new Date(item.probationEndDate as string).getTime() - nowMs) / 86400000) }));
    content = <>
      <div className="hrms-report-grid">
        {reportDefs.map(item => (
          <Card key={item.kind} size="small" className="hrms-report-card" title={item.title} extra={<Button size="small" icon={<DownloadOutlined />} onClick={() => void exportCsv(item.kind)}>导出 Excel</Button>}>
            <Typography.Text type="secondary">{item.desc}</Typography.Text>
          </Card>
        ))}
      </div>
      <div className="hrms-metrics">
        <Statistic title="平均工龄（年）" value={data.summary.averageTenure} />
        <Statistic title="当月排班工时" value={data.summary.scheduledHours} suffix="h" />
        <Statistic title="实发工资总额" value={data.payrolls.reduce((sum, item) => sum + item.netSalary, 0)} precision={2} />
        <Statistic title="人均实发工资" value={data.payrolls.length ? data.payrolls.reduce((sum, item) => sum + item.netSalary, 0) / data.payrolls.length : 0} precision={2} />
      </div>
      <div className="hrms-charts">
        {chart('项目人数分布', data.projects.map(item => item.name), data.projects.map(item => projectHeadcount(item.id)), '#0085d0')}
        {chart('岗位人数分布', positionRows.map(item => item.name), positionRows.map(item => item.count), '#0098ad')}
        {chart('请假审批状态', ['待审批', '已通过', '已拒绝', '已撤回'], ['pending', 'approved', 'rejected', 'cancelled'].map(state => data.leaves.filter(item => item.status === state).length), '#5e9a22')}
      </div>
      <Card size="small" title="部门人力" className="hrms-table-card">
        {table(departmentRows.map(item => ({ id: item.id, name: item.name, manager: item.manager, count: item.count })), [{ title: '部门', dataIndex: 'name' }, { title: '负责人', dataIndex: 'manager' }, { title: '在职人数', dataIndex: 'count' }])}
      </Card>
      <Card size="small" title="项目工时与预算" className="hrms-table-card">
        {table(projectRows, [{ title: '项目', dataIndex: 'name' }, { title: '在职人数', dataIndex: 'count' }, { title: '已排工时', dataIndex: 'hours', render: (value: number) => `${(value ?? 0).toFixed(1)} h` }, { title: '预算工时', dataIndex: 'budget', render: (value: number) => value ? `${value} h` : '不限' }])}
      </Card>
      <Row gutter={[16, 16]}>
        <Col xs={24} lg={12}>
          <Card size="small" title="今日及未来 60 天合同到期提醒" className="hrms-table-card">
            {table(expiringContracts, [{ title: '员工', dataIndex: 'employeeName' }, { title: '合同编号', dataIndex: 'contractNo' }, { title: '到期日期', dataIndex: 'endDate', render: (value: string) => value?.slice(0, 10) }, { title: '剩余天数', dataIndex: 'days', render: (value: number) => value < 0 ? `已过期 ${Math.abs(value)} 天` : `${value} 天` }])}
          </Card>
        </Col>
        <Col xs={24} lg={12}>
          <Card size="small" title="未来 30 天试用期到期提醒" className="hrms-table-card">
            {table(probationEnding, [{ title: '员工', dataIndex: 'name' }, { title: '试用期结束', dataIndex: 'probationEndDate', render: (value: string) => value?.slice(0, 10) }, { title: '剩余天数', dataIndex: 'days', render: (value: number) => value < 0 ? '已超期' : `${value} 天` }])}
          </Card>
        </Col>
      </Row>
    </>;
  }
  if (section === 'settings') {
    const settingCard = (title: string, tip: string, fields: React.ReactNode) => (
      <Card size="small" className="hrms-setting-card" title={<Space size={4}>{title}<HelpTip title={tip} /></Space>}>
        <div className="hrms-form-grid">{fields}</div>
      </Card>
    );
    content = <>
      <Form form={settingsForm} layout="vertical" className="hrms-settings" onFinish={values => void run(() => managementRequest('settings', 'PATCH', values))}>
        {settingCard('公司信息', '公司名称与工作时间会显示在员工打卡与考勤判定中。',
          <>{field('companyName', '公司名称', <Input />, true)}{field('workTime', '工作时间', <Input />, true)}</>)}
        {settingCard('考勤规则', '宽限时间内签到不算迟到；超过迟到阈值标记为迟到；开启后打卡须上传截图。',
          <>{number('graceMinutes', '打卡宽限（分钟）', 0, 120)}{number('lateThreshold', '迟到阈值（分钟）', 0, 240)}{toggle('requireClockImage', '打卡必须上传截图')}</>)}
        {settingCard('打卡范围', '开启后门户打卡会校验定位与公司经纬度的距离，超出有效范围将拒绝打卡。',
          <>{number('latitude', '纬度', -90, 90)}{number('longitude', '经度', -180, 180)}{number('radius', '有效范围（米）', 50, 5000)}{toggle('requireLocation', '必须在公司范围打卡')}</>)}
        {settingCard('薪酬预估参数', '当前用于工资草稿的社保、个税预估，正式发放前请按当地社保与税务政策核对。',
          <>{number('insuranceRate', '社保比例', 0, 1)}{number('taxRate', '内部预估税率', 0, 1)}{number('taxAllowance', '内部预估免税基数')}</>)}
        <Space>
          <Button onClick={() => { if (!navigator.geolocation) { message.warning('当前浏览器不支持定位，请手动填写经纬度'); return; } navigator.geolocation.getCurrentPosition(position => settingsForm.setFieldsValue({ latitude: position.coords.latitude, longitude: position.coords.longitude }), err => message.error(err.message)); }}>获取当前位置</Button>
          <Button type="primary" htmlType="submit" loading={busy} icon={<SaveOutlined />}>保存</Button>
        </Space>
      </Form>
      <HolidayAndLockPanel year={Number(month.slice(0, 4))} month={month} holidays={data.holidays ?? []} lockedMonths={data.lockedMonths ?? []} onRefresh={() => load()} />
      <Card size="small" title="考勤与工时" className="hrms-setting-card">
        <Space direction="vertical" size={12} style={{ width: '100%' }}>
          <Space wrap align="center">
            <Typography.Text>工时计算模式</Typography.Text>
            <Select value={workHoursMode} style={{ width: 260 }} onChange={value => void run(async () => { await hrmsApi.updateWorkHoursCalculationMode(value); setWorkHoursMode(value); })} options={[{ value: 'session_based', label: '按签到会话累计' }, { value: 'first_last_check', label: '按首次/末次签到' }]} />
            <HelpTip title="影响月度工时统计、上下线明细与工资核算的出勤口径：按首次/末次签到取当天首次签入到末次签出的间隔，按签到会话累计则累加每次会话时长。" />
          </Space>
          <Space wrap align="center">
            <Typography.Text>无操作自动签退（分钟）</Typography.Text>
            <InputNumber min={1} max={240} value={inactivityMinutes} style={{ width: 120 }} onChange={value => void run(async () => { await hrmsApi.updateAttendanceSetting(Number(value ?? 30)); setInactivityMinutes(Number(value ?? 30)); })} />
            <Typography.Text type="secondary">页面无操作达到该时长后自动签退，范围 1-240 分钟</Typography.Text>
          </Space>
        </Space>
      </Card>
    </>;
  }
  const activeWorkspace = workspaceGroups.find(group => group.sections.includes(section))?.key ?? 'organization';
  // 分组下的分区导航：之前只渲染分组 Tabs，员工/部门/岗位、考勤、请假、绩效这些分区只能手改 URL 才能进
  const activeSections = workspaceGroups.find(group => group.key === activeWorkspace)?.sections ?? [];
  const sectionNav = activeSections.length > 1
    ? <div className="hrms-section-nav"><Tabs size="small" activeKey={section} items={activeSections.map(key => ({ key, label: titles[key] }))} onChange={key => navigate(`/hrms/manage/${key}`)} /></div>
    : null;
  return <div className="hrms-management"><header className="hrms-toolbar"><div className="hrms-toolbar-title"><Typography.Title level={4}>{titles[section] ?? '人事管理'}</Typography.Title><Typography.Text type="secondary">人事管理 · {month}</Typography.Text></div><Space wrap><Select aria-label="项目筛选" placeholder="全部项目" value={projectId} allowClear options={options('projects')} onChange={setProjectId} style={{ width: 190 }} /><DatePicker picker="month" allowClear={false} value={dayjs(`${month}-01`)} onChange={value => value && setMonth(value.format('YYYY-MM'))} /><Tooltip title="刷新"><Button icon={<ReloadOutlined />} onClick={() => void load()} /></Tooltip></Space></header><div className="hrms-workspace-nav"><Tabs activeKey={activeWorkspace} items={workspaceGroups.map(group => ({ key: group.key, label: group.label }))} onChange={key => navigate(`/hrms/manage/${workspaceGroups.find(group => group.key === key)?.sections[0] ?? 'projects'}`)} /></div>{sectionNav}{error && <Alert type="error" message={error} />}<div className="hrms-content">{content ?? <Empty />}</div><input ref={inputRef} type="file" accept=".csv" hidden onChange={event => { void importCsv(event.target.files?.[0]); event.target.value = ''; }} /><input ref={excelInputRef} type="file" accept=".xlsx,.xls" hidden onChange={event => { void importScheduleExcel(event.target.files?.[0]); event.target.value = ''; }} /><Modal title={editor?.kind === 'password' ? '设置员工登录密码' : editor?.record?.id ? '编辑' : '新增'} open={Boolean(editor)} onCancel={() => setEditor(undefined)} onOk={() => void save()} confirmLoading={busy} width={680} destroyOnClose><Form form={form} layout="vertical" className="hrms-form-grid">{editorFields()}</Form></Modal><Modal title="绩效批量录入" open={batchScoresOpen} onCancel={() => setBatchScoresOpen(false)} onOk={() => void saveBatchScores()} confirmLoading={busy} width={820} destroyOnClose><Typography.Paragraph type="secondary">按员工所属项目的当月考核规则逐行打分（0-100 分），仅提交指标填写完整的员工。</Typography.Paragraph>{Object.entries(batchValues).map(([employeeId, scores]) => { const employee = snapshot.employees.find(item => item.id === employeeId); const rule = snapshot.rules.find(item => item.projectId === employee?.projectId); return <div key={employeeId} className="hrms-batch-score-row"><Typography.Text strong style={{ width: 110 }}>{employee?.name ?? employeeId}</Typography.Text>{(rule?.indicators ?? []).map(indicator => <span key={indicator.key} className="hrms-batch-score-field"><Typography.Text type="secondary">{indicator.name}（{indicator.weight}%）</Typography.Text><InputNumber min={0} max={100} style={{ width: 90, marginLeft: 4 }} value={scores[indicator.key]} onChange={value => setBatchValues(current => ({ ...current, [employeeId]: { ...current[employeeId], [indicator.key]: value } }))} /></span>)}</div>; })}</Modal><EmployeeProfileDrawer employeeId={profileEmployeeId} open={Boolean(profileEmployeeId)} onClose={() => setProfileEmployeeId(null)} onChanged={() => void load()} departments={data.departments} /></div>;
}