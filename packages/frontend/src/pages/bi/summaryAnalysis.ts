/**
 * BI「数据总结」的内置分析引擎（零 AI 依赖）。
 *
 * 输入是「当前筛选条件下实际渲染出来的数据」：KPI 汇总、趋势序列、主体分布、
 * 异常波动、明细条数与筛选条件。输出是一段结构化的中文结论，同时产出一份
 * 紧凑的 facts 供可选 AI 增强解读使用。
 *
 * 这里刻意不引入任何图表库 / 网络请求 / React 依赖，方便单独测试与复用。
 */

export type SummaryMode = 'local' | 'ai';
export type SummaryFocus = 'overview' | 'trend' | 'structure' | 'anomaly';

export type SummaryTone = 'positive' | 'negative' | 'warning' | 'neutral';

export interface SummaryScope {
  dashboardName: string;
  periodLabel: string;
  dateRange: { start: string; end: string };
  projectName?: string;
  shopName?: string;
  datasetName?: string;
  filters: Array<{ label: string; operator: string; value: string }>;
}

export interface SummaryMetric {
  key: string;
  label: string;
  value: number;
  avg?: number;
  count?: number;
  changePercent?: number | null;
  changeStatus?: 'up' | 'down' | 'no_data';
}

export interface SummaryTrend {
  metricField: string;
  categories: string[];
  series: Array<{ name: string; data: number[] }>;
}

export interface SummarySubject {
  name: string;
  value: number;
}

export interface SummaryAnomaly {
  date: string;
  field: string;
  direction: 'up' | 'down';
  changePercent: number;
  subjectName?: string | null;
}

export interface SummaryInput {
  scope: SummaryScope;
  metrics: SummaryMetric[];
  trend: SummaryTrend | null;
  subjects: SummarySubject[];
  anomalies: SummaryAnomaly[];
  hasSpendNoConversion?: boolean;
  rowCount: number;
  subjectCount: number;
  focus: SummaryFocus;
}

export interface SummarySection {
  key: string;
  title: string;
  tone: SummaryTone;
  points: string[];
}

export interface SummaryHighlight {
  label: string;
  value: string;
  tone: SummaryTone;
}

export interface SummaryResult {
  hasData: boolean;
  headline: string;
  highlights: SummaryHighlight[];
  sections: SummarySection[];
  /** 交给 AI 的紧凑事实清单：只有聚合结果，不含原始明细行 */
  facts: Record<string, unknown>;
  signature: string;
  generatedAt: string;
}

const isFiniteNumber = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value);

export function formatSummaryNumber(value: number): string {
  if (!isFiniteNumber(value)) return '—';
  const abs = Math.abs(value);
  if (abs >= 1e8) return `${(value / 1e8).toFixed(2)}亿`;
  if (abs >= 1e4) return `${(value / 1e4).toFixed(2)}万`;
  return value.toLocaleString('zh-CN', { maximumFractionDigits: 2 });
}

function formatPercent(value: number): string {
  const sign = value > 0 ? '+' : '';
  return `${sign}${value.toFixed(1)}%`;
}

function changeTone(value: number | null | undefined): SummaryTone {
  if (!isFiniteNumber(value)) return 'neutral';
  if (value > 0) return 'positive';
  if (value < 0) return 'negative';
  return 'neutral';
}

function describeChange(value: number | null | undefined): string {
  if (!isFiniteNumber(value)) return '暂无上期对比数据';
  if (value === 0) return '与上期持平';
  return `较上期${value > 0 ? '上升' : '下降'} ${formatPercent(value).replace('+', '').replace('-', '')}`;
}

function mean(values: number[]): number {
  if (values.length === 0) return 0;
  return values.reduce((sum, item) => sum + item, 0) / values.length;
}

function standardDeviation(values: number[]): number {
  if (values.length < 2) return 0;
  const avg = mean(values);
  return Math.sqrt(mean(values.map((item) => (item - avg) ** 2)));
}

