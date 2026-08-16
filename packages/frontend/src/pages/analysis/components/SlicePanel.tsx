import { useEffect, useMemo, useState } from 'react';
import {
  Alert,
  Button,
  Col,
  Empty,
  Form,
  Input,
  Modal,
  Row,
  Select,
  Spin,
  Table,
  Card,
  message,
  Popconfirm,
} from 'antd';
import { DeleteOutlined, EditOutlined, PlusOutlined } from '@ant-design/icons';
import ReactECharts from 'echarts-for-react';
import {
  analysisApi,
  type AnalysisQueryParams,
  type CustomField,
  type SliceAnalysisResult,
} from '../../../api/analysis';
import { useThemeStore } from '../../../stores/theme';
import ErrorBoundary from '../../../components/ErrorBoundary';

interface SlicePanelProps {
  queryParams: AnalysisQueryParams;
  refreshKey?: number;
}

const GROUP_OPTIONS = [
  { label: '状态', value: 'status' },
  { label: '优先级', value: 'priority' },
  { label: '类型', value: 'type' },
  { label: '团队', value: 'assignedTeamId' },
  { label: '处理人', value: 'assignedToId' },
];

const METRIC_OPTIONS = [
  { label: '工单数', value: 'count' },
  { label: '响应时长', value: 'responseMins' },
  { label: '解决时长', value: 'resolveMins' },
];

const CALC_OPTIONS = [
  { label: '计数', value: 'count' },
  { label: '求和', value: 'sum' },
  { label: '平均', value: 'avg' },
  { label: '最大', value: 'max' },
  { label: '最小', value: 'min' },
];

interface FieldFormValues {
  name: string;
  label: string;
  expression: string;
  returnType?: string;
}

