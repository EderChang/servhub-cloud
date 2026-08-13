import { useCallback, useEffect, useMemo, useState } from 'react';
import { Alert,
  Button,
  Divider,
  Form,
  Input,
  InputNumber,
  Modal,
  Popconfirm,
  Segmented,
  Space,
  Switch,
  Table,
  Tabs,
  Tag,
  Typography,
  message, } from 'antd';
import {
  ApiOutlined,
  CloudSyncOutlined,
  DeleteOutlined,
  EditOutlined,
  LinkOutlined,
  PlusOutlined,
  ReloadOutlined,
  SaveOutlined,
} from '@ant-design/icons';
import {
  biApi,
  hrmsApi,
  type BiApiSource,
  type BiDashboardDefinition,
  type BiShop,
  type HrmsDataBinding,
  type HrmsMetricRole,
  type HrmsPredictionSettings,
  type HrmsShopScope,
  type HrmsSourceField,
  type HrmsSourceKind,
} from '../../api';
import './hrms.css';
import ServhubSelect from '../../components/ServhubSelect';

const { Title, Text } = Typography;

const sourceKindMeta: Record<
  HrmsSourceKind,
  { label: string; color: string }
> = {
  bi_dashboard: {
    label: '数据看板',
    color: 'blue',
  },
  external_api: {
    label: '第三方 API',
    color: 'purple',
  },
};

const metricRoleMeta: Record<
  HrmsMetricRole,
  { label: string; color: string; description: string }
> = {
  business: {
    label: '销售与订单',
    color: 'blue',
    description: '提供各店铺或品牌的销售额、订单量',
  },
  reception: {
    label: '全店接待量',
    color: 'green',
    description: '所有店铺接待量的完整汇总口径',
  },
  combined: {
    label: '兼容旧配置',
    color: 'default',
    description: '旧版销售与接待量合并配置',
  },
};

const apiTypeLabels: Record<string, string> = {
  feishu_base: '飞书多维表格',
  feishu_cn: '飞书中国版',
  lark_global: 'Lark 国际版',
  dingtalk_docs: '钉钉文档',
  tencent_docs: '腾讯文档',
  http_api: 'HTTP API',
};

