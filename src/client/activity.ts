import type {
  ActivityCommitGroupEvent,
  ActivityFeedEvent,
  ActivityOperationEvent,
  OperationType,
} from '../shared/contracts';
import { localDateFromIso, localIsoDate } from '../shared/report-window';
import { initials } from './presentation';

/** 事件落在哪一天（本地日期，YYYY-MM-DD）；日期分组、摘要都对得上服务端的 days 键。 */
export function activityDayKey(iso: string): string {
  const date = new Date(iso);
  return Number.isFinite(date.getTime()) ? localIsoDate(date) : '1970-01-01';
}

const weekdayNames = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'] as const;

/** 日期头：「今天」「昨天」，同年只写月日，跨年补年份。 */
export function activityDayLabel(date: string, now: Date = new Date()): string {
  const target = localDateFromIso(date);
  const today = localIsoDate(now);
  if (date === today) return '今天';
  const yesterday = localIsoDate(new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1));
  if (date === yesterday) return '昨天';
  const monthDay = (target.getMonth() + 1) + '月' + target.getDate() + '日';
  if (target.getFullYear() === now.getFullYear()) return monthDay + ' ' + weekdayNames[target.getDay()];
  return target.getFullYear() + '年' + monthDay + ' ' + weekdayNames[target.getDay()];
}

export interface ActivityDayGroup {
  /** YYYY-MM-DD */
  date: string;
  label: string;
  events: ActivityFeedEvent[];
}

/** 按本地日期把服务端已排好序的事件切成段；顺序原样保留。 */
export function groupActivityByDay(events: ActivityFeedEvent[], now: Date = new Date()): ActivityDayGroup[] {
  const groups: ActivityDayGroup[] = [];
  for (const event of events) {
    const date = activityDayKey(event.at);
    const last = groups.at(-1);
    if (last?.date === date) last.events.push(event);
    else groups.push({ date, label: activityDayLabel(date, now), events: [event] });
  }
  return groups;
}

const operationVerbs: Record<OperationType, string> = {
  merge: '合并分支',
  'merge-branches': '合并分支',
  fetch: 'Fetch',
  pull: '拉取',
  'pull-branches': '拉取分支',
  sync: '同步',
  push: '推送',
  'push-branches': '推送分支',
  commit: '提交',
  stash: '暂存改动',
  'switch-branch': '切换分支',
  'set-upstream': '设置上游',
  branch: '管理分支',
  conflict: '处理冲突',
  tag: '打标签',
  'remote-protocol': '配置远端',
  remote: '配置远端',
  'undo-commit': '撤销提交',
  revert: '回退提交',
  'cherry-pick': '拣选提交',
};

export function operationVerb(type: OperationType): string {
  return operationVerbs[type] ?? type;
}

/** 「在 acme-web 推送」——标签页/读屏与卡片标题共用。 */
export function operationTitle(event: ActivityOperationEvent): string {
  return '在 ' + event.repositoryName + ' ' + operationVerb(event.type);
}

export function operationStateLabel(state: ActivityOperationEvent['state']): string {
  if (state === 'success') return '成功';
  if (state === 'failed') return '失败';
  if (state === 'skipped') return '已跳过';
  if (state === 'running') return '进行中';
  return '排队中';
}

export function shortHash(hash: string): string {
  return hash.slice(0, 7);
}

/**
 * 头像底色：由作者邮箱/名字哈希到固定色相。
 *
 * 只用深色底 + 白字（对比度稳定），不随主题变——同一个人在各套主题里应该是同一个颜色。
 */
export function avatarColor(seed: string): string {
  let hash = 0x811c9dc5;
  for (let index = 0; index < seed.length; index += 1) {
    hash ^= seed.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return 'hsl(' + (hash % 360) + ' 42% 38%)';
}

export function avatarInitials(name: string): string {
  return initials(name);
}

/** 提交卡标题里的数量短语。 */
export function commitCountLabel(count: number): string {
  return '提交 ' + count + ' 次';
}

/** 动态范围超过操作日志保留期时，页面要说明「更早只有提交」。 */
export function activityRetentionNote(days: number, retentionDays: number): string | null {
  if (days <= retentionDays) return null;
  return '操作记录默认只保留最近 ' + retentionDays + ' 天；更早的时间只有提交。';
}

/** 提交的标签/分支只显示前几个，避免一张卡被引用撑爆。 */
export function commitRefs(commit: ActivityCommitGroupEvent['commits'][number], limit = 2): string[] {
  return [...commit.tags.map((tag) => 'tag: ' + tag), ...commit.branches].slice(0, limit);
}

/** 批量操作整体状态；单仓操作沿用 `operationStateLabel`。 */
export function batchStateLabel(state: 'success' | 'failed' | 'partial'): string {
  if (state === 'success') return '成功';
  if (state === 'failed') return '失败';
  return '部分失败';
}

/** 轮询到的第一条和当前第一条不同，说明顶部有新的动态（不比较数量，避免搜索/翻页误报）。 */
export function hasNewActivity(currentFirstId: string | null | undefined, fetchedFirstId: string | null | undefined): boolean {
  return Boolean(fetchedFirstId) && fetchedFirstId !== currentFirstId;
}