export default function SlicePanel({ queryParams, refreshKey }: SlicePanelProps) {
  const themeMode = useThemeStore((state) => state.mode);
  const chartTheme = themeMode === 'dark' ? 'servhub-dark' : 'servhub-light';

  const [groupBy, setGroupBy] = useState('status');
  const [metricField, setMetricField] = useState('count');
  const [calcType, setCalcType] = useState('count');
  const [customFieldId, setCustomFieldId] = useState<string | undefined>();
  const [customFields, setCustomFields] = useState<CustomField[]>([]);
  const [data, setData] = useState<SliceAnalysisResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<CustomField | null>(null);
  const [form] = Form.useForm<FieldFormValues>();
  const [saving, setSaving] = useState(false);

  // 加载自定义字段列表
  const loadCustomFields = () => {
    analysisApi
      .listCustomFields()
      .then((res) => setCustomFields(res))
      .catch(() => setCustomFields([]));
  };

  useEffect(() => {
    loadCustomFields();
  }, []);

  // 加载切片数据
  useEffect(() => {
    let active = true;
    setLoading(true);
    setError(null);
    const params: Record<string, string> = {
      ...(queryParams as Record<string, string>),
      groupBy,
      metricField,
      metricCalcType: calcType,
    };
    if (customFieldId) params.customFieldId = customFieldId;
    analysisApi
      .getSlice(params)
      .then((res) => {
        if (active) setData(res);
      })
      .catch((e: unknown) => {
        if (active) setError(e instanceof Error ? e.message : '加载失败');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [queryParams, groupBy, metricField, calcType, customFieldId, refreshKey]);

  const barOption = useMemo(() => {
    const groups = data?.groups ?? [];
    return {
      tooltip: { trigger: 'axis', axisPointer: { type: 'shadow' } },
      grid: { left: 60, right: 16, top: 16, bottom: 48 },
      xAxis: {
        type: 'category',
        data: groups.map((g) => g.label),
        axisLabel: { rotate: 30, fontSize: 11 },
      },
      yAxis: { type: 'value' },
      series: [
        {
          type: 'bar',
          itemStyle: { color: '#1677ff', borderRadius: [4, 4, 0, 0] },
          barMaxWidth: 40,
          data: groups.map((g) => g.value),
        },
      ],
    };
  }, [data]);

  const openCreate = () => {
    setEditing(null);
    form.resetFields();
    setModalOpen(true);
  };

  const openEdit = (field: CustomField) => {
    setEditing(field);
    form.setFieldsValue(field);
    setModalOpen(true);
  };

  const handleSave = async () => {
    try {
      const values = await form.validateFields();
      setSaving(true);
      if (editing) {
        await analysisApi.updateCustomField(editing.id, values);
        message.success('更新成功');
      } else {
        await analysisApi.createCustomField(values);
        message.success('创建成功');
      }
      setModalOpen(false);
      loadCustomFields();
    } catch (e: unknown) {
      if (e instanceof Error) message.error(e.message);
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (id: string) => {
    try {
      await analysisApi.deleteCustomField(id);
      message.success('删除成功');
      if (customFieldId === id) setCustomFieldId(undefined);
      loadCustomFields();
    } catch (e: unknown) {
      message.error(e instanceof Error ? e.message : '删除失败');
    }
  };

  const columns = [
    { title: '分组', dataIndex: 'label', ellipsis: true },
    { title: '值', dataIndex: 'value' },
    { title: '工单数', dataIndex: 'count' },
  ];

  const groupsSafe = Array.isArray(data?.groups) ? data.groups : [];

  return (
    <ErrorBoundary>
      <div className="analysis-slice-panel" style={{ paddingTop: 12 }}>
        <Row gutter={[12, 12]}>
          <Col xs={24} lg={8}>
            <Card title="切片维度" size="small">
              <Row gutter={[8, 8]}>
                <Col span={24}>
                  <Select
                    style={{ width: '100%' }}
                    value={groupBy}
                    onChange={setGroupBy}
                    options={GROUP_OPTIONS}
                  />
                </Col>
              <Col span={12}>
                <Select
                  style={{ width: '100%' }}
                  value={metricField}
                  onChange={setMetricField}
                  options={METRIC_OPTIONS}
                />
              </Col>
              <Col span={12}>
                <Select
                  style={{ width: '100%' }}
                  value={calcType}
                  onChange={setCalcType}
                  options={CALC_OPTIONS}
                />
              </Col>
              <Col span={24}>
                <Select
                  style={{ width: '100%' }}
                  placeholder="自定义计算字段"
                  allowClear
                  value={customFieldId}
                  onChange={setCustomFieldId}
                  options={customFields.map((f) => ({ label: f.label, value: f.id }))}
                />
              </Col>
            </Row>

            <div style={{ marginTop: 12, borderTop: '1px solid var(--servhub-border, #ebebeb)', paddingTop: 12 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
                <span style={{ fontSize: 13, color: 'var(--servhub-muted-foreground, #7f8d9f)' }}>自定义计算字段</span>
                <Button type="primary" size="small" icon={<PlusOutlined />} onClick={openCreate}>
                  新建
                </Button>
              </div>
              {customFields.length === 0 ? (
                <Empty description="暂无自定义字段" image={Empty.PRESENTED_IMAGE_SIMPLE} />
              ) : (
                <Table
                  rowKey="id"
                  size="small"
                  pagination={false}
                  showHeader={false}
                  dataSource={customFields}
                  columns={[
                    { dataIndex: 'label' },
                    {
                      width: 64,
                      render: (_: unknown, row: CustomField) => (
                        <>
                          <Button
                            type="link" style={{ color: 'var(--servhub-primary)' }}
                            size="small"
                            icon={<EditOutlined />}
                            onClick={() => openEdit(row)}
                          />
                          <Popconfirm title="确认删除?" onConfirm={() => handleDelete(row.id)}>
                            <Button type="link" size="small" danger style={{ color: 'var(--servhub-error)' }} icon={<DeleteOutlined />} />
                          </Popconfirm>
                        </>
                      ),
                    },
                  ]}
                />
              )}
            </div>
          </Card>
        </Col>

        <Col xs={24} lg={16}>
          {loading ? (
            <div style={{ padding: 48, textAlign: 'center' }}>
              <Spin />
            </div>
          ) : error ? (
            <Alert type="error" message={error} showIcon />
          ) : !data || groupsSafe.length === 0 ? (
            <Empty description="暂无数据" style={{ padding: 48 }} />
          ) : (
            <Card title="分组柱状图" size="small" styles={{ body: { padding: 8 } }}>
              <ReactECharts
                option={barOption}
                theme={chartTheme}
                notMerge
                lazyUpdate
                style={{ width: '100%', height: 320 }}
              />
              <Table
                rowKey="key"
                size="small"
                style={{ marginTop: 8 }}
                columns={columns}
                dataSource={groupsSafe}
                pagination={false}
              />
            </Card>
          )}
        </Col>
      </Row>

      <Modal
        title={editing ? '编辑自定义字段' : '新建自定义字段'}
        open={modalOpen}
        onCancel={() => setModalOpen(false)}
        onOk={handleSave}
        confirmLoading={saving}
        destroyOnHidden
      >
        <Form form={form} layout="vertical">
          <Form.Item
            name="name"
            label="字段名"
            rules={[{ required: true, message: '请输入字段名' }]}
          >
            <Input placeholder="如 responseResolveTotal" disabled={!!editing} />
          </Form.Item>
          <Form.Item
            name="label"
            label="显示标签"
            rules={[{ required: true, message: '请输入显示标签' }]}
          >
            <Input placeholder="如 响应+解决总时长" />
          </Form.Item>
          <Form.Item
            name="expression"
            label="表达式公式"
            rules={[{ required: true, message: '请输入表达式' }]}
            extra="可用变量: [responseMins] [resolveMins] [processingMins] [closureMins]，如 [responseMins] + [resolveMins]"
          >
            <Input.TextArea rows={3} placeholder="[responseMins] + [resolveMins]" />
          </Form.Item>
          <Form.Item name="returnType" label="返回类型" initialValue="number">
            <Select
              options={[
                { label: '数字', value: 'number' },
                { label: '字符串', value: 'string' },
                { label: '布尔', value: 'boolean' },
              ]}
            />
          </Form.Item>
        </Form>
      </Modal>
      </div>
    </ErrorBoundary>
  );
}
