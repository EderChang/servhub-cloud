import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import dayjs, { type Dayjs } from 'dayjs';
import { Alert,
  Button,
  Card,
  Col,
  DatePicker,
  Descriptions,
  Drawer,
  Form,
  Input,
  InputNumber,
  Modal,
  Popconfirm,
  Row,
  Segmented,
  Slider,
  Space,
  Spin,
  Statistic,
  Table,
  Tag,
  Typography,
  message,
  type TableColumnsType, } from 'antd';
import {
  BarChartOutlined,
  DeleteOutlined,
  DownloadOutlined,
  EyeOutlined,
  HistoryOutlined,
  PlusOutlined,
  PictureOutlined,
  ReloadOutlined,
  SaveOutlined,
  SettingOutlined,
} from '@ant-design/icons';
import {
  costComparisonApi,
  type CostComparisonCategory,
  type CostComparisonCustomCategory,
  type CostComparisonCustomItem,
  type CostComparisonInput,
  type CostComparisonResult,
  type CostComparisonRun,
  type CostComparisonSideResult,
} from '../../api';
import { useAuthStore } from '../../stores/auth';
import ServhubSelect from '../../components/ServhubSelect';

const { Title, Text, Paragraph } = Typography;

const INPUT_KEYS: Array<keyof CostComparisonInput> = [
  'headcount', 'selfOperatedHeadcount', 'monthlyPayDays', 'dailyWorkHours', 'scheduleFactor',
  'annualAttritionRate', 'outsourcedMonthlyFee', 'fixedSalary',
  'socialInsuranceHousingFund', 'employeeBenefits', 'annualBonusAllocation',
  'recruitmentAllocation', 'trainingAllocation', 'managementAllocation',
  'computerEquipment', 'systemCrmFee', 'phoneSupplies', 'workstationRent',
  'utilitiesProperty', 'foodAccommodationSubsidy',
  'outsourceCoordinationManagement', 'outsourceFacilitySystemSupport',
];

const PARAM_FIELDS: Array<{
  key: keyof CostComparisonInput;
  label: string;
  unit: string;
  step?: number;
  precision?: number;
}> = [
  { key: 'headcount', label: '客服总人数', unit: '人', step: 1, precision: 0 },
  { key: 'monthlyPayDays', label: '月计薪天数', unit: '天', step: 0.25, precision: 2 },
  { key: 'dailyWorkHours', label: '日均工作时长', unit: '小时', step: 0.5, precision: 1 },
  { key: 'scheduleFactor', label: '排班系数', unit: '倍', step: 0.1, precision: 2 },
  { key: 'annualAttritionRate', label: '员工年流失率', unit: '%', step: 1, precision: 2 },
  { key: 'outsourcedMonthlyFee', label: '月人均外包服务费', unit: '元/人/月', step: 100, precision: 2 },
];

