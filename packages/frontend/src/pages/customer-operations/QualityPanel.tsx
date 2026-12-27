import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  App,
  Button,
  Card,
  Col,
  DatePicker,
  Form,
  Input,
  InputNumber,
  Modal,
  Progress,
  Row,
  Select,
  Space,
  Statistic,
  Switch,
  Table,
  Tag,
  Tooltip,
  Typography,
} from 'antd';
import { DeleteOutlined, DownloadOutlined, EditOutlined, PlusOutlined, QuestionCircleOutlined, ReloadOutlined } from '@ant-design/icons';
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
import { useThemeStore } from '../../stores/theme';
import { useChartTheme } from '../../utils/chartTheme';
import SectionCard from '../../components/ui/SectionCard';
import BoardEmbed from './BoardEmbed';

function userLabel(user: UserWithRelations) {
  return [user.lastName, user.firstName].filter(Boolean).join('') || user.username;
}

const CRITERION_KEY_PATTERN = /^[a-zA-Z][a-zA-Z0-9_]*$/;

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

export default function QualityPanel() {
  const { message, modal } = App.useApp();
  const { hasPermission, hasRole } = useAuthStore();
  const chartTheme = useChartTheme();
  const canCreate = hasRole('admin') || hasPermission('QualityInspection', 'create');
  const canUpdate = hasRole('admin') || hasPermission('QualityInspection', 'update');
  const canDelete = hasRole('admin') || hasPermission('QualityInspection', 'delete');
  const [loading, setLoading] = useState(false);
  const [period, setPeriod] = useState(dayjs());
  const [templates, setTemplates] = useState<QualityInspectionTemplate[]>([]);
  const [inspections, setInspections] = useState<QualityInspection[]>([]);
  const [users, setUsers] = useState<UserWithRelations[]>([]);
  const [projects, setProjects] = useState<ServiceProject[]>([]);
  const [analysis, setAnalysis] = useState<QualityAnalysis | null>(null);
  const [exporting, setExporting] = useState(false);
  const [templateOpen, setTemplateOpen] = useState(false);
  const [inspectionOpen, setInspectionOpen] = useState(false);
  const [editingTemplate, setEditingTemplate] = useState<QualityInspectionTemplate | null>(null);
  const [showKeyInputs, setShowKeyInputs] = useState(false);
  const [templateForm] = Form.useForm();
  const [inspectionForm] = Form.useForm();
  const selectedTemplateId = Form.useWatch('templateId', inspectionForm);
  const selectedTemplate = useMemo(
    () => templates.find((item) => item.id === selectedTemplateId),
    [selectedTemplateId, templates],
  );

  const canReadProjects = hasRole('admin') || hasPermission('ProjectContract', 'read');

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

  const openInspection = () => {
    const activeTemplate = templates.find((item) => item.isActive);
    inspectionForm.resetFields();
    inspectionForm.setFieldsValue({
      templateId: activeTemplate?.id,
      period,
      inspectedAt: dayjs(),
      status: 'completed',
      scores: {},
    });
    setInspectionOpen(true);
  };

  const saveInspection = async () => {
    const values = await inspectionForm.validateFields();
    await customerOperationsApi.createQualityInspection({
      ...values,
      projectId: values.projectId || undefined,
      period: values.period.format('YYYY-MM'),
      inspectedAt: values.inspectedAt.toISOString(),
    });
    message.success('质检记录已保存');
    setInspectionOpen(false);
    inspectionForm.resetFields();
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
      content: `确认删除 ${record.agentName} 的本次质检记录？`,
      onOk: async () => {
        await customerOperationsApi.deleteQualityInspection(record.id);
        message.success('质检记录已删除');
        await load();
      },
    });
  };

  const qualityHint = (
    <Tooltip title="按质检模板对成员逐项评分并形成质检记录；通过率与得分会自动进入运营总览和成员绩效计算。">
      <QuestionCircleOutlined
        style={{ fontSize: 12, color: 'var(--servhub-muted-foreground)', cursor: 'help' }}
      />
    </Tooltip>
  );

  return (
    <div className="ops-page ops-vi">
      <Card size="small" className="ops-brandbar">
        <div className="ops-toolbar">
          <DatePicker picker="month" value={period} onChange={(value) => value && setPeriod(value)} allowClear={false} />
          <Button icon={<ReloadOutlined />} onClick={() => void load()} loading={loading}>刷新</Button>
          <Button icon={<DownloadOutlined />} loading={exporting} onClick={() => void exportInspections()}>导出考核报表</Button>
          {canCreate && <Button type="primary" icon={<PlusOutlined />} onClick={openInspection}>新增质检</Button>}
          {canCreate && <Button icon={<PlusOutlined />} onClick={() => openTemplate()}>新增模板</Button>}
        </div>
      </Card>
      {/* 区块一：质检执行 —— 模板维护与质检记录落库 */}
      <Space direction="vertical" size={16} style={{ width: '100%' }}>
      <SectionCard
        title={
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            质检执行
            {qualityHint}
          </span>
        }
        extra={<Typography.Text type="secondary">评分模板与月度质检记录</Typography.Text>}
      >
        <Space direction="vertical" size={16} style={{ width: '100%' }}>
          <Row gutter={[16, 16]}>
            <Col xs={24} xl={8}>
              <Card title="质检模板">
                <Table<QualityInspectionTemplate>
                  rowKey="id"
                  size="small"
                  loading={loading}
                  dataSource={templates}
                  pagination={false}
                  columns={[
                    {
                      title: '模板',
                      dataIndex: 'name',
                      render: (value, record) => (
                        <Space direction="vertical" size={0}>
                          <Space><Typography.Text strong>{value}</Typography.Text>{record.isActive ? <Tag color="success">启用</Tag> : <Tag>停用</Tag>}</Space>
                          <Typography.Text type="secondary">{record.criteria.length} 项 · 及格 {record.passingScore} 分</Typography.Text>
                        </Space>
                      ),
                    },
                    {
                      title: '操作',
                      width: 90,
                      render: (_, record) => (
                        <Space>
                          {canUpdate && <Button type="text" icon={<EditOutlined />} onClick={() => openTemplate(record)} />}
                          {canDelete && <Button type="text" danger icon={<DeleteOutlined />} onClick={() => removeTemplate(record)} />}
                        </Space>
                      ),
                    },
                  ]}
                />
              </Card>
            </Col>
            <Col xs={24} xl={16}>
              <Card title={`${period.format('YYYY-MM')} 质检记录`}>
                <Table<QualityInspection>
                  rowKey="id"
                  size="small"
                  loading={loading}
                  scroll={{ x: 'max-content' }}
                  dataSource={inspections}
                  pagination={{ pageSize: 12, hideOnSinglePage: true }}
                  columns={[
                    { title: '成员', dataIndex: 'agentName' },
                    { title: '模板', dataIndex: ['template', 'name'], ellipsis: true },
                    {
                      title: '关联项目',
                      dataIndex: 'projectName',
                      ellipsis: true,
                      render: (value: string, record) => {
                        const project = projects.find((item) => item.id === record.projectId);
                        const label = value || project?.name;
                        if (!label) return '-';
                        const code = record.projectCode || project?.code;
                        return <Tooltip title={`${code ? `${code} ` : ''}${label}`}>{`${code ? `${code} ` : ''}${label}`}</Tooltip>;
                      },
                    },
                    {
                      title: '得分',
                      dataIndex: 'totalScore',
                      width: 150,
                      render: (value: number, record) => (
                        <Space>
                          <Progress type="circle" size={42} percent={value} strokeColor="var(--ops-bar)" format={(percent) => `${percent}`} />
                          {record.passed ? <Tag color="success">通过</Tag> : <Tag color="error">未通过</Tag>}
                        </Space>
                      ),
                    },
                    { title: '关联工单', dataIndex: 'ticketId', render: (value) => value || '-' },
                    { title: '质检人', dataIndex: 'inspectorName', render: (value) => value || '-' },
                    { title: '日期', dataIndex: 'inspectedAt', render: (value) => dayjs(value).format('MM-DD HH:mm') },
                    {
                      title: '操作',
                      width: 70,
                      render: (_, record) => canDelete && (
                        <Button type="text" danger icon={<DeleteOutlined />} onClick={() => removeInspection(record)} />
                      ),
                    },
                  ]}
                />
              </Card>
            </Col>
          </Row>
        </Space>
      </SectionCard>

      {/* 区块二：考核分析 —— 月度统计与图表 */}
      {analysis && (
        <SectionCard
          title={
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
              {`${analysis.period} 考核分析`}
              {qualityHint}
            </span>
          }
          extra={<Typography.Text type="secondary">环比 {analysis.comparePeriod}</Typography.Text>}
        >
          <Row gutter={[16, 16]}>
            <Col xs={12} sm={8} lg={4}><Statistic title="质检总数" value={analysis.summary.total} suffix="次" /></Col>
            <Col xs={12} sm={8} lg={4}><Statistic title="通过率" value={analysis.summary.passRate} suffix="%" valueStyle={{ color: analysis.summary.passRate >= 90 ? 'var(--ops-green)' : 'var(--ops-danger)' }} /></Col>
            <Col xs={12} sm={8} lg={4}><Statistic title="平均分" value={analysis.summary.avgScore} precision={1} /></Col>
            <Col xs={12} sm={8} lg={4}>
              <Statistic
                title="通过率环比"
                value={analysis.delta.passRate}
                precision={1}
                suffix="pp"
                valueStyle={{ color: analysis.delta.passRate >= 0 ? 'var(--ops-green)' : 'var(--ops-danger)' }}
                prefix={analysis.delta.passRate >= 0 ? '↑' : '↓'}
              />
            </Col>
            <Col xs={12} sm={8} lg={4}>
              <Statistic
                title="平均分环比"
                value={analysis.delta.avgScore}
                precision={1}
                valueStyle={{ color: analysis.delta.avgScore >= 0 ? 'var(--ops-green)' : 'var(--ops-danger)' }}
                prefix={analysis.delta.avgScore >= 0 ? '↑' : '↓'}
              />
            </Col>
            <Col xs={12} sm={8} lg={4}><Statistic title="未通过" value={analysis.summary.failed} suffix="次" /></Col>
          </Row>
          <Row gutter={[16, 16]} style={{ marginTop: 16 }}>
            <Col xs={24} xl={14}>
              <ReactECharts
                style={{ height: 300 }}
                theme={chartTheme}
                option={{
                  tooltip: { trigger: 'axis' },
                  legend: { data: ['质检数', '通过率'], top: 0 },
                  grid: { left: 48, right: 48, top: 36, bottom: 32 },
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
            </Col>
            <Col xs={24} xl={10}>
              <ReactECharts
                style={{ height: 300 }}
                theme={chartTheme}
                option={{
                  title: { text: '成员平均分排名', left: 'center', top: 0, textStyle: { fontSize: 14 } },
                  tooltip: { trigger: 'axis', axisPointer: { type: 'shadow' } },
                  grid: { left: 96, right: 32, top: 36, bottom: 24 },
                  xAxis: { type: 'value', max: 100 },
                  yAxis: { type: 'category', inverse: true, data: analysis.byAgent.slice(0, 12).map((item) => item.agentName) },
                  series: [{
                    name: '平均分', type: 'bar', data: analysis.byAgent.slice(0, 12).map((item) => item.avgScore),
                    itemStyle: { color: '#6b9db5', borderRadius: [0, 3, 3, 0] },
                    label: { show: true, position: 'right', formatter: '{c}' },
                  }],
                }}
              />
            </Col>
            <Col xs={24} lg={12}>
              <ReactECharts
                style={{ height: 300 }}
                theme={chartTheme}
                option={{
                  title: { text: '评分维度得分率（越低越需改进）', left: 'center', top: 0, textStyle: { fontSize: 14 } },
                  tooltip: { trigger: 'axis', axisPointer: { type: 'shadow' } },
                  grid: { left: 8, right: 48, top: 36, bottom: 8, containLabel: true },
                  xAxis: { type: 'value', max: 100, axisLabel: { formatter: '{value}%' } },
                  yAxis: { type: 'category', inverse: true, data: analysis.byCriterion.map((item) => item.name) },
                  series: [{
                    name: '得分率', type: 'bar', data: analysis.byCriterion.map((item) => item.avgRate),
                    itemStyle: { color: '#93b7c8', borderRadius: [0, 3, 3, 0] },
                    label: { show: true, position: 'right', formatter: '{c}%' },
                  }],
                }}
              />
            </Col>
            <Col xs={24} lg={12}>
              <ReactECharts
                style={{ height: 300 }}
                theme={chartTheme}
                option={{
                  title: { text: '质检模板使用分布', left: 'center', top: 0, textStyle: { fontSize: 14 } },
                  tooltip: { trigger: 'item', formatter: '{b}<br/>使用 {c} 次（{d}%）' },
                  legend: { bottom: 0, type: 'scroll' },
                  series: [{
                    type: 'pie', radius: ['40%', '70%'], center: ['50%', '52%'],
                    color: ['#3f86a8', '#6b9db5', '#93b7c8', '#b6cdd8', '#d2dfe6'],
                    data: analysis.byTemplate.map((item) => ({ name: item.templateName, value: item.count })),
                    label: { formatter: '{b}\n{c} 次' },
                  }],
                }}
              />
            </Col>
          </Row>
        </SectionCard>
      )}

      <Modal wrapClassName="ops-vi"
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
            <Col span={8}><Form.Item name="passingScore" label="及格分" rules={[{ required: true }]}><InputNumber min={0} max={100} style={{ width: '100%' }} /></Form.Item></Col>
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
        </Form>
      </Modal>

      <Modal wrapClassName="ops-vi"
        title="新增质检记录"
        open={inspectionOpen}
        onCancel={() => setInspectionOpen(false)}
        onOk={() => void saveInspection()}
        width={720}
        forceRender
      >
        <Form form={inspectionForm} layout="vertical">
          <Row gutter={16}>
            <Col span={12}><Form.Item name="templateId" label="质检模板" rules={[{ required: true }]}><Select options={templates.filter((item) => item.isActive).map((item) => ({ value: item.id, label: item.name }))} /></Form.Item></Col>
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
            </Card>
          )}
          <Form.Item name="findings" label="问题发现"><Input.TextArea rows={3} maxLength={3000} /></Form.Item>
          <Form.Item name="improvementAction" label="改进要求"><Input.TextArea rows={3} maxLength={3000} /></Form.Item>
        </Form>
      </Modal>

      <BoardEmbed section="quality" title="项目质检看板" />
      </Space>
    </div>
  );
}
