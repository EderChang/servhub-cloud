import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Alert,
  Button,
  Card,
  Col,
  DatePicker,
  Empty,
  Input,
  Progress,
  Row,
  Space,
  Spin,
  Statistic,
  Table,
  Tag,
  Typography,
  message,
  type TableColumnsType,
} from 'antd';
import {
  BarChartOutlined,
  DatabaseOutlined,
  DeleteOutlined,
  DownloadOutlined,
  ExperimentOutlined,
  PlusOutlined,
  ReloadOutlined,
  SafetyCertificateOutlined,
} from '@ant-design/icons';
import dayjs, { type Dayjs } from 'dayjs';

import {
  biApi,
  type BiAnalysisAggregation,
  type BiAnalysisFieldProfile,
  type BiAnalysisResult,
  type BiAnalysisSchema,
  type BiDashboardDefinition,
  type BiShop,
} from '../../api';
import ServhubSelect from '../../components/ServhubSelect';
import FieldFilter, { type FilterCondition } from './components/FieldFilter';
import BarChart from './components/BarChart';

const { Title, Text } = Typography;

interface AnalysisMetricState {
  id: string;
  field: string;
  aggregation: BiAnalysisAggregation;
  alias: string;
  aliasEdited?: boolean;
}

const AGGREGATION_OPTIONS = [
  { value: 'sum', label: '求和' },
  { value: 'avg', label: '平均值' },
  { value: 'count', label: '非空计数' },
  { value: 'distinct_count', label: '去重计数' },
  { value: 'max', label: '最大值' },
  { value: 'min', label: '最小值' },
];

const AGGREGATION_LABEL: Record<BiAnalysisAggregation, string> = Object.fromEntries(
  AGGREGATION_OPTIONS.map((item) => [item.value, item.label]),
) as Record<BiAnalysisAggregation, string>;

function buildMetricAlias(
  field: string,
  aggregation: BiAnalysisAggregation,
  labels: Map<string, string>,
) {
  if (field === '__rows') return '记录数';
  return `${labels.get(field) || field}（${AGGREGATION_LABEL[aggregation]}）`;
}

const BUILTIN_DASHBOARDS: BiDashboardDefinition[] = [
  {
    id: 'operation',
    key: 'operation',
    name: '运营看板',
    description: '店铺运营核心指标',
    icon: 'fund',
    color: '#0085d0',
    primaryMetric: 'gmv',
    metrics: [],
    isActive: true,
    isSystem: true,
    createdAt: '',
    updatedAt: '',
  },
  {
    id: 'service',
    key: 'service',
    name: '客服看板',
    description: '客服服务与转化指标',
    icon: 'customer-service',
    color: '#5e9a22',
    primaryMetric: 'orders',
    metrics: [],
    isActive: true,
    isSystem: true,
    createdAt: '',
    updatedAt: '',
  },
];

function formatValue(value: unknown) {
  if (value == null || value === '') return '-';
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) return '-';
    return new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 4 }).format(value);
  }
  return String(value);
}

function dimensionDisplay(row: Record<string, unknown>, field: string) {
  return (row.__dimensionLabels as Record<string, unknown> | undefined)?.[field] ?? row[field];
}

