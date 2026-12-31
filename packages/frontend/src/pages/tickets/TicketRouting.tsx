import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  Alert,
  Button,
  Card,
  Empty,
  Form,
  Input,
  InputNumber,
  Modal,
  Popconfirm,
  Segmented,
  Select,
  Space,
  Switch,
  Table,
  Tag,
  Tooltip,
  Typography,
  message,
} from 'antd';
import type { TableColumnsType } from 'antd';
import {
  ApartmentOutlined,
  ArrowDownOutlined,
  ArrowLeftOutlined,
  ArrowUpOutlined,
  DeleteOutlined,
  EditOutlined,
  PlusOutlined,
  ReloadOutlined,
} from '@ant-design/icons';
import dayjs from 'dayjs';
import { useAuthStore } from '../../stores/auth';
import {
  ticketRoutingApi,
  type TicketRouteAssignmentMode,
  type TicketRoutingCondition,
  type TicketRoutingLogItem,
  type TicketRoutingOperator,
  type TicketRoutingOptions,
  type TicketRoutingRule,
} from '../../api/ticketRouting';

const { Text, Paragraph } = Typography;

const OPERATOR_LABELS: Record<TicketRoutingOperator, string> = {
  equals: '等于',
  notEquals: '不等于',
  contains: '包含',
  notContains: '不包含',
  in: '属于任一',
  notIn: '不属于',
  isEmpty: '为空',
  isNotEmpty: '不为空',
};

const MODE_LABELS: Record<TicketRouteAssignmentMode, string> = {
  team_only: '分配到团队',
  fixed_user: '指定成员',
  round_robin: '团队内轮询',
  least_load: '当前待办最少',
};

const MODE_COLORS: Record<TicketRouteAssignmentMode, string> = {
  team_only: 'blue',
  fixed_user: 'purple',
  round_robin: 'cyan',
  least_load: 'green',
};

const TRIGGER_LABELS: Record<string, string> = {
  create: '新建自动路由',
  batch_create: '批量新建自动路由',
  manual: '手动重路由',
};

const TRIGGER_COLORS: Record<string, string> = {
  create: 'blue',
  batch_create: 'cyan',
  manual: 'orange',
};

function operatorsForField(type?: string): TicketRoutingOperator[] {
  if (type === 'multiEnum') return ['in', 'notIn', 'isEmpty', 'isNotEmpty'];
  if (type === 'varchar' || type === 'text') {
    return ['contains', 'notContains', 'equals', 'notEquals', 'isEmpty', 'isNotEmpty'];
  }
  return ['equals', 'notEquals', 'isEmpty', 'isNotEmpty'];
}

function defaultOperatorForField(type?: string): TicketRoutingOperator {
  if (type === 'multiEnum') return 'in';
  if (type === 'varchar' || type === 'text') return 'contains';
  return 'equals';
}

function needsValue(operator: TicketRoutingOperator) {
  return operator !== 'isEmpty' && operator !== 'isNotEmpty';
}

interface ConditionRow {
  field: string;
  operator: TicketRoutingOperator;
  value?: unknown;
}

