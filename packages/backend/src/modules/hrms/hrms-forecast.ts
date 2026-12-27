/**
 * HRMS 人力预测行业模型：
 * - 电商客服（ecommerce）：沿用销售额 → 客单价法/接待比法双路径 → 接待量 → 人力的业务模型；
 * - 呼叫中心（call_center）：话务量 + AHT + 服务水平（SL%）用 Erlang C 求峰值所需坐席，再折算班次出勤与损耗；
 * - 在线客服（online_service）：会话量 × 平均处理时长 ÷（有效工时 × 人均并发），容量法；
 * - 通用业务量（general）：业务量 × 平均处理时长 ÷ 有效工时，容量法（适用于工单、政务、物业等）。
 */

export const HRMS_INDUSTRY_KEYS = [
  'ecommerce',
  'call_center',
  'online_service',
  'general',
] as const;

export type HrmsIndustry = (typeof HRMS_INDUSTRY_KEYS)[number];

export interface HrmsIndustryMeta {
  key: HrmsIndustry;
  label: string;
  description: string;
  /** 业务量/目标值名称 */
  volumeLabel: string;
  /** 业务量单位 */
  volumeUnit: string;
  /** 历史数据里的业务量名称（接待量/话务量/工单量/会话量） */
  workloadLabel: string;
  /** 分组维度名称（品牌/店铺、队列/技能组、渠道/业务线） */
  groupLabel: string;
  /** 是否使用 Erlang C 排班模型 */
  erlangC: boolean;
}

export const HRMS_INDUSTRY_META: Record<HrmsIndustry, HrmsIndustryMeta> = {
  ecommerce: {
    key: 'ecommerce',
    label: '电商客服',
    description: '按预估销售额、客单价与历史接待比推算接待量，再按单人接待上限换算人力',
    volumeLabel: '预估总销售额',
    volumeUnit: '元',
    workloadLabel: '接待量',
    groupLabel: '品牌 / 店铺',
    erlangC: false,
  },
  call_center: {
    key: 'call_center',
    label: '呼叫中心',
    description: '按话务量、平均处理时长（AHT）与服务水平目标，用 Erlang C 计算峰值坐席与班次人力',
    volumeLabel: '预估话务量',
    volumeUnit: '通',
    workloadLabel: '话务量',
    groupLabel: '队列 / 技能组',
    erlangC: true,
  },
  online_service: {
    key: 'online_service',
    label: '在线客服 / 工单',
    description: '按会话量或工单量、平均处理时长、人均并发与有效工时，用容量法计算人力',
    volumeLabel: '预估会话/工单量',
    volumeUnit: '件',
    workloadLabel: '会话/工单量',
    groupLabel: '渠道 / 业务线',
    erlangC: false,
  },
  general: {
    key: 'general',
    label: '通用业务量',
    description: '不限定行业：按业务量、平均单件处理时长与有效工时，用容量法计算人力',
    volumeLabel: '预估业务量',
    volumeUnit: '件',
    workloadLabel: '业务量',
    groupLabel: '业务分组',
    erlangC: false,
  },
};

export function normalizeIndustry(value?: string | null): HrmsIndustry {
  return (HRMS_INDUSTRY_KEYS as readonly string[]).includes(String(value ?? ''))
    ? (value as HrmsIndustry)
    : 'ecommerce';
}

export function isErlangCIndustry(industry: string): boolean {
  return normalizeIndustry(industry) === 'call_center';
}

export interface ErlangCResult {
  /** 满足服务水平目标所需的并发坐席数 */
  agents: number;
  /** 话务强度（Erlangs） */
  offeredLoad: number;
  /** 在该坐席数下达到的服务水平（0~1） */
  achievedServiceLevel: number;
  /** 来电等待概率（Erlang C 值） */
  probabilityWait: number;
}

