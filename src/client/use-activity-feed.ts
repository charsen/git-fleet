import { computed, onScopeDispose, ref, watch } from 'vue';
import type {
  ActivityAuthorMode,
  ActivityFeedData,
  ActivityFeedEvent,
  AnalyticsRepositoryScope,
} from '../shared/contracts';
import {
  defaultActivityRangeDays,
  normalizeActivityRangeDays,
  readStoredActivityRange,
  type ActivityRangeDays,
} from '../shared/activity-range';
import { normalizeAnalyticsRepositoryScope, readStoredAnalyticsRepositoryScope } from '../shared/analytics-scope';
import { hasNewActivity } from './activity';

/**
 * 动态页的读取状态。
 *
 * 三件事：翻页要往同一个列表追加、筛选一变就重取第一页、切回页面时发现「有新动态」。
 * 都属于这一页自己，不挂在 App 上——App 只负责把仓库/抽屉接起来。
 *
 * 数据不挂在 react-query 上：按游标逐页追加比给无限查询拼缓存键更直接，
 * 手动管请求序号还能在换筛选时保留上一份内容。
 */
export interface ActivityRequest {
  days: ActivityRangeDays;
  repositoryIds: string[] | null;
  author: ActivityAuthorMode;
  query?: string | null;
  cursor?: string | null;
  limit?: number;
  refresh?: boolean;
}

const activityRangeStorageKey = 'moo-fleet:activity-range:v1';
const activityRepositoryStorageKey = 'moo-fleet:activity-repositories:v1';
const activityAuthorStorageKey = 'moo-fleet:activity-author:v1';
/** 翻一页取多少张卡 */
const pageSize = 30;
/** 三分钟内的数据直接复用：切走再切回来不该每次都重扫几十个仓库。 */
const reuseWindowMs = 180_000;
/** 切回来时数据超过这个年纪就先查一次有没有新动态，不必干等下一轮轮询。 */
const staleBeforePollMs = 60_000;
const pollIntervalMs = 60_000;

function storedRange(): ActivityRangeDays {
  try {
    return readStoredActivityRange(localStorage.getItem(activityRangeStorageKey));
  } catch {
    return defaultActivityRangeDays;
  }
}

function storedScope(): AnalyticsRepositoryScope {
  try {
    return readStoredAnalyticsRepositoryScope(localStorage.getItem(activityRepositoryStorageKey));
  } catch {
    return null;
  }
}

