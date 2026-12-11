import type {
  ActivityCommitGroupEvent,
  ActivityDayCounts,
  ActivityFeedEvent,
  ActivityFeedSummary,
  ActivityOperationBatchEvent,
  ActivityOperationBatchItem,
  ActivityOperationEvent,
} from '../../shared/contracts.js';
import { localIsoDate } from '../../shared/report-window.js';

/** 同一仓库、同一作者的相邻提交，间隔不超过 2 小时才合成一张卡。 */
export const commitGroupGapMs = 2 * 60 * 60 * 1000;

/** 一个尚未成组的提交。 */
export interface ActivityCommitRaw {
  repositoryId: string;
  repositoryName: string;
  hash: string;
  subject: string;
  /** 已归一化为 ISO UTC：排序、分组、游标都用这个值 */
  at: string;
  authorName: string;
  authorEmail: string;
  branches: string[];
  tags: string[];
}

export type OperationEvent = ActivityOperationEvent | ActivityOperationBatchEvent;

/** 逐仓操作 + 它所属的批次；批次聚合在 `groupOperationBatches` 里做。 */
export interface OperationEventWithBatch extends ActivityOperationEvent {
  batchId: string | null;
}

/**
 * 同一 batchId 的逐仓操作合成一张卡；只有一条的批次保持普通操作卡。
 *
 * 批量推送/拉取/合并一次可能涉及几十个仓库，逐条展示会把时间线刷成同一句话的
 * 复读。批量卡片保留每个仓库的结果，展开即可逐仓看，点仓库名仍能进对应抽屉。
 */
export function groupOperationBatches(events: OperationEventWithBatch[]): OperationEvent[] {
  const batches = new Map<string, OperationEventWithBatch[]>();
  const singles: OperationEvent[] = [];
  for (const event of events) {
    if (!event.batchId) {
      const { batchId: _batchId, ...operation } = event;
      singles.push(operation);
      continue;
    }
    const list = batches.get(event.batchId) ?? [];
    list.push(event);
    batches.set(event.batchId, list);
  }
  const grouped: ActivityOperationBatchEvent[] = [];
  for (const [batchId, list] of batches) {
    if (list.length === 1) {
      const { batchId: _batchId, ...operation } = list[0]!;
      singles.push(operation);
      continue;
    }
    list.sort((left, right) => Date.parse(left.at) - Date.parse(right.at));
    const failed = list.filter((event) => event.state === 'failed');
    const repositories: ActivityOperationBatchItem[] = list.map((event) => ({
      repositoryId: event.repositoryId,
      repositoryName: event.repositoryName,
      state: event.state,
      message: event.message,
      durationMs: event.durationMs,
      details: event.details,
    }));
    grouped.push({
      kind: 'operation-batch',
      id: `batch:${batchId}`,
      at: list.at(-1)!.at,
      type: list[0]!.type,
      state: failed.length === 0 ? 'success' : failed.length === list.length ? 'failed' : 'partial',
      repositories,
      successCount: list.length - failed.length,
      failedCount: failed.length,
    });
  }
  return [...singles, ...grouped];
}