function filterText(filter: SummaryScope['filters'][number]): string {
  const operatorMap: Record<string, string> = {
    eq: '等于', ne: '不等于', gt: '大于', lt: '小于',
    gte: '大于等于', lte: '小于等于', in: '属于', contains: '包含',
  };
  const op = operatorMap[filter.operator] ?? filter.operator;
  return `${filter.label} ${op} ${filter.value}`;
}

function buildScopeSection(scope: SummaryScope, rowCount: number, subjectCount: number): SummarySection {
  const points: string[] = [];
  points.push(`统计区间 ${scope.dateRange.start} 至 ${scope.dateRange.end}，按${scope.periodLabel}口径汇总。`);
  const dimensions = [
    scope.projectName ? `项目：${scope.projectName}` : '',
    scope.shopName ? `店铺：${scope.shopName}` : '',
    scope.datasetName ? `数据集：${scope.datasetName}` : '',
  ].filter(Boolean);
  points.push(dimensions.length > 0 ? `当前范围：${dimensions.join('，')}。` : '当前范围：全部项目与全部店铺汇总。');
  if (scope.filters.length > 0) {
    points.push(`已应用 ${scope.filters.length} 条筛选条件：${scope.filters.map(filterText).join('；')}。`);
  } else {
    points.push('未叠加额外字段筛选，展示该区间内的全部记录。');
  }
  points.push(`本次分析覆盖 ${formatSummaryNumber(rowCount)} 条明细记录${subjectCount > 0 ? `、${formatSummaryNumber(subjectCount)} 个${scope.dashboardName.includes('客服') ? '客服' : '主体'}` : ''}。`);
  return { key: 'scope', title: '数据范围', tone: 'neutral', points };
}

function buildMetricsSection(metrics: SummaryMetric[]): SummarySection {
  if (metrics.length === 0) {
    return { key: 'metrics', title: '核心指标', tone: 'neutral', points: ['当前筛选条件下没有可汇总的数值指标。'] };
  }
  const points = metrics.slice(0, 6).map((metric) => {
    const base = `${metric.label}：${formatSummaryNumber(metric.value)}`;
    return `${base}，${describeChange(metric.changePercent)}。`;
  });
  const withChange = metrics
    .filter((metric) => isFiniteNumber(metric.changePercent) && metric.changePercent !== 0)
    .sort((a, b) => Math.abs(Number(b.changePercent)) - Math.abs(Number(a.changePercent)));
  if (withChange.length > 0) {
    const top = withChange[0];
    points.push(
      `波动最明显的是「${top.label}」（${formatPercent(Number(top.changePercent))}），建议优先核对其口径与数据来源。`,
    );
  }
  const upCount = withChange.filter((item) => Number(item.changePercent) > 0).length;
  const downCount = withChange.length - upCount;
  if (withChange.length > 1) {
    points.push(`有环比数据的指标中，${upCount} 项上升、${downCount} 项下降。`);
  }
  return {
    key: 'metrics',
    title: '核心指标',
    tone: upCount >= downCount ? 'positive' : 'negative',
    points,
  };
}

