import { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { Tabs,
  Card,
  Table,
  Button,
  Space,
  Modal,
  Form,
  Input,
  Switch,
  Popconfirm,
  message,
  Tag,
  Row,
  Col,
  InputNumber,
  Typography,
  Alert,
  Spin,
  Tooltip,
  Divider,
  Segmented, } from 'antd';
import {
  PlusOutlined,
  EditOutlined,
  DeleteOutlined,
  ShopOutlined,
  SwapOutlined,
  AlertOutlined,
  LayoutOutlined,
  LinkOutlined,
  StarOutlined,
  StarFilled,
  DatabaseOutlined,
  ExperimentOutlined,
  SyncOutlined,
  UploadOutlined,
} from '@ant-design/icons';
import {
  biApi,
  entitiesApi,
  type BiDashboardDefinition,
  type BiFieldMapping,
  type BiDataset,
  type EntityDef,
} from '../../api';
import UploadModal from './components/UploadModal';
import ServhubSelect from '../../components/ServhubSelect';
import { useAuthStore } from '../../stores/auth';

const { Title, Text } = Typography;

// 字段类型：覆盖 BI 里常见的数据语义，统计时后端按数值/日期/布尔/文本四类归一
const BI_FIELD_TYPE_OPTIONS = [
  { value: 'string', label: '文本' },
  { value: 'text', label: '长文本' },
  { value: 'number', label: '数值' },
  { value: 'integer', label: '整数' },
  { value: 'decimal', label: '小数' },
  { value: 'percent', label: '百分比' },
  { value: 'currency', label: '金额' },
  { value: 'date', label: '日期' },
  { value: 'datetime', label: '日期时间' },
  { value: 'time', label: '时间' },
  { value: 'month', label: '年月' },
  { value: 'boolean', label: '布尔' },
  { value: 'enum', label: '枚举' },
  { value: 'id', label: '编号' },
  { value: 'url', label: '链接' },
  { value: 'email', label: '邮箱' },
  { value: 'phone', label: '电话' },
];
const BI_FIELD_TYPE_LABELS: Record<string, string> = Object.fromEntries(
  BI_FIELD_TYPE_OPTIONS.map((option) => [option.value, option.label]),
);

interface Shop {
  id: string;
  name: string;
  shopKey?: string;
  platform: string;
  status: string;
  projectId?: string | null;
  projectName?: string | null;
  config?: Record<string, unknown>;
  createdAt: string;
  updatedAt: string;
}

interface AnomalyRule {
  id: string;
  shopId: string;
  dashboardType: string;
  fieldKey: string;
  ruleName: string;
  conditionType: string;
  threshold: number;
  direction: string;
  minValue: number;
  isEnabled: boolean;
  sortOrder: number;
}

interface DashboardLayout {
  id: string;
  shopId: string;
  dashboardType: string;
  name: string;
  isDefault: boolean;
  widgets?: any[];
  layout?: Record<string, unknown>;
  createdAt: string;
  updatedAt: string;
}

interface DataSource {
  id: string;
  shopId: string;
  dashboardType: string;
  sourceType: string;
  name: string;
  config: Record<string, unknown>;
  syncStatus: string;
  lastSyncAt?: string;
  lastSyncCount: number;
  lastError?: string;
  isEnabled: boolean;
}

const BUILTIN_DASHBOARD_TYPE_OPTIONS = [
  { value: 'operation', label: '运营看板' },
  { value: 'service', label: '客服看板' },
];

const PLATFORM_OPTIONS = [
  { value: 'tmall', label: '天猫' },
  { value: 'taobao', label: '淘宝' },
  { value: 'jd', label: '京东' },
  { value: 'pdd', label: '拼多多' },
  { value: 'douyin', label: '抖音' },
  { value: 'other', label: '其他' },
];

const AGGREGATION_OPTIONS = [
  { value: 'sum', label: '求和' },
  { value: 'avg', label: '平均值' },
  { value: 'count', label: '计数' },
  { value: 'max', label: '最大值' },
  { value: 'min', label: '最小值' },
];

const AGGREGATION_LABELS = Object.fromEntries(
  AGGREGATION_OPTIONS.map((item) => [item.value, item.label]),
) as Record<string, string>;

export default function BiConfig() {
  const [activeTab, setActiveTab] = useState('shops');
  const [loading, setLoading] = useState(false);

  const [shops, setShops] = useState<Shop[]>([]);
  const [fieldMappings, setFieldMappings] = useState<BiFieldMapping[]>([]);
  const [anomalyRules, setAnomalyRules] = useState<AnomalyRule[]>([]);
  const [layouts, setLayouts] = useState<DashboardLayout[]>([]);
  const [dataSources, setDataSources] = useState<DataSource[]>([]);
  const [dashboardDefinitions, setDashboardDefinitions] = useState<BiDashboardDefinition[]>([]);
  const [datasets, setDatasets] = useState<BiDataset[]>([]);
  // 管理员模板下发：开启后未自定义布局的账号默认继承管理员模板
  const [templateSetting, setTemplateSetting] = useState<{ adminTemplateEnabled: boolean; updatedAt: string | null } | null>(null);
  const [templateSaving, setTemplateSaving] = useState(false);
  const isAdmin = useAuthStore((state) => state.hasRole('admin'));
  const [internalEntities, setInternalEntities] = useState<EntityDef[]>([]);
  const [datasetsLoading, setDatasetsLoading] = useState(false);
  const [datasetUploadOpen, setDatasetUploadOpen] = useState(false);

  useEffect(() => {
    void biApi.getLayoutSettings().then(setTemplateSetting).catch(() => undefined);
  }, []);

  const handleToggleTemplate = async (enabled: boolean) => {
    setTemplateSaving(true);
    try {
      const next = await biApi.updateLayoutSettings(enabled);
      setTemplateSetting(next);
      message.success(
        enabled
          ? '已开启：未自定义过布局的账号将默认使用管理员模板'
          : '已关闭：各账号继续使用自己的布局',
      );
    } catch {
      message.error('设置保存失败，请重试');
    } finally {
      setTemplateSaving(false);
    }
  };

  const [shopModalOpen, setShopModalOpen] = useState(false);
  const [editingShop, setEditingShop] = useState<Shop | null>(null);
  const [shopForm] = Form.useForm();
  const [projectOptions, setProjectOptions] = useState<Array<{ value: string; label: string }>>([]);
  const [shopProjectFilter, setShopProjectFilter] = useState<string>('');

  const [mappingModalOpen, setMappingModalOpen] = useState(false);
  const [editingMapping, setEditingMapping] = useState<BiFieldMapping | null>(null);
  const [mappingForm] = Form.useForm();
  const [mappingShopId, setMappingShopId] = useState('');
  // 只在首次加载店铺时自动带入第一个店铺；此后用户清空应被尊重，不再反复回填
  const shopAutoSelectedRef = useRef(false);
  const [mappingDashboardType, setMappingDashboardType] = useState('operation');
  // 数据源归属方式：按店铺 / 按项目（项目模式由后端自动创建项目级承载店铺）
  // 显式切换，避免依赖「是否选中店铺」这种隐式条件把项目入口藏起来
  const [dataSourceOwnerMode, setDataSourceOwnerMode] = useState<'shop' | 'project'>('shop');
  const [dataSourceProjectId, setDataSourceProjectId] = useState('');

  // 维度字段映射：店铺名称（运营看板）/ 客服名称、客服工号（客服看板）
  const [dimensionDashboardType, setDimensionDashboardType] = useState('operation');
  const [dimensionProjectId, setDimensionProjectId] = useState('');
  const [dimensionMapping, setDimensionMapping] = useState<Record<string, string>>({});
  const [dimensionFields, setDimensionFields] = useState<string[]>([]);
  const [dimensionLoading, setDimensionLoading] = useState(false);
  const [dimensionSaving, setDimensionSaving] = useState(false);

  const [anomalyModalOpen, setAnomalyModalOpen] = useState(false);
  const [editingAnomaly, setEditingAnomaly] = useState<AnomalyRule | null>(null);
  const [anomalyForm] = Form.useForm();

  const [dataSourceModalOpen, setDataSourceModalOpen] = useState(false);
  const [editingDataSource, setEditingDataSource] = useState<DataSource | null>(null);
  const [dataSourceForm] = Form.useForm();
  const selectedSourceType = Form.useWatch('sourceType', dataSourceForm);
  const selectedInternalEntityName = Form.useWatch(['config', 'entityName'], dataSourceForm);
  const [syncingSourceId, setSyncingSourceId] = useState('');
  const [testingSourceId, setTestingSourceId] = useState('');

  const [dashboardModalOpen, setDashboardModalOpen] = useState(false);
  const [editingDashboard, setEditingDashboard] = useState<BiDashboardDefinition | null>(null);
  const [dashboardForm] = Form.useForm();

  const dashboardTypeOptions = useMemo(
    () => dashboardDefinitions.length
      ? dashboardDefinitions
        .filter((item) => item.key !== 'overview')
        .map((item) => ({
          value: item.key,
          label: item.name,
          disabled: !item.isActive,
        }))
      : BUILTIN_DASHBOARD_TYPE_OPTIONS,
    [dashboardDefinitions],
  );

  const selectedInternalEntity = useMemo(
    () => internalEntities.find((entity) => entity.name === selectedInternalEntityName),
    [internalEntities, selectedInternalEntityName],
  );
  const internalEntityFieldOptions = useMemo(() => {
    const options = [
      { value: 'id', label: '记录 ID（系统）', type: 'varchar' },
      { value: 'name', label: '记录名称（系统）', type: 'varchar' },
      { value: 'createdAt', label: '创建时间（系统）', type: 'datetime' },
      { value: 'updatedAt', label: '更新时间（系统）', type: 'datetime' },
      ...(selectedInternalEntity?.fields ?? []).map((field) => ({
        value: field.name,
        label: `${field.label}（${field.name}）`,
        type: field.type,
      })),
    ];
    return Array.from(new Map(options.map((option) => [option.value, option])).values());
  }, [selectedInternalEntity]);
  const internalDateFieldOptions = internalEntityFieldOptions.filter((option) =>
    option.type === 'date' || option.type === 'datetime',
  );

  const loadShops = useCallback(async () => {
    try {
      const res = await biApi.getShops({ page: 1, pageSize: 200 });
      const items = res.items || [];
      setShops(items);
      // 只有首次加载才自动带入第一个店铺（兼容原有默认行为）。
      // 刷新店铺列表（如按项目添加后）不再覆盖用户的选择，用户主动清空也能保持为空。
      if (items.length && !shopAutoSelectedRef.current) {
        shopAutoSelectedRef.current = true;
        setMappingShopId((current) => current || items[0].id);
      }
    } catch {}
  }, []);

  const loadDimensionMapping = useCallback(async () => {
    setDimensionLoading(true);
    try {
      const data = await biApi.getDimensionMappings({
        dashboardType: dimensionDashboardType,
        ...(dimensionProjectId ? { projectId: dimensionProjectId } : {}),
      });
      setDimensionMapping(data.mapping ?? {});
      setDimensionFields(data.fields ?? []);
    } catch {
      setDimensionMapping({});
      setDimensionFields([]);
    } finally {
      setDimensionLoading(false);
    }
  }, [dimensionDashboardType, dimensionProjectId]);

  useEffect(() => {
    if (activeTab === 'dimensions') void loadDimensionMapping();
  }, [activeTab, loadDimensionMapping]);

  const handleSaveDimensionMapping = async () => {
    setDimensionSaving(true);
    try {
      const data = await biApi.saveDimensionMappings({
        dashboardType: dimensionDashboardType,
        ...(dimensionProjectId ? { projectId: dimensionProjectId } : {}),
        mapping: {
          shopName: dimensionMapping.shopName ?? null,
          agentName: dimensionMapping.agentName ?? null,
          agentId: dimensionMapping.agentId ?? null,
        },
      });
      setDimensionMapping(data.mapping ?? {});
      setDimensionFields(data.fields ?? []);
      message.success('维度映射已保存');
    } catch (e) {
      message.error(e instanceof Error ? e.message : '保存维度映射失败');
    } finally {
      setDimensionSaving(false);
    }
  };

  const loadFieldMappings = useCallback(async () => {
    if (!mappingShopId) {
      setFieldMappings([]);
      return;
    }
    try {
      const data = await biApi.getFieldMappings({
        shopId: mappingShopId,
        dashboardType: mappingDashboardType,
      });
      setFieldMappings(Array.isArray(data) ? data : []);
    } catch {
      setFieldMappings([]);
    }
  }, [mappingShopId, mappingDashboardType]);

  const loadAnomalyRules = useCallback(async () => {
    if (!mappingShopId) {
      setAnomalyRules([]);
      return;
    }
    try {
      const data = await biApi.getAnomalyRules({
        shopId: mappingShopId,
        dashboardType: mappingDashboardType,
      });
      setAnomalyRules(Array.isArray(data) ? data : []);
    } catch {
      setAnomalyRules([]);
    }
  }, [mappingShopId, mappingDashboardType]);

  const loadLayouts = useCallback(async () => {
    if (!mappingShopId) {
      setLayouts([]);
      return;
    }
    try {
      const res = await biApi.getLayouts({
        shopId: mappingShopId,
        dashboardType: mappingDashboardType,
      });
      setLayouts(Array.isArray(res) ? res : res.items || []);
    } catch {
      setLayouts([]);
    }
  }, [mappingShopId, mappingDashboardType]);

  const loadDataSources = useCallback(async () => {
    // 项目模式下数据源挂在系统自动创建的项目级承载店铺下，
    // 若仍按当前选中的店铺过滤，刚添加的项目数据源会「看不见」，因此展示全部。
    try {
      const res = await biApi.getApiSources({
        ...(dataSourceOwnerMode === 'shop' && mappingShopId ? { shopId: mappingShopId } : {}),
        dashboardType: mappingDashboardType,
        limit: 100,
        offset: 0,
      });
      setDataSources(res.items || []);
    } catch {
      setDataSources([]);
    }
  }, [mappingShopId, mappingDashboardType, dataSourceOwnerMode]);

  const loadDatasets = useCallback(async () => {
    if (!mappingShopId) {
      setDatasets([]);
      return;
    }
    setDatasetsLoading(true);
    try {
      const res = await biApi.getDatasets({
        shopId: mappingShopId,
        dashboardType: mappingDashboardType,
        page: 1,
        pageSize: 100,
      });
      setDatasets(res.items || []);
    } catch {
      setDatasets([]);
    } finally {
      setDatasetsLoading(false);
    }
  }, [mappingShopId, mappingDashboardType]);

  const loadDashboardDefinitions = useCallback(async () => {
    try {
      const items = await biApi.getDashboardDefinitions({ includeInactive: true });
      setDashboardDefinitions(items);
    } catch {
      setDashboardDefinitions([]);
    }
  }, []);

  const loadInternalEntities = useCallback(async () => {
    try {
      const result = await entitiesApi.accessible({ pageSize: 200 });
      setInternalEntities(result.items ?? []);
    } catch {
      setInternalEntities([]);
    }
  }, []);

  useEffect(() => {
    setLoading(true);
    Promise.all([loadShops(), loadLayouts(), loadDashboardDefinitions(), loadInternalEntities()])
      .finally(() => setLoading(false));
  }, [loadShops, loadLayouts, loadDashboardDefinitions, loadInternalEntities]);

  useEffect(() => {
    loadFieldMappings();
  }, [loadFieldMappings]);

  useEffect(() => {
    loadAnomalyRules();
  }, [loadAnomalyRules]);

  useEffect(() => {
    loadDataSources();
  }, [loadDataSources]);

  useEffect(() => {
    loadDatasets();
  }, [loadDatasets]);

  useEffect(() => {
    if (shops.length === 0) {
      if (mappingShopId) setMappingShopId('');
      return;
    }
    // 仅在「已选中但该项目/店铺已被删除」时回退，避免把用户主动清空的空值又填回去
    if (mappingShopId && !shops.some((s) => s.id === mappingShopId)) {
      setMappingShopId(shops[0].id);
    }
  }, [shops, mappingShopId]);

  // 项目模式：店铺归属项目，进入配置页即加载项目选项
  useEffect(() => {
    biApi.getProjectOptions().then(setProjectOptions).catch(() => undefined);
  }, []);

  const openShopModal = (shop?: Shop) => {
    biApi.getProjectOptions().then(setProjectOptions).catch(() => message.warning('项目列表加载失败，请稍后重试'));
    setEditingShop(shop || null);
    shopForm.setFieldsValue({
      ...(shop || {}),
      platform: shop?.platform || 'tmall',
      status: shop?.status || 'active',
      allowCustomDashboardLayout: shop?.config?.allowCustomDashboardLayout ?? true,
      projectId: shop?.projectId ?? shop?.config?.projectId ?? undefined,
    });
    setShopModalOpen(true);
  };

  const handleShopSave = async () => {
    try {
      const values = await shopForm.validateFields();
      const { allowCustomDashboardLayout, projectId, ...rest } = values;
      const shopData = {
        ...rest,
        // 顶层 projectId 为权威字段，config 中镜像一份以兼容旧读取逻辑
        projectId: projectId || null,
        config: {
          ...(editingShop?.config || {}),
          allowCustomDashboardLayout,
          projectId: projectId || null,
        },
      };
      if (editingShop) {
        await biApi.updateShop(editingShop.id, shopData);
        message.success('店铺已更新');
      } else {
        await biApi.createShop(shopData);
        message.success('店铺已添加');
      }
      setShopModalOpen(false);
      loadShops();
    } catch {
      // 校验失败
    }
  };

  const handleShopDelete = async (id: string) => {
    try {
      await biApi.deleteShop(id);
      message.success('店铺已删除');
      loadShops();
    } catch {
      message.error('删除店铺失败');
    }
  };

  const openMappingModal = (mapping?: BiFieldMapping) => {
    setEditingMapping(mapping || null);
    mappingForm.setFieldsValue(
      mapping || { fieldType: 'number', isRequired: false, sortOrder: 0 },
    );
    setMappingModalOpen(true);
  };

  const handleMappingSave = async () => {
    try {
      const values = await mappingForm.validateFields();
      if (!mappingShopId) {
        message.error('请先选择店铺');
        return;
      }
      if (editingMapping) {
        await biApi.updateFieldMapping(editingMapping.id, values);
        message.success('映射已更新');
      } else {
        await biApi.createFieldMapping({
          shopId: mappingShopId,
          dashboardType: mappingDashboardType,
          ...values,
        });
        message.success('映射已添加');
      }
      setMappingModalOpen(false);
      loadFieldMappings();
    } catch (err: any) {
      if (err?.message?.includes('源字段已存在')) {
        message.error('该源字段的映射已存在，请编辑已有映射或更换源字段名');
      }
    }
  };

  const handleMappingDelete = async (id: string) => {
    try {
      await biApi.deleteFieldMapping(id);
      message.success('映射已删除');
      loadFieldMappings();
    } catch {
      message.error('删除映射失败');
    }
  };

  const handleClearAllMappings = async () => {
    if (!mappingShopId) {
      message.error('请先选择店铺');
      return;
    }
    Modal.confirm({
      title: '确认清空',
      content: `确定要清空「${mappingDashboardType}」看板的所有字段映射吗？此操作不可恢复。`,
      okText: '确认清空',
      okType: 'danger',
      cancelText: '取消',
      onOk: async () => {
        try {
          const deletePromises = fieldMappings
            .filter(
              (m) =>
                m.shopId === mappingShopId && m.dashboardType === mappingDashboardType,
            )
            .map((m) => biApi.deleteFieldMapping(m.id));
          await Promise.all(deletePromises);
          message.success('已清空所有映射');
          loadFieldMappings();
        } catch {
          message.error('清空失败');
        }
      },
    });
  };

  const openAnomalyModal = (rule?: AnomalyRule) => {
    setEditingAnomaly(rule || null);
    anomalyForm.setFieldsValue(
      rule || {
        ruleName: '',
        fieldKey: '',
        conditionType: 'change_percent',
        threshold: 25,
        direction: 'both',
        minValue: 0,
        isEnabled: true,
      },
    );
    setAnomalyModalOpen(true);
  };

  const handleAnomalySave = async () => {
    try {
      const values = await anomalyForm.validateFields();
      if (!mappingShopId) {
        message.error('请先选择店铺');
        return;
      }
      if (editingAnomaly) {
        await biApi.updateAnomalyRule(editingAnomaly.id, values);
        message.success('规则已更新');
      } else {
        await biApi.createAnomalyRule({
          shopId: mappingShopId,
          dashboardType: mappingDashboardType,
          ...values,
        });
        message.success('规则已添加');
      }
      setAnomalyModalOpen(false);
      loadAnomalyRules();
    } catch {
      // 校验失败
    }
  };

  const handleAnomalyDelete = async (id: string) => {
    try {
      await biApi.deleteAnomalyRule(id);
      message.success('规则已删除');
      loadAnomalyRules();
    } catch {
      message.error('删除规则失败');
    }
  };

  const handleAnomalyToggle = async (id: string, checked: boolean) => {
    try {
      await biApi.updateAnomalyRule(id, { isEnabled: checked });
      setAnomalyRules(anomalyRules.map((r) => (r.id === id ? { ...r, isEnabled: checked } : r)));
    } catch {
      message.error('更新状态失败');
    }
  };

  const handleSetDefaultLayout = async (id: string) => {
    try {
      await biApi.setDefaultLayout(id);
      message.success('已设为默认');
      loadLayouts();
    } catch {
      message.error('设置失败');
    }
  };

  const handleLayoutDelete = async (id: string) => {
    try {
      await biApi.deleteLayout(id);
      message.success('布局已删除');
      loadLayouts();
    } catch {
      message.error('删除布局失败');
    }
  };

  const openDashboardModal = (dashboard?: BiDashboardDefinition) => {
    setEditingDashboard(dashboard || null);
    dashboardForm.setFieldsValue(
      dashboard
        ? {
            ...dashboard,
            metrics: dashboard.metrics.map((metric, index) => ({
              ...metric,
              aggregation: metric.aggregation ?? 'sum',
              color: metric.color ?? ['#1677ff', '#059669', '#7c3aed', '#ea580c'][index % 4],
            })),
          }
        : {
            key: '',
            name: '',
            color: '#1677ff',
            icon: 'bar-chart',
            primaryMetric: '',
            metrics: [],
            isActive: true,
          },
    );
    setDashboardModalOpen(true);
  };

  const handleDashboardSave = async () => {
    try {
      const values = await dashboardForm.validateFields();
      const metrics = (values.metrics ?? [])
        .map((metric: any, index: number) => {
          const field = String(metric.field || '').trim();
          const existingMetric = editingDashboard?.metrics.find((item) => item.field === field);
          return {
            field,
            title: String(metric.title || field).trim(),
            color: metric.color || ['#1677ff', '#059669', '#7c3aed', '#ea580c'][index % 4],
            aliases: metric.aliases ?? existingMetric?.aliases ?? [],
            aggregation: metric.aggregation || 'sum',
          };
        })
        .filter((metric: any) => metric.field);
      const { key, ...rest } = values;
      if (editingDashboard) {
        await biApi.updateDashboardDefinition(editingDashboard.id, {
          ...rest,
          metrics,
        });
        message.success('看板实体已更新');
      } else {
        await biApi.createDashboardDefinition({
          key,
          ...rest,
          metrics,
        });
        message.success('看板实体已创建');
      }
      setDashboardModalOpen(false);
      await loadDashboardDefinitions();
      window.dispatchEvent(new Event('bi-dashboard-definitions-changed'));
    } catch (error: any) {
      if (error?.message?.includes('看板标识已存在')) {
        message.error('看板标识已存在');
      }
    }
  };

  const handleDashboardDelete = async (id: string) => {
    try {
      await biApi.deleteDashboardDefinition(id);
      message.success('看板实体已删除');
      await loadDashboardDefinitions();
      window.dispatchEvent(new Event('bi-dashboard-definitions-changed'));
    } catch (error: any) {
      message.error(error?.message || '删除失败，请先清理关联数据');
    }
  };

  const openDataSourceModal = (ds?: DataSource) => {
    setEditingDataSource(ds || null);
    const config = ds?.config || {};
    const secretValue = (value: unknown) => value === '••••••••' ? '' : value;
    dataSourceForm.setFieldsValue(
      ds
        ? {
            ...ds,
            config: {
              ...config,
              appSecret: secretValue(config.appSecret),
              accessToken: secretValue(config.accessToken),
              headersJson: JSON.stringify(config.headers || {}, null, 2),
              paramsJson: JSON.stringify(config.params || {}, null, 2),
            },
          }
        : {
            sourceType: 'feishu_cn',
            isEnabled: true,
            config: {
              method: 'GET',
              pageSize: 200,
              dataPath: 'data.rows',
              headersJson: '{}',
              paramsJson: '{}',
            },
          },
    );
    setDataSourceModalOpen(true);
  };

  const handleDataSourceSave = async () => {
    try {
      const values = await dataSourceForm.validateFields();
      const createByProject = !editingDataSource && dataSourceOwnerMode === 'project';
      if (createByProject && !dataSourceProjectId) {
        message.warning('请先选择所属项目');
        return;
      }
      if (!createByProject && !editingDataSource && !mappingShopId) {
        message.warning('请先选择店铺');
        return;
      }
      const config = { ...(values.config || {}) };
      try {
        config.headers = config.headersJson ? JSON.parse(config.headersJson) : {};
        config.params = config.paramsJson ? JSON.parse(config.paramsJson) : {};
      } catch {
        message.error('请求头或查询参数必须是有效 JSON');
        return;
      }
      delete config.headersJson;
      delete config.paramsJson;
      Object.keys(config).forEach((key) => {
        if (config[key] === '' || config[key] === undefined) delete config[key];
      });
      const payload = { ...values, config };
      if (editingDataSource) {
        await biApi.updateApiSource(editingDataSource.id, payload);
        message.success('数据源已更新');
      } else {
        // 按项目添加时后端自动创建/复用项目级承载店铺；按店铺添加时直接归属选中店铺
        await biApi.createApiSource({
          ...(createByProject
            ? { projectId: dataSourceProjectId }
            : { shopId: mappingShopId }),
          dashboardType: mappingDashboardType,
          ...payload,
        });
        message.success(createByProject ? '数据源已按项目添加' : '数据源已添加');
        if (createByProject) void loadShops();
      }
      setDataSourceModalOpen(false);
      loadDataSources();
    } catch (error) {
      // 表单校验失败时给出明确提示（校验错误带 errorFields），接口错误已由全局拦截器提示
      if (error && typeof error === 'object' && 'errorFields' in error) {
        const first = (error as { errorFields?: Array<{ errors: string[] }> }).errorFields?.[0];
        message.warning(first?.errors?.[0] ? `请检查表单：${first.errors[0]}` : '请检查表单必填项');
      }
    }
  };

  const handleDataSourceTest = async (record: DataSource) => {
    setTestingSourceId(record.id);
    try {
      const result = await biApi.testApiSource(record.id);
      Modal.info({
        title: '连接测试成功',
        width: 560,
        content: (
          <div>
            <p>平台：{result.provider}</p>
            <p>读取记录：{result.recordCount} 条</p>
            <p style={{ marginBottom: 0 }}>识别字段：{result.fields.join('、') || '无'}</p>
          </div>
        ),
      });
    } catch (error: any) {
      message.error(error?.message || '连接测试失败');
    } finally {
      setTestingSourceId('');
    }
  };

  const handleDataSourceSync = async (record: DataSource) => {
    setSyncingSourceId(record.id);
    try {
      const result = await biApi.syncApiSource(record.id);
      message.success(result.message || `同步完成，共 ${result.recordCount} 条`);
      await Promise.all([loadDataSources(), loadFieldMappings()]);
    } catch (error: any) {
      message.error(error?.message || '同步失败');
      await loadDataSources();
    } finally {
      setSyncingSourceId('');
    }
  };

  const handleDataSourceDelete = async (id: string) => {
    try {
      await biApi.deleteApiSource(id);
      message.success('数据源已删除');
      loadDataSources();
    } catch {
      message.error('删除数据源失败');
    }
  };

  const handleDatasetDelete = async (id: string) => {
    try {
      await biApi.deleteDataset(id);
      message.success('数据集已删除');
      await loadDatasets();
    } catch (error: any) {
      message.error(error?.message || '删除数据集失败');
    }
  };

  const shopColumns = [
    { title: '店铺名称', dataIndex: 'name', key: 'name' },
    {
      title: '所属项目',
      dataIndex: 'projectName',
      key: 'projectName',
      width: 180,
      render: (projectName: string | null | undefined, record: Shop) =>
        projectName || record?.config?.projectId ? (
          <Tag color="blue">{projectName || '已关联项目'}</Tag>
        ) : (
          <Tag>未关联</Tag>
        ),
    },
    {
      title: '来源',
      dataIndex: 'autoCreated',
      key: 'autoCreated',
      width: 160,
      render: (autoCreated: boolean | undefined) =>
        autoCreated ? <Tag color="cyan">上传时按项目自动创建</Tag> : <Tag>手工维护</Tag>,
    },
    { title: '平台', dataIndex: 'platform', key: 'platform', width: 120 },
    {
      title: '状态',
      dataIndex: 'status',
      key: 'status',
      width: 100,
      render: (status: string) =>
        status === 'active' ? <Tag color="green">启用</Tag> : <Tag color="default">停用</Tag>,
    },
    { title: '创建时间', dataIndex: 'createdAt', key: 'createdAt', width: 180 },
    {
      title: '操作',
      key: 'action',
      width: 160,
      render: (_: unknown, record: Shop) => (
        <Space size="small">
          <Button size="small" icon={<EditOutlined />} onClick={() => openShopModal(record)}>
            编辑
          </Button>
          <Popconfirm
            title="删除店铺"
            description="确定要删除这个店铺吗？删除后关联的数据也会被清除。"
            onConfirm={() => handleShopDelete(record.id)}
            okText="删除"
            okType="danger"
            cancelText="取消"
          >
            <Button size="small" danger icon={<DeleteOutlined />}>
              删除
            </Button>
          </Popconfirm>
        </Space>
      ),
    },
  ];

  const mappingColumns = [
    { title: '源字段', dataIndex: 'sourceField', key: 'sourceField' },
    { title: '目标字段', dataIndex: 'targetField', key: 'targetField' },
    {
      title: '字段类型',
      dataIndex: 'fieldType',
      key: 'fieldType',
      width: 100,
      render: (type: string) => <Tag>{BI_FIELD_TYPE_LABELS[type] ?? type}</Tag>,
    },
    {
      title: '必填',
      dataIndex: 'isRequired',
      key: 'isRequired',
      width: 80,
      render: (v: boolean) => (v ? <Tag color="red">是</Tag> : <Tag>否</Tag>),
    },
    {
      title: '排序',
      dataIndex: 'sortOrder',
      key: 'sortOrder',
      width: 80,
    },
    {
      title: '操作',
      key: 'action',
      width: 160,
      render: (_: unknown, record: BiFieldMapping) => (
        <Space size="small">
          <Button size="small" icon={<EditOutlined />} onClick={() => openMappingModal(record)}>
            编辑
          </Button>
          <Popconfirm
            title="删除映射"
            description="确定要删除这个字段映射吗？"
            onConfirm={() => handleMappingDelete(record.id)}
            okText="删除"
            okType="danger"
            cancelText="取消"
          >
            <Button size="small" danger icon={<DeleteOutlined />}>
              删除
            </Button>
          </Popconfirm>
        </Space>
      ),
    },
  ];

  const anomalyColumns = [
    { title: '规则名称', dataIndex: 'ruleName', key: 'ruleName' },
    { title: '检测字段', dataIndex: 'fieldKey', key: 'fieldKey', width: 150 },
    {
      title: '类型',
      dataIndex: 'conditionType',
      key: 'conditionType',
      width: 120,
      render: (t: string) => {
        const map: Record<string, string> = {
          change_percent: '环比变化',
          absolute: '绝对值',
          threshold: '阈值',
        };
        return <Tag>{map[t] || t}</Tag>;
      },
    },
    {
      title: '阈值',
      dataIndex: 'threshold',
      key: 'threshold',
      width: 100,
      render: (v: number, record: AnomalyRule) =>
        record.conditionType === 'change_percent' ? `${v}%` : v,
    },
    {
      title: '方向',
      dataIndex: 'direction',
      key: 'direction',
      width: 100,
      render: (d: string) =>
        d === 'up' ? (
          <Tag color="red">上升</Tag>
        ) : d === 'down' ? (
          <Tag color="green">下降</Tag>
        ) : (
          <Tag>双向</Tag>
        ),
    },
    {
      title: '状态',
      dataIndex: 'isEnabled',
      key: 'isEnabled',
      width: 80,
      render: (enabled: boolean, record: AnomalyRule) => (
        <Switch
          checked={enabled}
          onChange={(checked) => handleAnomalyToggle(record.id, checked)}
        />
      ),
    },
    {
      title: '操作',
      key: 'action',
      width: 160,
      render: (_: unknown, record: AnomalyRule) => (
        <Space size="small">
          <Button size="small" icon={<EditOutlined />} onClick={() => openAnomalyModal(record)}>
            编辑
          </Button>
          <Popconfirm
            title="删除规则"
            description="确定要删除这个异常规则吗？"
            onConfirm={() => handleAnomalyDelete(record.id)}
            okText="删除"
            okType="danger"
            cancelText="取消"
          >
            <Button size="small" danger icon={<DeleteOutlined />}>
              删除
            </Button>
          </Popconfirm>
        </Space>
      ),
    },
  ];

  const layoutColumns = [
    { title: '布局名称', dataIndex: 'name', key: 'name' },
    {
      title: '看板类型',
      dataIndex: 'dashboardType',
      key: 'dashboardType',
      width: 120,
      render: (type: string) => {
        const opt = dashboardTypeOptions.find((o) => o.value === type);
        return <Tag>{opt?.label || type}</Tag>;
      },
    },
    {
      title: '组件数量',
      key: 'widgetCount',
      width: 100,
      render: (_: unknown, record: DashboardLayout) =>
        record.widgets?.length || 0,
    },
    { title: '更新时间', dataIndex: 'updatedAt', key: 'updatedAt', width: 180 },
    {
      title: '默认',
      dataIndex: 'isDefault',
      key: 'isDefault',
      width: 80,
      render: (isDefault: boolean) =>
        isDefault ? (
          <StarFilled style={{ color: '#d97706' }} />
        ) : (
          <StarOutlined style={{ color: '#d9d9d9' }} />
        ),
    },
    {
      title: '操作',
      key: 'action',
      width: 200,
      render: (_: unknown, record: DashboardLayout) => (
        <Space size="small">
          {!record.isDefault && (
            <Button
              size="small"
              icon={<StarOutlined />}
              onClick={() => handleSetDefaultLayout(record.id)}
            >
              设为默认
            </Button>
          )}
          <Popconfirm
            title="删除布局"
            description="确定要删除这个布局吗？"
            onConfirm={() => handleLayoutDelete(record.id)}
            okText="删除"
            okType="danger"
            cancelText="取消"
            disabled={record.isDefault}
          >
            <Button size="small" danger icon={<DeleteOutlined />} disabled={record.isDefault}>
              删除
            </Button>
          </Popconfirm>
        </Space>
      ),
    },
  ];

  const dashboardColumns = [
    {
      title: '看板名称',
      dataIndex: 'name',
      key: 'name',
      render: (name: string, record: BiDashboardDefinition) => (
        <Space>
          <span
            style={{
              width: 10,
              height: 10,
              borderRadius: 2,
              background: record.color,
              display: 'inline-block',
            }}
          />
          <Text strong>{name}</Text>
        </Space>
      ),
    },
    { title: '标识', dataIndex: 'key', key: 'key', width: 150 },
    {
      title: '默认指标',
      key: 'metrics',
      render: (_: unknown, record: BiDashboardDefinition) =>
        record.metrics
          .map((metric) => `${metric.title}（${AGGREGATION_LABELS[metric.aggregation ?? 'sum']}）`)
          .join('、') || '-',
    },
    {
      title: '类型',
      dataIndex: 'isSystem',
      key: 'isSystem',
      width: 90,
      render: (value: boolean) =>
        value ? <Tag color="blue">系统</Tag> : <Tag color="cyan">自定义</Tag>,
    },
    {
      title: '状态',
      dataIndex: 'isActive',
      key: 'isActive',
      width: 90,
      render: (value: boolean) =>
        value ? <Tag color="green">启用</Tag> : <Tag>停用</Tag>,
    },
    {
      title: '操作',
      key: 'action',
      width: 180,
      render: (_: unknown, record: BiDashboardDefinition) => (
        <Space size="small">
          <Button size="small" icon={<EditOutlined />} onClick={() => openDashboardModal(record)}>
            编辑
          </Button>
          {!record.isSystem && (
            <Popconfirm
              title="删除看板实体"
              description="仅无关联数据的看板可以删除。"
              onConfirm={() => handleDashboardDelete(record.id)}
              okText="删除"
              okType="danger"
              cancelText="取消"
            >
              <Button size="small" danger icon={<DeleteOutlined />}>
                删除
              </Button>
            </Popconfirm>
          )}
        </Space>
      ),
    },
  ];

  const sourceTypeLabels: Record<string, { label: string; color: string }> = {
    feishu_base: { label: '飞书中国版', color: 'blue' },
    feishu_cn: { label: '飞书中国版', color: 'blue' },
    lark_global: { label: 'Lark 国际版', color: 'cyan' },
    tencent_docs: { label: '腾讯文档', color: 'green' },
    dingtalk_docs: { label: '钉钉文档', color: 'geekblue' },
    http_api: { label: 'HTTP API', color: 'purple' },
    internal_entity: { label: '内部实体', color: 'gold' },
  };

  const dataSourceColumns = [
    { title: '名称', dataIndex: 'name', key: 'name' },
    {
      title: '类型',
      dataIndex: 'sourceType',
      key: 'sourceType',
      width: 120,
      render: (type: string) => {
        const item = sourceTypeLabels[type] || { label: type, color: 'default' };
        return <Tag color={item.color}>{item.label}</Tag>;
      },
    },
    {
      title: '状态',
      dataIndex: 'syncStatus',
      key: 'syncStatus',
      width: 100,
      render: (status: string) => {
        const map: Record<string, { color: string; text: string }> = {
          idle: { color: 'default', text: '未同步' },
          syncing: { color: 'blue', text: '同步中' },
          success: { color: 'green', text: '已同步' },
          failed: { color: 'red', text: '同步失败' },
        };
        const m = map[status] || { color: 'default', text: status };
        return <Tag color={m.color}>{m.text}</Tag>;
      },
    },
    {
      title: '启用',
      dataIndex: 'isEnabled',
      key: 'isEnabled',
      width: 80,
      render: (v: boolean) => (v ? <Tag color="green">启用</Tag> : <Tag>停用</Tag>),
    },
    {
      title: '最后同步',
      dataIndex: 'lastSyncAt',
      key: 'lastSyncAt',
      width: 180,
      render: (v: string, record: DataSource) => (
        <Tooltip title={record.lastError || undefined}>
          <span style={{ color: record.lastError ? '#cf1322' : undefined }}>
            {v ? `${v} · ${record.lastSyncCount || 0} 条` : record.lastError ? '同步失败' : '-'}
          </span>
        </Tooltip>
      ),
    },
    {
      title: '操作',
      key: 'action',
      width: 330,
      render: (_: unknown, record: DataSource) => (
        <Space size="small">
          <Button
            size="small"
            icon={<ExperimentOutlined />}
            loading={testingSourceId === record.id}
            onClick={() => handleDataSourceTest(record)}
          >
            测试
          </Button>
          <Button
            size="small"
            type="primary"
            icon={<SyncOutlined />}
            loading={syncingSourceId === record.id}
            disabled={!record.isEnabled}
            onClick={() => handleDataSourceSync(record)}
          >
            同步
          </Button>
          <Button size="small" icon={<EditOutlined />} onClick={() => openDataSourceModal(record)}>
            编辑
          </Button>
          <Popconfirm
            title="删除数据源"
            description="确定要删除这个数据源吗？"
            onConfirm={() => handleDataSourceDelete(record.id)}
            okText="删除"
            okType="danger"
            cancelText="取消"
          >
            <Button size="small" danger icon={<DeleteOutlined />}>
              删除
            </Button>
          </Popconfirm>
        </Space>
      ),
    },
  ];

  const datasetColumns = [
    { title: '数据集名称', dataIndex: 'name', key: 'name' },
    {
      title: '来源',
      dataIndex: 'sourceName',
      key: 'sourceName',
      render: (value: string | undefined, record: BiDataset) => value || record.sourceType || '-',
    },
    {
      title: '记录数',
      dataIndex: 'rowCount',
      key: 'rowCount',
      width: 110,
      align: 'right' as const,
      render: (value: number) => value.toLocaleString('zh-CN'),
    },
    {
      title: '状态',
      dataIndex: 'status',
      key: 'status',
      width: 100,
      render: (value: string) => (
        <Tag color={value === 'completed' ? 'green' : value === 'failed' ? 'red' : 'blue'}>
          {value === 'completed' ? '已完成' : value === 'failed' ? '失败' : '处理中'}
        </Tag>
      ),
    },
    {
      title: '更新时间',
      dataIndex: 'updatedAt',
      key: 'updatedAt',
      width: 180,
    },
    {
      title: '操作',
      key: 'action',
      width: 100,
      render: (_: unknown, record: BiDataset) => (
        <Popconfirm
          title="删除数据集"
          description="删除后会同时删除该数据集的全部记录，且不可恢复。"
          onConfirm={() => handleDatasetDelete(record.id)}
          okText="删除"
          okType="danger"
          cancelText="取消"
        >
          <Button size="small" danger icon={<DeleteOutlined />}>
            删除
          </Button>
        </Popconfirm>
      ),
    },
  ];

  const tabItems = [
    {
      key: 'shops',
      label: (
        <span>
          <ShopOutlined /> 店铺管理
        </span>
      ),
      children: (
        <Card
          title={`店铺列表 (${shops.length})`}
          size="small"
          extra={
            <ServhubSelect
              allowClear
              showSearch
              optionFilterProp="label"
              placeholder="全部项目"
              style={{ minWidth: 220 }}
              value={shopProjectFilter || undefined}
              onChange={(value: string | undefined) => setShopProjectFilter(value || '')}
              options={projectOptions}
            />
          }
        >
          <Alert
            type="info"
            showIcon
            style={{ marginBottom: 12 }}
            message="店铺名称来自上传表格里的「店铺」列，无需在此维护"
            description="上传数据时选择项目后，系统会自动按项目创建一个承载店铺；分析时使用的店铺维度取自表格中的店铺列值。此列表仅用于查看与改名/归并设置。"
          />
          <Table
            columns={shopColumns}
            dataSource={shopProjectFilter ? shops.filter((shop) => shop.projectId === shopProjectFilter) : shops}
            rowKey="id"
            pagination={{ pageSize: 10 }}
            size="small"
            loading={loading}
          />
        </Card>
      ),
    },
    {
      key: 'dimensions',
      label: (
        <span>
          <ExperimentOutlined /> 维度映射
        </span>
      ),
      children: (
        <Card title="维度字段映射" size="small" loading={dimensionLoading}>
          <Alert
            type="info"
            showIcon
            style={{ marginBottom: 16 }}
            message="运营面板以店铺为维度，客服看板以客服为维度"
            description="店铺名称和客服名称取自数据的列。列名不在自动识别范围内时，在这里指定对应的列，保存后立即对看板查询生效。可选字段来自已入库数据集与在线数据源（如飞书多维表格）配置。"
          />
          <Row gutter={[24, 12]} style={{ marginBottom: 18 }} align="middle">
            <Col>
              <Space size={8} align="center" style={{ whiteSpace: 'nowrap' }}>
                <Text strong>看板：</Text>
                <ServhubSelect
                  value={dimensionDashboardType}
                  onChange={(value: string) => setDimensionDashboardType(value || 'operation')}
                  style={{ width: 180 }}
                  options={dashboardTypeOptions}
                />
              </Space>
            </Col>
            <Col>
              <Space size={8} align="center" style={{ whiteSpace: 'nowrap' }}>
                <Text strong>所属项目：</Text>
                <ServhubSelect
                  allowClear
                  value={dimensionProjectId || undefined}
                  onChange={(value?: string) => setDimensionProjectId(value || '')}
                  placeholder="全部项目（全局默认）"
                  style={{ width: 220 }}
                  showSearch
                  optionFilterProp="label"
                  options={projectOptions}
                />
              </Space>
            </Col>
          </Row>

          {dimensionDashboardType === 'service' ? (
            <Row gutter={[16, 12]}>
              <Col xs={24} md={12}>
                <Text strong>客服名称字段</Text>
                <ServhubSelect
                  allowClear
                  showSearch
                  optionFilterProp="label"
                  value={dimensionMapping.agentName || undefined}
                  onChange={(value?: string) =>
                    setDimensionMapping((prev) => ({ ...prev, agentName: value || '' }))
                  }
                  placeholder="自动识别（客服名称 / 客服姓名 / 客服…）"
                  style={{ width: '100%', marginTop: 6 }}
                  options={dimensionFields.map((field) => ({ value: field, label: field }))}
                />
              </Col>
              <Col xs={24} md={12}>
                <Text strong>客服工号字段</Text>
                <ServhubSelect
                  allowClear
                  showSearch
                  optionFilterProp="label"
                  value={dimensionMapping.agentId || undefined}
                  onChange={(value?: string) =>
                    setDimensionMapping((prev) => ({ ...prev, agentId: value || '' }))
                  }
                  placeholder="自动识别（客服ID / 客服工号 / 工号…）"
                  style={{ width: '100%', marginTop: 6 }}
                  options={dimensionFields.map((field) => ({ value: field, label: field }))}
                />
              </Col>
            </Row>
          ) : (
            <Row gutter={[16, 12]}>
              <Col xs={24} md={12}>
                <Text strong>店铺名称字段</Text>
                <ServhubSelect
                  allowClear
                  showSearch
                  optionFilterProp="label"
                  value={dimensionMapping.shopName || undefined}
                  onChange={(value?: string) =>
                    setDimensionMapping((prev) => ({ ...prev, shopName: value || '' }))
                  }
                  placeholder="自动识别（店铺名称 / 店铺 / 门店…）"
                  style={{ width: '100%', marginTop: 6 }}
                  options={dimensionFields.map((field) => ({ value: field, label: field }))}
                />
              </Col>
            </Row>
          )}

          <Divider style={{ margin: '18px 0 14px' }} />
          <Space>
            <Button type="primary" onClick={handleSaveDimensionMapping} loading={dimensionSaving}>
              保存映射
            </Button>
            <Button onClick={() => void loadDimensionMapping()}>重新加载字段</Button>
          </Space>
          <Alert
            style={{ marginTop: 14 }}
            type="success"
            showIcon
            message={
              dimensionDashboardType === 'service'
                ? `当前生效：客服名称 = ${dimensionMapping.agentName || '自动识别'}${
                    dimensionMapping.agentId ? `；客服工号 = ${dimensionMapping.agentId}` : ''
                  }`
                : `当前生效：店铺名称 = ${dimensionMapping.shopName || '自动识别'}`
            }
            description={
              dimensionFields.length
                ? `可配置字段来自该看板的数据集与数据源，共 ${dimensionFields.length} 个`
                : '该看板暂无可选字段，请先上传数据或同步数据源'
            }
          />
        </Card>
      ),
    },
    {
      key: 'template',
      label: (
        <span>
          <UploadOutlined /> 模板下发
        </span>
      ),
      children: (
        <Card title="管理员模板下发" size="small">
          <Alert
            type="info"
            showIcon
            message="开启后，所有数据看板默认以管理员下发的模板为准"
            description="账号自行调整布局后会自动另存为该账号的个性化版本，不影响模板和其他账号；未调整过的账号始终跟随模板。关闭开关后，各账号继续使用自己已保存的布局。"
          />
          <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginTop: 16 }}>
            <Switch
              checked={templateSetting?.adminTemplateEnabled ?? false}
              loading={templateSaving}
              disabled={!isAdmin}
              onChange={(value) => void handleToggleTemplate(value)}
            />
            <Text strong>由管理员账号统一下发看板配置</Text>
            {!isAdmin && <Text type="secondary">仅超级管理员可修改</Text>}
          </div>
          <Divider style={{ margin: '16px 0' }} />
          <Text type="secondary">
            下发入口：打开任一数据看板，在右上角「数据操作」中选择「下发为全局看板模板」，
            当前布局即成为所有账号的默认配置。
          </Text>
        </Card>
      ),
    },
    {
      key: 'dashboards',
      label: (
        <span>
          <DatabaseOutlined /> 看板实体
        </span>
      ),
      children: (
        <Card
          title={`看板实体 (${dashboardDefinitions.length})`}
          size="small"
          extra={
            <Button type="primary" icon={<PlusOutlined />} onClick={() => openDashboardModal()}>
              新增看板
            </Button>
          }
        >
          <Alert
            type="info"
            showIcon
            message="自定义看板创建后会自动加入左侧数据看板菜单，并可独立配置字段、布局和数据源。"
            style={{ marginBottom: 16 }}
          />
          <Table
            columns={dashboardColumns}
            dataSource={dashboardDefinitions}
            rowKey="id"
            pagination={false}
            size="small"
          />
        </Card>
      ),
    },
    {
      key: 'datasets',
      label: (
        <span>
          <DatabaseOutlined /> 数据集管理
        </span>
      ),
      children: (
        <Card
          title={`数据集列表 (${datasets.length})`}
          size="small"
          extra={
            <Button
              type="primary"
              icon={<PlusOutlined />}
              onClick={() => setDatasetUploadOpen(true)}
              disabled={!mappingShopId}
            >
              新增数据集
            </Button>
          }
        >
          <Row gutter={[16, 12]} style={{ marginBottom: 16 }}>
            <Col>
              <Text strong>店铺：</Text>
              <ServhubSelect
                allowClear
                showSearch
                optionFilterProp="label"
                value={mappingShopId || undefined}
                onChange={(value?: string) => setMappingShopId(value || '')}
                style={{ width: 180 }}
                placeholder="全部店铺"
                options={shops.map((shop) => ({ value: shop.id, label: shop.name }))}
              />
            </Col>
            <Col>
              <Text strong>看板：</Text>
              <ServhubSelect
                value={mappingDashboardType}
                onChange={setMappingDashboardType}
                style={{ width: 180 }}
                options={dashboardTypeOptions}
              />
            </Col>
          </Row>
          <Alert
            type="info"
            showIcon
            message="数据集按店铺和看板分类独立管理"
            description="新增数据集会进入当前选择的看板；删除数据集会同时删除其中的明细记录。"
            style={{ marginBottom: 16 }}
          />
          <Table
            columns={datasetColumns}
            dataSource={datasets}
            rowKey="id"
            pagination={{ pageSize: 10 }}
            size="small"
            loading={datasetsLoading}
            locale={{ emptyText: '当前店铺和看板暂无数据集' }}
          />
        </Card>
      ),
    },
    {
      key: 'field-mapping',
      label: (
        <span>
          <SwapOutlined /> 字段映射
        </span>
      ),
      children: (
        <Card title="字段映射配置" size="small">
          <Row gutter={[16, 12]} style={{ marginBottom: 16 }}>
            <Col>
              <Text strong>店铺：</Text>
              <ServhubSelect
                allowClear
                showSearch
                optionFilterProp="label"
                value={mappingShopId || undefined}
                onChange={(value?: string) => setMappingShopId(value || '')}
                style={{ width: 180 }}
                placeholder="全部店铺"
                options={shops.map((s) => ({ value: s.id, label: s.name }))}
              />
            </Col>
            <Col>
              <Text strong>看板类型：</Text>
              <ServhubSelect
                value={mappingDashboardType}
                onChange={setMappingDashboardType}
                style={{ width: 140 }}
                options={dashboardTypeOptions}
              />
            </Col>
            <Col flex="auto" />
            <Col>
              <Space>
                <Button
                  danger
                  icon={<DeleteOutlined />}
                  onClick={handleClearAllMappings}
                  disabled={!mappingShopId || fieldMappings.length === 0}
                >
                  清空映射
                </Button>
                <Button
                  type="primary"
                  icon={<PlusOutlined />}
                  onClick={() => openMappingModal()}
                  disabled={!mappingShopId}
                >
                  新增映射
                </Button>
              </Space>
            </Col>
          </Row>
          <Table
            columns={mappingColumns}
            dataSource={fieldMappings}
            rowKey="id"
            pagination={{ pageSize: 10 }}
            size="small"
            locale={{ emptyText: '暂无映射，点击右上角新增' }}
          />
        </Card>
      ),
    },
    {
      key: 'anomaly',
      label: (
        <span>
          <AlertOutlined /> 异常阈值
        </span>
      ),
      children: (
        <Card
          title={`异常检测规则 (${anomalyRules.length})`}
          size="small"
          extra={
            <Button
              type="primary"
              icon={<PlusOutlined />}
              onClick={() => openAnomalyModal()}
              disabled={!mappingShopId}
            >
              新增规则
            </Button>
          }
        >
          <Table
            columns={anomalyColumns}
            dataSource={anomalyRules}
            rowKey="id"
            pagination={{ pageSize: 10 }}
            size="small"
            locale={{ emptyText: '暂无规则' }}
          />
        </Card>
      ),
    },
    {
      key: 'layouts',
      label: (
        <span>
          <LayoutOutlined /> 看板布局
        </span>
      ),
      children: (
        <Card
          title={`布局列表 (${layouts.length})`}
          size="small"
          extra={
            <Text type="secondary">
              业务看板会自动加载当前店铺和看板的默认布局
            </Text>
          }
        >
          <Row gutter={[16, 12]} style={{ marginBottom: 16 }}>
            <Col>
              <Text strong>店铺：</Text>
              <ServhubSelect
                allowClear
                showSearch
                optionFilterProp="label"
                value={mappingShopId || undefined}
                onChange={(value?: string) => setMappingShopId(value || '')}
                style={{ width: 180 }}
                placeholder="全部店铺"
                options={shops.map((shop) => ({ value: shop.id, label: shop.name }))}
              />
            </Col>
            <Col>
              <Text strong>看板：</Text>
              <ServhubSelect
                value={mappingDashboardType}
                onChange={setMappingDashboardType}
                style={{ width: 180 }}
                options={dashboardTypeOptions}
              />
            </Col>
          </Row>
          <Alert
            type="info"
            showIcon
            message="看板布局用于保存组件位置、大小和展示配置"
            description="在业务看板中拖动或调整组件后会自动保存；设置为默认后，该店铺进入对应看板时会优先加载此布局。"
            style={{ marginBottom: 16 }}
          />
          <Table
            columns={layoutColumns}
            dataSource={layouts}
            rowKey="id"
            pagination={{ pageSize: 10 }}
            size="small"
          />
        </Card>
      ),
    },
    {
      key: 'data-source',
      label: (
        <span>
          <LinkOutlined /> 数据源
        </span>
      ),
      children: (
        <Card
          title={`数据源 (${dataSources.length})`}
          size="small"
          extra={
            <Button
              type="primary"
              icon={<PlusOutlined />}
              onClick={() => {
                if (dataSourceOwnerMode === 'project' && !dataSourceProjectId) {
                  message.warning(projectOptions.length
                    ? '请先选择所属项目'
                    : '暂无项目，请先在项目管理中创建项目');
                  return;
                }
                if (dataSourceOwnerMode === 'shop' && !mappingShopId) {
                  message.warning(shops.length
                    ? '请先选择店铺，或切换为「按项目添加」'
                    : '暂无店铺，请切换为「按项目添加」或在「店铺管理」中创建店铺');
                  return;
                }
                openDataSourceModal();
              }}
            >
              新增数据源
            </Button>
          }
        >
          <Row gutter={[16, 12]} style={{ marginBottom: 12 }} align="middle">
            <Col>
              <Space size={8} align="center" style={{ whiteSpace: 'nowrap' }}>
                <Text strong>新增数据源归属：</Text>
                <Segmented
                  value={dataSourceOwnerMode}
                  onChange={(value) => {
                    const mode = value as 'shop' | 'project';
                    setDataSourceOwnerMode(mode);
                    // 切换时清除上一模式的残留归属；项目唯一时自动带入，减少一次操作
                    setDataSourceProjectId(
                      mode === 'project' && projectOptions.length === 1
                        ? projectOptions[0].value
                        : '',
                    );
                  }}
                  options={[
                    { value: 'shop', label: '按店铺添加' },
                    { value: 'project', label: '按项目添加' },
                  ]}
                />
              </Space>
            </Col>
            {dataSourceOwnerMode === 'project' && (
              <Col>
                <Text type="secondary" style={{ fontSize: 12 }}>
                  系统会自动创建/复用该项目的承载店铺；此模式下列表展示全部数据源
                </Text>
              </Col>
            )}
          </Row>
          <Row gutter={[16, 12]} style={{ marginBottom: 16 }} align="middle">
            <Col>
              <Space size={8} align="center" style={{ whiteSpace: 'nowrap' }}>
                <Text strong>店铺：</Text>
                <ServhubSelect
                  allowClear
                  value={mappingShopId || undefined}
                  onChange={(value?: string) => setMappingShopId(value || '')}
                  style={{ width: 180 }}
                  placeholder="全部店铺"
                  showSearch
                  optionFilterProp="label"
                  options={shops.map((shop) => ({ value: shop.id, label: shop.name }))}
                />
              </Space>
            </Col>
            <Col>
              <Space size={8} align="center" style={{ whiteSpace: 'nowrap' }}>
                <Text strong>看板：</Text>
                <ServhubSelect
                  value={mappingDashboardType}
                  onChange={setMappingDashboardType}
                  style={{ width: 180 }}
                  options={dashboardTypeOptions}
                />
              </Space>
            </Col>
            {dataSourceOwnerMode === 'project' && (
              <Col>
                <Space size={8} align="center" style={{ whiteSpace: 'nowrap' }}>
                  <Text strong>所属项目：</Text>
                  <ServhubSelect
                    allowClear
                    value={dataSourceProjectId || undefined}
                    onChange={(value?: string) => setDataSourceProjectId(value || '')}
                    placeholder="选择项目（按项目添加）"
                    style={{ width: 220 }}
                    showSearch
                    optionFilterProp="label"
                    options={projectOptions}
                  />
                </Space>
              </Col>
            )}
          </Row>
          <Table
            columns={dataSourceColumns}
            dataSource={dataSources}
            rowKey="id"
            pagination={{ pageSize: 10 }}
            size="small"
            locale={{ emptyText: '暂无数据源' }}
          />
        </Card>
      ),
    },
  ];

  return (
    <div>
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          marginBottom: 16,
        }}
      >
        <Title level={4} style={{ margin: 0 }}>
          数据看板配置
        </Title>
      </div>

      <Spin spinning={loading}>
        <Tabs activeKey={activeTab} onChange={setActiveTab} items={tabItems} />
      </Spin>

      <UploadModal
        open={datasetUploadOpen}
        onCancel={() => setDatasetUploadOpen(false)}
        onSuccess={loadDatasets}
        projects={projectOptions}
        defaultProjectId={shopProjectFilter || undefined}
        dashboardOptions={dashboardTypeOptions}
        lockContext
      />

      <Modal
        title={editingShop ? '编辑店铺' : '新增店铺'}
        open={shopModalOpen}
        onCancel={() => setShopModalOpen(false)}
        onOk={handleShopSave}
        okText="保存"
        cancelText="取消"
        destroyOnHidden
      >
        <Form form={shopForm} layout="vertical">
          <Form.Item name="name" label="店铺名称" rules={[{ required: true, message: '请输入店铺名称' }]}>
            <Input placeholder="请输入店铺名称" />
          </Form.Item>
          <Form.Item name="shopKey" label="店铺标识" rules={[{ required: true, message: '请输入店铺标识' }]}>
            <Input placeholder="请输入店铺唯一标识" />
          </Form.Item>
          <Form.Item name="platform" label="平台" rules={[{ required: true }]}>
            <ServhubSelect options={PLATFORM_OPTIONS} />
          </Form.Item>
          <Form.Item name="projectId" label="所属项目">
            <ServhubSelect allowClear showSearch optionFilterProp="label" placeholder="未关联项目" options={projectOptions} />
          </Form.Item>
          <Form.Item name="status" label="状态" rules={[{ required: true }]}>
            <ServhubSelect
              options={[
                { value: 'active', label: '启用' },
                { value: 'inactive', label: '停用' },
              ]}
            />
          </Form.Item>
          <Form.Item
            name="allowCustomDashboardLayout"
            label="允许自定义看板布局"
            valuePropName="checked"
            tooltip="开启后，用户可以自由调整看板组件的位置和大小"
          >
            <Switch />
          </Form.Item>
        </Form>
      </Modal>

      <Modal
        title={editingMapping ? '编辑字段映射' : '新增字段映射'}
        open={mappingModalOpen}
        onCancel={() => setMappingModalOpen(false)}
        onOk={handleMappingSave}
        okText="保存"
        cancelText="取消"
        destroyOnHidden
      >
        <Form form={mappingForm} layout="vertical">
          <Form.Item
            name="sourceField"
            label="源字段名"
            rules={[{ required: true, message: '请输入源字段名' }]}
          >
            <Input placeholder="如：order_amount" />
          </Form.Item>
          <Form.Item
            name="targetField"
            label="显示名称"
            rules={[{ required: true, message: '请输入显示名称' }]}
          >
            <Input placeholder="如：成交金额" />
          </Form.Item>
          <Form.Item name="fieldType" label="字段类型" rules={[{ required: true }]}>
            <ServhubSelect options={BI_FIELD_TYPE_OPTIONS} showSearch optionFilterProp="label" />
          </Form.Item>
          <Form.Item name="formatHint" label="格式提示">
            <Input placeholder="如：YYYY-MM-DD" />
          </Form.Item>
          <Row gutter={16}>
            <Col span={12}>
              <Form.Item name="isRequired" label="是否必填" valuePropName="checked">
                <Switch />
              </Form.Item>
            </Col>
            <Col span={12}>
              <Form.Item name="sortOrder" label="排序" rules={[{ required: true }]}>
                <InputNumber min={0} style={{ width: '100%' }} />
              </Form.Item>
            </Col>
          </Row>
        </Form>
      </Modal>

      <Modal
        title={editingAnomaly ? '编辑异常规则' : '新增异常规则'}
        open={anomalyModalOpen}
        onCancel={() => setAnomalyModalOpen(false)}
        onOk={handleAnomalySave}
        okText="保存"
        cancelText="取消"
        destroyOnHidden
      >
        <Form form={anomalyForm} layout="vertical">
          <Form.Item name="ruleName" label="规则名称" rules={[{ required: true, message: '请输入规则名称' }]}>
            <Input placeholder="如：成交金额异常" />
          </Form.Item>
          <Form.Item name="fieldKey" label="检测字段" rules={[{ required: true, message: '请输入检测字段' }]}>
            <Input placeholder="如：gmv" />
          </Form.Item>
          <Form.Item name="conditionType" label="检测类型" rules={[{ required: true }]}>
            <ServhubSelect
              options={[
                { value: 'change_percent', label: '环比变化 (%)' },
                { value: 'absolute', label: '绝对值' },
                { value: 'threshold', label: '阈值' },
              ]}
            />
          </Form.Item>
          <Row gutter={16}>
            <Col span={12}>
              <Form.Item name="threshold" label="阈值" rules={[{ required: true }]}>
                <InputNumber min={0} style={{ width: '100%' }} placeholder="如：25" />
              </Form.Item>
            </Col>
            <Col span={12}>
              <Form.Item name="direction" label="检测方向" rules={[{ required: true }]}>
                <ServhubSelect
                  options={[
                    { value: 'up', label: '上升异常' },
                    { value: 'down', label: '下降异常' },
                    { value: 'both', label: '双向检测' },
                  ]}
                />
              </Form.Item>
            </Col>
          </Row>
          <Row gutter={16}>
            <Col span={12}>
              <Form.Item name="minValue" label="最小值" rules={[{ required: true }]}>
                <InputNumber min={0} style={{ width: '100%' }} />
              </Form.Item>
            </Col>
            <Col span={12}>
              <Form.Item name="isEnabled" label="启用状态" valuePropName="checked">
                <Switch />
              </Form.Item>
            </Col>
          </Row>
        </Form>
      </Modal>

      <Modal
        title={editingDashboard ? '编辑看板实体' : '新增看板实体'}
        open={dashboardModalOpen}
        onCancel={() => setDashboardModalOpen(false)}
        onOk={handleDashboardSave}
        okText="保存"
        cancelText="取消"
        width={920}
        destroyOnHidden
      >
        <Form form={dashboardForm} layout="vertical">
          <Row gutter={16}>
            <Col span={12}>
              <Form.Item
                name="name"
                label="看板名称"
                rules={[{ required: true, message: '请输入看板名称' }]}
              >
                <Input placeholder="如：库存看板" />
              </Form.Item>
            </Col>
            <Col span={12}>
              <Form.Item
                name="key"
                label="看板标识"
                tooltip="保存后不可修改，用于路由和数据隔离"
                rules={[
                  { required: true, message: '请输入看板标识' },
                  {
                    pattern: /^[a-z][a-z0-9_-]{1,39}$/,
                    message: '以小写字母开头，仅使用小写字母、数字、下划线或短横线',
                  },
                ]}
              >
                <Input placeholder="inventory" disabled={Boolean(editingDashboard)} />
              </Form.Item>
            </Col>
          </Row>
          <Form.Item name="description" label="说明">
            <Input.TextArea rows={2} placeholder="描述该看板的业务用途" />
          </Form.Item>
          <Row gutter={16}>
            <Col span={8}>
              <Form.Item name="color" label="主题色" rules={[{ required: true }]}>
                <Input type="color" style={{ height: 32, padding: 3 }} />
              </Form.Item>
            </Col>
            <Col span={8}>
              <Form.Item name="primaryMetric" label="主指标字段">
                <Input placeholder="如：stock_amount" />
              </Form.Item>
            </Col>
            <Col span={8}>
              <Form.Item name="isActive" label="启用状态" valuePropName="checked">
                <Switch />
              </Form.Item>
            </Col>
          </Row>
          <Form.List name="metrics">
            {(fields, { add, remove }) => (
              <>
                <Alert
                  type="info"
                  showIcon
                  message="看板默认指标"
                  description="配置该看板默认显示的 KPI 指标、计算方式和颜色。最多配置 12 项。"
                  style={{ marginBottom: 16 }}
                />
                {fields.map((formField, index) => (
                  <div
                    key={formField.key}
                    style={{
                      border: '1px solid #e5e7eb',
                      borderRadius: 6,
                      padding: '12px 12px 0',
                      marginBottom: 12,
                    }}
                  >
                    <Row gutter={12} align="middle">
                      <Col span={6}>
                        <Form.Item
                          {...formField}
                          name={[formField.name, 'field']}
                          label="数据字段"
                          rules={[{ required: true, message: '请输入字段' }]}
                        >
                          <Input placeholder="如：销售额" />
                        </Form.Item>
                      </Col>
                      <Col span={6}>
                        <Form.Item
                          {...formField}
                          name={[formField.name, 'title']}
                          label="卡片名称"
                          rules={[{ required: true, message: '请输入名称' }]}
                        >
                          <Input placeholder="如：总销售额" />
                        </Form.Item>
                      </Col>
                      <Col span={4}>
                        <Form.Item
                          {...formField}
                          name={[formField.name, 'aggregation']}
                          label="计算方式"
                        >
                          <ServhubSelect options={AGGREGATION_OPTIONS} />
                        </Form.Item>
                      </Col>
                      <Col span={4}>
                        <Form.Item
                          {...formField}
                          name={[formField.name, 'color']}
                          label="颜色"
                        >
                          <Input type="color" style={{ height: 32, padding: 3 }} />
                        </Form.Item>
                      </Col>
                      <Col span={4}>
                        <Form.Item label="操作">
                          <Tooltip title="删除卡片">
                            <Button
                              type="text"
                              danger
                              aria-label={`删除第 ${index + 1} 张卡片`}
                              icon={<DeleteOutlined />}
                              onClick={() => remove(formField.name)}
                            />
                          </Tooltip>
                        </Form.Item>
                      </Col>
                    </Row>
                  </div>
                ))}
                <Button
                  block
                  type="dashed"
                  icon={<PlusOutlined />}
                  disabled={fields.length >= 12}
                  onClick={() => add({
                    aggregation: 'sum',
                    color: ['#1677ff', '#059669', '#7c3aed', '#ea580c'][fields.length % 4],
                  })}
                >
                  新增指标
                </Button>
              </>
            )}
          </Form.List>
        </Form>
      </Modal>

      <Modal
        title={editingDataSource ? '编辑数据源' : '新增数据源'}
        open={dataSourceModalOpen}
        onCancel={() => setDataSourceModalOpen(false)}
        onOk={handleDataSourceSave}
        okText="保存"
        cancelText="取消"
        width={760}
        destroyOnHidden
        styles={{
          body: {
            maxHeight: 'calc(100vh - 260px)',
            overflowY: 'auto',
            paddingRight: 8,
          },
        }}
      >
        {!editingDataSource && (
          <Alert
            type="info"
            showIcon
            style={{ marginBottom: 16 }}
            message={dataSourceOwnerMode === 'project'
              ? `按项目添加：所属项目「${projectOptions.find((o) => o.value === dataSourceProjectId)?.label ?? '未选择'}」`
              : `按店铺添加：所属店铺「${shops.find((s) => s.id === mappingShopId)?.name ?? '未选择'}」`}
            description={dataSourceOwnerMode === 'project'
              ? '保存后系统自动创建/复用该项目的承载店铺，数据源归属该项目。如需改成按店铺，请关闭本弹窗后在上方切换归属方式。'
              : '如需按项目添加，请关闭本弹窗后在上方切换为「按项目添加」。'}
          />
        )}
        <Form form={dataSourceForm} layout="vertical" autoComplete="off" scrollToFirstError>
          <Row gutter={16}>
            <Col span={12}>
              <Form.Item name="name" label="数据源名称" rules={[{ required: true, message: '请输入名称' }]}>
                <Input placeholder="如：每日运营数据" />
              </Form.Item>
            </Col>
            <Col span={12}>
              <Form.Item name="sourceType" label="数据源类型" rules={[{ required: true }]}>
                <ServhubSelect
                  options={[
                    { value: 'feishu_cn', label: '飞书中国版 · 多维表格' },
                    { value: 'lark_global', label: 'Lark 国际版 · Base' },
                    { value: 'tencent_docs', label: '腾讯文档 API' },
                    { value: 'dingtalk_docs', label: '钉钉文档 API' },
                    { value: 'http_api', label: '通用 HTTP API' },
                    { value: 'internal_entity', label: 'ServHub 内部实体' },
                  ]}
                />
              </Form.Item>
            </Col>
          </Row>

          {selectedSourceType === 'internal_entity' && (
            <>
              <Alert
                type="info"
                showIcon
                message="直接读取当前系统内已有实体记录，按当前账号的数据范围同步到数据看板。"
                description="同步会生成独立的数据集，不会修改原实体记录。请为日期、主体和分组选择对应字段。"
                style={{ marginBottom: 16 }}
              />
              <Form.Item
                name={['config', 'entityName']}
                label="内部实体"
                rules={[{ required: true, message: '请选择内部实体' }]}
              >
                <ServhubSelect
                  showSearch
                  optionFilterProp="label"
                  placeholder="选择实体"
                  options={internalEntities.map((entity) => ({
                    value: entity.name,
                    label: `${entity.label || entity.name}（${entity.name}）`,
                  }))}
                  onChange={() => {
                    dataSourceForm.setFieldValue(['config', 'dateField'], 'createdAt');
                    dataSourceForm.setFieldValue(['config', 'subjectNameField'], 'name');
                    dataSourceForm.setFieldValue(['config', 'subjectKeyField'], 'id');
                    dataSourceForm.setFieldValue(['config', 'groupField'], undefined);
                  }}
                />
              </Form.Item>
            </>
          )}

          {(selectedSourceType === 'feishu_cn'
            || selectedSourceType === 'feishu_base'
            || selectedSourceType === 'lark_global') && (
            <>
              <Alert
                type="info"
                showIcon
                message={selectedSourceType === 'lark_global'
                  ? '使用 Lark Developer Console 的自建应用凭证和 Base 标识。'
                  : '使用飞书开放平台自建应用凭证和多维表格标识。'}
                style={{ marginBottom: 16 }}
              />
              <Row gutter={16}>
                <Col span={12}>
                  <Form.Item name={['config', 'appId']} label="App ID" rules={[{ required: true }]}>
                    <Input placeholder="cli_xxx" autoComplete="off" />
                  </Form.Item>
                </Col>
                <Col span={12}>
                  <Form.Item
                    name={['config', 'appSecret']}
                    label="App Secret"
                    rules={editingDataSource ? [] : [{ required: true }]}
                  >
                    <Input.Password
                      placeholder={editingDataSource ? '留空表示不修改' : '请输入 App Secret'}
                      autoComplete="new-password"
                    />
                  </Form.Item>
                </Col>
              </Row>
              <Row gutter={16}>
                <Col span={12}>
                  <Form.Item name={['config', 'appToken']} label="App Token" rules={[{ required: true }]}>
                    <Input placeholder="bascn... / bas..." />
                  </Form.Item>
                </Col>
                <Col span={12}>
                  <Form.Item name={['config', 'tableId']} label="Table ID" rules={[{ required: true }]}>
                    <Input placeholder="tbl..." />
                  </Form.Item>
                </Col>
              </Row>
              <Row gutter={16}>
                <Col span={12}>
                  <Form.Item name={['config', 'viewId']} label="View ID（可选）">
                    <Input placeholder="vew..." />
                  </Form.Item>
                </Col>
                <Col span={12}>
                  <Form.Item name={['config', 'pageSize']} label="单页记录数">
                    <InputNumber min={1} max={500} style={{ width: '100%' }} />
                  </Form.Item>
                </Col>
              </Row>
            </>
          )}

          {selectedSourceType === 'tencent_docs' && (
            <>
              <Alert
                type="info"
                showIcon
                message="填写腾讯文档开放平台返回 JSON 数据的接口地址和 OAuth Access Token。"
                style={{ marginBottom: 16 }}
              />
              <Row gutter={16}>
                <Col span={12}>
                  <Form.Item name={['config', 'clientId']} label="Client ID（可选）">
                    <Input autoComplete="off" />
                  </Form.Item>
                </Col>
                <Col span={12}>
                  <Form.Item
                    name={['config', 'accessToken']}
                    label="Access Token"
                    rules={editingDataSource ? [] : [{ required: true }]}
                  >
                    <Input.Password
                      placeholder={editingDataSource ? '留空表示不修改' : 'OAuth Access Token'}
                      autoComplete="new-password"
                    />
                  </Form.Item>
                </Col>
              </Row>
              <Form.Item name={['config', 'apiUrl']} label="文档数据 API 地址" rules={[{ required: true }]}>
                <Input placeholder="https://docs.qq.com/openapi/..." />
              </Form.Item>
              <Form.Item name={['config', 'dataPath']} label="记录数组路径" rules={[{ required: true }]}>
                <Input placeholder="data.rows" />
              </Form.Item>
            </>
          )}

          {selectedSourceType === 'dingtalk_docs' && (
            <>
              <Alert
                type="info"
                showIcon
                message="系统会使用 AppKey/AppSecret 获取钉钉 access_token，再请求文档数据 API。"
                style={{ marginBottom: 16 }}
              />
              <Row gutter={16}>
                <Col span={12}>
                  <Form.Item name={['config', 'appKey']} label="AppKey" rules={[{ required: true }]}>
                    <Input autoComplete="off" />
                  </Form.Item>
                </Col>
                <Col span={12}>
                  <Form.Item
                    name={['config', 'appSecret']}
                    label="AppSecret"
                    rules={editingDataSource ? [] : [{ required: true }]}
                  >
                    <Input.Password
                      placeholder={editingDataSource ? '留空表示不修改' : '请输入 AppSecret'}
                      autoComplete="new-password"
                    />
                  </Form.Item>
                </Col>
              </Row>
              <Form.Item name={['config', 'apiUrl']} label="文档数据 API 地址" rules={[{ required: true }]}>
                <Input placeholder="https://api.dingtalk.com/..." />
              </Form.Item>
              <Form.Item name={['config', 'dataPath']} label="记录数组路径" rules={[{ required: true }]}>
                <Input placeholder="data.rows" />
              </Form.Item>
            </>
          )}

          {selectedSourceType === 'http_api' && (
            <>
              <Alert
                type="info"
                showIcon
                message="接口必须返回 JSON，系统按记录数组路径读取数据；生产地址必须使用 HTTPS。"
                style={{ marginBottom: 16 }}
              />
              <Row gutter={16}>
                <Col span={18}>
                  <Form.Item name={['config', 'apiUrl']} label="API 地址" rules={[{ required: true }]}>
                    <Input placeholder="https://api.example.com/data" />
                  </Form.Item>
                </Col>
                <Col span={6}>
                  <Form.Item name={['config', 'method']} label="请求方法">
                    <ServhubSelect options={[{ value: 'GET', label: 'GET' }]} />
                  </Form.Item>
                </Col>
              </Row>
              <Form.Item name={['config', 'dataPath']} label="记录数组路径" rules={[{ required: true }]}>
                <Input placeholder="data.rows" />
              </Form.Item>
              <Row gutter={16}>
                <Col span={12}>
                  <Form.Item name={['config', 'headersJson']} label="请求头 JSON">
                    <Input.TextArea rows={4} placeholder={'{"Authorization":"Bearer ..."}'} />
                  </Form.Item>
                </Col>
                <Col span={12}>
                  <Form.Item name={['config', 'paramsJson']} label="查询参数 JSON">
                    <Input.TextArea rows={4} placeholder={'{"pageSize":100}'} />
                  </Form.Item>
                </Col>
              </Row>
            </>
          )}

          <Divider orientation="left" plain>入库字段</Divider>
          <Alert
            type="warning"
            showIcon
            message="日期字段必须能解析为真实日期；每次同步会替换该数据源上一次同步的数据集，避免重复统计。"
            style={{ marginBottom: 16 }}
          />
          <Row gutter={16}>
            <Col span={12}>
              <Form.Item name={['config', 'dateField']} label="日期字段" rules={[{ required: true }]}>
                {selectedSourceType === 'internal_entity' ? (
                  <ServhubSelect
                    showSearch
                    optionFilterProp="label"
                    placeholder="选择日期或日期时间字段"
                    options={internalDateFieldOptions}
                  />
                ) : (
                  <Input placeholder="如：日期 / record_date" />
                )}
              </Form.Item>
            </Col>
            <Col span={12}>
                <Form.Item
                  name={['config', 'subjectNameField']}
                  label="主体名称字段（可选）"
                  tooltip="用于主体排行、主体分布、搜索和分组，例如商品名称、客服姓名"
                >
                  {selectedSourceType === 'internal_entity' ? (
                    <ServhubSelect allowClear showSearch optionFilterProp="label" placeholder="选择主体名称字段" options={internalEntityFieldOptions} />
                  ) : (
                    <Input placeholder="如：商品名称 / 客服姓名" />
                  )}
                </Form.Item>
            </Col>
          </Row>
          <Row gutter={16}>
            <Col span={12}>
                <Form.Item
                  name={['config', 'subjectKeyField']}
                  label="主体标识字段（可选）"
                  tooltip="主体的唯一 ID，用于区分同名主体；没有唯一 ID 时可以留空"
                >
                  {selectedSourceType === 'internal_entity' ? (
                    <ServhubSelect allowClear showSearch optionFilterProp="label" placeholder="选择主体标识字段" options={internalEntityFieldOptions} />
                  ) : (
                    <Input placeholder="如：商品ID / employee_id" />
                  )}
                </Form.Item>
            </Col>
            <Col span={12}>
              <Form.Item name={['config', 'groupField']} label="分组字段">
                {selectedSourceType === 'internal_entity' ? (
                  <ServhubSelect allowClear showSearch optionFilterProp="label" placeholder="选择分组字段（可选）" options={internalEntityFieldOptions} />
                ) : (
                  <Input placeholder="如：渠道 / 产品线" />
                )}
              </Form.Item>
            </Col>
          </Row>
          <Form.Item name="isEnabled" label="启用状态" valuePropName="checked">
            <Switch />
          </Form.Item>
        </Form>
      </Modal>
    </div>
  );
}