/** 把提交与操作合并成时间线；提交按「同仓库 + 同作者 + 相邻且 ≤2 小时」合并。 */
export function buildActivityEvents(
  commits: ActivityCommitRaw[],
  operations: OperationEvent[],
): ActivityFeedEvent[] {
  const pending = [
    ...commits.map((commit) => ({ kind: 'commit' as const, commit })),
    ...operations.map((operation) => ({ kind: 'operation' as const, operation })),
  ];
  // 先按时间倒序；时间相同按 id 倒序，保证两次请求的顺序一致（游标靠它定位）。
  pending.sort((left, right) => {
    const delta = entryTime(right) - entryTime(left);
    if (delta !== 0) return delta;
    return eventKey(right).localeCompare(eventKey(left));
  });

  const events: ActivityFeedEvent[] = [];
  for (const entry of pending) {
    if (entry.kind === 'operation') {
      events.push(entry.operation);
      continue;
    }
    const previous = events.at(-1);
    const commitTime = Date.parse(entry.commit.at);
    // 只有紧挨着上一张卡（中间没有推送/合并等动态）且间隔在阈值内才并进去，
    // 否则一个上午的提交会跨过一条推送继续粘在一起，时间线就读错了。
    if (
      previous?.kind === 'commit-group'
      && previous.repositoryId === entry.commit.repositoryId
      && previous.authorEmail === entry.commit.authorEmail
      && Math.abs(commitTime - Date.parse(previous.at)) <= commitGroupGapMs
    ) {
      previous.commits.push({
        hash: entry.commit.hash,
        subject: entry.commit.subject,
        at: entry.commit.at,
        branches: entry.commit.branches,
        tags: entry.commit.tags,
      });
      continue;
    }
    events.push({
      kind: 'commit-group',
      id: `commits:${entry.commit.repositoryId}:${entry.commit.hash}`,
      at: entry.commit.at,
      repositoryId: entry.commit.repositoryId,
      repositoryName: entry.commit.repositoryName,
      authorName: entry.commit.authorName,
      authorEmail: entry.commit.authorEmail,
      commits: [{
        hash: entry.commit.hash,
        subject: entry.commit.subject,
        at: entry.commit.at,
        branches: entry.commit.branches,
        tags: entry.commit.tags,
      }],
    });
  }
  return events;
}

/** 窗口内全部动态的摘要；按原始提交条数计数，不是卡片数。 */
export function summarizeActivity(
  events: ActivityFeedEvent[],
  commits: ActivityCommitRaw[],
): ActivityFeedSummary {
  const repositories = new Set<string>();
  const authors = new Set<string>();
  const days: Record<string, ActivityDayCounts> = {};
  for (const commit of commits) {
    authors.add(commit.authorName);
    const date = localIsoDate(new Date(commit.at));
    days[date] ??= { commits: 0, operations: 0 };
    days[date]!.commits += 1;
  }
  let operations = 0;
  for (const event of events) {
    const date = localIsoDate(new Date(event.at));
    if (event.kind === 'operation-batch') {
      for (const item of event.repositories) repositories.add(item.repositoryId);
      operations += 1;
      days[date] ??= { commits: 0, operations: 0 };
      days[date]!.operations += 1;
      continue;
    }
    repositories.add(event.repositoryId);
    if (event.kind === 'commit-group') continue;
    operations += 1;
    days[date] ??= { commits: 0, operations: 0 };
    days[date]!.operations += 1;
  }
  return { commits: commits.length, operations, repositories: repositories.size, authors: authors.size, days };
}

/** 游标格式：`<ISO 时间>|<事件 id>`；两边都不含 `|`。 */
export function encodeActivityCursor(event: ActivityFeedEvent): string {
  return `${event.at}|${event.id}`;
}

export function decodeActivityCursor(cursor: string | null): { at: string; id: string } | null {
  if (!cursor) return null;
  const separator = cursor.indexOf('|');
  if (separator <= 0) return null;
  const at = cursor.slice(0, separator);
  const id = cursor.slice(separator + 1);
  if (!Number.isFinite(Date.parse(at)) || !id) return null;
  return { at, id };
}

function eventTime(event: { at: string }): number {
  return Date.parse(event.at);
}

function entryTime(entry: { kind: 'commit'; commit: ActivityCommitRaw } | { kind: 'operation'; operation: OperationEvent }): number {
  return entry.kind === 'commit' ? Date.parse(entry.commit.at) : Date.parse(entry.operation.at);
}

function eventKey(entry: { kind: 'commit'; commit: ActivityCommitRaw } | { kind: 'operation'; operation: OperationEvent }): string {
  return entry.kind === 'commit' ? entry.commit.hash : entry.operation.id;
}

function isOlderThanCursor(event: ActivityFeedEvent, cursor: { at: string; id: string }): boolean {
  const delta = eventTime(event) - Date.parse(cursor.at);
  if (delta !== 0) return delta < 0;
  return event.id < cursor.id;
}

