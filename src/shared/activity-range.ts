import { localIsoDate, shiftIsoDays } from './report-window.js';

/**
 * 动态页的时间窗口。
 *
 * 这里用「天」而不是分析页的「周」：动态是逐条看的，起点落在今天往回数 N 天
 * 才符合直觉；热力图按周分列，起点必须对齐周一。两张页面共用日期工具函数，
 * 但不共用窗口定义，免得一边改口径拖着另一边。
 */
export const activityRangeDays = [7, 15, 30, 60, 90, 180, 365] as const;
export type ActivityRangeDays = (typeof activityRangeDays)[number];

/** 默认 15 天：短到能看完最近发生了什么，长到不至于一片空白。 */
export const defaultActivityRangeDays: ActivityRangeDays = 15;

/**
 * 把外部输入（查询参数 / localStorage）收敛成合法的天数预设。
 *
 * 与热力图一样**回落到默认值**而不是报错：读接口参数写错时给一份默认窗口，
 * 比让页面白屏更符合预期。
 */
export function normalizeActivityRangeDays(value: unknown): ActivityRangeDays {
  const days = typeof value === 'number'
    ? value
    : typeof value === 'string' && value.trim() !== ''
      ? Number(value)
      : Number.NaN;
  return (activityRangeDays as readonly number[]).includes(days)
    ? (days as ActivityRangeDays)
    : defaultActivityRangeDays;
}

export interface ActivityRangeOption {
  days: ActivityRangeDays;
  /** 摘要、下拉与读屏用 */
  label: string;
  /** 分段控件里的短标签 */
  short: string;
}

export const activityRangeOptions: readonly ActivityRangeOption[] = [
  { days: 7, label: '近 7 天', short: '7天' },
  { days: 15, label: '近 15 天', short: '15天' },
  { days: 30, label: '近 30 天', short: '30天' },
  { days: 60, label: '近 2 个月', short: '60天' },
  { days: 90, label: '近 3 个月', short: '90天' },
  { days: 180, label: '近半年', short: '180天' },
  { days: 365, label: '近一年', short: '1年' },
];

export function activityRangeLabel(days: ActivityRangeDays): string {
  return activityRangeOptions.find((option) => option.days === days)?.label ?? `近 ${days} 天`;
}

export interface ActivityWindow {
  days: ActivityRangeDays;
  label: string;
  /** 窗口起点（本地日期，YYYY-MM-DD），含当天 */
  start: string;
  /** 窗口终点（本地日期，含当天） */
  end: string;
  /** 给 git --since 用的绝对时刻（本地零点） */
  startAt: string;
  /** 给接口和分组用的绝对终点（now） */
  endAt: string;
}

/**
 * 把预设天数解析成实际窗口。
 *
 * 起点是「今天往回数 N-1 天」的本地零点，终点是当前时刻——不是今天 23:59，
 * 否则服务端会统计到未来时间（时钟偏斜的提交）。日期串与 git 的绝对时刻
 * 一起返回，界面显示与 `git log --since` 用的是同一个起点。
 */
export function resolveActivityWindow(days: ActivityRangeDays, now: Date = new Date()): ActivityWindow {
  const end = localIsoDate(now);
  const start = shiftIsoDays(end, -(days - 1));
  const [year, month, day] = start.split('-').map(Number);
  return {
    days,
    label: activityRangeLabel(days),
    start,
    end,
    startAt: new Date(year!, month! - 1, day!, 0, 0, 0, 0).toISOString(),
    endAt: now.toISOString(),
  };
}

/** 本地存储里只存天数；非法值回落到默认。 */
export function readStoredActivityRange(raw: string | null): ActivityRangeDays {
  if (raw === null) return defaultActivityRangeDays;
  try {
    return normalizeActivityRangeDays(JSON.parse(raw));
  } catch {
    return normalizeActivityRangeDays(raw);
  }
}

/** 查询缓存键：天数决定窗口，窗口又决定数据。 */
export function activityRangeKey(days: ActivityRangeDays): string {
  return `${days}d`;
}
