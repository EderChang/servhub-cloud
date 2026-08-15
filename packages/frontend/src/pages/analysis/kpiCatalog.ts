import { useEffect, useMemo, useState } from 'react';
import {
  analysisApi,
  type KpiThreshold,
} from '../../api/analysis';

export type ViewKey = 'overview' | 'sla' | 'duration' | 'employee' | 'flow' | 'timeseries' | 'slice';

export interface KpiCatalogItem {
  id: string;
  title: string;
  defaultColor: string;
  unit?: 'percent' | 'minutes' | 'count';
  direction?: 'higher-better' | 'lower-better';
  defaults?: { good?: number; warn?: number };
  description?: string;
}

export const VIEW_LABELS: Record<ViewKey, string> = {
  overview: '概览',
  sla: 'SLA 达标',
  duration: '全链路时长',
  employee: '员工能效',
  flow: '流转效率',
  timeseries: '时序负载',
  slice: '工单切片',
};

export const KPI_CATALOG: Record<ViewKey, KpiCatalogItem[]> = {
  overview: [
    {
      id: 'sla-compliance',
      title: 'SLA 达标率',
      defaultColor: '#52c41a',
      unit: 'percent',
      direction: 'higher-better',
      defaults: { good: 95, warn: 85 },
      description: 'SLA 达标工单占总工单数的百分比',
    },
    {
      id: 'avg-response',
      title: '平均响应时长',
      defaultColor: '#1677ff',
      unit: 'minutes',
      direction: 'lower-better',
      defaults: { good: 15, warn: 30 },
      description: '从工单创建到首次响应的平均时长',
    },
    {
      id: 'avg-closure',
      title: '平均闭环时长',
      defaultColor: '#722ed1',
      unit: 'minutes',
      direction: 'lower-better',
      defaults: { good: 240, warn: 480 },
      description: '从工单创建到关闭的平均时长',
    },
    {
      id: 'backlog',
      title: '当前积压量',
      defaultColor: '#faad14',
      unit: 'count',
      direction: 'lower-better',
      defaults: { good: 20, warn: 50 },
      description: '当前未关闭的工单数',
    },
    {
      id: 'resolve-rate',
      title: '工单解决率',
      defaultColor: '#13c2c2',
      unit: 'percent',
      direction: 'higher-better',
      defaults: { good: 90, warn: 75 },
      description: '已解决工单占新增工单的百分比',
    },
    {
      id: 'avg-processing',
      title: '平均处理时长',
      defaultColor: '#eb2f96',
      unit: 'minutes',
      direction: 'lower-better',
      defaults: { good: 120, warn: 240 },
      description: '从开始处理到解决的平均时长',
    },
    {
      id: 'total-created',
      title: '新增总量',
      defaultColor: '#2f54eb',
      unit: 'count',
      direction: 'higher-better',
      defaults: { good: 200, warn: 100 },
      description: '统计区间内新增的工单总数',
    },
    {
      id: 'total-resolved',
      title: '解决总量',
      defaultColor: '#f5222d',
      unit: 'count',
      direction: 'higher-better',
      defaults: { good: 180, warn: 80 },
      description: '统计区间内已解决的工单总数',
    },
  ],
  sla: [
    {
      id: 'total',
      title: '总工单数',
      defaultColor: '#1677ff',
      unit: 'count',
      direction: 'higher-better',
      defaults: { good: 200, warn: 100 },
      description: '统计区间内涉及 SLA 计算的工单总数',
    },
    {
      id: 'compliant',
      title: '达标数',
      defaultColor: '#52c41a',
      unit: 'count',
      direction: 'higher-better',
      defaults: { good: 180, warn: 80 },
      description: 'SLA 全阶段均达标的工单数',
    },
    {
      id: 'overdue',
      title: '超时数',
      defaultColor: '#f5222d',
      unit: 'count',
      direction: 'lower-better',
      defaults: { good: 10, warn: 30 },
      description: '存在任意 SLA 阶段超时的工单数',
    },
    {
      id: 'compliance-rate',
      title: '达标率',
      defaultColor: '#722ed1',
      unit: 'percent',
      direction: 'higher-better',
      defaults: { good: 95, warn: 85 },
      description: '达标工单占总工单的百分比',
    },
    {
      id: 'avg-response-mins',
      title: '平均响应时长',
      defaultColor: '#13c2c2',
      unit: 'minutes',
      direction: 'lower-better',
      defaults: { good: 15, warn: 30 },
      description: 'SLA 响应阶段的平均实际时长',
    },
    {
      id: 'avg-resolve-mins',
      title: '平均解决时长',
      defaultColor: '#fa8c16',
      unit: 'minutes',
      direction: 'lower-better',
      defaults: { good: 120, warn: 240 },
      description: 'SLA 解决阶段的平均实际时长',
    },
  ],
  duration: [
    {
      id: 'avg-response',
      title: '平均响应时长',
      defaultColor: '#1677ff',
      unit: 'minutes',
      direction: 'lower-better',
      defaults: { good: 15, warn: 30 },
      description: '从工单创建到首次响应的平均时长',
    },
    {
      id: 'avg-processing',
      title: '平均处理时长',
      defaultColor: '#13c2c2',
      unit: 'minutes',
      direction: 'lower-better',
      defaults: { good: 120, warn: 240 },
      description: '从开始处理到解决的平均时长',
    },
    {
      id: 'avg-closure',
      title: '平均闭环时长',
      defaultColor: '#722ed1',
      unit: 'minutes',
      direction: 'lower-better',
      defaults: { good: 240, warn: 480 },
      description: '从工单创建到关闭的平均时长',
    },
    {
      id: 'median-response',
      title: '响应时长中位数',
      defaultColor: '#2f54eb',
      unit: 'minutes',
      direction: 'lower-better',
      defaults: { good: 12, warn: 25 },
      description: '响应时长的中位数，更能代表一般水平',
    },
    {
      id: 'median-processing',
      title: '处理时长中位数',
      defaultColor: '#eb2f96',
      unit: 'minutes',
      direction: 'lower-better',
      defaults: { good: 90, warn: 180 },
      description: '处理时长的中位数',
    },
    {
      id: 'median-closure',
      title: '闭环时长中位数',
      defaultColor: '#fa8c16',
      unit: 'minutes',
      direction: 'lower-better',
      defaults: { good: 180, warn: 360 },
      description: '闭环时长的中位数',
    },
  ],
  employee: [
    {
      id: 'headcount',
      title: '在岗人数',
      defaultColor: '#1677ff',
      unit: 'count',
      direction: 'higher-better',
      defaults: { good: 15, warn: 5 },
      description: '统计区间内有工单处理记录的员工数',
    },
    {
      id: 'total-resolved',
      title: '累计已解决',
      defaultColor: '#52c41a',
      unit: 'count',
      direction: 'higher-better',
      defaults: { good: 500, warn: 200 },
      description: '所有员工合计解决的工单数',
    },
    {
      id: 'avg-resolve-minutes',
      title: '人均解决时长',
      defaultColor: '#722ed1',
      unit: 'minutes',
      direction: 'lower-better',
      defaults: { good: 120, warn: 240 },
      description: '每位员工平均解决时长',
    },
    {
      id: 'avg-response-minutes',
      title: '人均响应时长',
      defaultColor: '#13c2c2',
      unit: 'minutes',
      direction: 'lower-better',
      defaults: { good: 15, warn: 30 },
      description: '每位员工平均响应时长',
    },
    {
      id: 'avg-utilization-percent',
      title: '人均利用率',
      defaultColor: '#fa8c16',
      unit: 'percent',
      direction: 'higher-better',
      defaults: { good: 85, warn: 65 },
      description: '员工工时利用率平均值',
    },
    {
      id: 'assigned-per-head',
      title: '人均分配量',
      defaultColor: '#eb2f96',
      unit: 'count',
      direction: 'higher-better',
      defaults: { good: 40, warn: 20 },
      description: '每位员工平均被分配的工单数',
    },
    {
      id: 'top-performer',
      title: '优秀员工',
      defaultColor: '#f5222d',
      direction: 'higher-better',
      description: '解决数排名前三的员工',
    },
  ],
  flow: [
    {
      id: 'transfer-count',
      title: '跨部门流转次数',
      defaultColor: '#722ed1',
      unit: 'count',
      direction: 'lower-better',
      defaults: { good: 20, warn: 50 },
      description: '统计区间内跨团队/部门的工单流转总次数',
    },
    {
      id: 'avg-transfer-stay',
      title: '流转平均停留',
      defaultColor: '#fa8c16',
      unit: 'minutes',
      direction: 'lower-better',
      defaults: { good: 60, warn: 120 },
      description: '工单在流转环节的平均停留时长',
    },
    {
      id: 'stage-count',
      title: '环节总数',
      defaultColor: '#13c2c2',
      unit: 'count',
      direction: 'higher-better',
      defaults: { good: 10, warn: 5 },
      description: '涉及的工单流转环节数',
    },
    {
      id: 'avg-stage-mins',
      title: '环节平均停留',
      defaultColor: '#eb2f96',
      unit: 'minutes',
      direction: 'lower-better',
      defaults: { good: 90, warn: 180 },
      description: '工单在各处理环节的平均停留时长',
    },
    {
      id: 'agent-count',
      title: '参与处理人数',
      defaultColor: '#1677ff',
      unit: 'count',
      direction: 'higher-better',
      defaults: { good: 10, warn: 3 },
      description: '参与工单处理的员工数量',
    },
  ],
  timeseries: [
    {
      id: 'peak-hour-count',
      title: '峰值时段工单数',
      defaultColor: '#f5222d',
      unit: 'count',
      direction: 'lower-better',
      defaults: { good: 50, warn: 100 },
      description: '高峰时段每小时处理的最大工单数',
    },
    {
      id: 'avg-daily-created',
      title: '日均新增工单',
      defaultColor: '#1677ff',
      unit: 'count',
      direction: 'higher-better',
      defaults: { good: 50, warn: 20 },
      description: '统计区间内平均每天新增工单数',
    },
    {
      id: 'avg-daily-resolved',
      title: '日均解决工单',
      defaultColor: '#52c41a',
      unit: 'count',
      direction: 'higher-better',
      defaults: { good: 45, warn: 18 },
      description: '统计区间内平均每天解决工单数',
    },
    {
      id: 'congestion-ratio',
      title: '拥塞指数',
      defaultColor: '#faad14',
      unit: 'percent',
      direction: 'lower-better',
      defaults: { good: 90, warn: 110 },
      description: '流入/流出比，低于100%表示积压在缓解',
    },
    {
      id: 'avg-daily-backlog',
      title: '日均积压',
      defaultColor: '#722ed1',
      unit: 'count',
      direction: 'lower-better',
      defaults: { good: 30, warn: 60 },
      description: '统计区间内每日积压量的平均值',
    },
    {
      id: 'avg-response-daily',
      title: '日均响应时长',
      defaultColor: '#13c2c2',
      unit: 'minutes',
      direction: 'lower-better',
      defaults: { good: 15, warn: 30 },
      description: '每日响应时长的平均值趋势',
    },
  ],
  slice: [
    {
      id: 'total-groups',
      title: '切片维度数',
      defaultColor: '#1677ff',
      unit: 'count',
      direction: 'higher-better',
      defaults: { good: 6, warn: 3 },
      description: '当前切片分组的维度数量',
    },
    {
      id: 'total-count',
      title: '切片总数',
      defaultColor: '#52c41a',
      unit: 'count',
      direction: 'higher-better',
      defaults: { good: 200, warn: 100 },
      description: '切片覆盖的工单总量',
    },
    {
      id: 'largest-group-share',
      title: '最大组占比',
      defaultColor: '#722ed1',
      unit: 'percent',
      direction: 'lower-better',
      defaults: { good: 40, warn: 60 },
      description: '占比最大的组在总量中的比例，过高说明分布不均',
    },
    {
      id: 'group-count-avg',
      title: '组平均规模',
      defaultColor: '#fa8c16',
      unit: 'count',
      direction: 'higher-better',
      defaults: { good: 30, warn: 10 },
      description: '每组平均包含的工单数',
    },
    {
      id: 'active-value-total',
      title: '切片汇总值',
      defaultColor: '#eb2f96',
      unit: 'count',
      direction: 'higher-better',
      defaults: { good: 1000, warn: 500 },
      description: '各组指标 value 的合计',
    },
  ],
};