function buildTrendSection(trend: SummaryTrend | null): SummarySection {
  if (!trend || trend.series.length === 0) {
    return { key: 'trend', title: '趋势变化', tone: 'neutral', points: ['暂无趋势数据，无法判断期间走势。'] };
  }
  const series = trend.series[0];
  const values = (series.data ?? []).map((item) => (isFiniteNumber(item) ? item : 0));
  const categories = trend.categories ?? [];
  if (values.length < 2 || values.every((item) => item === 0)) {
    return { key: 'trend', title: '趋势变化', tone: 'neutral', points: ['趋势样本不足（少于 2 个有效数据点），暂不做走势判断。'] };
  }
  const first = values[0];
  const last = values[values.length - 1];
  const deltaPercent = first !== 0 ? ((last - first) / Math.abs(first)) * 100 : null;
  const maxIndex = values.indexOf(Math.max(...values));
  const minIndex = values.indexOf(Math.min(...values));
  const labelAt = (index: number) => categories[index] ?? `第 ${index + 1} 期`;
  const avg = mean(values);
  const volatility = avg !== 0 ? standardDeviation(values) / Math.abs(avg) : 0;

  const points: string[] = [];
  points.push(
    `「${series.name || trend.metricField}」从 ${labelAt(0)} 的 ${formatSummaryNumber(first)} 变化到 ${labelAt(values.length - 1)} 的 ${formatSummaryNumber(last)}${isFiniteNumber(deltaPercent) ? `，区间累计${deltaPercent >= 0 ? '增长' : '回落'} ${Math.abs(deltaPercent).toFixed(1)}%` : ''}。`,
  );
  points.push(`峰值出现在 ${labelAt(maxIndex)}（${formatSummaryNumber(values[maxIndex])}），低点在 ${labelAt(minIndex)}（${formatSummaryNumber(values[minIndex])}）。`);
  if (volatility > 0.5) {
    points.push('期间波动幅度较大，建议结合活动、投放或排班变更复核。');
  } else if (volatility > 0.2) {
    points.push('期间存在一定波动，整体仍处在可解释范围内。');
  } else {
    points.push('期间走势相对平稳，无明显剧烈震荡。');
  }
  if (trend.series.length > 1) {
    points.push(`另有 ${trend.series.length - 1} 组分组序列，可在趋势图中切换查看。`);
  }
  return {
    key: 'trend',
    title: '趋势变化',
    tone: !isFiniteNumber(deltaPercent) ? 'neutral' : changeTone(deltaPercent),
    points,
  };
}

function buildStructureSection(subjects: SummarySubject[]): SummarySection {
  const valid = subjects
    .filter((item) => isFiniteNumber(item.value) && item.value > 0)
    .sort((a, b) => b.value - a.value);
  if (valid.length === 0) {
    return { key: 'structure', title: '结构分布', tone: 'neutral', points: ['暂无可用于结构分析的非零主体数据。'] };
  }
  const total = valid.reduce((sum, item) => sum + item.value, 0);
  const top = valid.slice(0, 3);
  const points = top.map((item, index) =>
    `第 ${index + 1} 位「${item.name}」：${formatSummaryNumber(item.value)}，占 ${((item.value / total) * 100).toFixed(1)}%。`,
  );
  const top1Share = (valid[0].value / total) * 100;
  const top3Share = (top.reduce((sum, item) => sum + item.value, 0) / total) * 100;
  points.push(
    top1Share >= 50
      ? `头部集中度较高：首位占 ${top1Share.toFixed(1)}%，前三位合计占 ${top3Share.toFixed(1)}%，结果容易受单一主体影响。`
      : `分布相对分散：首位占 ${top1Share.toFixed(1)}%，前三位合计占 ${top3Share.toFixed(1)}%。`,
  );
  return {
    key: 'structure',
    title: '结构分布',
    tone: top1Share >= 50 ? 'warning' : 'neutral',
    points,
  };
}

function buildAttentionSection(
  anomalies: SummaryAnomaly[],
  hasSpendNoConversion?: boolean,
): SummarySection {
  const points: string[] = [];
  const sorted = [...anomalies]
    .filter((item) => isFiniteNumber(item.changePercent))
    .sort((a, b) => Math.abs(b.changePercent) - Math.abs(a.changePercent));
  if (sorted.length === 0) {
    points.push('本次筛选范围内未检测到超过阈值的异常波动。');
  } else {
    points.push(`共检测到 ${sorted.length} 处异常波动，波动最大的 ${Math.min(3, sorted.length)} 处如下：`);
    for (const item of sorted.slice(0, 3)) {
      const subject = item.subjectName ? `（${item.subjectName}）` : '';
      points.push(
        `${item.date} 「${item.field}」${subject}${item.direction === 'up' ? '上升' : '下降'} ${Math.abs(item.changePercent).toFixed(1)}%。`,
      );
    }
  }
  if (hasSpendNoConversion) {
    points.push('存在「有花费但无转化」的记录，建议核查投放渠道与转化归因。');
  }
  return {
    key: 'attention',
    title: '异常与关注',
    tone: sorted.length > 0 || hasSpendNoConversion ? 'warning' : 'positive',
    points,
  };
}

