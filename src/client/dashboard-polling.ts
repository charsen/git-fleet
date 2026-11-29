/** 前台活跃 15 秒；失焦或持续无交互 2 分钟后降频到 60 秒。 */
export const dashboardActivePollMs = 15_000;
export const dashboardIdlePollMs = 60_000;
export const dashboardIdleAfterMs = 120_000;

export function dashboardPollInterval(hasFocus: boolean, lastActivityAt: number, now = Date.now()): number {
  return hasFocus && now - lastActivityAt < dashboardIdleAfterMs ? dashboardActivePollMs : dashboardIdlePollMs;
}