function money(value?: number | null) {
  if (value === null || value === undefined || Number.isNaN(value)) return '—';
  return value.toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function rate(value?: number | null) {
  if (value === null || value === undefined || Number.isNaN(value)) return '—';
  return `${value >= 0 ? '+' : ''}${(value * 100).toFixed(2)}%`;
}

function toInput(values: Record<string, unknown>, customCategories?: CostComparisonCustomCategory[]): CostComparisonInput {
  const result: CostComparisonInput = {};
  INPUT_KEYS.forEach((key) => {
    const value = values[key];
    if (value !== undefined && value !== null && value !== '') {
      (result as Record<string, number>)[key] = Number(value);
    }
  });
  result.calculationMode = values.calculationMode === 'mixed' ? 'mixed' : 'comparison';
  if (customCategories) result.customCategories = customCategories;
  return result;
}

type CostRow = {
  key: string;
  category: string;
  categoryKey: string;
  label: string;
  field?: string;
  value: number;
  subtotal: boolean;
};

function flattenCategories(categories: CostComparisonCategory[]): CostRow[] {
  return categories.flatMap((category) => [
    ...category.items.map((item, index) => ({
      key: `${category.key}-${item.key}`,
      category: index === 0 ? category.label : '',
      categoryKey: category.key,
      label: item.label,
      field: item.key,
      value: item.perCapita,
      subtotal: false,
    })),
    {
      key: `${category.key}-subtotal`,
      category: '',
      categoryKey: category.key,
      label: `${category.label.replace(/^.+、/, '')}小计`,
      value: category.subtotal,
      subtotal: true,
    },
  ]);
}

function snapshotEscape(value: unknown) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function snapshotMoney(value: number) {
  return `¥ ${value.toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function createCostComparisonSnapshot(result: CostComparisonResult) {
  const renderSide = (title: string, side: CostComparisonSideResult, headcount: number) => `
    <section class="side-card"><h2>${snapshotEscape(title)}</h2>
      ${side.categories.map((category) => `
        <div class="category"><h3>${snapshotEscape(category.label)}</h3>
          <table><thead><tr><th>成本明细</th><th>人均月成本</th><th>团队月成本</th></tr></thead><tbody>
            ${category.items.map((item) => `<tr><td>${snapshotEscape(item.label)}</td><td>${snapshotMoney(item.perCapita)}</td><td>${snapshotMoney(item.perCapita * headcount)}</td></tr>`).join('')}
            <tr class="subtotal"><td>小计</td><td>${snapshotMoney(category.subtotal)}</td><td>${snapshotMoney(category.subtotal * headcount)}</td></tr>
          </tbody></table>
        </div>`).join('')}
      <div class="side-total"><span>参与人数</span><strong>${headcount} 人</strong><span>人均月综合</span><strong>${snapshotMoney(side.perCapita)}</strong><span>团队月总</span><strong>${snapshotMoney(side.monthlyTotal)}</strong><span>团队年总</span><strong>${snapshotMoney(side.annualTotal)}</strong></div>
    </section>`;
  const comparisonRows = result.comparison.map((row) => `<tr><th>${snapshotEscape(row.metric)}</th><td>${snapshotMoney(row.selfOperated)}</td><td>${snapshotMoney(row.outsourced)}</td><td>${row.difference >= 0 ? '+' : ''}${snapshotMoney(row.difference)}</td><td>${row.diffRate >= 0 ? '+' : ''}${(row.diffRate * 100).toFixed(2)}%</td></tr>`).join('');
  const params = PARAM_FIELDS.map((item) => {
    const value = (result.params as unknown as Record<string, number>)[item.key];
    return `<div><span>${snapshotEscape(item.label)}</span><strong>${snapshotEscape(value)} ${snapshotEscape(item.unit)}</strong></div>`;
  }).join('');
  const mixed = result.mixedSummary;
  const modeSummary = mixed ? `<section class="card mix"><h2>混合用工配比</h2><div class="mix-grid"><div><span>自营客服</span><strong>${mixed.selfOperatedHeadcount} 人 / ${(mixed.selfOperatedRate * 100).toFixed(1)}%</strong></div><div><span>外包客服</span><strong>${mixed.outsourcedHeadcount} 人 / ${(mixed.outsourcedRate * 100).toFixed(1)}%</strong></div><div><span>混合月总成本</span><strong>${snapshotMoney(mixed.combinedMonthlyTotal)}</strong></div><div><span>混合年总成本</span><strong>${snapshotMoney(mixed.combinedAnnualTotal)}</strong></div><div><span>混合人均月成本</span><strong>${snapshotMoney(mixed.blendedPerCapita)}</strong></div></div></section>` : '';
  const analysis = mixed ? modeSummary : `<section class="card comparison"><h2 style="margin:0 0 14px;font-size:20px">成本对比分析</h2><table><thead><tr><th>对比项</th><th>自营</th><th>外包</th><th>差异额</th><th>差异率</th></tr></thead><tbody>${comparisonRows}</tbody></table></section>`;
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>成本测算中心快照</title><style>
    :root{font-family:"PingFang SC","Microsoft YaHei","微软雅黑","Noto Sans CJK SC","Source Han Sans SC",Arial,sans-serif;color:#1f2937;background:#f4f6f8}*{box-sizing:border-box}body{margin:0;background:#f4f6f8}.page{max-width:1440px;margin:0 auto;padding:32px}.header{display:flex;justify-content:space-between;align-items:flex-end;gap:24px;margin-bottom:24px}.header h1{margin:0;font-size:30px}.muted{color:#6b7280;font-size:13px}.card,.side-card{background:#fff;border:1px solid #e5e7eb;border-radius:12px;padding:20px;box-shadow:0 2px 8px rgba(15,23,42,.04)}.params{display:grid;grid-template-columns:repeat(auto-fit,minmax(160px,1fr));gap:12px;margin-bottom:20px}.params div,.mix-grid div{padding:12px 14px;background:#f8fafc;border-radius:8px}.params span,.params strong,.mix-grid span,.mix-grid strong{display:block}.params span,.mix-grid span{color:#6b7280;font-size:12px;margin-bottom:4px}.params strong,.mix-grid strong{font-size:18px}.grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:20px;margin-bottom:20px}.category{margin-top:16px}.category h3{font-size:15px;margin:0 0 8px;color:#374151}table{width:100%;border-collapse:collapse;font-size:13px}th,td{padding:9px 10px;border-bottom:1px solid #edf0f2;text-align:right}th:first-child,td:first-child{text-align:left}.side-card h2{margin:0;font-size:20px}.subtotal{font-weight:600;background:#f8fafc}.side-total{display:grid;grid-template-columns:repeat(8,1fr);gap:8px;margin-top:18px;padding-top:14px;border-top:1px solid #e5e7eb;align-items:center}.side-total span{font-size:12px;color:#6b7280}.side-total strong{font-size:17px}.comparison,.mix{margin-bottom:20px}.mix h2{margin:0 0 14px;font-size:20px}.mix-grid{display:grid;grid-template-columns:repeat(5,minmax(0,1fr));gap:12px}.conclusion{border-left:4px solid #1677ff;background:#eff6ff;padding:16px 18px;line-height:1.8}.footer{margin-top:24px;color:#9ca3af;font-size:12px;text-align:right}@media(max-width:900px){.page{padding:16px}.grid{grid-template-columns:1fr}.side-total{grid-template-columns:repeat(2,1fr)}.mix-grid{grid-template-columns:1fr 1fr}}
  </style></head><body><main class="page"><header class="header"><div><h1>成本测算中心</h1><div class="muted">${mixed ? '混合用工配比测算快照' : '自营与外包客服全量方案对比快照'}</div></div><div class="muted">生成时间：${snapshotEscape(new Date(result.generatedAt).toLocaleString('zh-CN'))}</div></header><section class="card params"><h2 style="grid-column:1/-1;margin:0;font-size:18px">基础参数</h2>${params}</section><div class="grid">${renderSide('自营客服成本', result.selfOperated, result.params.selfOperatedHeadcount)}${renderSide('外包客服成本', result.outsourced, result.params.outsourcedHeadcount)}</div>${analysis}<section class="card"><h2 style="margin:0 0 14px;font-size:20px">自动结论</h2><div class="conclusion">${snapshotEscape(result.conclusion)}</div></section><div class="footer">ServHub 成本测算中心</div></main></body></html>`;
}

function CostDetailTable({
  title,
  categories,
  headcount,
  accent,
  onItemChange,
}: {
  title: string;
  categories: CostComparisonCategory[];
  headcount: number;
  accent: string;
  onItemChange?: (categoryKey: string, itemKey: string, value: number) => void;
}) {
  const rows = useMemo(() => flattenCategories(categories), [categories]);
  const columns: TableColumnsType<CostRow> = [
    {
      title: '类别',
      dataIndex: 'category',
      width: 150,
      render: (value) => value ? <Text strong>{value}</Text> : null,
    },
    {
      title: '成本明细',
      dataIndex: 'label',
      width: 150,
      render: (value, row) => row.subtotal ? <Text strong>{value}</Text> : value,
    },
    {
      title: '人均月成本（元）',
      dataIndex: 'value',
      width: 180,
      render: (value, row) => row.subtotal || !row.field ? (
        <Text strong style={{ color: accent }}>{money(value)}</Text>
      ) : (
        <InputNumber
          min={0}
          precision={2}
          value={value}
          style={{ width: '100%' }}
          onChange={(next) => onItemChange?.(row.categoryKey, row.field!, Number(next ?? 0))}
        />
      ),
    },
    {
      title: '团队月成本（元）',
      key: 'teamTotal',
      width: 170,
      align: 'right',
      render: (_, row) => (
        <Text strong={row.subtotal}>{money(row.value * headcount)}</Text>
      ),
    },
  ];
  return (
    <Card
      title={title}
      styles={{ body: { padding: 0 } }}
      style={{ height: '100%', borderTop: `3px solid ${accent}` }}
    >
      <Table<CostRow>
        rowKey="key"
        size="small"
        pagination={false}
        columns={columns}
        dataSource={rows}
        scroll={{ x: 650 }}
        rowClassName={(row) => row.subtotal ? 'cost-subtotal-row' : ''}
      />
    </Card>
  );
}

export default function CostComparison() {
  const [form] = Form.useForm();
  const [saveForm] = Form.useForm();
  const navigate = useNavigate();
  const { hasPermission, hasRole } = useAuthStore();
  const [loading, setLoading] = useState(true);
  const [calculating, setCalculating] = useState(false);
  const [result, setResult] = useState<CostComparisonResult | null>(null);
  const [ready, setReady] = useState(false);
  const [saveOpen, setSaveOpen] = useState(false);
  const [savingRun, setSavingRun] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [runs, setRuns] = useState<CostComparisonRun[]>([]);
  const [detailRun, setDetailRun] = useState<CostComparisonRun | null>(null);
  const [customCategories, setCustomCategories] = useState<CostComparisonCustomCategory[]>([]);
  const [structureOpen, setStructureOpen] = useState(false);
  const [draftCategories, setDraftCategories] = useState<CostComparisonCustomCategory[]>([]);
  const watched = Form.useWatch([], form) as Record<string, unknown> | undefined;
  const canUpdate = hasRole('admin') || hasPermission('CostComparison', 'update');
  const canCreate = hasRole('admin') || hasPermission('CostComparison', 'create');
  const canExport = hasRole('admin') || hasPermission('CostComparison', 'export');

  const calculate = async (input?: CostComparisonInput, silent = false) => {
    if (!silent) setCalculating(true);
    try {
      const data = await costComparisonApi.calc(input ?? toInput(form.getFieldsValue(true), customCategories));
      setResult(data);
    } finally {
      if (!silent) setCalculating(false);
    }
  };

  useEffect(() => {
    let active = true;
    costComparisonApi.getSettings()
      .then(async (settings) => {
        if (!active) return;
        setCustomCategories(settings.customCategories ?? []);
        const input = {
          ...toInput(settings as unknown as Record<string, unknown>, settings.customCategories ?? []),
          calculationMode: 'comparison' as const,
          selfOperatedHeadcount: Math.round(Number(settings.headcount ?? 10) / 2),
        };
        form.setFieldsValue(input);
        const data = await costComparisonApi.calc(input);
        if (!active) return;
        setResult(data);
        setReady(true);
      })
      .finally(() => active && setLoading(false));
    return () => { active = false; };
  }, [form]);

  useEffect(() => {
    if (!ready || !watched) return undefined;
    const timer = window.setTimeout(() => {
      void calculate(toInput(watched, customCategories), true).catch(() => undefined);
    }, 300);
    return () => window.clearTimeout(timer);
  }, [watched, customCategories, ready]);

  useEffect(() => {
    if (!ready || watched?.calculationMode !== 'mixed') return;
    const total = Math.max(1, Math.round(Number(watched.headcount ?? 1)));
    const current = Number(watched.selfOperatedHeadcount);
    const next = Number.isFinite(current) ? Math.min(total, Math.max(0, Math.round(current))) : Math.round(total / 2);
    if (current !== next) form.setFieldValue('selfOperatedHeadcount', next);
  }, [form, ready, watched?.calculationMode, watched?.headcount, watched?.selfOperatedHeadcount]);

  const saveSettings = async () => {
    const input = toInput(await form.validateFields(), customCategories);
    await costComparisonApi.updateSettings(input);
    message.success('当前测算参数已保存为默认设置');
  };

  const exportCurrent = async () => {
    const input = toInput(await form.validateFields(), customCategories);
    const blob = await costComparisonApi.exportCalculation(input);
    const url = window.URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `成本测算中心_${dayjs().format('YYYYMMDD')}.xlsx`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => window.URL.revokeObjectURL(url), 1000);
    message.success('测算 Excel 已导出');
  };

  const openSave = () => {
    const month = dayjs();
    saveForm.setFieldsValue({
      periodMonth: month,
      label: `${month.format('YYYY-MM')} 成本测算中心`,
      notes: '',
    });
    setSaveOpen(true);
  };

  const saveRun = async () => {
    const values = await saveForm.validateFields();
    const periodMonth = (values.periodMonth as Dayjs).format('YYYY-MM');
    setSavingRun(true);
    try {
      await costComparisonApi.createRun({
        ...toInput(await form.validateFields()),
        customCategories,
        periodMonth,
        label: values.label,
        notes: values.notes,
      });
      setSaveOpen(false);
      message.success(`${periodMonth} 测算已保存`);
      Modal.confirm({
        title: '测算保存成功',
        content: '是否前往月份成本对比页面？',
        okText: '前往对比',
        cancelText: '继续测算',
        onOk: () => navigate(`/cost-comparison/trend?months=${periodMonth}`),
      });
    } finally {
      setSavingRun(false);
    }
  };

  const updateCategoryItem = (categoryKey: string, itemKey: string, value: number) => {
    setCustomCategories((previous) => previous.map((category) => category.key !== categoryKey
      ? category
      : { ...category, items: category.items.map((item) => item.key === itemKey ? { ...item, perCapita: value } : item) }));
  };

  const openStructureEditor = () => {
    setDraftCategories(JSON.parse(JSON.stringify(customCategories)) as CostComparisonCustomCategory[]);
    setStructureOpen(true);
  };

  const saveStructure = () => {
    const normalized = draftCategories
      .filter((category) => category.label.trim())
      .map((category) => ({
        ...category,
        label: category.label.trim(),
        items: category.items
          .filter((item) => item.label.trim())
          .map((item) => ({ ...item, label: item.label.trim(), perCapita: Math.max(0, Number(item.perCapita) || 0) })),
      }));
    setCustomCategories(normalized);
    setStructureOpen(false);
    message.success('成本类别和明细已更新，请点击“保存当前参数”持久化');
  };

  const exportSnapshot = () => {
    if (!result) return;
    const html = createCostComparisonSnapshot(result);
    const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
    const url = window.URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `成本测算中心快照_${dayjs().format('YYYYMMDD_HHmmss')}.html`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => window.URL.revokeObjectURL(url), 1000);
    message.success('成本测算中心 HTML 快照已生成');
  };

  const patchDraftCategory = (categoryKey: string, patch: Partial<CostComparisonCustomCategory>) => {
    setDraftCategories((previous) => previous.map((category) => category.key === categoryKey ? { ...category, ...patch } : category));
  };

  const patchDraftItem = (categoryKey: string, itemKey: string, patch: Partial<CostComparisonCustomItem>) => {
    setDraftCategories((previous) => previous.map((category) => category.key !== categoryKey
      ? category
      : { ...category, items: category.items.map((item) => item.key === itemKey ? { ...item, ...patch } : item) }));
  };

  const addDraftCategory = () => {
    const categoryKey = `custom-category-${Date.now()}`;
    setDraftCategories((previous) => [...previous, {
      key: categoryKey,
      label: '新成本类别',
      side: 'self',
      items: [{ key: `${categoryKey}-item-${Date.now()}`, label: '新成本明细', perCapita: 0 }],
    }]);
  };

  const addDraftItem = (categoryKey: string) => {
    setDraftCategories((previous) => previous.map((category) => category.key !== categoryKey
      ? category
      : { ...category, items: [...category.items, { key: `${categoryKey}-item-${Date.now()}`, label: '新成本明细', perCapita: 0 }] }));
  };

  const removeDraftCategory = (categoryKey: string) => {
    setDraftCategories((previous) => previous.filter((category) => category.key !== categoryKey));
  };

  const removeDraftItem = (categoryKey: string, itemKey: string) => {
    setDraftCategories((previous) => previous.map((category) => category.key !== categoryKey
      ? category
      : { ...category, items: category.items.filter((item) => item.key !== itemKey) }));
  };

  const loadRuns = async () => {
    setHistoryLoading(true);
    try {
      setRuns(await costComparisonApi.listRuns());
    } finally {
      setHistoryLoading(false);
    }
  };

  const openHistory = () => {
    setHistoryOpen(true);
    void loadRuns();
  };

  const openDetail = async (id: string) => {
    setDetailRun(await costComparisonApi.getRun(id));
  };

  const deleteRun = async (id: string) => {
    await costComparisonApi.deleteRun(id);
    message.success('历史测算已删除');
    await loadRuns();
  };

  const historyColumns: TableColumnsType<CostComparisonRun> = [
    { title: '月份', dataIndex: 'periodMonth', width: 100, render: (value) => <Tag color="blue">{value}</Tag> },
    { title: '模式', key: 'mode', width: 110, render: (_, row) => row.paramsSnapshot?.calculationMode === 'mixed' ? <Tag color="purple">混合配比</Tag> : <Tag>全量对比</Tag> },
    { title: '名称', dataIndex: 'label', ellipsis: true },
    { title: '人数', dataIndex: 'headcount', width: 75, align: 'right' },
    { title: '自营人均', dataIndex: 'selfPerCapita', width: 110, align: 'right', render: money },
    { title: '外包人均', dataIndex: 'outsourcePerCapita', width: 110, align: 'right', render: money },
    { title: '差异率', dataIndex: 'diffRate', width: 95, align: 'right', render: rate },
    { title: '保存时间', dataIndex: 'createdAt', width: 155, render: (value) => dayjs(value).format('YYYY-MM-DD HH:mm') },
    {
      title: '操作',
      key: 'actions',
      width: 205,
      fixed: 'right',
      render: (_, row) => (
        <Space size={4}>
          <Button type="link" size="small" icon={<EyeOutlined />} onClick={() => void openDetail(row.id)}>详情</Button>
          <Button type="link" size="small" icon={<BarChartOutlined />} onClick={() => navigate(`/cost-comparison/trend?months=${row.periodMonth}`)}>对比</Button>
          {canUpdate && (
            <Popconfirm title="确定删除这条测算记录？" onConfirm={() => void deleteRun(row.id)}>
              <Button danger type="link" size="small" icon={<DeleteOutlined />}>删除</Button>
            </Popconfirm>
          )}
        </Space>
      ),
    },
  ];

  if (loading || !result) {
    return <div style={{ minHeight: 420, display: 'grid', placeItems: 'center' }}><Spin size="large" tip="加载测算参数..."><span /></Spin></div>;
  }

  const headcount = Number(watched?.headcount ?? result.params.headcount ?? 10);
  const isMixed = (watched?.calculationMode ?? result.params.calculationMode) === 'mixed';
  const selfOperatedHeadcount = result.params.selfOperatedHeadcount;
  const outsourcedHeadcount = result.params.outsourcedHeadcount;
  const comparisonColumns: TableColumnsType<CostComparisonResult['comparison'][number]> = [
    { title: '对比项', dataIndex: 'metric', width: 160, render: (value) => <Text strong>{value}</Text> },
    { title: '自营', dataIndex: 'selfOperated', align: 'right', render: (value) => `¥ ${money(value)}` },
    { title: '外包', dataIndex: 'outsourced', align: 'right', render: (value) => `¥ ${money(value)}` },
    {
      title: '差异额（自营-外包）', dataIndex: 'difference', align: 'right',
      render: (value) => <Text type={value > 0 ? 'danger' : 'success'}>{value >= 0 ? '+' : ''}¥ {money(value)}</Text>,
    },
    {
      title: '差异率', dataIndex: 'diffRate', align: 'right',
      render: (value) => <Tag color={Math.abs(value) <= 0.01 ? 'default' : value > 0 ? 'red' : 'green'}>{rate(value)}</Tag>,
    },
  ];

  return (
    <div style={{ padding: '4px 2px 24px' }}>
      <Space direction="vertical" size={16} style={{ width: '100%' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', gap: 16, flexWrap: 'wrap', alignItems: 'flex-start' }}>
          <div>
            <Title level={3} style={{ margin: 0 }}>成本测算中心</Title>
            <Paragraph type="secondary" style={{ margin: '6px 0 0' }}>按统一口径比较自营与外包客服的人均、团队月度及年度成本，支持自定义成本类别和明细。</Paragraph>
          </div>
          <Space wrap>
            <Button icon={<HistoryOutlined />} onClick={openHistory}>历史记录</Button>
            {canUpdate && <Button icon={<SettingOutlined />} onClick={openStructureEditor}>编辑成本结构</Button>}
            <Button icon={<BarChartOutlined />} onClick={() => navigate('/cost-comparison/trend')}>月份对比</Button>
          </Space>
        </div>

        <Form form={form} layout="vertical">
          <Card title="基础参数" extra={<Text type="secondary">参数与成本明细修改后 300ms 自动重算</Text>}>
            <Form.Item name="calculationMode" label="测算模式" style={{ marginBottom: 20 }}>
              <Segmented
                block
                options={[
                  { label: '全量方案对比', value: 'comparison' },
                  { label: '混合用工配比', value: 'mixed' },
                ]}
              />
            </Form.Item>
            <Row gutter={[16, 4]}>
              {PARAM_FIELDS.map((item) => (
                <Col xs={24} sm={12} lg={8} key={item.key}>
                  <Form.Item name={item.key} label={item.label} rules={[{ required: true, message: `请输入${item.label}` }]}>
                    <InputNumber min={item.key === 'headcount' ? 1 : 0} step={item.step} precision={item.precision} addonAfter={item.unit} style={{ width: '100%' }} />
                  </Form.Item>
                </Col>
              ))}
            </Row>
            <Text type="secondary" style={{ display: 'block', marginTop: -2 }}>
              提示：月计薪天数、日均工作时长、排班系数与流失率为记录性参数，用于人工核算时薪与补员参考；成本合计仍按「人均月成本 × 人数」计算。
            </Text>
            {isMixed && (
              <Card size="small" title="客服人数配比" style={{ marginTop: 4, background: 'var(--servhub-fill-info)' }}>
                <Row gutter={[20, 12]} align="middle">
                  <Col xs={24} md={5}>
                    <Statistic title="自营客服" value={selfOperatedHeadcount} suffix={`/ ${headcount} 人`} valueStyle={{ color: '#1677ff' }} />
                    <Text type="secondary">占比 {headcount ? ((selfOperatedHeadcount / headcount) * 100).toFixed(1) : '0.0'}%</Text>
                  </Col>
                  <Col xs={24} md={14}>
                    <Form.Item name="selfOperatedHeadcount" style={{ margin: 0 }}>
                      <Slider
                        min={0}
                        max={Math.max(1, Math.round(headcount))}
                        step={1}
                        marks={{ 0: '全外包', [Math.max(1, Math.round(headcount))]: '全自营' }}
                        tooltip={{ formatter: (value) => `自营 ${value ?? 0} 人，外包 ${Math.max(0, headcount - Number(value ?? 0))} 人` }}
                      />
                    </Form.Item>
                  </Col>
                  <Col xs={24} md={5}>
                    <Statistic title="外包客服" value={outsourcedHeadcount} suffix={`/ ${headcount} 人`} valueStyle={{ color: '#13a8a8' }} />
                    <Text type="secondary">占比 {headcount ? ((outsourcedHeadcount / headcount) * 100).toFixed(1) : '0.0'}%</Text>
                  </Col>
                </Row>
              </Card>
            )}
          </Card>

          <Row gutter={[16, 16]} style={{ marginTop: 16 }} align="stretch">
            <Col xs={24} xl={12}>
              <CostDetailTable title={`自营客服成本（${selfOperatedHeadcount} 人）`} categories={result.selfOperated.categories} headcount={selfOperatedHeadcount} accent="#1677ff" onItemChange={updateCategoryItem} />
            </Col>
            <Col xs={24} xl={12}>
              <CostDetailTable title={`外包客服成本（${outsourcedHeadcount} 人）`} categories={result.outsourced.categories} headcount={outsourcedHeadcount} accent="#13a8a8" onItemChange={updateCategoryItem} />
            </Col>
          </Row>
        </Form>

        {isMixed && result.mixedSummary ? (
          <>
            <Row gutter={[16, 16]}>
              <Col xs={24} sm={12} xl={6}><Card><Statistic title={`自营月成本（${result.mixedSummary.selfOperatedHeadcount} 人）`} value={result.mixedSummary.selfMonthlyTotal} precision={2} prefix="¥" /></Card></Col>
              <Col xs={24} sm={12} xl={6}><Card><Statistic title={`外包月成本（${result.mixedSummary.outsourcedHeadcount} 人）`} value={result.mixedSummary.outsourcedMonthlyTotal} precision={2} prefix="¥" /></Card></Col>
              <Col xs={24} sm={12} xl={6}><Card><Statistic title="混合月总成本" value={result.mixedSummary.combinedMonthlyTotal} precision={2} prefix="¥" valueStyle={{ color: '#1677ff' }} /></Card></Col>
              <Col xs={24} sm={12} xl={6}><Card><Statistic title="混合年总成本" value={result.mixedSummary.combinedAnnualTotal} precision={2} prefix="¥" /></Card></Col>
            </Row>
            <Card title="混合用工测算汇总">
              <Descriptions bordered size="small" column={{ xs: 1, sm: 2, lg: 3 }}>
                <Descriptions.Item label="客服总人数">{result.mixedSummary.totalHeadcount} 人</Descriptions.Item>
                <Descriptions.Item label="自营配比">{result.mixedSummary.selfOperatedHeadcount} 人 / {(result.mixedSummary.selfOperatedRate * 100).toFixed(1)}%</Descriptions.Item>
                <Descriptions.Item label="外包配比">{result.mixedSummary.outsourcedHeadcount} 人 / {(result.mixedSummary.outsourcedRate * 100).toFixed(1)}%</Descriptions.Item>
                <Descriptions.Item label="自营人均月成本">¥ {money(result.selfOperated.perCapita)}</Descriptions.Item>
                <Descriptions.Item label="外包人均月成本">¥ {money(result.outsourced.perCapita)}</Descriptions.Item>
                <Descriptions.Item label="混合人均月成本">¥ {money(result.mixedSummary.blendedPerCapita)}</Descriptions.Item>
              </Descriptions>
            </Card>
          </>
        ) : (
          <>
            <Row gutter={[16, 16]}>
              <Col xs={24} md={8}><Card><Statistic title="自营人均月综合" value={result.selfOperated.perCapita} precision={2} prefix="¥" /></Card></Col>
              <Col xs={24} md={8}><Card><Statistic title="外包人均月综合" value={result.outsourced.perCapita} precision={2} prefix="¥" /></Card></Col>
              <Col xs={24} md={8}><Card><Statistic title="团队年度成本差异" value={result.comparison[2].difference} precision={2} prefix="¥" valueStyle={{ color: result.comparison[2].difference > 0 ? '#cf1322' : '#389e0d' }} /></Card></Col>
            </Row>

            <Card title="成本对比分析">
              <Table rowKey="metric" pagination={false} size="middle" columns={comparisonColumns} dataSource={result.comparison} scroll={{ x: 760 }} />
            </Card>
          </>
        )}

        <Card title="自动结论">
          <Alert
            type={isMixed ? 'info' : Math.abs(result.comparison[0].diffRate) <= 0.01 ? 'info' : result.comparison[0].diffRate > 0 ? 'warning' : 'success'}
            showIcon
            message={result.conclusion}
          />
        </Card>

        <Card>
          <Space wrap>
            <Button type="primary" loading={calculating} icon={<ReloadOutlined />} onClick={() => void calculate()}>重新测算</Button>
            {canUpdate && <Button icon={<SettingOutlined />} onClick={() => void saveSettings()}>保存当前参数</Button>}
            {canExport && <Button icon={<DownloadOutlined />} onClick={() => void exportCurrent()}>导出 Excel</Button>}
            {canExport && <Button icon={<PictureOutlined />} onClick={exportSnapshot}>生成 HTML 快照</Button>}
            {canCreate && <Button icon={<SaveOutlined />} onClick={openSave}>保存为月份测算</Button>}
          </Space>
        </Card>
      </Space>

      <Modal title="保存为月份测算" open={saveOpen} onCancel={() => setSaveOpen(false)} onOk={() => void saveRun()} confirmLoading={savingRun} okText="保存">
        <Form form={saveForm} layout="vertical">
          <Form.Item name="periodMonth" label="归档月份" rules={[{ required: true, message: '请选择归档月份' }]}>
            <DatePicker picker="month" format="YYYY-MM" style={{ width: '100%' }} />
          </Form.Item>
          <Form.Item name="label" label="测算名称"><Input maxLength={100} placeholder="例如：旺季客服成本方案" /></Form.Item>
          <Form.Item name="notes" label="备注"><Input.TextArea rows={3} maxLength={1000} showCount /></Form.Item>
        </Form>
      </Modal>

      <Drawer title="成本测算历史" width="min(1040px, 92vw)" open={historyOpen} onClose={() => setHistoryOpen(false)}>
        <Table rowKey="id" loading={historyLoading} columns={historyColumns} dataSource={runs} pagination={{ pageSize: 10 }} scroll={{ x: 1050 }} />
      </Drawer>

      <Modal title={detailRun?.label || '测算详情'} width={760} open={!!detailRun} onCancel={() => setDetailRun(null)} footer={<Button onClick={() => setDetailRun(null)}>关闭</Button>}>
        {detailRun && (
          <Space direction="vertical" size={16} style={{ width: '100%' }}>
            <Descriptions bordered size="small" column={2}>
              <Descriptions.Item label="归档月份">{detailRun.periodMonth}</Descriptions.Item>
              <Descriptions.Item label="客服人数">{detailRun.headcount} 人</Descriptions.Item>
              <Descriptions.Item label="测算模式">{detailRun.paramsSnapshot?.calculationMode === 'mixed' ? '混合用工配比' : '全量方案对比'}</Descriptions.Item>
              {detailRun.result?.mixedSummary && <Descriptions.Item label="人员配比">自营 {detailRun.result.mixedSummary.selfOperatedHeadcount} 人 / 外包 {detailRun.result.mixedSummary.outsourcedHeadcount} 人</Descriptions.Item>}
              <Descriptions.Item label="自营人均">¥ {money(detailRun.selfPerCapita)}</Descriptions.Item>
              <Descriptions.Item label="外包人均">¥ {money(detailRun.outsourcePerCapita)}</Descriptions.Item>
              <Descriptions.Item label="年度差异">¥ {money(detailRun.diffAnnualTotal)}</Descriptions.Item>
              <Descriptions.Item label="差异率">{rate(detailRun.diffRate)}</Descriptions.Item>
              <Descriptions.Item label="备注" span={2}>{detailRun.notes || '—'}</Descriptions.Item>
            </Descriptions>
            <Alert type="info" message={detailRun.conclusion} />
          </Space>
        )}
      </Modal>

      <Modal
        title="编辑成本结构"
        width={960}
        open={structureOpen}
        onCancel={() => setStructureOpen(false)}
        onOk={saveStructure}
        okText="应用结构"
        cancelText="取消"
      >
        <Space direction="vertical" size={12} style={{ width: '100%' }}>
          <Alert type="info" showIcon message="类别和明细调整后会立即参与测算；点击“保存当前参数”后才会保存为默认结构。外包服务费明细会与顶部月人均外包服务费联动。" />
          {draftCategories.map((category) => (
            <Card
              key={category.key}
              size="small"
              title={
                <Space wrap>
                  <Input value={category.label} onChange={(event) => patchDraftCategory(category.key, { label: event.target.value })} style={{ width: 250 }} />
                  <ServhubSelect
                    value={category.side}
                    onChange={(side) => patchDraftCategory(category.key, { side })}
                    options={[{ value: 'self', label: '自营客服成本' }, { value: 'outsourced', label: '外包客服成本' }]}
                    style={{ width: 160 }}
                  />
                </Space>
              }
              extra={<Button danger type="text" icon={<DeleteOutlined />} onClick={() => removeDraftCategory(category.key)}>删除类别</Button>}
            >
              <Space direction="vertical" size={8} style={{ width: '100%' }}>
                {category.items.map((item) => (
                  <Space key={item.key} style={{ width: '100%' }}>
                    <Input value={item.label} onChange={(event) => patchDraftItem(category.key, item.key, { label: event.target.value })} placeholder="明细名称" />
                    <InputNumber min={0} precision={2} value={item.perCapita} onChange={(value) => patchDraftItem(category.key, item.key, { perCapita: Number(value ?? 0) })} addonAfter="元/人/月" style={{ width: 180 }} />
                    <Button danger type="text" icon={<DeleteOutlined />} onClick={() => removeDraftItem(category.key, item.key)} aria-label={`删除${item.label}`} />
                  </Space>
                ))}
                <Button type="dashed" icon={<PlusOutlined />} onClick={() => addDraftItem(category.key)}>添加明细</Button>
              </Space>
            </Card>
          ))}
          <Button type="dashed" block icon={<PlusOutlined />} onClick={addDraftCategory}>添加成本类别</Button>
        </Space>
      </Modal>
    </div>
  );
}