export default function HrmsDataSources() {
  const [bindingForm] = Form.useForm();
  const [apiForm] = Form.useForm();
  const [settingsForm] = Form.useForm();
  const [bindings, setBindings] = useState<HrmsDataBinding[]>([]);
  const [shops, setShops] = useState<BiShop[]>([]);
  const [dashboards, setDashboards] = useState<BiDashboardDefinition[]>([]);
  const [apiSources, setApiSources] = useState<BiApiSource[]>([]);
  const [bindingApiSources, setBindingApiSources] = useState<BiApiSource[]>([]);
  const [sourceFields, setSourceFields] = useState<HrmsSourceField[]>([]);
  const [fieldRecordCount, setFieldRecordCount] = useState(0);
  const [bindingModalOpen, setBindingModalOpen] = useState(false);
  const [apiModalOpen, setApiModalOpen] = useState(false);
  const [editingBinding, setEditingBinding] = useState<HrmsDataBinding | null>(null);
  const [editingApiSource, setEditingApiSource] = useState<BiApiSource | null>(null);
  const [loading, setLoading] = useState(true);
  const [fieldsLoading, setFieldsLoading] = useState(false);
  const [savingBinding, setSavingBinding] = useState(false);
  const [savingApi, setSavingApi] = useState(false);
  const [actionId, setActionId] = useState('');
  const [apiFilterShopId, setApiFilterShopId] = useState('');
  const [apiFilterDashboard, setApiFilterDashboard] = useState('');

  const selectedKind = Form.useWatch('sourceKind', bindingForm) as HrmsSourceKind | undefined;
  const selectedMetricRole = Form.useWatch('metricRole', bindingForm) as
    | HrmsMetricRole
    | undefined;
  const selectedShopScope = Form.useWatch('shopScope', bindingForm) as
    | HrmsShopScope
    | undefined;
  const selectedShopId = Form.useWatch('shopId', bindingForm) as string | undefined;
  const selectedDashboard = Form.useWatch('dashboardType', bindingForm) as string | undefined;
  const selectedApiSourceId = Form.useWatch('apiSourceId', bindingForm) as string | undefined;
  const selectedApiType = Form.useWatch('sourceType', apiForm) as string | undefined;

  const loadBase = useCallback(async () => {
    setLoading(true);
    try {
      const [bindingData, shopData, dashboardData, settings, allApiSources] = await Promise.all([
        hrmsApi.getBindings(),
        biApi.getShops({ limit: 200, offset: 0 }),
        biApi.getDashboardDefinitions(),
        hrmsApi.getSettings(),
        biApi.getApiSources({ limit: 200, offset: 0 }),
      ]);
      setBindings(bindingData);
      setShops(shopData.items || []);
      setDashboards(dashboardData.filter((item) => item.key !== 'overview'));
      setBindingApiSources(allApiSources.items || []);
      settingsForm.setFieldsValue({
        ...settings,
        bufferRate: Math.round(settings.bufferRate * 100),
        priceWeight: Math.round(settings.priceWeight * 100),
      });
      const firstShop = shopData.items?.[0]?.id || '';
      const firstDashboard =
        dashboardData.find((item) => item.key !== 'overview')?.key || '';
      setApiFilterShopId((value) => value || firstShop);
      setApiFilterDashboard((value) => value || firstDashboard);
    } finally {
      setLoading(false);
    }
  }, [settingsForm]);

  const loadApiSources = useCallback(async (shopId: string, dashboardType: string) => {
    if (!shopId || !dashboardType) {
      setApiSources([]);
      return;
    }
    try {
      const data = await biApi.getApiSources({
        shopId,
        dashboardType,
        limit: 200,
        offset: 0,
      });
      setApiSources(data.items || []);
    } catch {
      setApiSources([]);
    }
  }, []);

  useEffect(() => {
    void loadBase();
  }, [loadBase]);

  useEffect(() => {
    void loadApiSources(apiFilterShopId, apiFilterDashboard);
  }, [apiFilterShopId, apiFilterDashboard, loadApiSources]);

  const matchingApiSources = useMemo(() => {
    if (selectedKind !== 'external_api') return [];
    return bindingApiSources.filter((item) => item.isEnabled);
  }, [bindingApiSources, selectedKind]);

  const fieldOptions = useMemo(
    () =>
      sourceFields.map((field) => ({
        value: field.key,
        label:
          field.sample === undefined || field.sample === null || field.sample === ''
            ? field.label
            : `${field.label}（示例：${String(field.sample).slice(0, 24)}）`,
      })),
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

  const previewFields = async (overrides?: Partial<HrmsDataBinding>) => {
    const values = { ...bindingForm.getFieldsValue(), ...overrides };
    if (values.sourceKind === 'bi_dashboard' && !values.dashboardType) {
      message.warning('请先选择数据看板');
      return;
    }
    if (
      values.sourceKind === 'bi_dashboard' &&
      values.shopScope === 'selected' &&
      !values.shopId
    ) {
      message.warning('请先选择店铺');
      return;
    }
    if (values.sourceKind === 'external_api' && !values.apiSourceId) {
      message.warning('请先选择第三方 API');
      return;
    }
    setFieldsLoading(true);
    try {
      const data = await hrmsApi.getSourceFields({
        sourceKind: values.sourceKind,
        shopScope: values.metricRole === 'reception' ? 'all' : values.shopScope,
        shopId:
          values.sourceKind === 'bi_dashboard' &&
          values.shopScope === 'selected'
            ? values.shopId
            : undefined,
        dashboardType:
          values.sourceKind === 'bi_dashboard'
            ? values.dashboardType
            : undefined,
        apiSourceId:
          values.sourceKind === 'external_api'
            ? values.apiSourceId
            : undefined,
      });
      setSourceFields(data.fields);
      setFieldRecordCount(data.recordCount);
      if (!data.hasData) {
        message.info('当前来源尚无可用数据，请先上传看板数据或执行 API 同步');
      } else {
        message.success(
          `已读取 ${data.shopCount} 个店铺、识别 ${data.fields.length} 个字段`,
        );
      }
    } finally {
      setFieldsLoading(false);
    }
  };

  const openBindingModal = (binding?: HrmsDataBinding) => {
    setEditingBinding(binding || null);
    setSourceFields([]);
    setFieldRecordCount(0);
    bindingForm.setFieldsValue(
      binding
        ? {
            ...binding,
            apiSourceId: binding.apiSourceId || undefined,
            shopId:
              binding.shopScope === 'selected' ? binding.shopId : undefined,
            dateField: binding.dateField || '__recordDate',
            brandField: binding.brandField || '__groupKey',
          }
        : {
            name: '',
            sourceKind: 'bi_dashboard',
            metricRole: bindings.some(
              (item) => item.isEnabled && item.metricRole === 'business',
            )
              ? 'reception'
              : 'business',
            shopScope: 'all',
            shopId: undefined,
            dashboardType: dashboards[0]?.key,
            dateField: '__recordDate',
            brandField: '__groupKey',
            isEnabled: true,
          },
    );
    setBindingModalOpen(true);
    if (binding) {
      window.setTimeout(() => void previewFields(binding), 0);
    }
  };

  const saveBinding = async () => {
    const values = await bindingForm.validateFields();
    setSavingBinding(true);
    try {
      const payload = {
        ...values,
        apiSourceId:
          values.sourceKind === 'external_api' ? values.apiSourceId : null,
        shopScope:
          values.metricRole === 'reception' ? 'all' : values.shopScope,
        shopId:
          values.sourceKind === 'bi_dashboard' &&
          values.shopScope === 'selected'
            ? values.shopId
            : null,
        dashboardType:
          values.sourceKind === 'bi_dashboard'
            ? values.dashboardType
            : null,
      };
      if (editingBinding) {
        await hrmsApi.updateBinding(editingBinding.id, payload);
      } else {
        await hrmsApi.createBinding(payload);
      }
      message.success(editingBinding ? '数据接入项已更新' : '数据接入项已创建');
      setBindingModalOpen(false);
      await loadBase();
    } finally {
      setSavingBinding(false);
    }
  };

  const openApiModal = async (source?: BiApiSource) => {
    setEditingApiSource(source || null);
    if (source) {
      const detail = await biApi.getApiSource(source.id);
      apiForm.setFieldsValue({
        name: detail.name,
        sourceType: detail.sourceType,
        shopId: detail.shopId,
        dashboardType: detail.dashboardType,
        ...(detail.config || {}),
      });
    } else {
      apiForm.setFieldsValue({
        name: '',
        sourceType: 'feishu_cn',
        shopId: apiFilterShopId || shops[0]?.id,
        dashboardType: apiFilterDashboard || dashboards[0]?.key,
        method: 'GET',
        dataPath: 'data.rows',
      });
    }
    setApiModalOpen(true);
  };

  const buildApiConfig = (values: Record<string, unknown>) => {
    const keys = [
      'appId',
      'appSecret',
      'appToken',
      'tableId',
      'viewId',
      'appKey',
      'apiUrl',
      'accessToken',
      'method',
      'dataPath',
      'dateField',
    ];
    return Object.fromEntries(
      keys
        .filter((key) => values[key] !== undefined && values[key] !== '')
        .map((key) => [key, values[key]]),
    );
  };

  const saveApiSource = async () => {
    const values = await apiForm.validateFields();
    setSavingApi(true);
    try {
      const payload = {
        name: values.name,
        sourceType: values.sourceType,
        shopId: values.shopId,
        dashboardType: values.dashboardType,
        config: buildApiConfig(values),
        isEnabled: true,
      };
      if (editingApiSource) {
        await biApi.updateApiSource(editingApiSource.id, payload);
      } else {
        await biApi.createApiSource(payload);
      }
      message.success(editingApiSource ? 'API 连接已更新' : 'API 连接已创建');
      setApiModalOpen(false);
      setApiFilterShopId(values.shopId);
      setApiFilterDashboard(values.dashboardType);
      await loadApiSources(values.shopId, values.dashboardType);
    } finally {
      setSavingApi(false);
    }
  };

  const runApiAction = async (source: BiApiSource, action: 'test' | 'sync') => {
    setActionId(`${action}-${source.id}`);
    try {
      if (action === 'test') {
        const result = await biApi.testApiSource(source.id);
        Modal.info({
          title: '连接测试成功',
          width: 640,
          content: (
            <div style={{ marginTop: 12 }}>
              <Text>数据提供方：{result.provider}</Text>
              <br />
              <Text>预览记录：{result.recordCount} 条</Text>
              <Divider style={{ margin: '12px 0' }} />
              <Space wrap>
                {result.fields.map((field) => (
                  <Tag key={field}>{field}</Tag>
                ))}
              </Space>
            </div>
          ),
        });
      } else {
        const result = await biApi.syncApiSource(source.id);
        message.success(`同步完成，导入 ${result.recordCount} 条数据`);
        await Promise.all([
          loadApiSources(source.shopId, source.dashboardType),
          loadBase(),
        ]);
      }
    } finally {
      setActionId('');
    }
  };

  const saveSettings = async () => {
    const values = await settingsForm.validateFields();
    await hrmsApi.updateSettings({
      dailyHistoryDays: values.dailyHistoryDays,
      monthlyHistoryDays: values.monthlyHistoryDays,
      maxPerPerson: values.maxPerPerson,
      bufferRate: values.bufferRate / 100,
      priceWeight: values.priceWeight / 100,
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
            {record.sourceKind === 'external_api'
              ? record.apiSource?.name || '第三方 API'
              : `${record.shopScope === 'all' ? '全部店铺' : record.shop?.name || '指定店铺'} / ${
                  record.dashboard?.name || record.dashboardType
                }`}
          </Text>
        </Space>
      ),
    },
    {
      title: '指标用途',
      dataIndex: 'metricRole',
      width: 130,
      render: (value: HrmsMetricRole) => (
        <Tag color={metricRoleMeta[value]?.color || 'default'}>
          {metricRoleMeta[value]?.label || value}
        </Tag>
      ),
    },
    {
      title: '来源',
      dataIndex: 'sourceKind',
      width: 120,
      render: (value: HrmsSourceKind) => (
        <Tag color={sourceKindMeta[value].color}>{sourceKindMeta[value].label}</Tag>
      ),
    },
    {
      title: '接入状态',
      dataIndex: 'apiSource',
      width: 180,
      render: (source: HrmsDataBinding['apiSource']) =>
        source ? (
          <Space direction="vertical" size={0}>
            <Text>{source.name}</Text>
            <Tag
              color={
                source.syncStatus === 'success'
                  ? 'success'
                  : source.syncStatus === 'failed'
                    ? 'error'
                    : 'default'
              }
            >
              {source.syncStatus === 'success'
                ? `已同步 ${source.lastSyncCount} 条`
                : source.syncStatus === 'failed'
                  ? '同步失败'
                  : '等待同步'}
            </Tag>
          </Space>
        ) : (
          <Tag color="success">读取看板最新数据</Tag>
        ),
    },
    {
      title: '指标字段',
      key: 'fields',
      render: (_: unknown, record: HrmsDataBinding) => (
        <Space wrap size={[4, 4]}>
          {record.metricRole !== 'reception' && (
            <>
              <Tag>销售额：{record.salesField}</Tag>
              <Tag>订单：{record.ordersField || '未配置'}</Tag>
            </>
          )}
          {record.metricRole !== 'business' && (
            <Tag color="green">全店接待：{record.receptionField}</Tag>
          )}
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
            void hrmsApi
              .updateBinding(record.id, { isEnabled: checked })
              .then(loadBase)
          }
        />
      ),
    },
    {
      title: '操作',
      key: 'actions',
      width: 190,
      render: (_: unknown, record: HrmsDataBinding) => (
        <Space>
          {record.apiSourceId && (
            <Button
              type="text"
              icon={<CloudSyncOutlined />}
              title="同步"
              loading={actionId === `binding-${record.id}`}
              onClick={async () => {
                setActionId(`binding-${record.id}`);
                try {
                  const result = await hrmsApi.syncBinding(record.id);
                  message.success(`同步完成，导入 ${result.recordCount} 条数据`);
                  await loadBase();
                } finally {
                  setActionId('');
                }
              }}
            />
          )}
          <Button
            type="text"
            icon={<EditOutlined />}
            title="编辑"
            onClick={() => openBindingModal(record)}
          />
          <Popconfirm
            title="删除数据接入项"
            description="只删除 HRMS 接入配置，不会删除看板或 API 原始数据。"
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

  const apiColumns = [
    {
      title: '连接名称',
      dataIndex: 'name',
      render: (value: string, record: BiApiSource) => (
        <Space direction="vertical" size={0}>
          <Text strong>{value}</Text>
          <Text type="secondary" style={{ fontSize: 12 }}>
            {apiTypeLabels[record.sourceType] || record.sourceType}
          </Text>
        </Space>
      ),
    },
    {
      title: '同步状态',
      dataIndex: 'syncStatus',
      width: 150,
      render: (value: string, record: BiApiSource) => (
        <Space direction="vertical" size={0}>
          <Tag color={value === 'success' ? 'success' : value === 'failed' ? 'error' : 'default'}>
            {value === 'success' ? '连接正常' : value === 'failed' ? '同步失败' : '待同步'}
          </Tag>
          {record.lastSyncAt && (
            <Text type="secondary" style={{ fontSize: 12 }}>
              {new Date(record.lastSyncAt).toLocaleString('zh-CN')}
            </Text>
          )}
        </Space>
      ),
    },
    {
      title: '最近同步',
      dataIndex: 'lastSyncCount',
      width: 110,
      render: (value: number) => `${value || 0} 条`,
    },
    {
      title: '操作',
      key: 'actions',
      width: 260,
      render: (_: unknown, record: BiApiSource) => (
        <Space>
          <Button
            icon={<LinkOutlined />}
            loading={actionId === `test-${record.id}`}
            onClick={() => void runApiAction(record, 'test')}
          >
            测试
          </Button>
          <Button
            icon={<CloudSyncOutlined />}
            loading={actionId === `sync-${record.id}`}
            onClick={() => void runApiAction(record, 'sync')}
          >
            同步
          </Button>
          <Button
            type="text"
            icon={<EditOutlined />}
            title="编辑连接"
            onClick={() => void openApiModal(record)}
          />
        </Space>
      ),
    },
  ];

  const bindingsTab = (
    <>
      <Alert
        type="info"
        showIcon
        message="销售数据与全店接待量分开接入"
        description="销售/订单来源负责店铺和品牌结构；全店接待量来源始终汇总全部店铺。两类来源都可以独立选择数据看板或第三方 API。"
        style={{ marginBottom: 14 }}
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
        scroll={{ x: 1120 }}
      />
    </>
  );

  const apiTab = (
    <>
      <Alert
        type="info"
        showIcon
        message="API 凭据统一在这里维护"
        description="第三方 API 与数据看板是并列的接入方式。这里维护连接和同步落库位置，HRMS 接入项只需直接选择 API，不再要求同时选择店铺和看板。敏感字段仅脱敏回显。"
        style={{ marginBottom: 14 }}
      />
      <div className="hrms-section-heading">
        <Space wrap>
          <ServhubSelect
            value={apiFilterShopId || undefined}
            placeholder="选择店铺"
            style={{ width: 180 }}
            options={shops.map((item) => ({ value: item.id, label: item.name }))}
            onChange={setApiFilterShopId}
          />
          <ServhubSelect
            value={apiFilterDashboard || undefined}
            placeholder="选择数据看板"
            style={{ width: 180 }}
            options={dashboards.map((item) => ({ value: item.key, label: item.name }))}
            onChange={setApiFilterDashboard}
          />
        </Space>
        <Button type="primary" icon={<ApiOutlined />} onClick={() => void openApiModal()}>
          新增 API 连接
        </Button>
      </div>
      <Table
        rowKey="id"
        columns={apiColumns}
        dataSource={apiSources}
        pagination={false}
        scroll={{ x: 760 }}
      />
    </>
  );

  const settingsTab = (
    <div style={{ maxWidth: 720 }}>
      <Alert
        type="info"
        showIcon
        message="这里设置系统默认值，测算时仍可临时调整"
        style={{ marginBottom: 18 }}
      />
      <Form form={settingsForm} layout="vertical">
        <Form.Item name="dailyHistoryDays" label="日/周维度历史窗口">
          <InputNumber min={7} max={365} suffix="天" style={{ width: '100%' }} />
        </Form.Item>
        <Form.Item name="monthlyHistoryDays" label="月维度历史窗口">
          <InputNumber min={14} max={730} suffix="天" style={{ width: '100%' }} />
        </Form.Item>
        <Form.Item name="maxPerPerson" label="默认单人每日接待上限">
          <InputNumber min={1} suffix="人次" style={{ width: '100%' }} />
        </Form.Item>
        <Form.Item name="priceWeight" label="默认客单价法权重">
          <InputNumber min={0} max={100} suffix="%" style={{ width: '100%' }} />
        </Form.Item>
        <Form.Item name="bufferRate" label="默认弹性缓冲">
          <InputNumber min={0} max={100} suffix="%" style={{ width: '100%' }} />
        </Form.Item>
        <Button type="primary" icon={<SaveOutlined />} onClick={() => void saveSettings()}>
          保存测算参数
        </Button>
      </Form>
    </div>
  );

  return (
    <div className="hrms-page">
      <div className="hrms-page-header">
        <div>
          <Title level={3} className="hrms-page-title">
            数据接入
          </Title>
          <Text className="hrms-page-subtitle">
            分别接入销售/订单数据和全店接待量，来源可选择数据看板或第三方 API
          </Text>
        </div>
      </div>

      <Tabs
        defaultActiveKey="sources"
        items={[
          { key: 'sources', label: '接入配置', children: bindingsTab },
          { key: 'apis', label: '第三方 API', children: apiTab },
          {
            key: 'settings',
            label: '测算参数',
            children: settingsTab,
            forceRender: true,
          },
        ]}
      />

      <Modal
        title={editingBinding ? '编辑数据接入' : '新增数据接入'}
        open={bindingModalOpen}
        forceRender
        width={760}
        onCancel={() => setBindingModalOpen(false)}
        onOk={() => void saveBinding()}
        confirmLoading={savingBinding}
        okText="保存接入"
      >
        <Form form={bindingForm} layout="vertical">
          <Form.Item
            name="name"
            label="接入名称"
            rules={[{ required: true, message: '请输入接入名称' }]}
          >
            <Input placeholder="例如：全部店铺销售数据" />
          </Form.Item>
          <Space size={24} align="start" wrap>
            <Form.Item
              name="metricRole"
              label="接入内容"
              rules={[{ required: true }]}
            >
              <Segmented
                options={[
                  { value: 'business', label: '销售与订单' },
                  { value: 'reception', label: '全店接待量' },
                  ...(editingBinding?.metricRole === 'combined'
                    ? [{ value: 'combined', label: '兼容旧配置' }]
                    : []),
                ]}
                onChange={(value) => {
                  if (value === 'reception') {
                    bindingForm.setFieldValue('shopScope', 'all');
                  }
                  setSourceFields([]);
                }}
              />
            </Form.Item>
            <Form.Item
              name="sourceKind"
              label="接入方式"
              rules={[{ required: true }]}
            >
              <Segmented
                options={[
                  { value: 'bi_dashboard', label: '数据看板' },
                  { value: 'external_api', label: '第三方 API' },
                ]}
                onChange={() => {
                  bindingForm.setFieldsValue({ apiSourceId: undefined });
                  setSourceFields([]);
                }}
              />
            </Form.Item>
          </Space>

          {selectedKind === 'bi_dashboard' ? (
            <>
              <Space size={12} align="start" wrap>
                <Form.Item
                  name="dashboardType"
                  label="选择数据看板"
                  rules={[{ required: true, message: '请选择数据看板' }]}
                  style={{ width: 260 }}
                >
                  <ServhubSelect
                    options={dashboards.map((item) => ({
                      value: item.key,
                      label: item.name,
                    }))}
                    onChange={() => setSourceFields([])}
                  />
                </Form.Item>
                {selectedMetricRole !== 'reception' && (
                  <Form.Item
                    name="shopScope"
                    label="店铺范围"
                    rules={[{ required: true }]}
                  >
                    <Segmented
                      options={[
                        { value: 'all', label: '全部店铺' },
                        { value: 'selected', label: '指定店铺' },
                      ]}
                      onChange={() => setSourceFields([])}
                    />
                  </Form.Item>
                )}
                {selectedMetricRole !== 'reception' &&
                  selectedShopScope === 'selected' && (
                    <Form.Item
                      name="shopId"
                      label="指定店铺"
                      rules={[{ required: true, message: '请选择店铺' }]}
                      style={{ width: 240 }}
                    >
                      <ServhubSelect
                        options={shops.map((item) => ({
                          value: item.id,
                          label: item.name,
                        }))}
                        onChange={() => setSourceFields([])}
                      />
                    </Form.Item>
                  )}
              </Space>
              {selectedMetricRole === 'reception' && (
                <Alert
                  type="success"
                  showIcon
                  message="接待量固定读取全部店铺"
                  description="系统按日期汇总每个店铺最新数据集中的接待量，不使用单一店铺口径。"
                  style={{ marginBottom: 16 }}
                />
              )}
            </>
          ) : (
            <Form.Item
              name="apiSourceId"
              label="选择第三方 API"
              rules={[{ required: true, message: '请选择第三方 API' }]}
            >
              <ServhubSelect
                options={matchingApiSources.map((item) => ({
                  value: item.id,
                  label: `${item.name}（${apiTypeLabels[item.sourceType] || item.sourceType}）`,
                }))}
                placeholder={
                  matchingApiSources.length
                    ? '直接选择一个已配置的 API'
                    : '请先在“第三方 API”页签创建连接'
                }
                onChange={() => setSourceFields([])}
              />
            </Form.Item>
          )}
          <Button
            icon={<ReloadOutlined />}
            loading={fieldsLoading}
            disabled={
              !selectedKind ||
              (selectedKind === 'bi_dashboard' &&
                (!selectedDashboard ||
                  (selectedShopScope === 'selected' && !selectedShopId))) ||
              (selectedKind === 'external_api' && !selectedApiSourceId)
            }
            onClick={() => void previewFields()}
          >
            读取可用字段
          </Button>
          {sourceFields.length > 0 && (
            <Tag color="success" style={{ marginLeft: 8 }}>
              已读取 {fieldRecordCount} 条预览记录
            </Tag>
          )}

          <Divider orientation="left">指标字段配置</Divider>
          <Space size={12} align="start" wrap>
            <Form.Item name="dateField" label="日期字段" style={{ width: 220 }}>
              <ServhubSelect showSearch options={fieldOptions} placeholder="默认记录日期" />
            </Form.Item>
            {selectedMetricRole !== 'reception' && (
              <>
                <Form.Item
                  name="brandField"
                  label="品牌/业务线字段"
                  style={{ width: 220 }}
                >
                  <ServhubSelect
                    showSearch
                    allowClear
                    options={fieldOptions}
                    placeholder="可选"
                  />
                </Form.Item>
                <Form.Item
                  name="salesField"
                  label="销售额字段"
                  rules={[{ required: true, message: '请选择销售额字段' }]}
                  style={{ width: 220 }}
                >
                  <ServhubSelect showSearch options={numericFieldOptions} placeholder="必填" />
                </Form.Item>
                <Form.Item name="ordersField" label="订单量字段" style={{ width: 220 }}>
                  <ServhubSelect
                    showSearch
                    allowClear
                    options={numericFieldOptions}
                    placeholder="客单价法需要"
                  />
                </Form.Item>
              </>
            )}
            {selectedMetricRole !== 'business' && (
              <Form.Item
                name="receptionField"
                label="全店接待量字段"
                rules={[{ required: true, message: '请选择接待量字段' }]}
                style={{ width: 220 }}
              >
                <ServhubSelect showSearch options={numericFieldOptions} placeholder="必填" />
              </Form.Item>
            )}
            <Form.Item name="isEnabled" label="参与测算" valuePropName="checked">
              <Switch />
            </Form.Item>
          </Space>
        </Form>
      </Modal>

      <Modal
        title={editingApiSource ? '编辑 API 连接' : '新增 API 连接'}
        open={apiModalOpen}
        forceRender
        width={720}
        onCancel={() => setApiModalOpen(false)}
        onOk={() => void saveApiSource()}
        confirmLoading={savingApi}
        okText="保存连接"
      >
        <Form form={apiForm} layout="vertical" autoComplete="off">
          <Space size={12} align="start" style={{ width: '100%' }}>
            <Form.Item
              name="name"
              label="连接名称"
              rules={[{ required: true, message: '请输入连接名称' }]}
              style={{ width: 220 }}
            >
              <Input placeholder="例如：客服业务飞书表" />
            </Form.Item>
            <Form.Item
              name="sourceType"
              label="API 类型"
              rules={[{ required: true }]}
              style={{ width: 220 }}
            >
              <ServhubSelect
                disabled={Boolean(editingApiSource)}
                options={[
                  { value: 'feishu_base', label: '飞书多维表格（兼容）' },
                  { value: 'feishu_cn', label: '飞书中国版' },
                  { value: 'lark_global', label: 'Lark 国际版' },
                  { value: 'dingtalk_docs', label: '钉钉文档' },
                  { value: 'tencent_docs', label: '腾讯文档' },
                  { value: 'http_api', label: '通用 HTTP API' },
                ]}
              />
            </Form.Item>
          </Space>
          <Space size={12} align="start" style={{ width: '100%' }}>
            <Form.Item
              name="shopId"
              label="归属店铺"
              rules={[{ required: true }]}
              style={{ width: 260 }}
            >
              <ServhubSelect
                disabled={Boolean(editingApiSource)}
                options={shops.map((item) => ({ value: item.id, label: item.name }))}
              />
            </Form.Item>
            <Form.Item
              name="dashboardType"
              label="写入数据看板"
              rules={[{ required: true }]}
              style={{ width: 260 }}
            >
              <ServhubSelect
                disabled={Boolean(editingApiSource)}
                options={dashboards.map((item) => ({
                  value: item.key,
                  label: item.name,
                }))}
              />
            </Form.Item>
          </Space>

          {(selectedApiType === 'feishu_base'
            || selectedApiType === 'feishu_cn'
            || selectedApiType === 'lark_global') && (
            <>
              <Divider orientation="left">飞书开放平台</Divider>
              <Space size={12} align="start" wrap>
                <Form.Item name="appId" label="App ID" rules={[{ required: true }]}>
                  <Input style={{ width: 300 }} autoComplete="off" />
                </Form.Item>
                <Form.Item name="appSecret" label="App Secret" rules={[{ required: true }]}>
                  <Input.Password style={{ width: 300 }} autoComplete="new-password" />
                </Form.Item>
                <Form.Item name="appToken" label="多维表格 App Token" rules={[{ required: true }]}>
                  <Input style={{ width: 300 }} autoComplete="off" />
                </Form.Item>
                <Form.Item name="tableId" label="数据表 ID" rules={[{ required: true }]}>
                  <Input style={{ width: 300 }} />
                </Form.Item>
                <Form.Item name="viewId" label="视图 ID（可选）">
                  <Input style={{ width: 300 }} />
                </Form.Item>
                <Form.Item name="dateField" label="同步日期字段（可选）">
                  <Input style={{ width: 300 }} placeholder="例如：日期" />
                </Form.Item>
              </Space>
            </>
          )}

          {selectedApiType === 'dingtalk_docs' && (
            <>
              <Divider orientation="left">钉钉开放平台</Divider>
              <Space size={12} align="start" wrap>
                <Form.Item name="appKey" label="App Key" rules={[{ required: true }]}>
                  <Input style={{ width: 300 }} autoComplete="off" />
                </Form.Item>
                <Form.Item name="appSecret" label="App Secret" rules={[{ required: true }]}>
                  <Input.Password style={{ width: 300 }} autoComplete="new-password" />
                </Form.Item>
                <Form.Item
                  name="apiUrl"
                  label="文档数据 API 地址"
                  rules={[{ required: true }, { type: 'url', message: '请输入有效 URL' }]}
                >
                  <Input style={{ width: 612 }} placeholder="https://api.dingtalk.com/..." />
                </Form.Item>
                <Form.Item name="dataPath" label="记录数组路径">
                  <Input style={{ width: 300 }} placeholder="data.rows" />
                </Form.Item>
                <Form.Item name="dateField" label="同步日期字段（可选）">
                  <Input style={{ width: 300 }} />
                </Form.Item>
              </Space>
            </>
          )}

          {(selectedApiType === 'http_api' || selectedApiType === 'tencent_docs') && (
            <>
              <Divider orientation="left">
                {selectedApiType === 'tencent_docs' ? '腾讯文档 API' : '通用 API'}
              </Divider>
              <Form.Item
                name="apiUrl"
                label="API 地址"
                rules={[{ required: true }, { type: 'url', message: '请输入有效 URL' }]}
              >
                <Input placeholder="https://api.example.com/data" />
              </Form.Item>
              <Space size={12} align="start">
                <Form.Item name="method" label="请求方式">
                  <ServhubSelect
                    style={{ width: 160 }}
                    options={['GET', 'POST'].map((value) => ({ value, label: value }))}
                  />
                </Form.Item>
                <Form.Item
                  name="accessToken"
                  label={`访问令牌${selectedApiType === 'tencent_docs' ? '' : '（可选）'}`}
                  rules={
                    selectedApiType === 'tencent_docs'
                      ? [{ required: true, message: '请输入访问令牌' }]
                      : []
                  }
                >
                  <Input.Password style={{ width: 260 }} autoComplete="new-password" />
                </Form.Item>
                <Form.Item name="dataPath" label="记录数组路径">
                  <Input style={{ width: 180 }} placeholder="data.rows" />
                </Form.Item>
              </Space>
            </>
          )}
        </Form>
      </Modal>
    </div>
  );
}
