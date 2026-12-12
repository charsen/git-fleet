import { effectScope, nextTick, ref } from 'vue';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ActivityFeedData, ActivityFeedEvent } from '../shared/contracts';
import { useActivityFeed, type ActivityRequest } from './use-activity-feed';

const scopes: ReturnType<typeof effectScope>[] = [];
afterEach(() => scopes.splice(0).forEach((scope) => scope.stop()));

function feed(events: ActivityFeedEvent[], nextCursor: string | null = null): ActivityFeedData {
  return {
    events,
    nextCursor,
    range: { days: 15, label: '近 15 天', start: '2026-12-01', end: '2026-12-12' },
    summary: { commits: events.length, operations: 0, repositories: 1, authors: 1, days: {} },
    sources: { commits: { scanned: 1, truncated: 0, unreadable: { count: 0, names: [], reason: null } }, operations: { retentionDays: 30, truncated: false } },
  };
}

const event = (id: string): ActivityFeedEvent => ({
  kind: 'commit-group', id, at: '2026-12-12T00:00:00.000Z',
  repositoryId: 'repo', repositoryName: 'repo', authorName: 'Me', authorEmail: 'me@example.test',
  commits: [{ hash: id, subject: id, at: '2026-12-12T00:00:00.000Z', branches: [], tags: [] }],
});

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => { resolve = r; });
  return { promise, resolve };
}

async function settled() { await nextTick(); await Promise.resolve(); await nextTick(); }

function setup() {
  const enabled = ref(false);
  const read = vi.fn(async (_request: ActivityRequest) => feed([event('a')], 'cursor-1'));
  const scope = effectScope();
  scopes.push(scope);
  const activity = scope.run(() => useActivityFeed({ enabled: () => enabled.value, read }))!;
  return { enabled, read, activity };
}

describe('activity feed reading', () => {
  it('reads the first page with the stored defaults when the page becomes active', async () => {
    const { enabled, read, activity } = setup();
    expect(read).not.toHaveBeenCalled();
    enabled.value = true;
    await settled();
    expect(read).toHaveBeenCalledWith({
      days: 15, repositoryIds: null, author: 'all', query: null, cursor: null, limit: 30, refresh: false,
    });
    expect(activity.activityData.value?.events.map((item) => item.id)).toEqual(['a']);
  });

  it('refetches from the first page when the range changes', async () => {
    const { enabled, read, activity } = setup();
    enabled.value = true;
    await settled();
    activity.setActivityRange(365);
    await settled();
    expect(read).toHaveBeenLastCalledWith(expect.objectContaining({ days: 365, cursor: null }));
  });

  it('appends the next page and drops duplicates that arrived in between', async () => {
    const { enabled, read, activity } = setup();
    enabled.value = true;
    await settled();
    read.mockResolvedValueOnce(feed([event('b'), event('a')], null));
    await activity.loadActivity(false);
    expect(activity.activityData.value?.events.map((item) => item.id)).toEqual(['a', 'b']);
  });

  it('keeps the previous timeline when a refresh fails, but shows the empty state when the first load fails', async () => {
    const { enabled, read, activity } = setup();
    enabled.value = true;
    await settled();
    read.mockRejectedValueOnce(new Error('网络错误'));
    await activity.loadActivity(true);
    expect(activity.activityError.value).toBe('网络错误');
    expect(activity.activityData.value?.events.map((item) => item.id)).toEqual(['a']);

    // 首屏就没有内容时失败：摘要与列表一起清掉，退回空状态而不是半份摘要
    const fresh = setup();
    fresh.read.mockRejectedValueOnce(new Error('网络错误'));
    fresh.enabled.value = true;
    await settled();
    expect(fresh.activity.activityError.value).toBe('网络错误');
    expect(fresh.activity.activityData.value).toBeNull();
  });

  it('ignores a slow first page that resolves after a newer one', async () => {
    const { enabled, read, activity } = setup();
    enabled.value = true;
    await settled();
    const slow = deferred<ActivityFeedData>();
    read.mockImplementationOnce(() => slow.promise);
    const pending = activity.loadActivity(true);
    read.mockResolvedValueOnce(feed([event('new')], null));
    await activity.loadActivity(true);
    slow.resolve(feed([event('old')], null));
    await pending;
    expect(activity.activityData.value?.events.map((item) => item.id)).toEqual(['new']);
  });
});
