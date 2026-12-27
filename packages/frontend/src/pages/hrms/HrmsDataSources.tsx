import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Alert,
  Button,
  Divider,
  Form,
  Input,
  InputNumber,
  Modal,
  Popconfirm,
  Space,
  Switch,
  Table,
  Tabs,
  Tag,
  Typography,
  message,
} from 'antd';
import {
  DatabaseOutlined,
  DeleteOutlined,
  EditOutlined,
  PlusOutlined,
  ReloadOutlined,
  SaveOutlined,
} from '@ant-design/icons';
import {
  hrmsApi,
  type HrmsBindingIndustry,
  type HrmsDataBinding,
  type HrmsIndustry,
  type HrmsMetricRole,
  type HrmsPredictionSettings,
  type HrmsSourceField,
  type HrmsSuggestedMapping,
} from '../../api';
import { biCenterApi } from '../../api/biCenter';
import type { TableSummary } from '../bi-center/types';
import './hrms.css';
import ServhubSelect from '../../components/ServhubSelect';
import HelpTip from '../../components/HelpTip';

const { Text } = Typography;

const industryMeta: Record<HrmsBindingIndustry, { label: string; color: string }> = {
  ecommerce: { label: '电商客服', color: 'blue' },
  call_center: { label: '呼叫中心', color: 'purple' },
  online_service: { label: '在线客服 / 工单', color: 'cyan' },
  general: { label: '通用业务量', color: 'geekblue' },
};

const metricRoleMeta: Record<HrmsMetricRole, { label: string; color: string; description: string }> = {
  business: {
    label: '销售与订单',
    color: 'blue',
    description: '提供各品牌/店铺的销售额、订单量（电商客服模型使用）',
  },
  reception: {
    label: '业务量 / 工作量',
    color: 'green',
    description: '提供接待量、话务量、工单量或会话量，可附带平均处理时长字段',
  },
  combined: {
    label: '销售 + 业务量（组合）',
    color: 'gold',
    description: '同一数据集同时含销售额、订单量与业务量，例如门店销售明细里的销售额 + 访客数',
  },
};

const settingsIndustryOptions: Array<{ value: HrmsIndustry; label: string }> = [
  { value: 'ecommerce', label: '电商客服' },
  { value: 'call_center', label: '呼叫中心' },
  { value: 'online_service', label: '在线客服 / 工单' },
  { value: 'general', label: '通用业务量' },
];

