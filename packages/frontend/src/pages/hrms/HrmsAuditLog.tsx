import { useCallback, useEffect, useMemo, useState, type CSSProperties } from 'react';
import {
  Button,
  DatePicker,
  Descriptions,
  Divider,
  Drawer,
  Input,
  InputNumber,
  Space,
  Table,
  Tag,
  Tooltip,
  Typography,
  message,
  type TableColumnsType,
} from 'antd';
import {
  DownloadOutlined,
  ReloadOutlined,
  SaveOutlined,
  SearchOutlined,
} from '@ant-design/icons';
import dayjs, { type Dayjs } from 'dayjs';
import {
  hrmsApi,
  type HrmsAuditAction,
  type HrmsEmployee,
  type HrmsOperationAudit,
} from '../../api';
import { useAuthStore } from '../../stores/auth';
import './hrms.css';
import ServhubSelect from '../../components/ServhubSelect';
import HelpTip from '../../components/HelpTip';

const { RangePicker } = DatePicker;
const { Text } = Typography;

const actionMeta: Record<HrmsAuditAction, { text: string; color: string }> = {
  page_view: { text: '访问页面', color: 'blue' },
  interaction: { text: '页面操作', color: 'cyan' },
  check_in: { text: '签到', color: 'green' },
  recheck_in: { text: '重新签入', color: 'geekblue' },
  check_out: { text: '主动签退', color: 'default' },
  inactivity_checkout: { text: '无操作签退', color: 'orange' },
  // 全局操作审计（后端拦截业务请求与登录/导出自动记录）
  api_create: { text: '新增', color: 'blue' },
  api_update: { text: '修改', color: 'cyan' },
  api_delete: { text: '删除', color: 'red' },
  api_action: { text: '业务操作', color: 'geekblue' },
  api_export: { text: '导出下载', color: 'purple' },
  api_read: { text: '查询查看', color: 'default' },
  login: { text: '登录', color: 'green' },
  logout: { text: '退出登录', color: 'default' },
};

/** 全局操作审计类动作：与页面访问 / 考勤类动作区分，用于范围筛选 */
const GLOBAL_ACTIONS = new Set<HrmsAuditAction>([
  'api_create',
  'api_update',
  'api_delete',
  'api_action',
  'api_export',
  'api_read',
  'login',
  'logout',
]);

type AuditScope = 'all' | 'attendance' | 'global';
type AuditResult = 'success' | 'failed';

const SCOPE_OPTIONS: { value: AuditScope; label: string }[] = [
  { value: 'all', label: '全部记录' },
  { value: 'global', label: '全局操作审计' },
  { value: 'attendance', label: '页面与考勤' },
];

const RESULT_OPTIONS: { value: AuditResult; label: string }[] = [
  { value: 'success', label: '成功' },
  { value: 'failed', label: '失败' },
];

/** 业务模块选项：与后端审计模块中文名保持一致 */
const MODULE_NAMES = [
  '账号认证', '用户管理', '角色权限', '团队管理', '租户管理', '系统设置',
  '工作台', '数据看板', '运营管理', 'HRMS 人力', '工单', '待办', '审批中心',
  '知识库', '培训学院', '公告', '席位管理', '授权管理', '业务实体', '数据记录',
  '平台管理', '系统存储',
];
const MODULE_OPTIONS = MODULE_NAMES.map((name) => ({ value: name, label: name }));

/** Prisma 模型 → 中文对象名（字段变更详情展示用） */
const MODEL_LABELS: Record<string, string> = {
  ServiceProject: '项目',
  HrmsProject: '项目（人力）',
  ProjectMilestone: '项目里程碑',
  ProjectTask: '项目任务',
  ProjectMember: '项目成员',
  ProjectTimesheet: '项目工时',
  ProjectAcceptance: '交付验收',
  QualityInspection: '质检记录',
  QualityInspectionTemplate: '质检模板',
  PerformancePlan: '绩效方案',
  PerformanceRule: '绩效规则',
  PerformanceSettlement: '绩效结算',
  RiskRule: '风险规则',
  RiskEvent: '风险事件',
  Contract: '项目合同',
  User: '用户',
  Role: '角色',
  Team: '团队',
  Setting: '系统设置',
  Announcement: '公告',
  Ticket: '工单',
  Todo: '待办',
  HrmsEmployee: '员工档案',
  HrmsLeaveRequest: '请假申请',
  HrmsSchedule: '排班',
  HrmsAttendanceSetting: '考勤设置',
  HrmsAttendanceSession: '考勤会话',
  BiBoard: 'BI 看板',
  BiTable: 'BI 数据集',
  BiChart: 'BI 图表',
  FieldPermission: '字段权限',
};