export default function TicketRouting() {
  const navigate = useNavigate();
  const hasPermission = useAuthStore((state) => state.hasPermission);
  const canUpdate = hasPermission('Ticket', 'update');

  const [activeTab, setActiveTab] = useState<'rules' | 'logs'>('rules');
  const [rules, setRules] = useState<TicketRoutingRule[]>([]);
  const [options, setOptions] = useState<TicketRoutingOptions | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [reordering, setReordering] = useState(false);

  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<TicketRoutingRule | null>(null);
  const [saving, setSaving] = useState(false);
  const [conditionRows, setConditionRows] = useState<ConditionRow[]>([]);
  const [form] = Form.useForm();
  const assignmentMode = Form.useWatch('assignmentMode', form) as
    | TicketRouteAssignmentMode
    | undefined;
  const watchedTeamId = Form.useWatch('teamId', form) as string | undefined;
  const isFallback = Boolean(Form.useWatch('isFallback', form));

  // 日志
  const [logs, setLogs] = useState<TicketRoutingLogItem[]>([]);
  const [logsTotal, setLogsTotal] = useState(0);
  const [logsLoading, setLogsLoading] = useState(false);
  const [logsPage, setLogsPage] = useState(1);
  const [logsPageSize, setLogsPageSize] = useState(20);
  const [logsSearch, setLogsSearch] = useState('');
  const [logsRuleId, setLogsRuleId] = useState<string | undefined>();
  const [logsTrigger, setLogsTrigger] = useState<string | undefined>();
  const [logsMatched, setLogsMatched] = useState<string | undefined>();

  const fieldMap = useMemo(() => {
    const map = new Map<
      string,
      TicketRoutingOptions['fields'][number]
    >();
    for (const field of options?.fields ?? []) map.set(field.name, field);
    return map;
  }, [options]);

  const loadRules = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [ruleList, optionData] = await Promise.all([
        ticketRoutingApi.listRules(),
        ticketRoutingApi.getOptions(),
      ]);
      setRules(ruleList);
      setOptions(optionData);
    } catch (err) {
      setError((err as Error)?.message ?? '加载工单路由配置失败');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadRules();
  }, [loadRules]);

  const loadLogs = useCallback(async () => {
    setLogsLoading(true);
    try {
      const result = await ticketRoutingApi.listLogs({
        page: logsPage,
        pageSize: logsPageSize,
        search: logsSearch.trim() || undefined,
        ruleId: logsRuleId,
        triggerType: logsTrigger,
        matched: logsMatched,
      });
      setLogs(result.items);
      setLogsTotal(result.total);
    } catch {
      // HTTP 客户端已展示错误
    } finally {
      setLogsLoading(false);
    }
  }, [logsPage, logsPageSize, logsSearch, logsRuleId, logsTrigger, logsMatched]);

  useEffect(() => {
    if (activeTab === 'logs') void loadLogs();
  }, [activeTab, loadLogs]);

  const stats = useMemo(
    () => ({
      total: rules.length,
      active: rules.filter((rule) => rule.isActive).length,
      fallback: rules.filter((rule) => rule.isFallback).length,
      hits: rules.reduce((sum, rule) => sum + (rule.matchCount ?? 0), 0),
    }),
    [rules],
  );

  const describeCondition = useCallback(
    (condition: TicketRoutingCondition) => {
      const field = fieldMap.get(condition.field);
      const label = field?.label ?? condition.field;
      const operatorLabel = OPERATOR_LABELS[condition.operator] ?? condition.operator;
      if (!needsValue(condition.operator)) return `${label} ${operatorLabel}`;
      let valueLabel: string;
      if (field?.type === 'enum' || field?.type === 'multiEnum') {
        const values = Array.isArray(condition.value)
          ? condition.value
          : [condition.value];
        valueLabel = values
          .map((value) => {
            const matched = field.enumOptions.find((option) => option.value === value);
            return matched?.label ?? String(value ?? '');
          })
          .join('、');
      } else if (field?.type === 'bool') {
        valueLabel = condition.value === true || condition.value === 'true' ? '是' : '否';
      } else if (Array.isArray(condition.value)) {
        valueLabel = condition.value.map((item) => String(item)).join('、');
      } else {
        valueLabel = String(condition.value ?? '');
      }
      return `${label} ${operatorLabel} ${valueLabel}`;
    },
    [fieldMap],
  );

  const ruleSummary = (rule: TicketRoutingRule) => {
    if (rule.isFallback) return '兜底规则：所有其他规则未命中时执行';
    const conditions = Array.isArray(rule.conditions) ? rule.conditions : [];
    if (conditions.length === 0) return '无条件（所有工单）';
    return conditions.map(describeCondition).join(rule.logic === 'or' ? ' 或 ' : ' 且 ');
  };

  const targetSummary = (rule: TicketRoutingRule) => {
    const modeLabel = MODE_LABELS[rule.assignmentMode] ?? rule.assignmentMode;
    if (rule.assignmentMode === 'fixed_user') {
      return [
        rule.teamName ? `团队：${rule.teamName}` : '',
        rule.userName ? `成员：${rule.userName}` : '',
      ]
        .filter(Boolean)
        .join(' / ');
    }
    const team = rule.teamName ? `团队：${rule.teamName}` : '未指定团队';
    const extra =
      rule.assignmentMode === 'round_robin' || rule.assignmentMode === 'least_load'
        ? rule.lastAssignedUserName
          ? ` · 上次：${rule.lastAssignedUserName}`
          : ''
        : '';
    return `${modeLabel} · ${team}${extra}`;
  };

  const loadOptionsForUser = () => {
    if (!options) return [];
    if (watchedTeamId) {
      const team = options.teams.find((item) => item.id === watchedTeamId);
      if (team) {
        return team.members.map((member) => ({
          value: member.id,
          label: member.name,
        }));
      }
    }
    return options.users.map((user) => ({ value: user.id, label: user.name }));
  };

  const openEditor = (rule?: TicketRoutingRule) => {
    setEditing(rule ?? null);
    setConditionRows(
      (rule?.conditions ?? []).map((item) => ({
        field: item.field,
        operator: item.operator,
        value: item.value,
      })),
    );
    form.setFieldsValue(
      rule
        ? {
            name: rule.name,
            description: rule.description ?? '',
            logic: rule.logic ?? 'and',
            assignmentMode: rule.assignmentMode ?? 'team_only',
            teamId: rule.teamId ?? undefined,
            userId: rule.userId ?? undefined,
            isFallback: Boolean(rule.isFallback),
            isActive: rule.isActive !== false,
          }
        : {
            name: '',
            description: '',
            logic: 'and',
            assignmentMode: 'team_only',
            teamId: undefined,
            userId: undefined,
            isFallback: false,
            isActive: true,
          },
    );
    setModalOpen(true);
  };

  const addCondition = () => {
    const firstField = options?.fields[0];
    const field = firstField?.name ?? '';
    setConditionRows((rows) => [
      ...rows,
      {
        field,
        operator: defaultOperatorForField(firstField?.type),
        value: undefined,
      },
    ]);
  };

  const updateCondition = (index: number, patch: Partial<ConditionRow>) => {
    setConditionRows((rows) =>
      rows.map((row, rowIndex) => (rowIndex === index ? { ...row, ...patch } : row)),
    );
  };

  const handleFieldChange = (index: number, fieldName: string) => {
    const field = fieldMap.get(fieldName);
    updateCondition(index, {
      field: fieldName,
      operator: defaultOperatorForField(field?.type),
      value: undefined,
    });
  };

  const handleSave = async (values: Record<string, unknown>) => {
    const fallback = Boolean(values.isFallback);
    const conditions: TicketRoutingCondition[] = fallback
      ? []
      : conditionRows.map((row) => ({
          field: row.field,
          operator: row.operator,
          value: row.value,
        }));
    if (!fallback) {
      for (let index = 0; index < conditions.length; index += 1) {
        const condition = conditions[index];
        if (!condition.field) {
          message.warning(`第 ${index + 1} 条条件请选择字段`);
          return;
        }
        if (!needsValue(condition.operator)) continue;
        const value = condition.value;
        if (
          value === undefined ||
          value === null ||
          value === '' ||
          (Array.isArray(value) && value.length === 0)
        ) {
          message.warning(`第 ${index + 1} 条条件请填写匹配值`);
          return;
        }
      }
    }
    const mode = values.assignmentMode as TicketRouteAssignmentMode;
    const payload = {
      name: String(values.name ?? '').trim(),
      description: values.description ? String(values.description).trim() : null,
      logic: (values.logic as 'and' | 'or') ?? 'and',
      conditions,
      assignmentMode: mode,
      teamId: (values.teamId as string | undefined) || null,
      userId: mode === 'fixed_user' ? (values.userId as string | undefined) || null : null,
      isFallback: fallback,
      isActive: values.isActive !== false,
    };
    setSaving(true);
    try {
      if (editing) {
        await ticketRoutingApi.updateRule(editing.id, payload);
        message.success('路由规则已更新');
      } else {
        await ticketRoutingApi.createRule(payload);
        message.success('路由规则已创建');
      }
      setModalOpen(false);
      setEditing(null);
      await loadRules();
    } catch {
      // HTTP 客户端已展示错误
    } finally {
      setSaving(false);
    }
  };

  const handleToggle = async (rule: TicketRoutingRule, isActive: boolean) => {
    try {
      await ticketRoutingApi.updateRule(rule.id, { isActive });
      setRules((current) =>
        current.map((item) => (item.id === rule.id ? { ...item, isActive } : item)),
      );
      message.success(isActive ? '规则已启用' : '规则已停用');
    } catch {
      // HTTP 客户端已展示错误
    }
  };

  const handleDelete = async (rule: TicketRoutingRule) => {
    try {
      await ticketRoutingApi.deleteRule(rule.id);
      message.success('路由规则已删除');
      await loadRules();
    } catch {
      // HTTP 客户端已展示错误
    }
  };

  const handleMove = async (index: number, direction: -1 | 1) => {
    const targetIndex = index + direction;
    if (targetIndex < 0 || targetIndex >= rules.length) return;
    const current = rules[index];
    const target = rules[targetIndex];
    if (current.isFallback || target.isFallback) return;
    const next = rules.slice();
    [next[index], next[targetIndex]] = [next[targetIndex], next[index]];
    setReordering(true);
    try {
      const updated = await ticketRoutingApi.reorderRules(next.map((item) => item.id));
      setRules(updated);
      message.success('规则顺序已保存');
    } catch {
      // HTTP 客户端已展示错误
    } finally {
      setReordering(false);
    }
  };

  const columns: TableColumnsType<TicketRoutingRule> = [
    {
      title: '顺序',
      key: 'order',
      width: 86,
      render: (_value, rule, index) => (
        <Space size={2}>
          <Text type="secondary" style={{ width: 18, display: 'inline-block' }}>
            {index + 1}
          </Text>
          <Tooltip title="上移">
            <Button
              type="text"
              size="small"
              icon={<ArrowUpOutlined />}
              disabled={!canUpdate || reordering || index === 0 || rule.isFallback || rules[index - 1]?.isFallback}
              onClick={() => void handleMove(index, -1)}
            />
          </Tooltip>
          <Tooltip title="下移">
            <Button
              type="text"
              size="small"
              icon={<ArrowDownOutlined />}
              disabled={
                !canUpdate ||
                reordering ||
                index === rules.length - 1 ||
                rule.isFallback ||
                rules[index + 1]?.isFallback
              }
              onClick={() => void handleMove(index, 1)}
            />
          </Tooltip>
        </Space>
      ),
    },
    {
      title: '规则名称',
      key: 'name',
      width: 220,
      render: (_value, rule) => (
        <div>
          <Space size={6} wrap>
            <Text strong>{rule.name}</Text>
            {rule.isFallback && <Tag color="gold">兜底</Tag>}
          </Space>
          {rule.description && (
            <div style={{ marginTop: 2 }}>
              <Text type="secondary" style={{ fontSize: 12 }}>
                {rule.description}
              </Text>
            </div>
          )}
        </div>
      ),
    },
    {
      title: '触发条件',
      key: 'conditions',
      render: (_value, rule) => (
        <Text style={{ whiteSpace: 'normal', wordBreak: 'break-word' }}>
          {ruleSummary(rule)}
        </Text>
      ),
    },
    {
      title: '路由目标',
      key: 'target',
      width: 250,
      render: (_value, rule) => (
        <Space size={6} wrap>
          <Tag color={MODE_COLORS[rule.assignmentMode] ?? 'default'}>
            {MODE_LABELS[rule.assignmentMode] ?? rule.assignmentMode}
          </Tag>
          <Text style={{ fontSize: 13 }}>{targetSummary(rule)}</Text>
        </Space>
      ),
    },
    {
      title: '命中',
      key: 'match',
      width: 110,
      render: (_value, rule) => (
        <Tooltip
          title={
            rule.lastMatchedAt
              ? `最近命中：${dayjs(rule.lastMatchedAt).format('YYYY-MM-DD HH:mm:ss')}`
              : '尚未命中'
          }
        >
          <span>
            <Text strong>{rule.matchCount ?? 0}</Text>
            <Text type="secondary" style={{ fontSize: 12 }}>
              {' '}
              次
            </Text>
          </span>
        </Tooltip>
      ),
    },
    {
      title: '启用',
      key: 'isActive',
      width: 80,
      align: 'center',
      render: (_value, rule) => (
        <Switch
          size="small"
          checked={rule.isActive}
          disabled={!canUpdate}
          onChange={(checked) => void handleToggle(rule, checked)}
        />
      ),
    },
    {
      title: '操作',
      key: 'actions',
      width: 110,
      fixed: 'right',
      render: (_value, rule) => (
        <Space size={2}>
          <Tooltip title="编辑规则">
            <Button
              type="text"
              size="small"
              icon={<EditOutlined />}
              disabled={!canUpdate}
              onClick={() => openEditor(rule)}
            />
          </Tooltip>
          <Popconfirm
            title="删除路由规则"
            description="删除后该规则不再参与工单自动路由，历史日志会保留。"
            okText="删除"
            okType="danger"
            cancelText="取消"
            onConfirm={() => void handleDelete(rule)}
          >
            <Tooltip title="删除规则">
              <Button
                type="text"
                size="small"
                danger
                icon={<DeleteOutlined />}
                disabled={!canUpdate}
              />
            </Tooltip>
          </Popconfirm>
        </Space>
      ),
    },
  ];

  const logColumns: TableColumnsType<TicketRoutingLogItem> = [
    {
      title: '时间',
      dataIndex: 'createdAt',
      width: 150,
      render: (value: string) => (
        <Tooltip title={dayjs(value).format('YYYY-MM-DD HH:mm:ss')}>
          {dayjs(value).format('MM-DD HH:mm:ss')}
        </Tooltip>
      ),
    },
    {
      title: '工单',
      key: 'ticket',
      width: 220,
      render: (_value, log) => (
        <div>
          <Link to={`/tickets/${log.ticketId}`}>{log.ticketName || log.ticketId}</Link>
          {log.ticketNumber && (
            <div>
              <Text type="secondary" style={{ fontSize: 12 }}>
                {log.ticketNumber}
              </Text>
            </div>
          )}
        </div>
      ),
    },
    {
      title: '触发方式',
      dataIndex: 'triggerType',
      width: 130,
      render: (value: string) => (
        <Tag color={TRIGGER_COLORS[value] ?? 'default'}>
          {TRIGGER_LABELS[value] ?? value}
        </Tag>
      ),
    },
    {
      title: '结果',
      dataIndex: 'matched',
      width: 86,
      render: (value: boolean) =>
        value ? <Tag color="success">命中</Tag> : <Tag>未命中</Tag>,
    },
    {
      title: '命中规则',
      dataIndex: 'ruleName',
      width: 160,
      render: (value?: string | null) => value || '—',
    },
    {
      title: '分配结果',
      key: 'assigned',
      width: 220,
      render: (_value, log) => {
        const parts = [
          log.assignedTeamName ? `团队：${log.assignedTeamName}` : '',
          log.assignedToName ? `成员：${log.assignedToName}` : '',
        ].filter(Boolean);
        if (parts.length === 0) return <Text type="secondary">—</Text>;
        return (
          <Space direction="vertical" size={0}>
            {parts.map((item) => (
              <Text key={item} style={{ fontSize: 13 }}>
                {item}
              </Text>
            ))}
          </Space>
        );
      },
    },
    {
      title: '操作人',
      dataIndex: 'operatorName',
      width: 100,
      render: (value?: string | null) => value || '系统',
    },
    {
      title: '说明',
      dataIndex: 'message',
      ellipsis: { showTitle: false },
      render: (value?: string | null) => (
        <Tooltip title={value || ''}>
          <span>{value || '—'}</span>
        </Tooltip>
      ),
    },
  ];

  const renderValueInput = (row: ConditionRow, index: number) => {
    const field = fieldMap.get(row.field);
    if (!needsValue(row.operator)) {
      return <Text type="secondary">无需填写值</Text>;
    }
    if (field?.type === 'enum') {
      return (
        <Select
          style={{ width: '100%' }}
          placeholder="选择选项"
          value={row.value}
          onChange={(value) => updateCondition(index, { value })}
          options={field.enumOptions.map((option) => ({
            value: option.value,
            label: option.label,
          }))}
        />
      );
    }
    if (field?.type === 'multiEnum') {
      return (
        <Select
          mode="multiple"
          allowClear
          style={{ width: '100%' }}
          placeholder="选择一个或多个选项"
          value={Array.isArray(row.value) ? (row.value as string[]) : []}
          onChange={(value) => updateCondition(index, { value })}
          options={field.enumOptions.map((option) => ({
            value: option.value,
            label: option.label,
          }))}
        />
      );
    }
    if (field?.type === 'bool') {
      return (
        <Select
          style={{ width: '100%' }}
          placeholder="选择是/否"
          value={row.value}
          onChange={(value) => updateCondition(index, { value })}
          options={[
            { value: true, label: '是' },
            { value: false, label: '否' },
          ]}
        />
      );
    }
    if (field?.type === 'number') {
      return (
        <InputNumber
          style={{ width: '100%' }}
          placeholder="输入数值"
          value={row.value as number | undefined}
          onChange={(value) => updateCondition(index, { value })}
        />
      );
    }
    return (
      <Input
        placeholder="输入匹配值"
        value={row.value as string | undefined}
        onChange={(event) => updateCondition(index, { value: event.target.value })}
      />
    );
  };

  return (
    <div className="ticket-page">
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'flex-start',
          gap: 12,
          flexWrap: 'wrap',
          marginBottom: 16,
        }}
      >
        <Space align="start" size={12}>
          <Button
            icon={<ArrowLeftOutlined />}
            onClick={() => navigate('/tickets')}
          >
            返回工单
          </Button>
          <div>
            <Space size={8} align="center">
              <ApartmentOutlined style={{ color: '#0085d0', fontSize: 20 }} />
              <Typography.Title level={4} style={{ margin: 0 }}>
                工单路由
              </Typography.Title>
            </Space>
            <Paragraph type="secondary" style={{ margin: '4px 0 0' }}>
              按规则顺序匹配工单条件，自动分配到团队或成员；新建工单时自动执行，详情页和列表可手动重新路由。
            </Paragraph>
          </div>
        </Space>
        <Space wrap>
          <Button
            icon={<ReloadOutlined />}
            loading={loading}
            onClick={() => {
              void loadRules();
              if (activeTab === 'logs') void loadLogs();
            }}
          >
            刷新
          </Button>
          {canUpdate && (
            <Button
              type="primary"
              icon={<PlusOutlined />}
              onClick={() => openEditor()}
            >
              新建规则
            </Button>
          )}
        </Space>
      </div>

      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))',
          gap: 12,
          marginBottom: 16,
        }}
      >
        {[
          { label: '规则总数', value: stats.total, hint: '含停用与兜底规则' },
          { label: '启用中', value: stats.active, hint: '参与工单自动路由' },
          { label: '兜底规则', value: stats.fallback, hint: '其他规则未命中时执行' },
          { label: '累计命中', value: stats.hits, hint: '全部规则命中次数合计' },
        ].map((item) => (
          <Card key={item.label} size="small">
            <Text type="secondary" style={{ fontSize: 12 }}>
              {item.label}
            </Text>
            <div style={{ fontSize: 24, fontWeight: 600, lineHeight: '32px' }}>
              {item.value}
            </div>
            <Text type="secondary" style={{ fontSize: 12 }}>
              {item.hint}
            </Text>
          </Card>
        ))}
      </div>

      {error && (
        <Alert
          type="error"
          showIcon
          message="加载失败"
          description={error}
          style={{ marginBottom: 12 }}
          action={
            <Button size="small" onClick={() => void loadRules()}>
              重试
            </Button>
          }
        />
      )}

      <Card size="small" styles={{ body: { padding: 0 } }}>
        <div style={{ padding: '0 16px', borderBottom: '1px solid #f0f0f0' }}>
          <Segmented
            value={activeTab}
            onChange={(value) => setActiveTab(value as 'rules' | 'logs')}
            options={[
              { label: `路由规则（${rules.length}）`, value: 'rules' },
              { label: '路由日志', value: 'logs' },
            ]}
          />
        </div>

        {activeTab === 'rules' ? (
          <div style={{ padding: 16 }}>
            <Table<TicketRoutingRule>
              rowKey="id"
              size="small"
              loading={loading}
              dataSource={rules}
              columns={columns}
              pagination={false}
              scroll={{ x: 'max-content' }}
              locale={{
                emptyText: (
                  <Empty
                    image={Empty.PRESENTED_IMAGE_SIMPLE}
                    description="还没有路由规则，点击右上角「新建规则」开始配置自动派单"
                  />
                ),
              }}
            />
          </div>
        ) : (
          <div style={{ padding: 16 }}>
            <div
              style={{
                display: 'flex',
                flexWrap: 'wrap',
                gap: 10,
                alignItems: 'center',
                marginBottom: 12,
              }}
            >
              <Input.Search
                allowClear
                placeholder="搜索工单 / 规则 / 团队 / 成员 / 操作人"
                style={{ width: 280 }}
                onSearch={(value) => {
                  setLogsPage(1);
                  setLogsSearch(value);
                }}
              />
              <Select
                allowClear
                placeholder="命中规则"
                style={{ width: 190 }}
                value={logsRuleId}
                onChange={(value) => {
                  setLogsPage(1);
                  setLogsRuleId(value);
                }}
                options={rules.map((rule) => ({
                  value: rule.id,
                  label: rule.name,
                }))}
              />
              <Select
                allowClear
                placeholder="触发方式"
                style={{ width: 160 }}
                value={logsTrigger}
                onChange={(value) => {
                  setLogsPage(1);
                  setLogsTrigger(value);
                }}
                options={[
                  { value: 'create', label: '新建自动路由' },
                  { value: 'batch_create', label: '批量新建自动路由' },
                  { value: 'manual', label: '手动重路由' },
                ]}
              />
              <Select
                allowClear
                placeholder="路由结果"
                style={{ width: 130 }}
                value={logsMatched}
                onChange={(value) => {
                  setLogsPage(1);
                  setLogsMatched(value);
                }}
                options={[
                  { value: 'true', label: '命中' },
                  { value: 'false', label: '未命中' },
                ]}
              />
              <div style={{ flex: 1 }} />
              <Button
                icon={<ReloadOutlined />}
                loading={logsLoading}
                onClick={() => void loadLogs()}
              >
                刷新日志
              </Button>
            </div>
            <Table<TicketRoutingLogItem>
              rowKey="id"
              size="small"
              loading={logsLoading}
              dataSource={logs}
              columns={logColumns}
              scroll={{ x: 'max-content' }}
              pagination={{
                current: logsPage,
                pageSize: logsPageSize,
                total: logsTotal,
                showSizeChanger: true,
                showTotal: (total) => `共 ${total} 条`,
                onChange: (page, pageSize) => {
                  setLogsPage(page);
                  setLogsPageSize(pageSize);
                },
              }}
              locale={{
                emptyText: (
                  <Empty
                    image={Empty.PRESENTED_IMAGE_SIMPLE}
                    description="暂无路由日志"
                  />
                ),
              }}
            />
          </div>
        )}
      </Card>

      <Modal
        title={editing ? '编辑路由规则' : '新建路由规则'}
        open={modalOpen}
        width={820}
        forceRender
        onCancel={() => {
          if (!saving) {
            setModalOpen(false);
            setEditing(null);
          }
        }}
        onOk={() => form.submit()}
        okText={editing ? '保存修改' : '创建规则'}
        cancelText="取消"
        confirmLoading={saving}
        destroyOnClose={false}
      >
        <Form
          form={form}
          layout="vertical"
          onFinish={(values) => void handleSave(values as Record<string, unknown>)}
        >
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 12 }}>
            <Form.Item
              name="name"
              label="规则名称"
              rules={[{ required: true, message: '请输入规则名称' }]}
            >
              <Input placeholder="例如：紧急故障工单 → 技术组轮询" maxLength={100} showCount />
            </Form.Item>
            <Form.Item
              name="description"
              label="规则说明"
            >
              <Input placeholder="可选：说明这条规则的用途" maxLength={200} />
            </Form.Item>
          </div>

          <Form.Item name="isFallback" label="规则类型" valuePropName="checked">
            <Switch
              checkedChildren="兜底规则"
              unCheckedChildren="普通规则"
              onChange={(checked) => {
                if (checked) setConditionRows([]);
              }}
            />
          </Form.Item>
          {isFallback ? (
            <Alert
              type="info"
              showIcon
              style={{ marginBottom: 12 }}
              message="兜底规则不需要条件：当其他普通规则都未命中时，按此规则分配。"
            />
          ) : (
            <>
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  marginBottom: 8,
                }}
              >
                <Space size={8}>
                  <Text strong>匹配条件</Text>
                  <Form.Item name="logic" noStyle>
                    <Segmented
                      size="small"
                      options={[
                        { label: '满足全部条件', value: 'and' },
                        { label: '满足任一条件', value: 'or' },
                      ]}
                    />
                  </Form.Item>
                </Space>
                <Button size="small" icon={<PlusOutlined />} onClick={addCondition}>
                  添加条件
                </Button>
              </div>
              <div
                style={{
                  padding: 12,
                  border: '1px dashed #d9d9d9',
                  borderRadius: 8,
                  marginBottom: 12,
                  background: '#fafafa',
                }}
              >
                {conditionRows.length === 0 ? (
                  <Text type="secondary">
                    还没有条件：不添加条件时该规则会匹配所有工单（通常放在最后作为兜底）。
                  </Text>
                ) : (
                  <Space direction="vertical" size={8} style={{ width: '100%' }}>
                    {conditionRows.map((row, index) => {
                      const field = fieldMap.get(row.field);
                      const operatorOptions = operatorsForField(field?.type).map(
                        (operator) => ({
                          value: operator,
                          label: OPERATOR_LABELS[operator],
                        }),
                      );
                      return (
                        <div
                          key={index}
                          style={{
                            display: 'grid',
                            gridTemplateColumns: '150px 130px minmax(0, 1fr) 32px',
                            gap: 8,
                            alignItems: 'center',
                          }}
                        >
                          <Select
                            placeholder="选择字段"
                            value={row.field || undefined}
                            onChange={(value) => handleFieldChange(index, value)}
                            options={(options?.fields ?? []).map((item) => ({
                              value: item.name,
                              label: item.label,
                            }))}
                          />
                          <Select
                            value={row.operator}
                            onChange={(value) =>
                              updateCondition(index, {
                                operator: value,
                                value: needsValue(value) ? row.value : undefined,
                              })
                            }
                            options={operatorOptions}
                          />
                          {renderValueInput(row, index)}
                          <Tooltip title="删除条件">
                            <Button
                              type="text"
                              danger
                              icon={<DeleteOutlined />}
                              onClick={() =>
                                setConditionRows((rows) =>
                                  rows.filter((_item, rowIndex) => rowIndex !== index),
                                )
                              }
                            />
                          </Tooltip>
                        </div>
                      );
                    })}
                  </Space>
                )}
              </div>
            </>
          )}

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 12 }}>
            <Form.Item
              name="assignmentMode"
              label="分配方式"
              rules={[{ required: true, message: '请选择分配方式' }]}
            >
              <Select
                options={[
                  { value: 'team_only', label: '分配到团队（不指定成员）' },
                  { value: 'fixed_user', label: '指定成员' },
                  { value: 'round_robin', label: '团队内轮询' },
                  { value: 'least_load', label: '团队内当前待办最少' },
                ]}
              />
            </Form.Item>
            <Form.Item
              name="teamId"
              label={`路由团队${assignmentMode !== 'fixed_user' ? '（必选）' : '（可选）'}`}
              rules={
                assignmentMode && assignmentMode !== 'fixed_user'
                  ? [{ required: true, message: '请选择路由团队' }]
                  : []
              }
            >
              <Select
                allowClear
                showSearch
                optionFilterProp="label"
                placeholder="选择负责团队"
                onChange={() => {
                  const currentUserId = form.getFieldValue('userId');
                  if (!currentUserId) return;
                  const team = options?.teams.find(
                    (item) => item.id === form.getFieldValue('teamId'),
                  );
                  if (
                    team &&
                    !team.members.some((member) => member.id === currentUserId)
                  ) {
                    form.setFieldValue('userId', undefined);
                  }
                }}
                options={(options?.teams ?? []).map((team) => ({
                  value: team.id,
                  label: `${team.name}（${team.members.length} 人）`,
                }))}
              />
            </Form.Item>
          </div>

          {assignmentMode === 'fixed_user' && (
            <Form.Item
              name="userId"
              label="指派成员（必选）"
              rules={[{ required: true, message: '请选择指派成员' }]}
            >
              <Select
                showSearch
                optionFilterProp="label"
                placeholder="选择成员"
                options={loadOptionsForUser()}
              />
            </Form.Item>
          )}

          <div style={{ display: 'flex', gap: 24, alignItems: 'center' }}>
            <Form.Item name="isActive" label="启用状态" valuePropName="checked" style={{ marginBottom: 0 }}>
              <Switch checkedChildren="启用" unCheckedChildren="停用" />
            </Form.Item>
            <Text type="secondary" style={{ fontSize: 12, paddingTop: 20 }}>
              规则按排序从上到下依次匹配，命中第一条可执行规则后停止；修改后立即生效。
            </Text>
          </div>
        </Form>
      </Modal>
    </div>
  );
}
