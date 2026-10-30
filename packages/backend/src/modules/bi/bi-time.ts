import dayjs from 'dayjs';

/**
 * BI 业务日期时区工具。
 * 背景：部署容器的 Node 进程跑在 UTC 上（服务器未设置 TZ），而飞书多维表格的
 * 日期字段返回的是「东八区当天 00:00」的毫秒时间戳。此前代码直接
 * `dayjs(ts).format('YYYY-MM-DD')`，在 UTC 进程里会输出**前一天**，导致
 * 业务日期整体偏移一天（飞书 29 号的数据在系统里显示为 28 号）。
 *
 * 这里统一按固定的东八区偏移解析「业务日期」，不依赖运行机器的 TZ，
 * 无论是部署在国内还是 UTC 容器上，结果都一致。
 *
 * 注意范围：只用于「业务日期的日期键」计算，不改 `recordDate` 的存储格式
 * （仍为 YYYY-MM-DD 12:00 的本地时间，见 bi-upload.service.ts 的
 * dateOnlyToStableDate），因此历史数据的存储方式不受影响。
 */

/** 默认东八区（北京时间），可用环境变量覆盖（单位：分钟） */
export const BI_TZ_OFFSET_MINUTES = (() => {
  const raw = process.env.BI_TZ_OFFSET_MINUTES;
  const parsed = raw === undefined || raw === '' ? Number.NaN : Number(raw);
  return Number.isFinite(parsed) && parsed >= -720 && parsed <= 840 ? parsed : 480;
})();

export const BI_TZ_LABEL = (() => {
  const sign = BI_TZ_OFFSET_MINUTES >= 0 ? '+' : '-';
  const abs = Math.abs(BI_TZ_OFFSET_MINUTES);
  const hours = Math.floor(abs / 60);
  const minutes = abs % 60;
  return `UTC${sign}${hours}${minutes ? `:${String(minutes).padStart(2, '0')}` : ''}`;
})();

const OFFSET_MS = BI_TZ_OFFSET_MINUTES * 60 * 1000;

const pad = (value: number, length = 2) => String(value).padStart(length, '0');

/**
 * 把时间点换算成「业务日期键」（YYYY-MM-DD），按 BI 固定时区计算。
 */
export function biDateKey(input: Date | number | string | null | undefined): string | null {
  if (input == null || input === '') return null;
  const date = input instanceof Date ? input : new Date(input);
  const time = date.getTime();
  if (!Number.isFinite(time)) return null;
  const shifted = new Date(time + OFFSET_MS);
  return `${pad(shifted.getUTCFullYear(), 4)}-${pad(shifted.getUTCMonth() + 1)}-${pad(shifted.getUTCDate())}`;
}

/**
 * 「今天」在 BI 时区下的日期键。用于默认统计区间（如近 30 天）的计算，
 * 避免容器 UTC 在北京时间 00:00-08:00 之间把最新一天算漏。
 */
export function biTodayKey(): string {
  return biDateKey(new Date()) as string;
}

/** 把业务日期键转成对应日期零点的 dayjs（本地坐标系，可直接与 recordDate 比较） */
function keyToDayjs(dateKey: string, endOfDay = false): dayjs.Dayjs {
  const [year, month, day] = dateKey.split('-').map(Number);
  const date = endOfDay
    ? new Date(year, month - 1, day, 23, 59, 59, 999)
    : new Date(year, month - 1, day, 0, 0, 0, 0);
  return dayjs(date);
}

/** 按 BI 时区取今天零点对应的 dayjs 实例（本地坐标系，可直接与 recordDate 比较） */
export function biTodayStart(): dayjs.Dayjs {
  return keyToDayjs(biTodayKey());
}

/** 按 BI 时区取今天 23:59:59（本地坐标系） */
export function biTodayEnd(): dayjs.Dayjs {
  return keyToDayjs(biTodayKey(), true);
}