function downloadCsv(result: BiAnalysisResult, labels: Map<string, string>) {
  const columns = result.columns.map((column) => column.key);
  const escape = (value: unknown) => `"${String(value ?? '').replace(/"/g, '""')}"`;
  const content = [
    columns.map((column) => escape(labels.get(column) || column)).join(','),
    ...result.rows.map((row) => columns.map((column) => escape(dimensionDisplay(row, column))).join(',')),
  ].join('\n');
  const url = URL.createObjectURL(new Blob([`\ufeff${content}`], { type: 'text/csv;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = `BI自助分析_${dayjs().format('YYYYMMDD_HHmmss')}.csv`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export default function SelfServiceAnalysis() {
  const [shops, setShops] = useState<BiShop[]>([]);
  const [dashboards, setDashboards] = useState<BiDashboardDefinition[]>(BUILTIN_DASHBOARDS);
  const [shopId, setShopId] = useState('');
  const [dashboardType, setDashboardType] = useState('operation');
  const [datasetId, setDatasetId] = useState('');
  const [schema, setSchema] = useState<BiAnalysisSchema | null>(null);
  const [dimensions, setDimensions] = useState<string[]>(['recordDate']);
  const [metrics, setMetrics] = useState<AnalysisMetricState[]>([]);
  const [filters, setFilters] = useState<FilterCondition[]>([]);
  const [dateRange, setDateRange] = useState<[Dayjs, Dayjs] | null>(null);
  const [dateGranularity, setDateGranularity] = useState<'daily' | 'weekly' | 'monthly'>('daily');
  const [result, setResult] = useState<BiAnalysisResult | null>(null);
  const [loadingBase, setLoadingBase] = useState(true);
  const [loadingSchema, setLoadingSchema] = useState(false);
  const [querying, setQuerying] = useState(false);

  useEffect(() => {
    setLoadingBase(true);
    Promise.all([
      biApi.getShops({ pageSize: 200, page: 1 }),
      biApi.getDashboardDefinitions({ includeInactive: false }),
    ])
      .then(([shopResult, dashboardResult]) => {
        const activeShops = (shopResult.items || []).filter((shop) => shop.status === 'active');
        const activeDashboards = dashboardResult.filter((item) => item.isActive && item.key !== 'ad' && item.key !== 'overview');
        setShops(activeShops);
        setDashboards(activeDashboards.length > 0 ? activeDashboards : BUILTIN_DASHBOARDS);
        if (activeShops[0]) setShopId(activeShops[0].id);
        if (activeDashboards[0] && !activeDashboards.some((item) => item.key === dashboardType)) {
          setDashboardType(activeDashboards[0].key);
        }
      })
      .catch((error) => message.error((error as { message?: string }).message || 'BI 基础配置加载失败'))
      .finally(() => setLoadingBase(false));
  }, []);

  const loadSchema = useCallback(async () => {
    if (!shopId || !dashboardType) {
      setSchema(null);
      return;
    }
    setLoadingSchema(true);
    try {
      const nextSchema = await biApi.getAnalysisSchema({
        shopId,
        dashboardType,
        ...(datasetId ? { datasetId } : {}),
      });
      setSchema(nextSchema);
      const availableFields = new Set(nextSchema.fields.map((field) => field.field));
      setDimensions((current) => {
        const valid = current.filter((field) => availableFields.has(field)).slice(0, 3);
        return valid.length > 0 ? valid : nextSchema.fields.some((field) => field.field === 'recordDate') ? ['recordDate'] : [];
      });
      setMetrics((current) => {
        const valid = current.filter((metric) => metric.field === '__rows' || availableFields.has(metric.field));
        if (valid.length > 0) return valid;
        const preferred = nextSchema.fields.find((field) => field.role === 'metric');
        return [{
          id: `${Date.now()}-metric`,
          field: preferred?.field || '__rows',
          aggregation: preferred ? preferred.recommendedAggregation ?? 'sum' : 'count',
          alias: preferred ? buildMetricAlias(preferred.field, preferred.recommendedAggregation ?? 'sum', new Map([[preferred.field, preferred.label]])) : '记录数',
          aliasEdited: false,
        }];
      });
      setResult(null);
    } catch (error) {
      setSchema(null);
      message.error((error as { message?: string }).message || '数据模型加载失败');
    } finally {
      setLoadingSchema(false);
    }
  }, [shopId, dashboardType, datasetId]);

  useEffect(() => {
    void loadSchema();
  }, [loadSchema]);

  useEffect(() => {
    setDatasetId('');
    setFilters([]);
    setResult(null);
  }, [shopId, dashboardType]);

  const fieldLabelMap = useMemo(() => new Map(
    (schema?.fields ?? []).map((field) => [field.field, field.label || field.field]),
  ), [schema]);
  const dimensionOptions = useMemo(() => (schema?.fields ?? []).map((field) => ({
    value: field.field,
    label: `${field.label}${field.field !== field.label ? `（${field.field}）` : ''}`,
  })), [schema]);
  const metricOptions = useMemo(() => [
    { value: '__rows', label: '记录数（系统）' },
    ...(schema?.fields ?? [])
      .filter((field) => field.role === 'metric')
      .map((field) => ({ value: field.field, label: `${field.label}（${field.field}）` })),
  ], [schema]);
  const filterFields = useMemo(() => (schema?.fields ?? []).map((field) => ({
    value: field.field,
    label: field.label,
    type: field.type,
    filterControl: field.filterControl,
    options: field.options,
    optionsTruncated: field.optionsTruncated,
  })), [schema]);
  const loadFilterOptions = useCallback(async (field: string, search: string) => {
    const response = await biApi.getFilterOptions({ shopId, dashboardType, datasetId: datasetId || undefined, field, search });
    return response.options;
  }, [shopId, dashboardType, datasetId]);

  const updateMetric = (id: string, patch: Partial<AnalysisMetricState>) => {
    setMetrics((current) => current.map((metric) => metric.id === id ? { ...metric, ...patch } : metric));
  };

  const addMetric = () => {
    if (metrics.length >= 8) return;
    const firstMetric = metricOptions[0];
    setMetrics((current) => [...current, {
      id: `${Date.now()}-${current.length}`,
      field: String(firstMetric?.value || '__rows'),
      aggregation: firstMetric?.value === '__rows' ? 'count' : 'sum',
      alias: buildMetricAlias(String(firstMetric?.value || '__rows'), firstMetric?.value === '__rows' ? 'count' : 'sum', fieldLabelMap),
      aliasEdited: false,
    }]);
  };

  const runAnalysis = async () => {
    if (!shopId || !dashboardType || metrics.length === 0) {
      message.warning('请选择店铺、看板和至少一个指标');
      return;
    }
    setQuerying(true);
    try {
      const aliases = new Set<string>();
      const normalizedMetrics = metrics.map((metric, index) => {
        const baseAlias = metric.alias.trim()
          || `${AGGREGATION_LABEL[metric.aggregation]}${fieldLabelMap.get(metric.field) || metric.field}`;
        let alias = baseAlias;
        let suffix = 2;
        while (aliases.has(alias)) alias = `${baseAlias}${suffix++}`;
        aliases.add(alias);
        return { field: metric.field, aggregation: metric.aggregation, alias };
      });
      const response = await biApi.analyze({
        shopId,
        dashboardType,
        ...(datasetId ? { datasetId } : {}),
        ...(dateRange ? {
          startDate: dateRange[0].format('YYYY-MM-DD'),
          endDate: dateRange[1].format('YYYY-MM-DD'),
        } : {}),
        dimensions,
        metrics: normalizedMetrics,
        filters,
        dateGranularity,
        orderBy: normalizedMetrics[0]?.alias,
        orderDir: 'desc',
        limit: 500,
      });
      setResult(response);
      message.success(`分析完成，共聚合 ${response.meta.totalGroups} 组数据`);
    } catch (error) {
      message.error((error as { message?: string }).message || '分析查询失败');
    } finally {
      setQuerying(false);
    }
  };

  const resultLabels = useMemo(() => {
    const labels = new Map(fieldLabelMap);
    for (const metric of metrics) {
      if (metric.alias.trim()) labels.set(metric.alias.trim(), metric.alias.trim());
    }
    for (const column of result?.columns ?? []) {
      if (column.kind === 'metric' && !labels.has(column.key)) labels.set(column.key, column.key);
    }
    return labels;
  }, [fieldLabelMap, metrics, result]);
  const tableColumns = useMemo<TableColumnsType<Record<string, unknown>>>(() => (
    result?.columns.map((column) => ({
      title: resultLabels.get(column.key) || column.key,
      dataIndex: column.key,
      key: column.key,
      width: column.kind === 'dimension' ? 180 : 150,
      align: column.kind === 'metric' ? 'right' as const : 'left' as const,
      render: (value: unknown, row: Record<string, unknown>) => column.kind === 'metric'
        ? <Text strong>{formatValue(value)}</Text>
        : formatValue(dimensionDisplay(row, column.key)),
    })) ?? []
  ), [result, resultLabels]);
  const chartData = useMemo(() => {
    if (!result || result.rows.length === 0 || result.columns.length === 0) return null;
    const dimensionColumn = result.columns.find((column) => column.kind === 'dimension');
    const metricColumns = result.columns.filter((column) => column.kind === 'metric').slice(0, 3);
    if (!dimensionColumn || metricColumns.length === 0) return null;
    const rows = result.rows.slice(0, 20);
    return {
      categories: rows.map((row) => formatValue(dimensionDisplay(row, dimensionColumn.key))),
      series: metricColumns.map((column) => ({
        name: resultLabels.get(column.key) || column.key,
        data: rows.map((row) => Number(row[column.key]) || 0),
      })),
    };
  }, [result, resultLabels]);

  const schemaColumns: TableColumnsType<BiAnalysisFieldProfile> = [
    { title: '字段', dataIndex: 'label', key: 'label', render: (_, item) => <><Text strong>{item.label}</Text><br /><Text type="secondary">{item.field}</Text></> },
    { title: '类型', dataIndex: 'type', key: 'type', width: 100, render: (value) => <Tag color={value === 'number' ? 'blue' : value === 'date' ? 'purple' : 'default'}>{value}</Tag> },
    { title: '角色', dataIndex: 'role', key: 'role', width: 100, render: (value) => value === 'metric' ? '指标' : '维度' },
    { title: '空值率', dataIndex: 'nullRate', key: 'nullRate', width: 100, render: (value) => `${value}%` },
    { title: '去重值', dataIndex: 'distinctCount', key: 'distinctCount', width: 100 },
    { title: '示例', dataIndex: 'samples', key: 'samples', ellipsis: true, render: (value: unknown[]) => value.map(formatValue).join('、') || '-' },
  ];

  return (
    <Spin spinning={loadingBase}>
      <div className="bi-self-service-page">
        <div style={{ marginBottom: 16 }}>
          <Title level={3} style={{ margin: 0 }}>BI 自助分析</Title>
          <Text type="secondary">基于统一字段模型进行多维分组、指标聚合、筛选、质量检查和结果导出。</Text>
        </div>

        <Card size="small" title={<><DatabaseOutlined /> 分析上下文</>} style={{ marginBottom: 16 }}>
          <Row gutter={[16, 12]}>
            <Col xs={24} md={8} lg={6}>
              <Text type="secondary">店铺</Text>
              <ServhubSelect
                value={shopId}
                onChange={(value) => setShopId(String(value || ''))}
                options={[...(shops.length > 1 ? [{ value: '__all__', label: '全部店铺（跨项目汇总）' }] : []), ...shops.map((shop) => ({ value: shop.id, label: shop.name }))]}
                placeholder="选择店铺"
                style={{ width: '100%' }}
              />
            </Col>
            <Col xs={24} md={8} lg={6}>
              <Text type="secondary">业务模型</Text>
              <ServhubSelect
                value={dashboardType}
                onChange={(value) => setDashboardType(String(value || 'operation'))}
                options={dashboards.map((dashboard) => ({ value: dashboard.key, label: dashboard.name }))}
                style={{ width: '100%' }}
              />
            </Col>
            <Col xs={24} md={8} lg={6}>
              <Text type="secondary">数据集</Text>
              <ServhubSelect
                value={datasetId}
                onChange={(value) => setDatasetId(String(value || ''))}
                options={(schema?.datasets ?? []).map((dataset) => ({ value: dataset.id, label: dataset.name }))}
                placeholder="全部已完成数据集"
                allowClear
                loading={loadingSchema}
                style={{ width: '100%' }}
              />
            </Col>
            <Col xs={24} md={8} lg={6}>
              <Text type="secondary">日期范围</Text>
              <DatePicker.RangePicker value={dateRange} onChange={(value) => setDateRange(value as [Dayjs, Dayjs] | null)} style={{ width: '100%' }} />
            </Col>
          </Row>
        </Card>

        {schema && (
          <Row gutter={[16, 16]} style={{ marginBottom: 16 }}>
            <Col xs={12} md={6}><Card size="small"><Statistic title="可分析记录" value={schema.quality.totalRows} /></Card></Col>
            <Col xs={12} md={6}><Card size="small"><Statistic title="字段数量" value={schema.quality.fieldCount} /></Card></Col>
            <Col xs={12} md={6}><Card size="small"><Statistic title="字段完整率" value={schema.quality.completeness} suffix="%" /></Card></Col>
            <Col xs={12} md={6}><Card size="small"><Statistic title="重复记录" value={schema.quality.duplicateRows} valueStyle={{ color: schema.quality.duplicateRows > 0 ? '#cf1322' : undefined }} /></Card></Col>
          </Row>
        )}

        <Row gutter={[16, 16]}>
          <Col xs={24} xl={9}>
            <Card
              size="small"
              title={<><ExperimentOutlined /> 查询构建器</>}
              extra={<Button type="text" icon={<ReloadOutlined />} onClick={() => void loadSchema()} loading={loadingSchema}>刷新模型</Button>}
            >
              <Spin spinning={loadingSchema}>
                <Space direction="vertical" size={14} style={{ width: '100%' }}>
                  <div>
                    <Text strong>分组维度（最多 3 个）</Text>
                    <ServhubSelect
                      mode="multiple"
                      maxCount={3}
                      value={dimensions}
                      onChange={(value) => setDimensions(value)}
                      options={dimensionOptions}
                      placeholder="不选择则汇总为一行"
                      style={{ width: '100%', marginTop: 6 }}
                    />
                  </div>
                  {dimensions.includes('recordDate') && (
                    <div>
                      <Text strong>日期粒度</Text>
                      <ServhubSelect
                        value={dateGranularity}
                        onChange={(value) => setDateGranularity(value as typeof dateGranularity)}
                        options={[
                          { value: 'daily', label: '按日' },
                          { value: 'weekly', label: '按周' },
                          { value: 'monthly', label: '按月' },
                        ]}
                        style={{ width: '100%', marginTop: 6 }}
                      />
                    </div>
                  )}
                  <div>
                    <Space style={{ width: '100%', justifyContent: 'space-between' }}>
                      <Text strong>聚合指标（最多 8 个）</Text>
                      <Button size="small" type="dashed" icon={<PlusOutlined />} onClick={addMetric} disabled={metrics.length >= 8}>新增指标</Button>
                    </Space>
                    <Space direction="vertical" size={8} style={{ width: '100%', marginTop: 8 }}>
                      {metrics.map((metric) => (
                        <Card key={metric.id} size="small" styles={{ body: { padding: 10 } }}>
                          <Row gutter={[8, 8]}>
                            <Col span={10}>
                              <ServhubSelect
                                value={metric.field}
                                onChange={(value) => {
                                  const field = String(value);
                                  const aggregation = field === '__rows'
                                    ? 'count'
                                    : schema?.fields.find((item) => item.field === field)?.recommendedAggregation ?? 'sum';
                                  updateMetric(metric.id, {
                                    field,
                                    aggregation,
                                    ...(!metric.aliasEdited ? { alias: buildMetricAlias(field, aggregation, fieldLabelMap) } : {}),
                                  });
                                }}
                                options={metricOptions}
                                style={{ width: '100%' }}
                              />
                            </Col>
                            <Col span={7}>
                              <ServhubSelect
                                value={metric.aggregation}
                                onChange={(value) => {
                                  const aggregation = value as BiAnalysisAggregation;
                                  updateMetric(metric.id, {
                                    aggregation,
                                    ...(!metric.aliasEdited ? { alias: buildMetricAlias(metric.field, aggregation, fieldLabelMap) } : {}),
                                  });
                                }}
                                options={metric.field === '__rows'
                                  ? AGGREGATION_OPTIONS.filter((item) => item.value === 'count')
                                  : AGGREGATION_OPTIONS}
                                style={{ width: '100%' }}
                              />
                            </Col>
                            <Col span={5}>
                              <Input value={metric.alias} onChange={(event) => updateMetric(metric.id, { alias: event.target.value, aliasEdited: true })} placeholder="列名" />
                            </Col>
                            <Col span={2}>
                              <Button type="text" danger icon={<DeleteOutlined />} disabled={metrics.length <= 1} onClick={() => setMetrics((current) => current.filter((item) => item.id !== metric.id))} />
                            </Col>
                          </Row>
                        </Card>
                      ))}
                    </Space>
                  </div>
                  <div>
                    <Text strong>字段筛选</Text>
                    <div style={{ marginTop: 6 }}><FieldFilter fields={filterFields} value={filters} onChange={setFilters} loadOptions={loadFilterOptions} compact /></div>
                  </div>
                  <Button type="primary" size="large" icon={<BarChartOutlined />} loading={querying} onClick={() => void runAnalysis()} block>运行分析</Button>
                </Space>
              </Spin>
            </Card>

            {schema && (
              <Card size="small" title={<><SafetyCertificateOutlined /> 数据质量</>} style={{ marginTop: 16 }}>
                <Progress percent={schema.quality.completeness} status={schema.quality.completeness >= 90 ? 'success' : schema.quality.completeness >= 70 ? 'normal' : 'exception'} />
                <Text type="secondary">最新业务日期：{schema.quality.newestRecordAt || '暂无'}{schema.quality.freshnessDays != null ? `（距今 ${schema.quality.freshnessDays} 天）` : ''}</Text>
                {schema.quality.warnings.length > 0 ? (
                  <Alert type="warning" showIcon message={`${schema.quality.warningCount} 项质量提醒`} description={schema.quality.warnings.join('；')} style={{ marginTop: 12 }} />
                ) : (
                  <Alert type="success" showIcon message="当前数据质量检查通过" style={{ marginTop: 12 }} />
                )}
              </Card>
            )}
          </Col>

          <Col xs={24} xl={15}>
            <Card
              size="small"
              title="分析结果"
              extra={result && <Button icon={<DownloadOutlined />} onClick={() => downloadCsv(result, resultLabels)}>导出 CSV</Button>}
            >
              {result ? (
                <Space direction="vertical" size={16} style={{ width: '100%' }}>
                  <Alert
                    type="info"
                    showIcon
                    message={`扫描 ${result.meta.sourceRowCount} 条记录，生成 ${result.meta.totalGroups} 个分组`}
                    description={result.meta.truncated ? `当前展示前 ${result.meta.returnedRows} 行，可通过筛选缩小结果范围。` : `查询时间：${result.meta.generatedAt}`}
                  />
                  {chartData && (
                    <div style={{ height: 340 }}>
                      <BarChart title="聚合结果预览（前 20 组）" categories={chartData.categories} series={chartData.series} height="100%" />
                    </div>
                  )}
                  <Table
                    rowKey={(_, index) => String(index)}
                    columns={tableColumns}
                    dataSource={result.rows}
                    pagination={{ pageSize: 20, showSizeChanger: true }}
                    scroll={{ x: Math.max(800, tableColumns.length * 160) }}
                    size="small"
                    summary={() => result.columns.some((column) => column.kind === 'metric') ? (
                      <Table.Summary.Row>
                        {result.columns.map((column, index) => (
                          <Table.Summary.Cell key={column.key} index={index} align={column.kind === 'metric' ? 'right' : 'left'}>
                            {index === 0 ? <Text strong>总计</Text> : column.kind === 'metric' ? <Text strong>{formatValue(result.totals[column.key])}</Text> : null}
                          </Table.Summary.Cell>
                        ))}
                      </Table.Summary.Row>
                    ) : null}
                  />
                </Space>
              ) : (
                <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="配置维度和指标后运行分析" style={{ padding: '100px 0' }} />
              )}
            </Card>
          </Col>
        </Row>

        {schema && (
          <Card size="small" title={`字段模型与血缘 (${schema.fields.length})`} style={{ marginTop: 16 }}>
            <Alert
              type="info"
              showIcon
              message={`当前模型关联 ${schema.datasets.length} 个已完成数据集`}
              description={schema.datasets.map((dataset) => `${dataset.name} · ${dataset.sourceName || dataset.sourceType}`).join('；') || '暂无来源数据集'}
              style={{ marginBottom: 12 }}
            />
            <Table rowKey="field" columns={schemaColumns} dataSource={schema.fields} size="small" pagination={{ pageSize: 10 }} scroll={{ x: 900 }} />
          </Card>
        )}
      </div>
    </Spin>
  );
}
