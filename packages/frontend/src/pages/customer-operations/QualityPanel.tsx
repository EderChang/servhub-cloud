import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  App,
  Button,
  Card,
  Col,
  DatePicker,
  Drawer,
  Empty,
  Form,
  Input,
  InputNumber,
  Modal,
  Progress,
  Row,
  Select,
  Space,
  Switch,
  Table,
  Tabs,
  Tag,
  Tooltip,
  Typography,
} from 'antd';
import {
  DeleteOutlined,
  DownloadOutlined,
  EditOutlined,
  PlusOutlined,
  ReloadOutlined,
  SearchOutlined,
} from '@ant-design/icons';
import dayjs from 'dayjs';
import ReactECharts from 'echarts-for-react';
import {
  customerOperationsApi,
  usersApi,
  type QualityAnalysis,
  type QualityCriterion,
  type QualityInspection,
  type QualityInspectionTemplate,
  type ServiceProject,
  type UserWithRelations,
} from '../../api';
import { useAuthStore } from '../../stores/auth';
import { useChartTheme } from '../../utils/chartTheme';
import BoardEmbed from './BoardEmbed';
import OpsPageHeader from './OpsPageHeader';

function userLabel(user: UserWithRelations) {
  return [user.lastName, user.firstName].filter(Boolean).join('') || user.username;
}

const CRITERION_KEY_PATTERN = /^[a-zA-Z][a-zA-Z0-9_]*$/;

const INSPECTION_STATUS_META: Record<string, { label: string; color: string }> = {
  draft: { label: '草稿', color: 'default' },
  completed: { label: '已完成', color: 'success' },
  appealed: { label: '申诉中', color: 'warning' },
};

/** 补充缺失/非法/重复的评分项标识，返回可安全提交的列表（自动以 criterion_N 兜底） */
function ensureCriterionKeys(criteria: Array<{ key?: string; name?: string; maxScore?: number }> = []) {
  const used = new Set<string>();
  return criteria.map((item) => {
    let key = String(item?.key || '').trim();
    if (!CRITERION_KEY_PATTERN.test(key) || used.has(key)) {
      let index = 1;
      while (used.has(`criterion_${index}`)) index += 1;
      key = `criterion_${index}`;
    }
    used.add(key);
    return { ...item, key };
  });
}

function signedNumber(value: number, digits = 0) {
  const num = Number(value) || 0;
  return `${num > 0 ? '+' : ''}${num.toFixed(digits)}`;
}

function scoreColor(rate: number) {
  if (rate >= 85) return 'var(--ops-green)';
  if (rate >= 60) return 'var(--ops-orange)';
  return 'var(--ops-danger)';
}

