import { describe, expect, it } from 'vitest';
import { dashboardActivePollMs, dashboardIdleAfterMs, dashboardIdlePollMs, dashboardPollInterval } from './dashboard-polling';

describe('dashboardPollInterval', () => {
  it('前台且最近有交互时保持 15 秒', () => {
    expect(dashboardPollInterval(true, 1_000, 1_000 + dashboardIdleAfterMs - 1)).toBe(dashboardActivePollMs);
  });

  it('前台但持续无交互超过 2 分钟后降到 60 秒', () => {
    expect(dashboardPollInterval(true, 1_000, 1_000 + dashboardIdleAfterMs)).toBe(dashboardIdlePollMs);
  });

  it('失焦立即降频，即使最近刚有交互', () => {
    expect(dashboardPollInterval(false, 1_000, 1_100)).toBe(dashboardIdlePollMs);
  });
});