function buildConclusionSection(
  input: SummaryInput,
  trendDelta: number | null,
  top1Share: number | null,
): SummarySection {
  const metricChanges = input.metrics
    .map((item) => item.changePercent)
    .filter(isFiniteNumber);
  const avgChange = metricChanges.length > 0 ? mean(metricChanges) : null;
  const anomalyCount = input.anomalies.length;
  const points: string[] = [];

  switch (input.focus) {
    case 'trend':
      points.push(
        isFiniteNumber(trendDelta)
          ? `趋势优先：区间累计变化 ${formatPercent(trendDelta)}，${Math.abs(trendDelta) > 20 ? '变化幅度显著，建议拆到更细的时间粒度定位拐点' : '整体处于温和变化区间'}。`
          : '趋势优先：当前趋势样本不足，建议扩大时间范围后再做判断。',
      );
      break;
    case 'structure':
      points.push(
        top1Share !== null
          ? `结构优先：首位主体占 ${top1Share.toFixed(1)}%，${top1Share >= 50 ? '建议关注头部依赖风险并核对长尾主体的数据完整性' : '整体结构较均衡，可继续按主体做分层对比'}。`
          : '结构优先：暂无主体分布数据，建议补充维度字段。',
      );
      break;
    case 'anomaly':
      points.push(
        anomalyCount > 0
          ? `异常优先：共 ${anomalyCount} 处波动超过阈值，建议先核对这些日期的数据上报与业务动作。`
          : '异常优先：未发现超阈值波动，可维持当前监控口径。',
      );
      break;
    default:
      points.push(
        isFiniteNumber(avgChange)
          ? `综合来看，核心指标平均环比 ${formatPercent(avgChange)}，${avgChange >= 0 ? '整体表现向好' : '整体承压'}。`
          : '综合来看，当前区间缺少上期对比数据，暂无法判断整体涨跌。',
      );
      break;
  }

  if (isFiniteNumber(avgChange) && avgChange < -10) {
    points.push('下滑幅度超过 10%，建议按主体 / 渠道拆解，定位主要拖累项。');
  }
  if (top1Share !== null && top1Share >= 60 && input.focus !== 'structure') {
    points.push('头部主体占比偏高，结论对单一主体较敏感，建议结合结构分布一并解读。');
  }
  if (anomalyCount >= 3 && input.focus !== 'anomaly') {
    points.push(`另有 ${anomalyCount} 处异常波动，建议复核对应日期的数据质量。`);
  }
  if (input.rowCount === 0) {
    points.push('当前筛选条件下没有明细记录，建议放宽筛选条件或检查数据集上传状态。');
  } else if (input.rowCount < 30) {
    points.push('样本量偏小，结论仅作参考，建议扩大时间范围后复核。');
  }
  points.push('以上结论基于当前筛选后显示的数据自动生成，筛选条件变化后会同步更新。');

  return {
    key: 'conclusion',
    title: '结论与建议',
    tone: isFiniteNumber(avgChange) && avgChange < 0 ? 'negative' : 'positive',
    points,
  };
}

function computeTrendDelta(trend: SummaryTrend | null): number | null {
  if (!trend || trend.series.length === 0) return null;
  const values = (trend.series[0].data ?? []).filter(isFiniteNumber);
  if (values.length < 2 || values[0] === 0) return null;
  return ((values[values.length - 1] - values[0]) / Math.abs(values[0])) * 100;
}

function computeTop1Share(subjects: SummarySubject[]): number | null {
  const valid = subjects.filter((item) => isFiniteNumber(item.value) && item.value > 0);
  if (valid.length === 0) return null;
  const total = valid.reduce((sum, item) => sum + item.value, 0);
  if (total <= 0) return null;
  return (Math.max(...valid.map((item) => item.value)) / total) * 100;
}

