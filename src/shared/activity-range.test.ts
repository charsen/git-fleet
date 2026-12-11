import { describe, expect, it } from 'vitest';
import {
  activityRangeLabel,
  activityRangeOptions,
  defaultActivityRangeDays,
  normalizeActivityRangeDays,
  readStoredActivityRange,
  resolveActivityWindow,
} from './activity-range.js';

describe('动态时间范围', () => {
  it('只接受预设天数，其它值回落到 15 天', () => {
    expect(defaultActivityRangeDays).toBe(15);
    for (const days of [7, 15, 30, 60, 90, 180, 365]) expect(normalizeActivityRangeDays(days)).toBe(days);
    for (const value of [0, 1, 14, 31, 400, -7, 'abc', null, undefined, '', '15.5']) {
      expect(normalizeActivityRangeDays(value)).toBe(15);
    }
  });

  it('字符串数字按数字处理，方便查询参数和 localStorage 共用', () => {
    expect(normalizeActivityRangeDays('90')).toBe(90);
    expect(normalizeActivityRangeDays(' 365 ')).toBe(365);
  });

  it('每个预设都有中文标签和短标签，且顺序固定', () => {
    expect(activityRangeOptions.map((option) => option.days)).toEqual([7, 15, 30, 60, 90, 180, 365]);
    expect(activityRangeLabel(15)).toBe('近 15 天');
    expect(activityRangeLabel(365)).toBe('近一年');
    for (const option of activityRangeOptions) {
      expect(option.label).not.toBe('');
      expect(option.short).not.toBe('');
    }
  });

  it('窗口含今天，起点是本地零点，终点是当前时刻', () => {
    const now = new Date(2026, 11, 11, 21, 30, 0);
    const window = resolveActivityWindow(15, now);
    expect(window.start).toBe('2026-11-27');
    expect(window.end).toBe('2026-12-11');
    expect(window.endAt).toBe(now.toISOString());
    expect(new Date(window.startAt).getHours()).toBe(0);
    expect(new Date(window.startAt).getMinutes()).toBe(0);
    expect(window.startAt).toBe(new Date(2026, 10, 27, 0, 0, 0, 0).toISOString());
  });

  it('跨年、跨月的窗口按自然日回退', () => {
    const window = resolveActivityWindow(7, new Date(2027, 0, 2, 9, 0, 0));
    expect(window.start).toBe('2026-12-27');
    expect(window.end).toBe('2027-01-02');
  });

  it('本地存储损坏时回落到默认，不抛错', () => {
    expect(readStoredActivityRange(null)).toBe(15);
    expect(readStoredActivityRange('90')).toBe(90);
    expect(readStoredActivityRange('"30"')).toBe(30);
    expect(readStoredActivityRange('{')).toBe(15);
    expect(readStoredActivityRange('999')).toBe(15);
  });
});