/** 从整窗事件里切一页；游标是上一页最后一条，找不到时返回空页而不是从头再来。 */
export function paginateActivity(
  events: ActivityFeedEvent[],
  cursor: { at: string; id: string } | null,
  limit: number,
): { events: ActivityFeedEvent[]; nextCursor: string | null } {
  const start = cursor ? events.findIndex((event) => isOlderThanCursor(event, cursor)) : 0;
  if (start < 0) return { events: [], nextCursor: null };
  const page = events.slice(start, start + limit);
  const hasMore = start + limit < events.length;
  return { events: page, nextCursor: hasMore && page.length > 0 ? encodeActivityCursor(page.at(-1)!) : null };
}

/** 只保留指定邮箱提交的内容；操作事件不受作者筛选影响。 */
export function filterCommitsByAuthor(commits: ActivityCommitRaw[], emails: Set<string> | null): ActivityCommitRaw[] {
  if (emails === null) return commits;
  return commits.filter((commit) => emails.has(commit.authorEmail.trim().toLowerCase()));
}

export type { ActivityCommitGroupEvent };

/** 一条动态参与搜索的文本：提交消息、作者、仓库、操作文案与细节。 */
function activitySearchText(event: ActivityFeedEvent): string {
  if (event.kind === 'commit-group') {
    return [
      event.repositoryName,
      event.authorName,
      event.authorEmail,
      ...event.commits.flatMap((commit) => [commit.subject, commit.hash, ...commit.branches, ...commit.tags]),
    ].join('\n').toLocaleLowerCase();
  }
  if (event.kind === 'operation-batch') {
    return [
      event.type,
      event.state,
      ...event.repositories.flatMap((item) => [item.repositoryName, item.message, item.state, ...(item.details ?? [])]),
    ].join('\n').toLocaleLowerCase();
  }
  return [event.repositoryName, event.message, event.type, event.state, ...(event.details ?? [])]
    .join('\n').toLocaleLowerCase();
}

/** 按空格拆词、全部命中才算匹配；空查询原样返回。 */
export function filterActivityEvents(events: ActivityFeedEvent[], query: string): ActivityFeedEvent[] {
  const terms = query.trim().toLocaleLowerCase().split(/\s+/).filter(Boolean);
  if (terms.length === 0) return events;
  return events.flatMap((event): ActivityFeedEvent[] => {
    const text = activitySearchText(event);
    const matches = terms.every((term) => text.includes(term));
    if (!matches) return [];
    if (event.kind !== 'operation-batch') return [event];
    // 批次命中某个仓库时，卡里只留命中的仓库；否则搜「acme」会带出同批的其它项目。
    if (terms.every((term) => [event.type, event.state].join('\n').toLocaleLowerCase().includes(term))) return [event];
    const items = event.repositories.filter((item) => {
      const itemText = [item.repositoryName, item.message, item.state, ...(item.details ?? [])]
        .join('\n').toLocaleLowerCase();
      return terms.every((term) => itemText.includes(term));
    });
    if (items.length === 0) return [];
    const failed = items.filter((item) => item.state === 'failed').length;
    return [{
      ...event,
      repositories: items,
      successCount: items.length - failed,
      failedCount: failed,
      state: failed === 0 ? 'success' : failed === items.length ? 'failed' : 'partial',
    }];
  });
}

/** 从事件本身重新汇总（搜索后摘要必须跟着筛选结果走）。 */
export function summarizeActivityEvents(events: ActivityFeedEvent[]): ActivityFeedSummary {
  const repositories = new Set<string>();
  const authors = new Set<string>();
  const days: Record<string, ActivityDayCounts> = {};
  let commits = 0;
  let operations = 0;
  for (const event of events) {
    const date = localIsoDate(new Date(event.at));
    if (event.kind === 'commit-group') {
      repositories.add(event.repositoryId);
      days[date] ??= { commits: 0, operations: 0 };
      commits += event.commits.length;
      authors.add(event.authorName);
      days[date]!.commits += event.commits.length;
      continue;
    }
    if (event.kind === 'operation-batch') {
      for (const item of event.repositories) repositories.add(item.repositoryId);
    } else {
      repositories.add(event.repositoryId);
    }
    operations += 1;
    days[date] ??= { commits: 0, operations: 0 };
    days[date]!.operations += 1;
  }
  return { commits, operations, repositories: repositories.size, authors: authors.size, days };
}