/** 给定坐席数，计算呼入立即接通/等待不超过 T 秒的服务水平（Erlang C 标准公式） */
export function erlangCServiceLevel(
  agents: number,
  hourlyVolume: number,
  ahtSeconds: number,
  targetSeconds: number,
): { offeredLoad: number; serviceLevel: number; probabilityWait: number } {
  if (hourlyVolume <= 0 || ahtSeconds <= 0 || agents <= 0) {
    return { offeredLoad: 0, serviceLevel: 1, probabilityWait: 0 };
  }
  const offeredLoad = (hourlyVolume * ahtSeconds) / 3600;
  const probabilityWait = erlangC(agents, offeredLoad);
  const achieved =
    1 -
    probabilityWait *
      Math.exp(-((agents - offeredLoad) * Math.max(1, targetSeconds)) / ahtSeconds);
  return {
    offeredLoad: roundValue(offeredLoad, 4),
    serviceLevel: roundValue(Math.min(1, Math.max(0, achieved)), 4),
    probabilityWait: roundValue(probabilityWait, 4),
  };
}

/**
 * Erlang C：全部坐席忙碌时需要排队的概率。
 * @param n 坐席数
 * @param a 话务强度（Erlangs = 每小时话务量 × AHT小时）
 */
export function erlangC(n: number, a: number): number {
  if (a <= 0) return 0;
  if (n <= 0) return 1;
  if (n <= a) return 1;
  let term = 1;
  let sumBefore = 0;
  for (let k = 0; k < n; k += 1) {
    if (k > 0) term *= a / k;
    sumBefore += term;
  }
  const termN = (term * a) / n;
  const top = (termN * n) / (n - a);
  const denominator = sumBefore + top;
  if (!Number.isFinite(denominator) || denominator <= 0) return 0;
  const value = top / denominator;
  return Math.min(1, Math.max(0, value));
}

/**
 * 在给定「每小时话务量、AHT、服务水平目标（X 秒内接通 Y%）」下，求满足目标的最小坐席数。
 * 说明：采用 Erlang C 标准公式 SL = 1 - C(n,a) × exp(-(n-a) × T / AHT)。
 */
export function erlangCStaffing(
  hourlyVolume: number,
  ahtSeconds: number,
  targetFraction: number,
  targetSeconds: number,
): ErlangCResult {
  if (!Number.isFinite(hourlyVolume) || hourlyVolume <= 0 || ahtSeconds <= 0) {
    return { agents: 0, offeredLoad: 0, achievedServiceLevel: 1, probabilityWait: 0 };
  }
  const offeredLoad = (hourlyVolume * ahtSeconds) / 3600;
  const target = Math.min(1, Math.max(0.05, targetFraction));
  const targetSec = Math.max(1, targetSeconds);
  let agents = Math.max(1, Math.floor(offeredLoad) + 1);
  const maxAgents = Math.max(200, Math.ceil(offeredLoad) + 500);
  let achieved = 0;
  let probabilityWait = 1;
  while (agents <= maxAgents) {
    probabilityWait = erlangC(agents, offeredLoad);
    achieved = 1 - probabilityWait * Math.exp(-((agents - offeredLoad) * targetSec) / ahtSeconds);
    achieved = Math.min(1, Math.max(0, achieved));
    if (achieved >= target) break;
    agents += 1;
  }
  return {
    agents,
    offeredLoad: roundValue(offeredLoad, 4),
    achievedServiceLevel: roundValue(achieved, 4),
    probabilityWait: roundValue(probabilityWait, 4),
  };
}

/**
 * 容量法：周期人力 = ceil(业务量 × 单件处理时长 ÷ (班次有效工时 × 人均并发 × 周期天数))。
 * 对于呼叫中心，容量法结果作为 Erlang C 的对比参考（不使用并发）。
 */
export function capacityBaseManpower(params: {
  volume: number;
  periodDays: number;
  ahtSeconds: number;
  shiftEffectiveHours: number;
  concurrency: number;
}): number {
  const { volume, periodDays, ahtSeconds, shiftEffectiveHours, concurrency } = params;
  if (!Number.isFinite(volume) || volume <= 0) return 0;
  if (ahtSeconds <= 0 || shiftEffectiveHours <= 0 || concurrency <= 0 || periodDays <= 0) {
    return 0;
  }
  const capacityPerPerson = ((shiftEffectiveHours * 3600) / ahtSeconds) * concurrency * periodDays;
  if (capacityPerPerson <= 0) return 0;
  return Math.ceil(volume / capacityPerPerson);
}

function roundValue(value: number, digits: number): number {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}
