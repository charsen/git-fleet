import { describe, expect, it } from 'vitest';
import {
  LUNCH_END_MINUTE,
  LUNCH_START_MINUTE,
  MINUTES_PER_WORKDAY,
  RESTART_GAP_MINUTES,
  SEGMENT_CONTEXT_MINUTES,
  WORKDAY_END_MINUTE,
  WORKDAY_START_MINUTE,
  formatMinuteOfDay,
  formatWorkdayWindow,
  normalMinutesPerWorkday,
} from './work-window.js';

describe('work-window', () => {
  it('正常上班时段的净时长正好等于折合分母', () => {
    // 这是整套口径的地基：窗口自己必须能验算出 480，否则「折合 N 个 8 小时工作日」
    // 就是拿一个说不清来源的分母去除一个含午休的分子。
    expect(normalMinutesPerWorkday()).toBe(MINUTES_PER_WORKDAY);
    expect(normalMinutesPerWorkday()).toBe(480);
  });

  it('午休夹在上班与下班之间，且不为空', () => {
    expect(WORKDAY_START_MINUTE).toBeLessThan(LUNCH_START_MINUTE);
    expect(LUNCH_START_MINUTE).toBeLessThan(LUNCH_END_MINUTE);
    expect(LUNCH_END_MINUTE).toBeLessThan(WORKDAY_END_MINUTE);
  });

  it('连续工作段门槛为 180 分钟，且长于准备时间', () => {
    // <180 分钟的空隙整段计入工作；>=180 才切段并补 30 分钟准备。
    expect(RESTART_GAP_MINUTES).toBe(180);
    expect(RESTART_GAP_MINUTES).toBeGreaterThan(SEGMENT_CONTEXT_MINUTES);
  });

  it('formatMinuteOfDay 补零并按 24 小时取模', () => {
    expect(formatMinuteOfDay(0)).toBe('00:00');
    expect(formatMinuteOfDay(510)).toBe('08:30');
    expect(formatMinuteOfDay(810)).toBe('13:30');
    expect(formatMinuteOfDay(1440)).toBe('00:00');
    expect(formatMinuteOfDay(-30)).toBe('23:30');
  });

  it('文案里的窗口与参与计算的常量一致', () => {
    expect(formatWorkdayWindow()).toBe('08:30–12:00、13:30–18:00');
  });
});