export function buildSummary(input: SummaryInput): SummaryResult {
  const hasData = input.rowCount > 0 || input.metrics.length > 0 || input.subjects.length > 0;
  const trendDelta = computeTrendDelta(input.trend);
  const top1Share = computeTop1Share(input.subjects);
  const metricChanges = input.metrics.map((item) => item.changePercent).filter(isFiniteNumber);
  const avgChange = metricChanges.length > 0 ? mean(metricChanges) : null;

  const headline = !hasData
    ? '当前筛选条件下暂无数据，请先放宽筛选条件或检查数据集'
    : [
        `本次共分析 ${formatSummaryNumber(input.rowCount)} 条记录`,
        isFiniteNumber(avgChange) ? `核心指标平均环比 ${formatPercent(avgChange)}` : '已完成指标汇总',
        input.anomalies.length > 0 ? `发现 ${input.anomalies.length} 处异常波动` : '未发现超阈值异常',
      ].join('，') + '。';

  const primary = input.metrics[0];
  const highlights: SummaryHighlight[] = [
    { label: '明细记录', value: formatSummaryNumber(input.rowCount), tone: 'neutral' },
    { label: '汇总指标', value: `${input.metrics.length} 项`, tone: 'neutral' },
    {
      label: primary ? `${primary.label}环比` : '主指标环比',
      value: primary && isFiniteNumber(primary.changePercent) ? formatPercent(Number(primary.changePercent)) : '暂无',
      tone: changeTone(primary?.changePercent),
    },
    { label: '异常波动', value: `${input.anomalies.length} 处`, tone: input.anomalies.length > 0 ? 'warning' : 'positive' },
  ];

  const sections: SummarySection[] = [
    buildScopeSection(input.scope, input.rowCount, input.subjectCount),
    buildMetricsSection(input.metrics),
    buildTrendSection(input.trend),
    buildStructureSection(input.subjects),
    buildAttentionSection(input.anomalies, input.hasSpendNoConversion),
    buildConclusionSection(input, trendDelta, top1Share),
  ];

  const facts = {
    看板: input.scope.dashboardName,
    统计区间: `${input.scope.dateRange.start} ~ ${input.scope.dateRange.end}`,
    统计粒度: input.scope.periodLabel,
    范围: {
      项目: input.scope.projectName ?? '全部项目',
      店铺: input.scope.shopName ?? '全部店铺',
      数据集: input.scope.datasetName ?? '全部数据集',
    },
    筛选条件: input.scope.filters.map(filterText),
    明细记录数: input.rowCount,
    主体数: input.subjectCount,
    核心指标: input.metrics.slice(0, 8).map((item) => ({
      名称: item.label,
      本期值: Number(item.value.toFixed(4)),
      均值: isFiniteNumber(item.avg) ? Number(item.avg.toFixed(4)) : undefined,
      环比百分比: isFiniteNumber(item.changePercent) ? Number(item.changePercent.toFixed(2)) : null,
    })),
    趋势: input.trend
      ? {
          指标: input.trend.metricField,
          类别: input.trend.categories.slice(0, 40),
          序列: input.trend.series.slice(0, 5).map((item) => ({
            名称: item.name,
            数值: item.data.slice(0, 40).map((value) => Number(Number(value).toFixed(4))),
          })),
        }
      : null,
    主体排行: input.subjects.slice(0, 10).map((item) => ({
      名称: item.name,
      数值: Number(item.value.toFixed(4)),
    })),
    异常波动: input.anomalies.slice(0, 10).map((item) => ({
      日期: item.date,
      字段: item.field,
      方向: item.direction === 'up' ? '上升' : '下降',
      幅度百分比: Number(item.changePercent.toFixed(2)),
      主体: item.subjectName ?? undefined,
    })),
    有花费无转化: Boolean(input.hasSpendNoConversion),
    重点方向: input.focus,
  };

  // 用事实内容做签名：筛选变化才重新请求 AI，避免每次无意义重渲染都调用模型
  let signature = '';
  try {
    signature = JSON.stringify(facts);
  } catch {
    signature = `${input.rowCount}:${input.metrics.length}:${input.anomalies.length}:${input.focus}`;
  }

  return {
    hasData,
    headline,
    highlights,
    sections,
    facts,
    signature,
    generatedAt: new Date().toISOString(),
  };
}