const CHANGE_ACTION_LABELS: Record<string, string> = {
  update: '修改',
  upsert: '更新或新增',
  delete: '删除',
  updateMany: '批量修改',
  deleteMany: '批量删除',
};

interface AuditChangeEntry {
  model?: string;
  action?: string;
  count?: number;
  where?: string;
  changes?: Array<{ field: string; before: unknown; after: unknown }>;
}

/** 解析后端写入的 metadata JSON（审计上下文、参数、变更前后等） */
function parseAuditMeta(raw?: string | null): Record<string, any> | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, any>) : null;
  } catch {
    return null;
  }
}

/** 由 User-Agent 粗略解析浏览器与系统 */
function parseUserAgent(ua?: string | null): string {
  if (!ua) return '—';
  const browser = /Edg\//.test(ua)
    ? 'Edge'
    : /HeadlessChrome/.test(ua)
      ? 'Chrome (Headless)'
      : /Chrome\//.test(ua)
        ? 'Chrome'
        : /Firefox\//.test(ua)
          ? 'Firefox'
          : /Safari\//.test(ua) && /Version\//.test(ua)
            ? 'Safari'
            : /^node$|undici|node-fetch|axios/i.test(ua)
              ? '服务端请求'
              : '其它浏览器';
  const os = /Windows NT/.test(ua)
    ? 'Windows'
    : /Mac OS X|Macintosh/.test(ua)
      ? 'macOS'
      : /iPhone|iPad|iPod/.test(ua)
        ? 'iOS'
        : /Android/.test(ua)
          ? 'Android'
          : /Linux/.test(ua)
            ? 'Linux'
            : '';
  return os ? `${browser} · ${os}` : browser;
}

/** 变更值展示：对象转 JSON，空值显示「空」 */
function formatChangeValue(value: unknown): string {
  if (value === null || value === undefined) return '空';
  if (typeof value === 'string') return value === '' ? '空字符串' : value;
  if (typeof value === 'object') return JSON.stringify(value);
  return String(value);
}

function AuditResultTag({ meta }: { meta: Record<string, any> | null }) {
  if (!meta?.status) return <>—</>;
  return meta.status === 'failed' ? (
    <Tag color="red">失败{meta.statusCode ? ` ${meta.statusCode}` : ''}</Tag>
  ) : (
    <Tag color="green">成功</Tag>
  );
}

const PRE_STYLE: CSSProperties = {
  margin: '6px 0 0',
  padding: 10,
  background: 'var(--servhub-muted, #f5f7f9)',
  border: '1px solid var(--servhub-border, #e6ebef)',
  borderRadius: 6,
  fontSize: 12,
  lineHeight: 1.6,
  maxHeight: 220,
  overflow: 'auto',
  whiteSpace: 'pre-wrap',
  wordBreak: 'break-all',
};

const DETAIL_LABEL_STYLE: CSSProperties = { width: 140 };