export function useActivityFeed(options: {
  enabled: () => boolean;
  read: (request: ActivityRequest) => Promise<ActivityFeedData>;
}) {
  const range = ref<ActivityRangeDays>(storedRange());
  const repositoryScope = ref<AnalyticsRepositoryScope>(storedScope());
  const author = ref<ActivityAuthorMode>((() => {
    try {
      return localStorage.getItem(activityAuthorStorageKey) === 'me' ? 'me' : 'all';
    } catch {
      return 'all';
    }
  })());
  /** 搜索词不进本地存储：它是临时动作，刷新页面回到完整时间线更符合预期。 */
  const query = ref('');

  const events = ref<ActivityFeedEvent[]>([]);
  const summary = ref<ActivityFeedData['summary'] | null>(null);
  const sources = ref<ActivityFeedData['sources'] | null>(null);
  const rangeInfo = ref<ActivityFeedData['range'] | null>(null);
  const nextCursor = ref<string | null>(null);
  const loading = ref(false);
  const refreshing = ref(false);
  const loadingMore = ref(false);
  const error = ref('');
  const hasNew = ref(false);
  let requestSeq = 0;
  let loadedAt = 0;
  let pollTimer: number | null = null;
  let polling = false;

  const data = computed<ActivityFeedData | null>(() => (
    summary.value && sources.value && rangeInfo.value
      ? {
          events: events.value,
          nextCursor: nextCursor.value,
          range: rangeInfo.value,
          summary: summary.value,
          sources: sources.value,
        }
      : null
  ));
  /** 顶栏刷新按钮的忙态：首屏加载与手动刷新都算，翻页不算（否则按钮会闪一下）。 */
  const busy = computed(() => loading.value || refreshing.value);

  function setRange(days: ActivityRangeDays): void {
    const next = normalizeActivityRangeDays(days);
    if (next === range.value) return;
    range.value = next;
    try {
      localStorage.setItem(activityRangeStorageKey, JSON.stringify(next));
    } catch {
      // 浏览器存储不可用时按当前会话生效
    }
  }

  function setRepositoryScope(scope: AnalyticsRepositoryScope): void {
    repositoryScope.value = normalizeAnalyticsRepositoryScope(scope);
    try {
      localStorage.setItem(activityRepositoryStorageKey, JSON.stringify(repositoryScope.value));
    } catch {
      // 同上
    }
  }

  /** 子组件已经做过防抖，这里只落在查询状态上。 */
  function setQuery(value: string): void {
    query.value = value.trim();
  }

  function setAuthor(value: ActivityAuthorMode): void {
    if (value === author.value) return;
    author.value = value;
    try {
      localStorage.setItem(activityAuthorStorageKey, value);
    } catch {
      // 同上
    }
  }

  function request(cursor: string | null, limit: number, refresh = false): Promise<ActivityFeedData> {
    return options.read({
      days: range.value,
      repositoryIds: repositoryScope.value,
      author: author.value,
      query: query.value || null,
      cursor,
      limit,
      refresh,
    });
  }

  async function load(reset: boolean, loadOptions: { refresh?: boolean } = {}): Promise<void> {
    if (!options.enabled()) return;
    if (!reset && (nextCursor.value === null || loadingMore.value || loading.value || refreshing.value)) return;
    const requestId = ++requestSeq;
    if (reset) {
      error.value = '';
      hasNew.value = false;
      // 已有内容时只淡一层并标「更新中」，不把时间线换成骨架；没有内容才显示骨架。
      refreshing.value = events.value.length > 0;
      loading.value = events.value.length === 0;
    } else {
      loadingMore.value = true;
    }
    try {
      const payload = await request(reset ? null : nextCursor.value, pageSize, loadOptions.refresh === true);
      if (requestId !== requestSeq) return;
      if (reset) {
        events.value = payload.events;
        nextCursor.value = payload.nextCursor;
        loadedAt = Date.now();
      } else {
        // 翻页期间可能有新动态进入窗口：按 id 去重，避免同一张卡出现两次。
        const seen = new Set(events.value.map((event) => event.id));
        events.value = [...events.value, ...payload.events.filter((event) => !seen.has(event.id))];
        nextCursor.value = payload.nextCursor;
      }
      summary.value = payload.summary;
      sources.value = payload.sources;
      rangeInfo.value = payload.range;
    } catch (cause) {
      if (requestId !== requestSeq) return;
      error.value = cause instanceof Error && cause.message ? cause.message : '请稍后重试';
      if (reset && events.value.length === 0) {
        summary.value = null;
        sources.value = null;
        rangeInfo.value = null;
      }
    } finally {
      if (requestId === requestSeq) {
        loading.value = false;
        refreshing.value = false;
        loadingMore.value = false;
      }
    }
  }

  /** 顶部有没有新动态：只在页面可见、没有在加载时检查；失败静默，不打扰已有内容。 */
  async function pollForNew(): Promise<void> {
    if (!options.enabled() || globalThis.document?.visibilityState !== 'visible') return;
    if (polling || hasNew.value) return;
    if (loading.value || refreshing.value || loadingMore.value) return;
    if (!data.value) return;
    const key = JSON.stringify([range.value, repositoryScope.value, author.value, query.value]);
    polling = true;
    try {
      const payload = await request(null, 1);
      if (!options.enabled()) return;
      if (key !== JSON.stringify([range.value, repositoryScope.value, author.value, query.value])) return;
      if (hasNewActivity(events.value[0]?.id ?? null, payload.events[0]?.id ?? null)) hasNew.value = true;
    } catch {
      // 轮询是锦上添花：失败时保持现有时间线，不弹错误。
    } finally {
      polling = false;
    }
  }

  function startPolling(): void {
    if (pollTimer !== null) globalThis.clearInterval(pollTimer);
    pollTimer = globalThis.setInterval(() => { void pollForNew(); }, pollIntervalMs) as unknown as number;
  }

  function stopPolling(): void {
    if (pollTimer !== null) globalThis.clearInterval(pollTimer);
    pollTimer = null;
  }

  async function refreshNew(): Promise<void> {
    hasNew.value = false;
    await load(true, { refresh: true });
    if (typeof window !== 'undefined') window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  /** 筛选一变就重新取第一页；不在动态页时不发请求，切回来再按需加载。 */
  watch([range, repositoryScope, author, query], () => {
    loadedAt = 0;
    hasNew.value = false;
    if (options.enabled()) void load(true);
  });

  watch(
    options.enabled,
    (enabled) => {
      if (!enabled) {
        stopPolling();
        hasNew.value = false;
        return;
      }
      startPolling();
      if (Date.now() - loadedAt > reuseWindowMs) void load(true);
      else if (loadedAt > 0 && Date.now() - loadedAt > staleBeforePollMs) void pollForNew();
    },
    // 动态是默认首屏：不 immediate 的话首帧没有请求，用户会先看到「这段时间还没有动态」。
    { immediate: true },
  );

  // 组件卸载或调用方的 effectScope 结束都要停表，两种宿主都认这个钩子
  onScopeDispose(stopPolling);

  return {
    activityRange: range,
    activityRepositoryScope: repositoryScope,
    activityAuthor: author,
    activityQuery: query,
    activityLoading: loading,
    activityRefreshing: refreshing,
    activityLoadingMore: loadingMore,
    activityError: error,
    activityHasNew: hasNew,
    activityData: data,
    activityRefreshBusy: busy,
    setActivityRange: setRange,
    setActivityRepositoryScope: setRepositoryScope,
    setActivityQuery: setQuery,
    setActivityAuthor: setAuthor,
    loadActivity: load,
    refreshNewActivity: refreshNew,
  };
}