export function getDefaultKpisForView(viewKey: ViewKey): {
  selected: string[];
  order: string[];
  thresholds: Record<string, KpiThreshold>;
} {
  const items = KPI_CATALOG[viewKey] ?? [];
  const selected = items.map((i) => i.id);
  const order = items.map((i) => i.id);
  const thresholds: Record<string, KpiThreshold> = {};
  items.forEach((item) => {
    thresholds[item.id] = {
      good: item.defaults?.good,
      warn: item.defaults?.warn,
      goodColor: item.defaultColor,
      warnColor: '#faad14',
      badColor: '#f5222d',
    };
  });
  return { selected, order, thresholds };
}

export interface ResolvedKpiSettings {
  selectedKpis: string[];
  kpiOrder: string[];
  thresholds: Record<string, Required<Pick<KpiThreshold, 'goodColor'>> & KpiThreshold>;
  catalogMap: Record<string, KpiCatalogItem>;
}

export function useKpiSettings(
  viewKey: ViewKey,
  refreshKey?: number,
): ResolvedKpiSettings & { loading: boolean } {
  const defaults = useMemo(() => getDefaultKpisForView(viewKey), [viewKey]);
  const catalogItems = KPI_CATALOG[viewKey] ?? [];
  const catalogMap = useMemo(() => {
    const m: Record<string, KpiCatalogItem> = {};
    catalogItems.forEach((i) => { m[i.id] = i; });
    return m;
  }, [catalogItems]);

  const [server, setServer] = useState<{
    selected: string[];
    order: string[];
    thresholds: Record<string, KpiThreshold>;
  } | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    let active = true;
    setLoading(true);
    analysisApi
      .getKpiSettings(viewKey)
      .then((res) => {
        if (!active) return;
        setServer({
          selected: res?.selectedKpis ?? [],
          order: res?.kpiOrder ?? [],
          thresholds: res?.thresholds ?? {},
        });
      })
      .catch(() => {
        if (!active) return;
        setServer(null);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [viewKey, refreshKey]);

  const resolved = useMemo<ResolvedKpiSettings>(() => {
    const s = server;
    const mergedSelected =
      s && Array.isArray(s.selected) && s.selected.length > 0
        ? s.selected.filter((id) => catalogMap[id])
        : defaults.selected;
    const rawOrder =
      s && Array.isArray(s.order) && s.order.length > 0 ? s.order : defaults.order;
    const kpiOrder = [...rawOrder].filter((id) => catalogMap[id] && mergedSelected.includes(id));
    mergedSelected.forEach((id) => {
      if (!kpiOrder.includes(id)) kpiOrder.push(id);
    });
    const thresholds: ResolvedKpiSettings['thresholds'] = {};
    Object.keys(catalogMap).forEach((id) => {
      const d = defaults.thresholds[id] ?? {};
      const r = s?.thresholds?.[id] ?? {};
      const defColor = catalogMap[id]?.defaultColor ?? '#1677ff';
      thresholds[id] = {
        good: r.good ?? d.good,
        warn: r.warn ?? d.warn,
        goodColor: r.goodColor ?? d.goodColor ?? defColor,
        warnColor: r.warnColor ?? d.warnColor ?? '#faad14',
        badColor: r.badColor ?? d.badColor ?? '#f5222d',
      };
    });
    return { selectedKpis: mergedSelected, kpiOrder, thresholds, catalogMap };
  }, [server, defaults, catalogMap]);

  return { ...resolved, loading };
}

export function resolveKpiDisplayColor(
  value: number | undefined | null,
  threshold: KpiThreshold | undefined,
  direction: 'higher-better' | 'lower-better' | undefined,
  fallbackColor: string,
): string {
  if (value == null || !Number.isFinite(value)) return fallbackColor;
  const t = threshold;
  if (!t) return fallbackColor;
  const goodColor = t.goodColor ?? fallbackColor;
  const warnColor = t.warnColor ?? '#faad14';
  const badColor = t.badColor ?? '#f5222d';
  const good = t.good;
  const warn = t.warn;
  if (direction === 'lower-better') {
    if (good != null && value <= good) return goodColor;
    if (warn != null && value >= warn) return badColor;
    if (warn != null && good != null && value > good && value < warn) return warnColor;
    if (good == null && warn != null && value < warn) return goodColor;
    if (warn == null && good != null && value > good) return warnColor;
    return fallbackColor;
  }
  if (good != null && value >= good) return goodColor;
  if (warn != null && value <= warn) return badColor;
  if (warn != null && good != null && value > warn && value < good) return warnColor;
  if (good == null && warn != null && value > warn) return goodColor;
  if (warn == null && good != null && value < good) return warnColor;
  return fallbackColor;
}