export default function HrmsAuditLog() {
  const canManageAttendance = useAuthStore((state) =>
    state.hasPermission('HrmsAttendance', 'update'),
  );
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [employees, setEmployees] = useState<HrmsEmployee[]>([]);
  const [items, setItems] = useState<HrmsOperationAudit[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(30);
  const [teamId, setTeamId] = useState<string>();
  const [userId, setUserId] = useState<string>();
  const [actionType, setActionType] = useState<HrmsAuditAction>();
  const [scope, setScope] = useState<AuditScope>('all');
  const [module, setModule] = useState<string>();
  const [result, setResult] = useState<AuditResult>();
  const [keywordInput, setKeywordInput] = useState('');
  const [keyword, setKeyword] = useState('');
  const [detail, setDetail] = useState<HrmsOperationAudit | null>(null);
  const [range, setRange] = useState<[Dayjs, Dayjs]>(() => [
    dayjs().subtract(6, 'day'),
    dayjs(),
  ]);
  const [inactivityMinutes, setInactivityMinutes] = useState(15);

  const teamOptions = useMemo(() => {
    const teams = new Map<string, string>();
    employees.forEach((employee) =>
      employee.teams.forEach((team) => teams.set(team.id, team.name)),
    );
    return Array.from(teams, ([value, label]) => ({ value, label }));
  }, [employees]);

  const employeeOptions = useMemo(
    () =>
      employees
        .filter(
          (employee) =>
            !teamId || employee.teams.some((team) => team.id === teamId),
        )
        .map((employee) => ({
          value: employee.id,
          label: employee.username
            ? `${employee.name}（${employee.username}）`
            : employee.name,
        })),
    [employees, teamId],
  );

  const buildQuery = useCallback(
    () => ({
      startDate: range[0].format('YYYY-MM-DD'),
      endDate: range[1].format('YYYY-MM-DD'),
      teamId,
      userId,
      actionType,
      scope,
      keyword: keyword || undefined,
      result,
      module,
    }),
    [actionType, keyword, module, range, result, scope, teamId, userId],
  );

  const loadAudits = useCallback(async () => {
    setLoading(true);
    try {
      const res = await hrmsApi.getOperationAudits({
        ...buildQuery(),
        page,
        pageSize,
      });
      setItems(res.items);
      setTotal(res.total ?? res.items.length);
    } finally {
      setLoading(false);
    }
  }, [buildQuery, page, pageSize]);

  const actionOptions = useMemo(
    () =>
      (Object.keys(actionMeta) as HrmsAuditAction[])
        .filter((key) =>
          scope === 'all' ? true : scope === 'global' ? GLOBAL_ACTIONS.has(key) : !GLOBAL_ACTIONS.has(key),
        )
        .map((value) => ({ value, label: actionMeta[value].text })),
    [scope],
  );

  useEffect(() => {
    void hrmsApi.getAttendanceEmployees().then(setEmployees);
  }, []);

  useEffect(() => {
    void loadAudits();
  }, [loadAudits]);

  useEffect(() => {
    if (!canManageAttendance) return;
    void hrmsApi
      .getAttendanceSetting()
      .then((setting) => setInactivityMinutes(setting.inactivityMinutes));
  }, [canManageAttendance]);

  const saveSetting = async () => {
    setSaving(true);
    try {
      const setting = await hrmsApi.updateAttendanceSetting(inactivityMinutes);
      setInactivityMinutes(setting.inactivityMinutes);
      message.success(`无操作 ${setting.inactivityMinutes} 分钟后将自动签退`);
    } finally {
      setSaving(false);
    }
  };

  const exportAudits = async () => {
    setExporting(true);
    try {
      const blob = await hrmsApi.exportOperationAudits(buildQuery());
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `员工操作审计日志-${dayjs().format('YYYYMMDD-HHmmss')}.csv`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
      message.success(`已导出 ${total} 条审计记录`);
    } catch {
      // HTTP 客户端已统一提示错误
    } finally {
      setExporting(false);
    }
  };

  const columns: TableColumnsType<HrmsOperationAudit> = [
    {
      title: '员工',
      key: 'employee',
      width: 150,
      fixed: 'left',
      render: (_, item) => (
        <div>
          <Text strong>{item.user?.name ?? '系统'}</Text>
          <div className="hrms-muted">{item.user?.username || '非账号员工'}</div>
        </div>
      ),
    },
    {
      title: '团队/部门',
      key: 'teams',
      width: 170,
      render: (_, item) =>
        (item.user ? item.user.teams.map((team) => team.name).join('、') : '') ||
        item.user?.department ||
        '—',
    },
    {
      title: '操作类型',
      dataIndex: 'actionType',
      width: 120,
      render: (value: HrmsAuditAction) => (
        <Tag color={actionMeta[value]?.color}>
          {actionMeta[value]?.text ?? value}
        </Tag>
      ),
    },
    {
      title: '来源页面 / 请求',
      dataIndex: 'route',
      width: 280,
      ellipsis: true,
      render: (value?: string | null) => value || '—',
    },
    {
      title: '操作对象 / 内容',
      dataIndex: 'target',
      width: 200,
      ellipsis: true,
      render: (value?: string | null, item?: HrmsOperationAudit) => {
        const meta = parseAuditMeta(item?.metadata);
        const content = value || meta?.path || '—';
        if (!meta) return content;
        return (
          <Tooltip
            title={
              <div style={{ fontSize: 12, lineHeight: 1.7 }}>
                {meta.module ? <div>业务模块：{meta.module}</div> : null}
                {meta.object ? <div>业务对象：{meta.object}</div> : null}
                {meta.method && meta.path ? <div>请求：{meta.method} {meta.path}</div> : null}
                {meta.status ? (
                  <div>
                    结果：{meta.status === 'failed' ? `失败（${meta.statusCode ?? '-'}）` : `成功（${meta.statusCode ?? '-'}）`}
                    {typeof meta.durationMs === 'number' ? ` · 耗时 ${meta.durationMs}ms` : ''}
                  </div>
                ) : null}
                {meta.resultId ? <div>记录 ID：{meta.resultId}</div> : null}
              </div>
            }
          >
            <span>{content}</span>
          </Tooltip>
        );
      },
    },
    {
      title: '结果',
      key: 'result',
      width: 100,
      render: (_, item) => <AuditResultTag meta={parseAuditMeta(item.metadata)} />,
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
      width: 170,
      render: (value: string) => dayjs(value).format('YYYY-MM-DD HH:mm:ss'),
    },
    {
      title: '操作',
      key: 'detail',
      width: 80,
      fixed: 'right',
      render: (_, item) => (
        <Button type="link" size="small" onClick={() => setDetail(item)}>
          详情
        </Button>
      ),
    },
  ];

  const detailMeta = detail ? parseAuditMeta(detail.metadata) : null;
  const detailChanges: AuditChangeEntry[] = Array.isArray(detailMeta?.changes)
    ? (detailMeta?.changes as AuditChangeEntry[])
    : [];

  return (
    <div className="hrms-page">
      {canManageAttendance && (
        <div className="hrms-audit-setting">
          <Space size={4}>
            <Text strong>无操作自动签退</Text>
            <HelpTip title="员工签到后连续无操作达到该时长，将自动签退并锁定页面。" />
          </Space>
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
              loading={saving}
              onClick={() => void saveSetting()}
            >
              保存设置
            </Button>
          </Space>
        </div>
      )}

      <div className="hrms-section-heading">
        <Space wrap>
          <ServhubSelect
            value={scope}
            style={{ width: 140 }}
            options={SCOPE_OPTIONS}
            onChange={(value) => {
              const next = value as AuditScope;
              setScope(next);
              setPage(1);
              // 范围切换后若当前动作类型不属于新范围，自动清空，避免筛选结果为空
              if (actionType && (next === 'global' ? !GLOBAL_ACTIONS.has(actionType) : next === 'attendance' ? GLOBAL_ACTIONS.has(actionType) : false)) {
                setActionType(undefined);
              }
            }}
          />
          <RangePicker
            value={range}
            onChange={(value) => {
              if (value) {
                setRange([value[0]!, value[1]!]);
                setPage(1);
              }
            }}
          />
          <ServhubSelect
            allowClear
            placeholder="全部团队"
            value={teamId}
            style={{ width: 150 }}
            options={teamOptions}
            onChange={(value) => {
              setTeamId(value);
              setUserId(undefined);
              setPage(1);
            }}
          />
          <ServhubSelect
            allowClear
            showSearch
            optionFilterProp="label"
            placeholder="全部员工"
            value={userId}
            style={{ width: 190 }}
            options={employeeOptions}
            onChange={(value) => {
              setUserId(value);
              setPage(1);
            }}
          />
          <ServhubSelect
            allowClear
            placeholder="全部操作"
            value={actionType}
            style={{ width: 130 }}
            options={actionOptions}
            onChange={(value) => {
              setActionType(value);
              setPage(1);
            }}
          />
          <ServhubSelect
            allowClear
            placeholder="全部模块"
            value={module}
            style={{ width: 140 }}
            options={MODULE_OPTIONS}
            onChange={(value) => {
              setModule(value);
              setPage(1);
            }}
          />
          <ServhubSelect
            allowClear
            placeholder="全部结果"
            value={result}
            style={{ width: 120 }}
            options={RESULT_OPTIONS}
            onChange={(value) => {
              setResult(value);
              setPage(1);
            }}
          />
          <Input.Search
            allowClear
            prefix={<SearchOutlined />}
            placeholder="搜索员工 / 请求 / 对象 / IP / 内容"
            value={keywordInput}
            style={{ width: 270 }}
            onChange={(event) => {
              const next = event.target.value;
              setKeywordInput(next);
              if (!next) {
                setKeyword('');
                setPage(1);
              }
            }}
            onSearch={(value) => {
              setKeyword(value.trim());
              setPage(1);
            }}
          />
        </Space>
        <Space>
          <Button
            icon={<DownloadOutlined />}
            loading={exporting}
            onClick={() => void exportAudits()}
          >
            导出 CSV
          </Button>
          <Button icon={<ReloadOutlined />} onClick={() => void loadAudits()}>
            刷新
          </Button>
        </Space>
      </div>

      <Table
        rowKey="id"
        columns={columns}
        dataSource={items}
        loading={loading}
        pagination={{
          current: page,
          pageSize,
          total,
          showSizeChanger: true,
          pageSizeOptions: ['10', '20', '30', '50', '100'],
          showTotal: (count) => `共 ${count} 条`,
          onChange: (nextPage, nextSize) => {
            if (nextSize !== pageSize) {
              setPageSize(nextSize);
              setPage(1);
            } else {
              setPage(nextPage);
            }
          },
        }}
        scroll={{ x: 1500 }}
      />

      <Drawer
        title="审计详情"
        width={660}
        open={Boolean(detail)}
        onClose={() => setDetail(null)}
        destroyOnClose
      >
        {detail && detailMeta !== undefined && (
          <>
            <Descriptions column={1} size="small" bordered labelStyle={DETAIL_LABEL_STYLE}>
              <Descriptions.Item label="操作时间">
                {dayjs(detail.createdAt).format('YYYY-MM-DD HH:mm:ss')}
              </Descriptions.Item>
              <Descriptions.Item label="操作员工">
                {detail.user
                  ? `${detail.user.name}${detail.user.username ? `（${detail.user.username}）` : ''}`
                  : detailMeta?.account
                    ? `${detailMeta.account}（非账号 / 未登录）`
                    : '系统'}
              </Descriptions.Item>
              <Descriptions.Item label="团队 / 部门">
                {(detail.user ? detail.user.teams.map((team) => team.name).join('、') : '') ||
                  detail.user?.department ||
                  '—'}
              </Descriptions.Item>
              <Descriptions.Item label="操作类型">
                <Tag color={actionMeta[detail.actionType]?.color}>
                  {actionMeta[detail.actionType]?.text ?? detail.actionType}
                </Tag>
              </Descriptions.Item>
              <Descriptions.Item label="操作结果">
                <AuditResultTag meta={detailMeta} />
              </Descriptions.Item>
              <Descriptions.Item label="状态码 / 耗时">
                {detailMeta?.statusCode ?? '—'}
                {typeof detailMeta?.durationMs === 'number' ? ` · ${detailMeta.durationMs} ms` : ''}
              </Descriptions.Item>
              <Descriptions.Item label="业务模块 / 对象">
                {[detailMeta?.module, detailMeta?.object].filter(Boolean).join(' · ') ||
                  detail.target ||
                  '—'}
              </Descriptions.Item>
              <Descriptions.Item label="来源页面 / 请求">
                {detail.route ?? detailMeta?.path ?? '—'}
              </Descriptions.Item>
              <Descriptions.Item label="关联记录 ID">
                {detailMeta?.resultId ?? '—'}
              </Descriptions.Item>
              <Descriptions.Item label="IP 地址">{detail.ipAddress || '—'}</Descriptions.Item>
              <Descriptions.Item label="设备 / 浏览器">
                {parseUserAgent(detail.userAgent)}
              </Descriptions.Item>
              {detailMeta?.error ? (
                <Descriptions.Item label="失败原因">
                  <Text type="danger">{String(detailMeta.error)}</Text>
                </Descriptions.Item>
              ) : null}
            </Descriptions>

            {detailMeta?.query ? (
              <>
                <Divider orientation="left" plain style={{ margin: '18px 0 8px' }}>
                  <Text strong>查询参数</Text>
                </Divider>
                <pre style={PRE_STYLE}>{JSON.stringify(detailMeta.query, null, 2)}</pre>
              </>
            ) : null}

            {detailMeta?.body ? (
              <>
                <Divider orientation="left" plain style={{ margin: '18px 0 8px' }}>
                  <Text strong>提交内容（敏感字段已脱敏）</Text>
                </Divider>
                <pre style={PRE_STYLE}>{JSON.stringify(detailMeta.body, null, 2)}</pre>
              </>
            ) : null}

            {detailChanges.length > 0 ? (
              <>
                <Divider orientation="left" plain style={{ margin: '18px 0 8px' }}>
                  <Text strong>字段变更（变更前后）</Text>
                </Divider>
                {detailChanges.map((entry, index) => (
                  <div key={`${entry.model ?? 'model'}-${index}`} style={{ marginBottom: 14 }}>
                    <div style={{ marginBottom: 6, fontSize: 13 }}>
                      <Text strong>
                        {[
                          entry.model ? MODEL_LABELS[entry.model] ?? entry.model : '记录',
                          CHANGE_ACTION_LABELS[entry.action ?? ''] ?? entry.action,
                          typeof entry.count === 'number' ? `${entry.count} 条` : '',
                        ]
                          .filter(Boolean)
                          .join(' · ')}
                      </Text>
                      {entry.where ? (
                        <span className="hrms-muted" style={{ marginLeft: 8 }}>
                          条件 {entry.where}
                        </span>
                      ) : null}
                    </div>
                    {Array.isArray(entry.changes) && entry.changes.length > 0 ? (
                      <Table
                        size="small"
                        pagination={false}
                        rowKey={(row) => row.field}
                        dataSource={entry.changes}
                        columns={[
                          {
                            title: '字段',
                            dataIndex: 'field',
                            width: 150,
                            render: (value: string) => <Text code>{value}</Text>,
                          },
                          {
                            title: '变更前',
                            dataIndex: 'before',
                            render: (value: unknown) => (
                              <span style={{ whiteSpace: 'pre-wrap', wordBreak: 'break-all' }}>
                                {formatChangeValue(value)}
                              </span>
                            ),
                          },
                          {
                            title: '变更后',
                            dataIndex: 'after',
                            render: (value: unknown) => (
                              <span style={{ whiteSpace: 'pre-wrap', wordBreak: 'break-all' }}>
                                {formatChangeValue(value)}
                              </span>
                            ),
                          },
                        ]}
                      />
                    ) : null}
                  </div>
                ))}
              </>
            ) : null}

            {!detailMeta?.query &&
            !detailMeta?.body &&
            !detailMeta?.error &&
            detailChanges.length === 0 ? (
              <div className="hrms-muted" style={{ marginTop: 14 }}>
                该记录为页面访问 / 考勤行为记录，无请求参数与字段变更详情。
              </div>
            ) : null}

            {detailMeta ? (
              <>
                <Divider orientation="left" plain style={{ margin: '18px 0 8px' }}>
                  <Text strong>原始审计数据（metadata）</Text>
                </Divider>
                <pre style={PRE_STYLE}>{JSON.stringify(detailMeta, null, 2)}</pre>
              </>
            ) : null}
          </>
        )}
      </Drawer>
    </div>
  );
}