export default function HrmsDataSources() {
  const [bindingForm] = Form.useForm();
  const [settingsForm] = Form.useForm();
  const [bindings, setBindings] = useState<HrmsDataBinding[]>([]);
  const [tables, setTables] = useState<TableSummary[]>([]);
  const [sourceFields, setSourceFields] = useState<HrmsSourceField[]>([]);
  const [fieldRecordCount, setFieldRecordCount] = useState(0);
  const [fieldPreviewCount, setFieldPreviewCount] = useState(0);
  const [suggested, setSuggested] = useState<HrmsSuggestedMapping | null>(null);
  const [bindingModalOpen, setBindingModalOpen] = useState(false);
  const [editingBinding, setEditingBinding] = useState<HrmsDataBinding | null>(null);
  const [loading, setLoading] = useState(true);
  const [fieldsLoading, setFieldsLoading] = useState(false);
  const [savingBinding, setSavingBinding] = useState(false);
  const [legacyEditing, setLegacyEditing] = useState(false);

  const selectedIndustry = Form.useWatch('industry', bindingForm) as HrmsBindingIndustry | undefined;
  const selectedMetricRole = Form.useWatch('metricRole', bindingForm) as HrmsMetricRole | undefined;
  const selectedTableId = Form.useWatch('tableId', bindingForm) as string | undefined;

  const loadBase = useCallback(async () => {
    setLoading(true);
    try {
      const [bindingData, tableData, settings] = await Promise.all([
        hrmsApi.getBindings(),
        biCenterApi.listTables(),
        hrmsApi.getSettings(),
      ]);
      setBindings(bindingData);
      setTables(tableData || []);
      settingsForm.setFieldsValue({
        ...settings,
        bufferRate: Math.round(settings.bufferRate * 100),
        priceWeight: Math.round(settings.priceWeight * 100),
        serviceLevelTarget: Math.round(settings.serviceLevelTarget * 100),
      });
    } finally {
      setLoading(false);
    }
  }, [settingsForm]);

  useEffect(() => {
    void loadBase();
  }, [loadBase]);

  const fieldOptions = useMemo(
    () =>
      sourceFields.map((field) => {
        const label = field.sample === undefined || field.sample === null || field.sample === ''
          ? field.label
          : `${field.label}（示例：${String(field.sample).slice(0, 24)}）`;
        return { value: field.key, label };
      }),
    [sourceFields],
  );

  const numericFieldOptions = useMemo(
    () =>
      sourceFields
        .filter((field) => field.numeric)
        .map((field) => ({
          value: field.key,
          label:
            field.sample === undefined || field.sample === null
              ? field.label
              : `${field.label}（${String(field.sample).slice(0, 18)}）`,
        })),
    [sourceFields],
  );

  const loadSourceFields = useCallback(async (tableId: string, applySuggestion = true) => {
    if (!tableId) {
      setSourceFields([]);
      setSuggested(null);
      return;
    }
    setFieldsLoading(true);
    try {
      const data = await hrmsApi.getSourceFields({
        sourceKind: 'bi_center',
        tableId,
      });
      setSourceFields(data.fields || []);
      setFieldRecordCount(data.recordCount || 0);
      setFieldPreviewCount(data.preview?.length || 0);
      setSuggested(data.suggestedMapping || null);
      if (applySuggestion && data.suggestedMapping) {
        const suggestion = data.suggestedMapping;
        bindingForm.setFieldsValue({
          dateField: suggestion.dateField || undefined,
          brandField: suggestion.groupField || undefined,
          salesField: suggestion.salesField || undefined,
          ordersField: suggestion.ordersField || undefined,
          receptionField: suggestion.volumeField || undefined,
          handleTimeField: suggestion.handleTimeField || undefined,
        });
      }
      if (!data.hasData) {
        message.info('该数据集暂无数据，请先在 BI 工作台导入或刷新数据集');
      } else {
        message.success(`已读取 ${data.recordCount} 条记录、${(data.fields || []).length} 个字段，并自动匹配字段`);
      }
    } finally {
      setFieldsLoading(false);
    }
  }, [bindingForm]);

  const openBindingModal = (binding?: HrmsDataBinding) => {
    setEditingBinding(binding || null);
    setSourceFields([]);
    setFieldRecordCount(0);
    setFieldPreviewCount(0);
    setSuggested(null);
    const isLegacy = Boolean(
      binding && binding.sourceKind !== 'bi_center' && !binding.tableId,
    );
    setLegacyEditing(isLegacy);
    const defaultIndustry: HrmsBindingIndustry =
      binding?.industry ||
      (settingsForm.getFieldValue('industry') as HrmsIndustry | undefined) ||
      'ecommerce';
    bindingForm.setFieldsValue(
      binding && !isLegacy
        ? {
            name: binding.name,
            industry: defaultIndustry,
            metricRole: binding.metricRole,
            tableId: binding.tableId || undefined,
            dateField: binding.dateField || undefined,
            brandField: binding.brandField || undefined,
            salesField: binding.salesField || undefined,
            ordersField: binding.ordersField || undefined,
            receptionField: binding.receptionField || undefined,
            handleTimeField: binding.handleTimeField || undefined,
            isEnabled: binding.isEnabled,
          }
        : {
            name: binding?.name || '',
            industry: defaultIndustry,
            metricRole:
              binding?.metricRole ||
              (bindings.some((item) => item.isEnabled && item.industry === 'ecommerce')
                ? 'reception'
                : 'combined'),
            tableId: undefined,
            dateField: undefined,
            brandField: undefined,
            salesField: undefined,
            ordersField: undefined,
            receptionField: undefined,
            handleTimeField: undefined,
            isEnabled: binding?.isEnabled ?? true,
          },
    );
    setBindingModalOpen(true);
    window.setTimeout(() => {
      const tableId = binding?.tableId || bindingForm.getFieldValue('tableId');
      if (tableId) void loadSourceFields(tableId, !binding || isLegacy);
    }, 0);
  };

  const saveBinding = async () => {
    const values = await bindingForm.validateFields();
    setSavingBinding(true);
    try {
      const metricRole = values.metricRole as HrmsMetricRole;
      const tableId = String(values.tableId || '');
      const table = tables.find((item) => item.id === tableId);
      const payload = {
        name: values.name,
        sourceKind: 'bi_center' as const,
        industry: values.industry as HrmsBindingIndustry,
        metricRole,
        tableId,
        dateField: values.dateField,
        brandField: values.brandField || null,
        salesField: metricRole === 'reception' ? '' : values.salesField,
        ordersField: metricRole === 'reception' ? null : values.ordersField || null,
        receptionField: metricRole === 'business' ? '' : values.receptionField,
        handleTimeField: values.handleTimeField || null,
        isEnabled: values.isEnabled !== false,
      };
      if (editingBinding) {
        await hrmsApi.updateBinding(editingBinding.id, payload);
      } else {
        await hrmsApi.createBinding({
          ...payload,
          name: payload.name || table?.name || 'BI 数据集接入',
        });
      }
      message.success(editingBinding ? '数据接入项已更新' : '数据接入项已创建');
      setBindingModalOpen(false);
      await loadBase();
    } finally {
      setSavingBinding(false);
    }
  };

  const saveSettings = async () => {
    const values = await settingsForm.validateFields();
    await hrmsApi.updateSettings({
      industry: values.industry,
      dailyHistoryDays: values.dailyHistoryDays,
      monthlyHistoryDays: values.monthlyHistoryDays,
      maxPerPerson: values.maxPerPerson,
      bufferRate: values.bufferRate / 100,
      priceWeight: values.priceWeight / 100,
      serviceLevelTarget: values.serviceLevelTarget / 100,
      serviceLevelSeconds: values.serviceLevelSeconds,
      avgHandleTimeSeconds: values.avgHandleTimeSeconds,
      shiftEffectiveHours: values.shiftEffectiveHours,
      operatingHours: values.operatingHours,
      peakFactor: values.peakFactor,
      concurrency: values.concurrency,
    });
    message.success('测算参数已保存');
  };

  const bindingColumns = [
    {
      title: '接入名称',
      dataIndex: 'name',
      render: (value: string, record: HrmsDataBinding) => (
        <Space direction="vertical" size={0}>
          <Text strong>{value}</Text>
          <Text type="secondary" style={{ fontSize: 12 }}>
            {record.table?.name ||
              record.dashboard?.name ||
              record.apiSource?.name ||
              record.dashboardType ||
              '未关联数据集'}
          </Text>
        </Space>
      ),
    },
    {
      title: '适用场景',
      dataIndex: 'industry',
      width: 130,
      render: (value: HrmsBindingIndustry) => (
        <Tag color={industryMeta[value]?.color || 'default'}>
          {industryMeta[value]?.label || value}
        </Tag>
      ),
    },
    {
      title: '接入内容',
      dataIndex: 'metricRole',
      width: 150,
      render: (value: HrmsMetricRole) => (
        <Tag color={metricRoleMeta[value]?.color || 'default'}>
          {metricRoleMeta[value]?.label || value}
        </Tag>
      ),
    },
    {
      title: '字段映射',
      key: 'fields',
      render: (_: unknown, record: HrmsDataBinding) => (
        <Space wrap size={[4, 4]}>
          <Tag>日期：{record.dateField || '未配置'}</Tag>
          {record.brandField && <Tag>分组：{record.brandField}</Tag>}
          {record.metricRole !== 'reception' && <Tag>销售额：{record.salesField}</Tag>}
          {record.metricRole !== 'reception' && record.ordersField && (
            <Tag>订单：{record.ordersField}</Tag>
          )}
          {record.metricRole !== 'business' && <Tag color="green">业务量：{record.receptionField}</Tag>}
          {record.handleTimeField && <Tag color="purple">处理时长：{record.handleTimeField}</Tag>}
        </Space>
      ),
    },
    {
      title: '启用',
      dataIndex: 'isEnabled',
      width: 80,
      render: (value: boolean, record: HrmsDataBinding) => (
        <Switch
          checked={value}
          onChange={(checked) =>
            void hrmsApi.updateBinding(record.id, { isEnabled: checked }).then(loadBase)
          }
        />
      ),
    },
    {
      title: '操作',
      key: 'actions',
      width: 120,
      render: (_: unknown, record: HrmsDataBinding) => (
        <Space>
          <Button
            type="text"
            icon={<EditOutlined />}
            title="编辑"
            onClick={() => openBindingModal(record)}
          />
          <Popconfirm
            title="删除数据接入项"
            description="只删除 HRMS 数据接入配置，不会删除 BI 数据集或原始数据。"
            onConfirm={() =>
              void hrmsApi.deleteBinding(record.id).then(() => {
                message.success('数据接入项已删除');
                return loadBase();
              })
            }
          >
            <Button type="text" danger icon={<DeleteOutlined />} title="删除" />
          </Popconfirm>
        </Space>
      ),
    },
  ];

  const bindingsTab = (
    <>
      <Alert
        type="info"
        showIcon
        style={{ marginBottom: 12 }}
        message="数据源已升级为新版 BI 中心数据集"
        description="请先在「数据看板 → BI 工作台 → 数据集」里上传文件、连接数据库或导入在线文档生成数据集，再回到这里选择数据集并映射日期与指标字段；旧版 BI 看板与第三方 API 接入方式已停止使用。"
      />
      <div className="hrms-section-heading">
        <Space>
          <Text type="secondary">共 {bindings.length} 个接入项</Text>
          <Button icon={<ReloadOutlined />} onClick={() => void loadBase()}>
            刷新
          </Button>
        </Space>
        <Button type="primary" icon={<PlusOutlined />} onClick={() => openBindingModal()}>
          新增数据接入
        </Button>
      </div>
      <Table
        rowKey="id"
        columns={bindingColumns}
        dataSource={bindings}
        loading={loading}
        pagination={false}
        scroll={{ x: 1180 }}
        locale={{ emptyText: '尚未绑定 BI 数据集，请点击「新增数据接入」' }}
      />
    </>
  );

  const settingsTab = (
    <div style={{ maxWidth: 820 }}>
      <Form form={settingsForm} layout="vertical">
        <Divider orientation="left">默认预测模型</Divider>
        <Form.Item
          name="industry"
          label={
            <Space size={4}>
              默认行业模型
              <HelpTip title="电商客服按销售额、客单价与接待比推算；呼叫中心用 Erlang C 按话务量、AHT 与服务水平目标计算坐席；在线客服/工单按业务量、AHT、人均并发与有效工时计算；通用业务量只是不限定行业的容量法。" />
            </Space>
          }
          rules={[{ required: true, message: '请选择默认行业模型' }]}
        >
          <ServhubSelect options={settingsIndustryOptions} />
        </Form.Item>
        <Space size={16} wrap>
          <Form.Item name="dailyHistoryDays" label="日/周维度历史窗口">
            <InputNumber min={7} max={365} suffix="天" style={{ width: 200 }} />
          </Form.Item>
          <Form.Item name="monthlyHistoryDays" label="月维度历史窗口">
            <InputNumber min={14} max={730} suffix="天" style={{ width: 200 }} />
          </Form.Item>
        </Space>

        <Divider orientation="left">电商客服参数</Divider>
        <Space size={16} wrap>
          <Form.Item name="maxPerPerson" label="默认单人每日接待上限">
            <InputNumber min={1} suffix="人次" style={{ width: 200 }} />
          </Form.Item>
          <Form.Item name="priceWeight" label="默认客单价法权重">
            <InputNumber min={0} max={100} suffix="%" style={{ width: 200 }} />
          </Form.Item>
        </Space>

        <Divider orientation="left">通用与呼叫中心参数</Divider>
        <Space size={16} wrap>
          <Form.Item name="bufferRate" label="默认弹性缓冲 / 出勤损耗">
            <InputNumber min={0} max={100} suffix="%" style={{ width: 200 }} />
          </Form.Item>
          <Form.Item name="avgHandleTimeSeconds" label="默认平均处理时长 AHT">
            <InputNumber min={1} max={86400} suffix="秒" style={{ width: 200 }} />
          </Form.Item>
          <Form.Item name="shiftEffectiveHours" label="班次有效工时">
            <InputNumber min={0.5} max={24} step={0.5} suffix="小时/人/天" style={{ width: 200 }} />
          </Form.Item>
          <Form.Item name="operatingHours" label="每日服务时长">
            <InputNumber min={0.5} max={24} step={0.5} suffix="小时" style={{ width: 200 }} />
          </Form.Item>
          <Form.Item
            name="serviceLevelTarget"
            label={
              <Space size={4}>
                服务目标（X 秒内接通 Y%）
                <HelpTip title="呼叫中心 Erlang C 模型使用：例如 80% 的来电在 20 秒内接起。" />
              </Space>
            }
          >
            <InputNumber min={5} max={100} suffix="%" style={{ width: 200 }} />
          </Form.Item>
          <Form.Item name="serviceLevelSeconds" label="服务目标应答时限">
            <InputNumber min={1} max={600} suffix="秒" style={{ width: 200 }} />
          </Form.Item>
          <Form.Item
            name="peakFactor"
            label={
              <Space size={4}>
                忙时话务系数
                <HelpTip title="忙时小时话务量相对日均小时话务量的倍数，用于 Erlang C 峰值坐席计算；默认 1.2 表示忙时高 20%。" />
              </Space>
            }
          >
            <InputNumber min={0.5} max={5} step={0.05} style={{ width: 200 }} />
          </Form.Item>
          <Form.Item
            name="concurrency"
            label={
              <Space size={4}>
                默认人均并发
                <HelpTip title="在线客服/工单容量法使用：一名客服可同时处理的会话数，语音呼叫中心一般为 1。" />
              </Space>
            }
          >
            <InputNumber min={0.1} max={100} step={0.1} style={{ width: 200 }} />
          </Form.Item>
        </Space>
        <Button type="primary" icon={<SaveOutlined />} onClick={() => void saveSettings()}>
          保存测算参数
        </Button>
      </Form>
    </div>
  );

  const tableOptions = useMemo(
    () =>
      tables.map((item) => ({
        value: item.id,
        label: `${item.name}（${item.rowCount} 行）`,
      })),
    [tables],
  );

  return (
    <div className="hrms-page">
      <Tabs
        defaultActiveKey="sources"
        items={[
          {
            key: 'sources',
            label: (
              <Space size={4}>
                接入配置
                <HelpTip title="每个接入项绑定一个新版 BI 数据集，并指定适用行业场景与字段映射；预测时只读取当前行业场景的接入项，数据集可绑定到多个行业。" />
              </Space>
            ),
            children: bindingsTab,
          },
          {
            key: 'settings',
            label: (
              <Space size={4}>
                测算参数
                <HelpTip title="这里设置系统默认值，测算时仍可临时调整。" />
              </Space>
            ),
            children: settingsTab,
            forceRender: true,
          },
        ]}
      />

      <Modal
        title={editingBinding ? '编辑数据接入' : '新增数据接入'}
        open={bindingModalOpen}
        forceRender
        width={840}
        onCancel={() => setBindingModalOpen(false)}
        onOk={() => void saveBinding()}
        confirmLoading={savingBinding}
        okText="保存接入"
      >
        {legacyEditing && (
          <Alert
            type="warning"
            showIcon
            style={{ marginBottom: 12 }}
            message="该接入项来自旧版 BI 看板或第三方 API，已停止使用"
            description="请选择一个新版 BI 数据集并重新映射字段，保存后会迁移为新版接入项。"
          />
        )}
        <Form form={bindingForm} layout="vertical">
          <Space size={16} align="start" wrap>
            <Form.Item
              name="name"
              label="接入名称"
              rules={[{ required: true, message: '请输入接入名称' }]}
              style={{ width: 260 }}
            >
              <Input placeholder="例如：客服工单明细" />
            </Form.Item>
            <Form.Item
              name="industry"
              label={
                <Space size={4}>
                  适用行业场景
                  <HelpTip title="每个接入项只属于一个行业场景；预测时只读取当前行业的接入项，避免电商销售数据与呼叫中心话务数据混算。同一数据集如需用于多个行业，可分别创建接入项。" />
                </Space>
              }
              rules={[{ required: true }]}
              style={{ width: 200 }}
            >
              <ServhubSelect
                options={(Object.keys(industryMeta) as HrmsBindingIndustry[]).map((key) => ({
                  value: key,
                  label: industryMeta[key].label,
                }))}
              />
            </Form.Item>
            <Form.Item
              name="metricRole"
              label="接入内容"
              rules={[{ required: true }]}
              style={{ width: 230 }}
            >
              <ServhubSelect
                options={(Object.keys(metricRoleMeta) as HrmsMetricRole[]).map((key) => ({
                  value: key,
                  label: metricRoleMeta[key].label,
                }))}
              />
            </Form.Item>
          </Space>

          <Space size={12} align="end" wrap>
            <Form.Item
              name="tableId"
              label="选择 BI 数据集"
              rules={[{ required: true, message: '请选择 BI 数据集' }]}
              style={{ width: 420, marginBottom: 12 }}
            >
              <ServhubSelect
                showSearch
                placeholder="从新版 BI 中心选择数据集"
                options={tableOptions}
                onChange={(value) => {
                  setSourceFields([]);
                  void loadSourceFields(String(value || ''));
                }}
              />
            </Form.Item>
            <Button
              icon={<ReloadOutlined />}
              loading={fieldsLoading}
              disabled={!selectedTableId}
              onClick={() => void loadSourceFields(String(selectedTableId || ''), true)}
              style={{ marginBottom: 12 }}
            >
              重新读取字段与自动匹配
            </Button>
          </Space>
          {sourceFields.length > 0 && (
            <Space size={8} wrap style={{ marginBottom: 8 }}>
              <Tag icon={<DatabaseOutlined />} color="success">
                已读取 {fieldRecordCount} 条记录 · {sourceFields.length} 个字段
              </Tag>
              {fieldPreviewCount > 0 && <Tag>预览样本 {fieldPreviewCount} 行</Tag>}
              {suggested && (
                <Text type="secondary" style={{ fontSize: 12 }}>
                  已按字段名自动匹配日期、分组与指标，可按需调整
                </Text>
              )}
            </Space>
          )}
          {selectedMetricRole && (
            <Text type="secondary" style={{ display: 'block', marginBottom: 8, fontSize: 12 }}>
              {metricRoleMeta[selectedMetricRole]?.description}
            </Text>
          )}
          {selectedIndustry && selectedMetricRole && (
            <Alert
              type="info"
              showIcon
              style={{ marginBottom: 12 }}
              message={`该接入项将仅用于「${industryMeta[selectedIndustry]?.label}」预测`}
              description={
                selectedIndustry === 'ecommerce' && selectedMetricRole !== 'reception'
                  ? '电商客服模型需要销售额（可选订单量）与业务量/接待量字段；如果同一数据集含「访客数」等业务量，可把接入内容选为「销售 + 业务量（组合）」并在下方映射业务量字段。'
                  : selectedIndustry === 'call_center'
                    ? '呼叫中心模型按业务量（话务量/工单量）+ AHT + 服务水平目标计算；建议映射队列/技能组分组字段与平均处理时长字段（用于历史参考）。'
                    : '非电商模型直接使用业务量字段（接待量/话务量/工单量/会话量）作为历史工作量；建议映射分组字段用于按渠道/队列拆分。'
              }
            />
          )}

          <Divider orientation="left">指标字段配置</Divider>
          <Space size={12} align="start" wrap>
            <Form.Item
              name="dateField"
              label="日期字段"
              rules={[{ required: true, message: '请选择日期字段' }]}
              style={{ width: 220 }}
            >
              <ServhubSelect
                showSearch
                options={fieldOptions}
                placeholder="数据集中的日期列"
              />
            </Form.Item>
            <Form.Item
              name="brandField"
              label="分组字段（品牌/渠道/队列/技能组）"
              style={{ width: 260 }}
            >
              <ServhubSelect
                showSearch
                allowClear
                options={fieldOptions}
                placeholder="可选，用于分组拆分"
              />
            </Form.Item>
            {selectedMetricRole !== 'reception' && (
              <>
                <Form.Item
                  name="salesField"
                  label="销售额字段"
                  rules={[{ required: true, message: '请选择销售额字段' }]}
                  style={{ width: 220 }}
                >
                  <ServhubSelect showSearch options={numericFieldOptions} placeholder="必填" />
                </Form.Item>
                <Form.Item name="ordersField" label="订单量字段（可选）" style={{ width: 220 }}>
                  <ServhubSelect showSearch allowClear options={numericFieldOptions} placeholder="客单价法需要" />
                </Form.Item>
              </>
            )}
            {selectedMetricRole !== 'business' && (
              <Form.Item
                name="receptionField"
                label={
                  selectedIndustry === 'ecommerce'
                    ? '业务量 / 接待量字段'
                    : '业务量字段（话务量/工单量/会话量/接待量）'
                }
                rules={[{ required: true, message: '请选择业务量字段' }]}
                style={{ width: 280 }}
              >
                <ServhubSelect showSearch options={numericFieldOptions} placeholder="必填" />
              </Form.Item>
            )}
            <Form.Item
              name="handleTimeField"
              label="平均处理时长字段（可选）"
              style={{ width: 240 }}
            >
              <ServhubSelect
                showSearch
                allowClear
                options={numericFieldOptions}
                placeholder="用于历史处理时长参考"
              />
            </Form.Item>
            <Form.Item name="isEnabled" label="参与测算" valuePropName="checked">
              <Switch />
            </Form.Item>
          </Space>
        </Form>
      </Modal>
    </div>
  );
}