export default function QualityPanel() {
  const { message, modal } = App.useApp();
  const { hasPermission, hasRole } = useAuthStore();
  const chartTheme = useChartTheme();
  const canCreate = hasRole('admin') || hasPermission('QualityInspection', 'create');
  const canUpdate = hasRole('admin') || hasPermission('QualityInspection', 'update');
  const canDelete = hasRole('admin') || hasPermission('QualityInspection', 'delete');
  const canReadProjects = hasRole('admin') || hasPermission('ProjectContract', 'read');

  const [loading, setLoading] = useState(false);
  const [period, setPeriod] = useState(dayjs());
  const [activeTab, setActiveTab] = useState<'records' | 'templates' | 'analysis'>('records');
  const [templates, setTemplates] = useState<QualityInspectionTemplate[]>([]);
  const [inspections, setInspections] = useState<QualityInspection[]>([]);
  const [users, setUsers] = useState<UserWithRelations[]>([]);
  const [projects, setProjects] = useState<ServiceProject[]>([]);
  const [analysis, setAnalysis] = useState<QualityAnalysis | null>(null);
  const [exporting, setExporting] = useState(false);

  const [templateOpen, setTemplateOpen] = useState(false);
  const [inspectionOpen, setInspectionOpen] = useState(false);
  const [editingTemplate, setEditingTemplate] = useState<QualityInspectionTemplate | null>(null);
  const [editingInspection, setEditingInspection] = useState<QualityInspection | null>(null);
  const [detailRecord, setDetailRecord] = useState<QualityInspection | null>(null);
  const [showKeyInputs, setShowKeyInputs] = useState(false);

  const [filterAgent, setFilterAgent] = useState<string | undefined>(undefined);
  const [filterTemplate, setFilterTemplate] = useState<string | undefined>(undefined);
  const [keyword, setKeyword] = useState('');

  const [templateForm] = Form.useForm();
  const [inspectionForm] = Form.useForm();
  const selectedTemplateId = Form.useWatch('templateId', inspectionForm);
  const selectedTemplate = useMemo(
    () => templates.find((item) => item.id === selectedTemplateId),
    [selectedTemplateId, templates],
  );
  const watchedCriteria = Form.useWatch('criteria', templateForm) as Array<{ maxScore?: number }> | undefined;
  const watchedPassingScore = Form.useWatch('passingScore', templateForm) as number | undefined;
  const templateTotalMax = (watchedCriteria || []).reduce(
    (sum, item) => sum + Number(item?.maxScore || 0),
    0,
  );

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [templateRows, inspectionRows, userRows, analysisRow, projectRows] = await Promise.all([
        customerOperationsApi.getQualityTemplates(),
        customerOperationsApi.getQualityInspections({ period: period.format('YYYY-MM') }),
        usersApi.list({ page: 1, pageSize: 200 }),
        customerOperationsApi.getQualityAnalysis({ period: period.format('YYYY-MM') }),
        canReadProjects
          ? customerOperationsApi.getProjects().catch(() => [] as ServiceProject[])
          : Promise.resolve([] as ServiceProject[]),
      ]);
      setTemplates(templateRows);
      setInspections(inspectionRows);
      setUsers(userRows.items);
      setAnalysis(analysisRow);
      setProjects(projectRows);
    } finally {
      setLoading(false);
    }
  }, [period, canReadProjects]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    setFilterAgent(undefined);
    setFilterTemplate(undefined);
    setKeyword('');
  }, [period]);

  const openTemplate = (record?: QualityInspectionTemplate) => {
    setEditingTemplate(record ?? null);
    setShowKeyInputs(false);
    templateForm.resetFields();
    templateForm.setFieldsValue(
      record
        ? {
            name: record.name,
            description: record.description,
            passingScore: record.passingScore,
            criteria: record.criteria,
            isActive: record.isActive,
          }
        : {
            passingScore: 80,
            isActive: true,
            criteria: [
              { key: 'service_attitude', name: '服务态度', maxScore: 25 },
              { key: 'response_accuracy', name: '答复准确性', maxScore: 25 },
            ],
          },
    );
    setTemplateOpen(true);
  };

  const saveTemplate = async () => {
    // 非高级模式下标识不可见，提交前自动补齐并去重，避免用户感知不到校验错误
    if (!showKeyInputs) {
      const rawCriteria = templateForm.getFieldValue('criteria') || [];
      templateForm.setFieldsValue({ criteria: ensureCriterionKeys(rawCriteria) });
    }
    const values = await templateForm.validateFields();
    values.criteria = ensureCriterionKeys(values.criteria);
    if (!values.criteria?.length) {
      message.error('请至少添加一个评分项');
      return;
    }
    const totalMax = values.criteria.reduce(
      (sum: number, item: { maxScore?: number }) => sum + Number(item?.maxScore || 0),
      0,
    );
    if (totalMax <= 0) {
      message.error('评分项总分必须大于 0');
      return;
    }
    if (editingTemplate) {
      await customerOperationsApi.updateQualityTemplate(editingTemplate.id, values);
      message.success('质检模板已更新');
    } else {
      await customerOperationsApi.createQualityTemplate(values);
      message.success('质检模板已创建');
    }
    setTemplateOpen(false);
    templateForm.resetFields();
    await load();
  };

  const openInspection = (record?: QualityInspection) => {
    setEditingInspection(record ?? null);
    inspectionForm.resetFields();
    if (record) {
      inspectionForm.setFieldsValue({
        templateId: record.templateId,
        agentId: record.agentId,
        period: dayjs(`${record.period}-01`),
        inspectedAt: dayjs(record.inspectedAt),
        ticketId: record.ticketId || '',
        projectId: record.projectId || undefined,
        scores: record.scores || {},
        findings: record.findings || '',
        improvementAction: record.improvementAction || '',
      });
    } else {
      const activeTemplate = templates.find((item) => item.isActive);
      inspectionForm.setFieldsValue({
        templateId: activeTemplate?.id,
        period,
        inspectedAt: dayjs(),
        scores: {},
      });
    }
    setInspectionOpen(true);
  };

  const saveInspection = async () => {
    const values = await inspectionForm.validateFields();
    const payload = {
      templateId: values.templateId as string,
      agentId: values.agentId as string,
      ticketId: (values.ticketId as string) || '',
      projectId: (values.projectId as string) || '',
      period: (values.period as dayjs.Dayjs).format('YYYY-MM'),
      inspectedAt: (values.inspectedAt as dayjs.Dayjs).toISOString(),
      scores: (values.scores || {}) as Record<string, number>,
      findings: (values.findings as string) || '',
      improvementAction: (values.improvementAction as string) || '',
    };
    if (editingInspection) {
      await customerOperationsApi.updateQualityInspection(editingInspection.id, payload);
      message.success('质检记录已更新');
      if (detailRecord?.id === editingInspection.id) setDetailRecord(null);
    } else {
      await customerOperationsApi.createQualityInspection(payload);
      message.success('质检记录已保存');
    }
    setInspectionOpen(false);
    inspectionForm.resetFields();
    setEditingInspection(null);
    await load();
  };

  const exportInspections = async () => {
    setExporting(true);
    try {
      const blob = await customerOperationsApi.exportQualityInspections(period.format('YYYY-MM'));
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `项目质检考核-${period.format('YYYY-MM')}.xlsx`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
      message.success('质检考核导出成功');
    } catch {
      message.error('导出失败，请稍后重试');
    } finally {
      setExporting(false);
    }
  };

  const removeTemplate = (record: QualityInspectionTemplate) => {
    modal.confirm({
      title: record.inspectionCount ? '停用质检模板' : '删除质检模板',
      content: record.inspectionCount
        ? '该模板已有质检记录，将保留历史数据并停用模板。'
        : '确认删除该质检模板？',
      onOk: async () => {
        await customerOperationsApi.deleteQualityTemplate(record.id);
        message.success(record.inspectionCount ? '模板已停用' : '模板已删除');
        await load();
      },
    });
  };

  const removeInspection = (record: QualityInspection) => {
    modal.confirm({
      title: '删除质检记录',
      content: `确认删除 ${record.agentName} 的本次质检记录？删除后不可恢复。`,
      onOk: async () => {
        await customerOperationsApi.deleteQualityInspection(record.id);
        message.success('质检记录已删除');
        if (detailRecord?.id === record.id) setDetailRecord(null);
        await load();
      },
    });
  };

  const agentOptions = useMemo(() => {
    const map = new Map<string, string>();
    inspections.forEach((item) => map.set(item.agentId, item.agentName));
    return Array.from(map, ([value, label]) => ({ value, label }));
  }, [inspections]);

  const templateFilterOptions = useMemo(() => {
    const map = new Map<string, string>();
    inspections.forEach((item) => {
      map.set(item.templateId, item.template?.name || item.templateId);
    });
    return Array.from(map, ([value, label]) => ({ value, label }));
  }, [inspections]);

  const filteredInspections = useMemo(() => {
    const kw = keyword.trim().toLowerCase();
    return inspections.filter((item) => {
      if (filterAgent && item.agentId !== filterAgent) return false;
      if (filterTemplate && item.templateId !== filterTemplate) return false;
      if (!kw) return true;
      const haystack = `${item.agentName} ${item.template?.name || ''} ${item.projectName || ''} ${item.projectCode || ''}`.toLowerCase();
      return haystack.includes(kw);
    });
  }, [filterAgent, filterTemplate, inspections, keyword]);

  const filteredPassCount = filteredInspections.filter((item) => item.passed).length;
  const activeTemplateCount = templates.filter((item) => item.isActive).length;

  const overviewStats = analysis
    ? [
        {
          label: '启用模板',
          value: `${activeTemplateCount}`,
          unit: `/ ${templates.length} 个`,
          meta: activeTemplateCount === templates.length ? '全部模板启用中' : `${templates.length - activeTemplateCount} 个已停用`,
          tone: '',
        },
        {
          label: '本月质检',
          value: `${analysis.summary.total}`,
          unit: '次',
          meta: `较上月 ${signedNumber(analysis.delta.total)} 次`,
          tone: '',
        },
        {
          label: '通过率',
          value: `${analysis.summary.passRate}`,
          unit: '%',
          meta: `环比 ${signedNumber(analysis.delta.passRate, 1)} pp`,
          tone: analysis.summary.passRate >= 90 ? 'is-success' : analysis.summary.passRate < 80 ? 'is-danger' : 'is-warning',
        },
        {
          label: '平均分',
          value: Number(analysis.summary.avgScore || 0).toFixed(1),
          unit: '分',
          meta: `环比 ${signedNumber(analysis.delta.avgScore, 1)} 分`,
          tone: '',
        },
        {
          label: '未通过',
          value: `${analysis.summary.failed}`,
          unit: '次',
          meta: `通过 ${analysis.summary.passed} 次`,
          tone: analysis.summary.failed > 0 ? 'is-danger' : 'is-success',
        },
        {
          label: '覆盖成员',
          value: `${analysis.byAgent.length}`,
          unit: '人',
          meta: `使用 ${analysis.byTemplate.length} 个模板`,
          tone: '',
        },
      ]
    : [];

  const detailCriteria = detailRecord?.template?.criteria ?? [];
  const detailTotalMax = detailCriteria.reduce(
    (sum, item) => sum + Number(item.maxScore || 0),
    0,
  );
  const detailActual = detailCriteria.reduce(
    (sum, item) => sum + Number(detailRecord?.scores?.[item.key] || 0),
    0,
  );

  const inspectionColumns = [
    {
      title: '成员',
      dataIndex: 'agentName',
      width: 110,
      fixed: 'left' as const,
      render: (value: string) => <Typography.Text strong>{value}</Typography.Text>,
    },
    {
      title: '质检模板',
      dataIndex: ['template', 'name'],
      width: 170,
      ellipsis: true,
      render: (value: string, record: QualityInspection) => (
        <Tooltip title={value || record.templateId}>
          <span>{record.template?.name || '-'}</span>
        </Tooltip>
      ),
    },
    {
      title: '关联项目',
      dataIndex: 'projectName',
      ellipsis: true,
      render: (value: string, record: QualityInspection) => {
        const label = value || projects.find((item) => item.id === record.projectId)?.name;
        if (!label) return <span style={{ color: 'var(--ops-muted)' }}>未关联项目</span>;
        const code = record.projectCode || projects.find((item) => item.id === record.projectId)?.code;
        return (
          <Tooltip title={`${code ? `${code} ` : ''}${label}`}>
            <span>{`${code ? `${code} ` : ''}${label}`}</span>
          </Tooltip>
        );
      },
    },
    {
      title: '总分',
      dataIndex: 'totalScore',
      width: 150,
      render: (value: number, record: QualityInspection) => (
        <Space size={8}>
          <Typography.Text strong style={{ fontVariantNumeric: 'tabular-nums' }}>
            {Number(value || 0).toFixed(0)}
          </Typography.Text>
          <Tag color={record.passed ? 'success' : 'error'} style={{ marginInlineEnd: 0 }}>
            {record.passed ? '通过' : '未通过'}
          </Tag>
          {record.status !== 'completed' && (
            <Tag color={INSPECTION_STATUS_META[record.status]?.color} style={{ marginInlineEnd: 0 }}>
              {INSPECTION_STATUS_META[record.status]?.label || record.status}
            </Tag>
          )}
        </Space>
      ),
    },
    {
      title: '关联工单',
      dataIndex: 'ticketId',
      width: 110,
      render: (value: string) => value || <span style={{ color: 'var(--ops-muted)' }}>-</span>,
    },
    {
      title: '质检人',
      dataIndex: 'inspectorName',
      width: 100,
      render: (value: string) => value || '-',
    },
    {
      title: '质检时间',
      dataIndex: 'inspectedAt',
      width: 145,
      render: (value: string) => dayjs(value).format('YYYY-MM-DD HH:mm'),
    },
    {
      title: '操作',
      width: 190,
      fixed: 'right' as const,
      render: (_: unknown, record: QualityInspection) => (
        <Space size={2}>
          <Button
            type="link"
            size="small"
            icon={<SearchOutlined />}
            style={{ paddingInline: 4 }}
            onClick={() => setDetailRecord(record)}
          >
            详情
          </Button>
          {canUpdate && (
            <Button
              type="link"
              size="small"
              icon={<EditOutlined />}
              style={{ paddingInline: 4 }}
              onClick={() => openInspection(record)}
            >
              编辑
            </Button>
          )}
          {canDelete && (
            <Button
              type="link"
              size="small"
              danger
              icon={<DeleteOutlined />}
              style={{ paddingInline: 4 }}
              onClick={() => removeInspection(record)}
            >
              删除
            </Button>
          )}
        </Space>
      ),
    },
  ];

  return (
    <div className="ops-page ops-vi">
      <OpsPageHeader
        title="项目质检考核"
        description="维护评分模板，按月记录成员质检结果，查看逐项评分明细与考核趋势"
      >
        <DatePicker picker="month" value={period} onChange={(value) => value && setPeriod(value)} allowClear={false} />
        <Button icon={<ReloadOutlined />} onClick={() => void load()} loading={loading}>刷新</Button>
        <Button icon={<DownloadOutlined />} loading={exporting} onClick={() => void exportInspections()}>导出考核报表</Button>
        {canCreate && <Button type="primary" icon={<PlusOutlined />} onClick={() => openInspection()}>新增质检</Button>}
        {canCreate && <Button icon={<PlusOutlined />} onClick={() => openTemplate()}>新增模板</Button>}
      </OpsPageHeader>

      {analysis && (
        <div className="ops-quality-overview">
          {overviewStats.map((item) => (
            <div className="ops-quality-stat" key={item.label}>
              <div className="ops-quality-stat__label">{item.label}</div>
              <div className={`ops-quality-stat__value ${item.tone}`}>
                {item.value}
                <small>{item.unit}</small>
              </div>
              <div className="ops-quality-stat__meta">{item.meta}</div>
            </div>
          ))}
        </div>
      )}

      <Tabs
        activeKey={activeTab}
        onChange={(key) => setActiveTab(key as 'records' | 'templates' | 'analysis')}
        items={[
          {
            key: 'records',
            label: `质检记录（${inspections.length}）`,
            children: (
              <Card
                title={`${period.format('YYYY-MM')} 质检记录`}
                extra={<Typography.Text type="secondary">点击“详情”查看逐项评分、问题发现与改进要求</Typography.Text>}
              >
                <div className="ops-quality-filterbar">
                  <Space wrap size={8}>
                    <Select
                      allowClear
                      placeholder="全部成员"
                      style={{ width: 140 }}
                      value={filterAgent}
                      onChange={setFilterAgent}
                      options={agentOptions}
                    />
                    <Select
                      allowClear
                      placeholder="全部模板"
                      style={{ width: 190 }}
                      value={filterTemplate}
                      onChange={setFilterTemplate}
                      options={templateFilterOptions}
                    />
                    <Input
                      allowClear
                      prefix={<SearchOutlined style={{ color: '#bfbfbf' }} />}
                      placeholder="搜索成员 / 项目"
                      style={{ width: 200 }}
                      value={keyword}
                      onChange={(event) => setKeyword(event.target.value)}
                    />
                  </Space>
                  <Typography.Text type="secondary">
                    共 {filteredInspections.length} 条 · 通过 {filteredPassCount} · 未通过 {filteredInspections.length - filteredPassCount}
                  </Typography.Text>
                </div>
                <Table<QualityInspection>
                  rowKey="id"
                  size="middle"
                  loading={loading}
                  scroll={{ x: 1120 }}
                  dataSource={filteredInspections}
                  pagination={{ pageSize: 10, hideOnSinglePage: true, showTotal: (total) => `共 ${total} 条` }}
                  columns={inspectionColumns}
                />
              </Card>
            ),
          },
          {
            key: 'templates',
            label: `质检模板（${templates.length}）`,
            children: (
              <Card
                title="质检模板"
                extra={<Typography.Text type="secondary">评分项满分按模板合计后折算为百分制；已有质检记录的模板建议停用而非删除</Typography.Text>}
              >
                <Table<QualityInspectionTemplate>
                  rowKey="id"
                  size="middle"
                  loading={loading}
                  dataSource={templates}
                  pagination={false}
                  scroll={{ x: 980 }}
                  columns={[
                    {
                      title: '模板名称',
                      dataIndex: 'name',
                      width: 250,
                      render: (value: string, record) => (
                        <Space direction="vertical" size={2}>
                          <Space size={6}>
                            <Typography.Text strong>{value}</Typography.Text>
                            {record.isActive ? <Tag color="success">启用</Tag> : <Tag>停用</Tag>}
                          </Space>
                          <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                            {record.description || '暂无说明'}
                          </Typography.Text>
                        </Space>
                      ),
                    },
                    {
                      title: '评分项',
                      width: 360,
                      render: (_: unknown, record) => {
                        const criteria = record.criteria || [];
                        const totalMax = criteria.reduce((sum, item) => sum + Number(item.maxScore || 0), 0);
                        return (
                          <Space direction="vertical" size={4}>
                            <Space wrap size={[4, 4]}>
                              {criteria.slice(0, 4).map((item) => (
                                <Tag key={item.key} style={{ marginInlineEnd: 0 }}>
                                  {item.name} · {item.maxScore}分
                                </Tag>
                              ))}
                              {criteria.length > 4 && (
                                <Tooltip title={criteria.slice(4).map((item) => `${item.name}（${item.maxScore}分）`).join('、')}>
                                  <Tag style={{ marginInlineEnd: 0 }}>+{criteria.length - 4}</Tag>
                                </Tooltip>
                              )}
                            </Space>
                            <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                              共 {criteria.length} 项 · 原始总分 {totalMax} 分
                            </Typography.Text>
                          </Space>
                        );
                      },
                    },
                    {
                      title: '及格分',
                      dataIndex: 'passingScore',
                      width: 90,
                      render: (value: number) => `${value} 分`,
                    },
                    {
                      title: '已使用',
                      dataIndex: 'inspectionCount',
                      width: 90,
                      render: (value: number) => `${value ?? 0} 次`,
                    },
                    {
                      title: '操作',
                      width: 160,
                      fixed: 'right' as const,
                      render: (_: unknown, record) => (
                        <Space size={2}>
                          {canUpdate && (
                            <Button
                              type="link"
                              size="small"
                              icon={<EditOutlined />}
                              style={{ paddingInline: 4 }}
                              onClick={() => openTemplate(record)}
                            >
                              编辑
                            </Button>
                          )}
                          {canDelete && (
                            <Button
                              type="link"
                              size="small"
                              danger
                              icon={<DeleteOutlined />}
                              style={{ paddingInline: 4 }}
                              onClick={() => removeTemplate(record)}
                            >
                              {record.inspectionCount ? '停用' : '删除'}
                            </Button>
                          )}
                        </Space>
                      ),
                    },
                  ]}
                />
              </Card>
            ),
          },
          {
            key: 'analysis',
            label: '考核分析',
            children: analysis ? (
              analysis.summary.total === 0 ? (
                <Card>
                  <Empty description={`${period.format('YYYY-MM')} 暂无质检记录，完成质检后将自动生成考核分析`} />
                </Card>
              ) : (
                <>
                  <Card size="small" style={{ marginBottom: 16 }}>
                    <Row gutter={[16, 12]} align="middle">
                      <Col xs={12} sm={8} lg={4}><Typography.Text type="secondary">质检总数</Typography.Text><div className="ops-quality-inline-value">{analysis.summary.total} 次</div></Col>
                      <Col xs={12} sm={8} lg={4}><Typography.Text type="secondary">通过率</Typography.Text><div className={`ops-quality-inline-value ${analysis.summary.passRate >= 90 ? 'is-success' : 'is-danger'}`}>{analysis.summary.passRate}%</div></Col>
                      <Col xs={12} sm={8} lg={4}><Typography.Text type="secondary">平均分</Typography.Text><div className="ops-quality-inline-value">{Number(analysis.summary.avgScore || 0).toFixed(1)}</div></Col>
                      <Col xs={12} sm={8} lg={4}><Typography.Text type="secondary">通过率环比</Typography.Text><div className={`ops-quality-inline-value ${analysis.delta.passRate >= 0 ? 'is-success' : 'is-danger'}`}>{analysis.delta.passRate >= 0 ? '↑' : '↓'} {Math.abs(analysis.delta.passRate).toFixed(1)} pp</div></Col>
                      <Col xs={12} sm={8} lg={4}><Typography.Text type="secondary">平均分环比</Typography.Text><div className={`ops-quality-inline-value ${analysis.delta.avgScore >= 0 ? 'is-success' : 'is-danger'}`}>{analysis.delta.avgScore >= 0 ? '↑' : '↓'} {Math.abs(analysis.delta.avgScore).toFixed(1)}</div></Col>
                      <Col xs={12} sm={8} lg={4}><Typography.Text type="secondary">未通过</Typography.Text><div className={`ops-quality-inline-value ${analysis.summary.failed > 0 ? 'is-danger' : 'is-success'}`}>{analysis.summary.failed} 次</div></Col>
                    </Row>
                  </Card>
                  <Row gutter={[16, 16]}>
                    <Col xs={24} xl={12}>
                      <Card size="small" title="质检数量与通过率趋势">
                        <ReactECharts
                          style={{ height: 280 }}
                          theme={chartTheme}
                          option={{
                            tooltip: { trigger: 'axis' },
                            legend: { data: ['质检数', '通过率'], top: 0 },
                            grid: { left: 48, right: 48, top: 36, bottom: 28 },
                            xAxis: { type: 'category', data: analysis.trend.map((item) => item.date.slice(5)) },
                            yAxis: [
                              { type: 'value', name: '质检数', minInterval: 1 },
                              { type: 'value', name: '通过率(%)', min: 0, max: 100 },
                            ],
                            series: [
                              { name: '质检数', type: 'bar', data: analysis.trend.map((item) => item.count), itemStyle: { color: '#3f86a8', borderRadius: [3, 3, 0, 0] } },
                              { name: '通过率', type: 'line', yAxisIndex: 1, smooth: true, data: analysis.trend.map((item) => item.passRate), itemStyle: { color: '#5f8a54' }, lineStyle: { color: '#5f8a54' } },
                            ],
                          }}
                        />
                      </Card>
                    </Col>
                    <Col xs={24} xl={12}>
                      <Card size="small" title="成员平均分排名（Top 12）">
                        <ReactECharts
                          style={{ height: 280 }}
                          theme={chartTheme}
                          option={{
                            tooltip: { trigger: 'axis', axisPointer: { type: 'shadow' } },
                            grid: { left: 96, right: 40, top: 16, bottom: 24 },
                            xAxis: { type: 'value', max: 100 },
                            yAxis: { type: 'category', inverse: true, data: analysis.byAgent.slice(0, 12).map((item) => item.agentName) },
                            series: [{
                              name: '平均分', type: 'bar', data: analysis.byAgent.slice(0, 12).map((item) => item.avgScore),
                              itemStyle: { color: '#6b9db5', borderRadius: [0, 3, 3, 0] },
                              label: { show: true, position: 'right', formatter: '{c}' },
                            }],
                          }}
                        />
                      </Card>
                    </Col>
                    <Col xs={24} xl={12}>
                      <Card size="small" title="评分维度得分率（越低越需改进）">
                        <ReactECharts
                          style={{ height: 300 }}
                          theme={chartTheme}
                          option={{
                            tooltip: { trigger: 'axis', axisPointer: { type: 'shadow' } },
                            grid: { left: 8, right: 48, top: 16, bottom: 8, containLabel: true },
                            xAxis: { type: 'value', max: 100, axisLabel: { formatter: '{value}%' } },
                            yAxis: { type: 'category', inverse: true, data: analysis.byCriterion.map((item) => item.name) },
                            series: [{
                              name: '得分率', type: 'bar', data: analysis.byCriterion.map((item) => item.avgRate),
                              itemStyle: { color: '#93b7c8', borderRadius: [0, 3, 3, 0] },
                              label: { show: true, position: 'right', formatter: '{c}%' },
                            }],
                          }}
                        />
                      </Card>
                    </Col>
                    <Col xs={24} xl={12}>
                      <Card size="small" title="质检模板使用分布">
                        <ReactECharts
                          style={{ height: 300 }}
                          theme={chartTheme}
                          option={{
                            tooltip: { trigger: 'item', formatter: '{b}<br/>使用 {c} 次（{d}%）' },
                            legend: { bottom: 0, type: 'scroll' },
                            color: ['#3f86a8', '#6b9db5', '#93b7c8', '#b6cdd8', '#d2dfe6'],
                            series: [{
                              type: 'pie', radius: ['40%', '70%'], center: ['50%', '48%'],
                              data: analysis.byTemplate.map((item) => ({ name: item.templateName, value: item.count })),
                              label: { formatter: '{b}\n{c} 次' },
                            }],
                          }}
                        />
                      </Card>
                    </Col>
                  </Row>
                </>
              )
            ) : (
              <Card><Empty description="暂无考核分析数据" /></Card>
            ),
          },
        ]}
      />

      <Drawer
        rootClassName="ops-vi"
        width={600}
        open={!!detailRecord}
        onClose={() => setDetailRecord(null)}
        title={detailRecord ? `质检详情 · ${detailRecord.agentName}` : '质检详情'}
        extra={
          detailRecord ? (
            <Space>
              {canUpdate && (
                <Button
                  icon={<EditOutlined />}
                  onClick={() => {
                    const target = detailRecord;
                    setDetailRecord(null);
                    openInspection(target);
                  }}
                >
                  编辑
                </Button>
              )}
              {canDelete && (
                <Button danger icon={<DeleteOutlined />} onClick={() => removeInspection(detailRecord)}>
                  删除
                </Button>
              )}
            </Space>
          ) : null
        }
      >
        {detailRecord && (
          <>
            <div className="ops-quality-detail-hero">
              <Progress
                type="dashboard"
                size={96}
                percent={Math.max(0, Math.min(100, Number(detailRecord.totalScore) || 0))}
                format={(percent) => `${Math.round(Number(percent) || 0)}`}
                strokeColor={detailRecord.passed ? 'var(--ops-green)' : 'var(--ops-danger)'}
              />
              <div style={{ minWidth: 0, flex: 1 }}>
                <Space wrap size={6}>
                  <Typography.Title level={4} style={{ margin: 0 }}>{detailRecord.agentName}</Typography.Title>
                  <Tag color={detailRecord.passed ? 'success' : 'error'}>
                    {detailRecord.passed ? '通过' : '未通过'}
                  </Tag>
                  <Tag color={INSPECTION_STATUS_META[detailRecord.status]?.color}>
                    {INSPECTION_STATUS_META[detailRecord.status]?.label || detailRecord.status}
                  </Tag>
                </Space>
                <div className="ops-quality-detail-sub">
                  {detailRecord.template?.name || '未知模板'} · 及格线 {detailRecord.template?.passingScore ?? '-'} 分（百分制）
                </div>
                <div className="ops-quality-detail-sub">
                  考核月份 {detailRecord.period} · 质检时间 {dayjs(detailRecord.inspectedAt).format('YYYY-MM-DD HH:mm')}
                </div>
              </div>
            </div>

            <div className="ops-quality-detail-meta">
              <div>
                <span>关联项目</span>
                <b>
                  {detailRecord.projectName || detailRecord.projectCode
                    ? `${detailRecord.projectCode ? `${detailRecord.projectCode} ` : ''}${detailRecord.projectName || ''}`
                    : '未关联项目'}
                </b>
              </div>
              <div>
                <span>关联工单</span>
                <b>{detailRecord.ticketId || '未关联工单'}</b>
              </div>
              <div>
                <span>质检人</span>
                <b>{detailRecord.inspectorName || '-'}</b>
              </div>
              <div>
                <span>原始得分</span>
                <b>
                  {detailActual.toFixed(1)} / {detailTotalMax} 分
                </b>
              </div>
            </div>

            <Typography.Title level={5} style={{ marginTop: 0 }}>逐项评分</Typography.Title>
            {detailCriteria.length === 0 ? (
              <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="该模板没有评分项配置" />
            ) : (
              <div className="ops-quality-criterion-list">
                {detailCriteria.map((criterion: QualityCriterion) => {
                  const score = Number(detailRecord.scores?.[criterion.key] ?? 0);
                  const maxScore = Number(criterion.maxScore || 0);
                  const rate = maxScore > 0 ? Math.max(0, Math.min(100, (score / maxScore) * 100)) : 0;
                  return (
                    <div className="ops-quality-criterion" key={criterion.key}>
                      <div className="ops-quality-criterion-head">
                        <Typography.Text>{criterion.name}</Typography.Text>
                        <Typography.Text type="secondary">
                          <b style={{ color: 'var(--ops-ink)' }}>{score}</b> / {maxScore} 分（{rate.toFixed(0)}%）
                        </Typography.Text>
                      </div>
                      <Progress
                        percent={rate}
                        size="small"
                        showInfo={false}
                        strokeColor={scoreColor(rate)}
                      />
                    </div>
                  );
                })}
              </div>
            )}

            <Typography.Title level={5} style={{ marginTop: 20 }}>问题发现</Typography.Title>
            <div className="ops-quality-note">
              {detailRecord.findings || '未填写问题发现'}
            </div>

            <Typography.Title level={5} style={{ marginTop: 20 }}>改进要求</Typography.Title>
            <div className="ops-quality-note">
              {detailRecord.improvementAction || '未填写改进要求'}
            </div>
          </>
        )}
      </Drawer>

      <Modal
        wrapClassName="ops-vi"
        title={editingTemplate ? '编辑质检模板' : '新增质检模板'}
        open={templateOpen}
        onCancel={() => setTemplateOpen(false)}
        onOk={() => void saveTemplate()}
        width={760}
        forceRender
      >
        <Form form={templateForm} layout="vertical">
          <Row gutter={16}>
            <Col span={16}><Form.Item name="name" label="模板名称" rules={[{ required: true }]}><Input maxLength={120} /></Form.Item></Col>
            <Col span={8}><Form.Item name="passingScore" label="及格分（百分制）" rules={[{ required: true }]}><InputNumber min={0} max={100} style={{ width: '100%' }} /></Form.Item></Col>
          </Row>
          <Form.Item name="description" label="说明"><Input.TextArea rows={2} maxLength={1000} /></Form.Item>
          <Form.Item name="isActive" label="启用" valuePropName="checked"><Switch /></Form.Item>
          <Row justify="space-between" align="middle" style={{ marginBottom: 4 }}>
            <Typography.Title level={5} style={{ margin: 0 }}>评分项</Typography.Title>
            <Space size={6}>
              <Typography.Text type="secondary" style={{ fontSize: 12 }}>高级：显示字段标识</Typography.Text>
              <Switch size="small" checked={showKeyInputs} onChange={setShowKeyInputs} />
            </Space>
          </Row>
          <Form.List name="criteria">
            {(fields, { add, remove }) => (
              <Space direction="vertical" style={{ width: '100%' }}>
                {fields.map((field) => (
                  <Row gutter={8} key={field.key} align="middle">
                    <Col span={showKeyInputs ? 7 : 16}><Form.Item name={[field.name, 'name']} rules={[{ required: true }]}><Input placeholder="评分项名称" /></Form.Item></Col>
                    {/* 标识栏隐藏时仍保持挂载，确保编辑已有模板时原有 key 不丢失、不重新生成 */}
                    <Col span={7} style={showKeyInputs ? undefined : { display: 'none' }}>
                      <Form.Item
                        name={[field.name, 'key']}
                        rules={[
                          { required: true, message: '请输入字段标识' },
                          { pattern: CRITERION_KEY_PATTERN, message: '字母开头，仅含字母、数字、下划线' },
                          ({ getFieldValue }) => ({
                            validator(_, value) {
                              if (!value) return Promise.resolve();
                              const list = (getFieldValue('criteria') || []) as Array<{ key?: string }>;
                              const duplicated = list.filter((item) => item?.key === value).length > 1;
                              return duplicated ? Promise.reject(new Error('标识不能重复')) : Promise.resolve();
                            },
                          }),
                        ]}
                      >
                        <Input placeholder="字段标识" />
                      </Form.Item>
                    </Col>
                    <Col span={5}><Form.Item name={[field.name, 'maxScore']} rules={[{ required: true }]}><InputNumber min={1} max={1000} placeholder="最高分" style={{ width: '100%' }} /></Form.Item></Col>
                    <Col span={3}><Button danger type="text" onClick={() => remove(field.name)}>删除</Button></Col>
                  </Row>
                ))}
                <Button
                  type="dashed"
                  block
                  icon={<PlusOutlined />}
                  onClick={() => {
                    const list = (templateForm.getFieldValue('criteria') || []) as Array<{ key?: string }>;
                    const used = new Set(list.map((item) => item?.key));
                    let index = 1;
                    while (used.has(`criterion_${index}`)) index += 1;
                    add({ key: `criterion_${index}`, name: '', maxScore: 10 });
                  }}
                >
                  添加评分项
                </Button>
              </Space>
            )}
          </Form.List>
          <Typography.Paragraph type="secondary" style={{ marginTop: 12, marginBottom: 0, fontSize: 12 }}>
            当前评分项原始总分 {templateTotalMax} 分，质检记录会按「实际得分 / 原始总分 × 100」折算为百分制总分；
            及格分按百分制比较（当前及格分 {watchedPassingScore ?? '-'} 分）。
          </Typography.Paragraph>
        </Form>
      </Modal>

      <Modal
        wrapClassName="ops-vi"
        title={editingInspection ? '编辑质检记录' : '新增质检记录'}
        open={inspectionOpen}
        onCancel={() => {
          setInspectionOpen(false);
          setEditingInspection(null);
        }}
        onOk={() => void saveInspection()}
        width={720}
        forceRender
      >
        <Form form={inspectionForm} layout="vertical">
          <Row gutter={16}>
            <Col span={12}>
              <Form.Item name="templateId" label="质检模板" rules={[{ required: true }]}>
                <Select
                  options={templates.map((item) => ({
                    value: item.id,
                    label: `${item.name}${item.isActive ? '' : '（已停用）'}`,
                    disabled: !item.isActive && item.id !== editingInspection?.templateId,
                  }))}
                />
              </Form.Item>
            </Col>
            <Col span={12}><Form.Item name="agentId" label="被考核成员" rules={[{ required: true }]}><Select showSearch optionFilterProp="label" options={users.map((user) => ({ value: user.id, label: userLabel(user) }))} /></Form.Item></Col>
            <Col span={8}><Form.Item name="period" label="考核月份" rules={[{ required: true }]}><DatePicker picker="month" style={{ width: '100%' }} /></Form.Item></Col>
            <Col span={8}><Form.Item name="inspectedAt" label="质检时间" rules={[{ required: true }]}><DatePicker showTime style={{ width: '100%' }} /></Form.Item></Col>
            <Col span={8}><Form.Item name="ticketId" label="关联工单"><Input placeholder="可选：工单编号" /></Form.Item></Col>
            <Col span={12}>
              <Form.Item name="projectId" label="关联项目" tooltip="质检记录会归入该项目的「关联质检」并参与项目质检通过率统计">
                <Select
                  allowClear
                  showSearch
                  optionFilterProp="label"
                  disabled={!canReadProjects}
                  placeholder={canReadProjects ? '可选：选择所属项目' : '无项目查看权限'}
                  options={projects.map((item) => ({ value: item.id, label: `${item.code} · ${item.name}` }))}
                />
              </Form.Item>
            </Col>
          </Row>
          {selectedTemplate && (
            <Card size="small" title="评分明细" style={{ marginBottom: 16 }}>
              <Row gutter={16}>
                {selectedTemplate.criteria.map((criterion: QualityCriterion) => (
                  <Col xs={24} sm={12} key={criterion.key}>
                    <Form.Item
                      name={['scores', criterion.key]}
                      label={`${criterion.name}（满分 ${criterion.maxScore}）`}
                      rules={[{ required: true }]}
                    >
                      <InputNumber min={0} max={criterion.maxScore} style={{ width: '100%' }} />
                    </Form.Item>
                  </Col>
                ))}
              </Row>
              <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                总分将按实际得分 / 评分项原始总分折算为百分制，及格线 {selectedTemplate.passingScore} 分
              </Typography.Text>
            </Card>
          )}
          <Form.Item name="findings" label="问题发现"><Input.TextArea rows={3} maxLength={3000} /></Form.Item>
          <Form.Item name="improvementAction" label="改进要求"><Input.TextArea rows={3} maxLength={3000} /></Form.Item>
        </Form>
      </Modal>

      <BoardEmbed section="quality" title="项目质检看板" />
    </div>
  );
}
