<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue';
import type { Component } from 'vue';
import type {
  ActivityCommitItem,
  ActivityAuthorMode,
  ActivityCommitGroupEvent,
  ActivityFeedData,
  ActivityOperationBatchEvent,
  ActivityOperationBatchItem,
  ActivityOperationEvent,
  AnalyticsRepositoryScope,
} from '../../shared/contracts';
import type { SelectMenuOption } from '../select-options';
import SelectMenu from './SelectMenu.vue';
import {
  activityRangeOptions,
  type ActivityRangeDays,
} from '../../shared/activity-range';
import {
  activityRetentionNote,
  avatarColor,
  avatarInitials,
  batchStateLabel,
  commitCountLabel,
  commitRefs,
  groupActivityByDay,
  operationStateLabel,
  operationTitle,
  operationVerb,
  shortHash,
} from '../activity';
import { copyText } from '../clipboard';
import { relativeTime } from '../relative-time';
import { hasActiveSelectionWithin } from '../click-guard';
import { formatDuration } from '../presentation';
import {
  Activity,
  AlertTriangle,
  Archive,
  Check,
  Cloud,
  Copy,
  Download,
  GitBranch,
  GitCommit,
  GitMerge,
  Link2,
  LoaderCircle,
  RefreshCw,
  RotateCcw,
  Search,
  Tag,
  Undo2,
  Upload,
  X,
} from 'lucide-vue-next';

const props = withDefaults(defineProps<{
  data: ActivityFeedData | null;
  range: ActivityRangeDays;
  repositoryOptions: SelectMenuOption[];
  repositoryScope: AnalyticsRepositoryScope;
  author: ActivityAuthorMode;
  /** 搜索词：由 App 防抖后传入，输入框本身用本地文本即时而不用等请求 */
  query: string;
  /** 顶部是否有比当前列表更新的动态（由 App 轮询发现） */
  hasNew?: boolean;
  loading: boolean;
  refreshing?: boolean;
  loadingMore?: boolean;
  error: string | null;
}>(), {
  refreshing: false,
  loadingMore: false,
});

const emit = defineEmits<{
  'update:range': [days: ActivityRangeDays];
  'update:repositoryScope': [scope: AnalyticsRepositoryScope];
  'update:author': [author: ActivityAuthorMode];
  'update:query': [value: string];
  'refresh-new': [];
  'load-more': [];
  'retry': [];
  'open-repository': [repositoryId: string];
  /** 点某一条提交：右侧抽屉展示这次提交的文件与补丁 */
  'open-commit': [target: {
    repositoryId: string;
    repositoryName: string;
    hash: string;
    subject: string;
    authorName: string;
    at: string;
  }];
}>();

/** 一屏卡片先露 3 条提交，其余展开；长列表也不至于把时间线撑成一条瀑布。 */
const commitPreview = 3;
const detailPreview = 2;
const batchPreview = 3;
const expanded = ref<Set<string>>(new Set());
/** 输入框自己管草稿与防抖：每敲一个字都通知父组件会让整棵 App 重渲染。 */
const queryDraft = ref(props.query);
let queryTimer: number | null = null;
const copiedHash = ref<string | null>(null);
const copyError = ref('');
const copyErrorHash = ref<string | null>(null);
let copiedTimer: number | null = null;

const scopeLabel = computed(() => props.repositoryScope === null ? '全部仓库' : '已选 ' + props.repositoryScope.length + ' 个仓库');
const dayGroups = computed(() => groupActivityByDay(props.data?.events ?? []));
const retentionNote = computed(() => {
  const retention = props.data?.sources.operations.retentionDays ?? 30;
  return activityRetentionNote(props.range, retention);
});
const unreadableText = computed(() => {
  const unreadable = props.data?.sources.commits.unreadable;
  if (!unreadable || unreadable.count === 0) return '';
  const names = unreadable.names.join('、') + (unreadable.count > unreadable.names.length ? ' 等' : '');
  return unreadable.count + ' 个仓库读不到：' + names + (unreadable.reason ? '（' + unreadable.reason + '）' : '');
});
const truncatedText = computed(() => {
  const truncated = props.data?.sources.commits.truncated ?? 0;
  return truncated > 0 ? truncated + ' 个仓库的提交超过上限，只显示了最近 2000 条。' : '';
});
const operationsTruncatedText = computed(() =>
  props.data?.sources.operations.truncated ? '操作记录超过 5000 条，这里只显示最近的一部分。' : '');

const emptyTitle = computed(() => {
  if (props.repositoryScope !== null && props.repositoryScope.length === 0) return '尚未选择仓库';
  if (props.query.trim()) return '没有匹配的动态';
  if (props.author === 'me') return '这个身份下没有动态';
  return '这段时间还没有动态';
});
const emptyHint = computed(() => {
  if (props.repositoryScope !== null && props.repositoryScope.length === 0) return '从右上角「仓库范围」里选择要看的仓库。';
  if (props.query.trim()) return '换个关键词，或点输入框右侧的 × 清空搜索。';
  if (props.author === 'me') return '本机全局 git 身份和各仓库本地身份都没有匹配的提交；切回「全部作者」看看。';
  return '有新提交，或者在这里做过推送、合并、建分支，就会出现在时间线上。';
});

/** 拖选提交标题/哈希后松手也会派发 click：有选区时不要顺带打开仓库或提交详情。 */
function openCard(event: MouseEvent, repositoryId: string): void {
  if (hasActiveSelectionWithin(event.currentTarget as Element | null)) return;
  emit('open-repository', repositoryId);
}

/** 点提交行看这一次提交的详情；整张卡的空隙仍然打开仓库。 */
function openCommit(event: MouseEvent, group: ActivityCommitGroupEvent, commit: ActivityCommitItem): void {
  if (hasActiveSelectionWithin(event.currentTarget as Element | null)) return;
  event.stopPropagation();
  emit('open-commit', {
    repositoryId: group.repositoryId,
    repositoryName: group.repositoryName,
    hash: commit.hash,
    subject: commit.subject,
    authorName: group.authorName,
    at: commit.at,
  });
}

function toggle(id: string): void {
  const next = new Set(expanded.value);
  if (next.has(id)) next.delete(id);
  else next.add(id);
  expanded.value = next;
}

function commitRows(event: ActivityCommitGroupEvent): ActivityCommitGroupEvent['commits'] {
  return expanded.value.has(event.id) ? event.commits : event.commits.slice(0, commitPreview);
}

function batchRows(event: ActivityOperationBatchEvent): ActivityOperationBatchItem[] {
  return expanded.value.has(event.id) ? event.repositories : event.repositories.slice(0, batchPreview);
}

function batchTitle(event: ActivityOperationBatchEvent): string {
  return '批量' + operationVerb(event.type) + ' · ' + event.repositories.length + ' 个仓库';
}

function detailRows(event: ActivityOperationEvent): string[] {
  const details = event.details ?? [];
  return expanded.value.has(event.id) ? details : details.slice(0, detailPreview);
}

function daySummary(date: string): string {
  const counts = props.data?.summary.days[date];
  if (!counts) return '';
  const parts: string[] = [];
  if (counts.commits > 0) parts.push(counts.commits + ' 次提交');
  if (counts.operations > 0) parts.push(counts.operations + ' 次操作');
  return parts.join(' · ');
}

/** 复制完整 hash：成功就地变勾 1.4 秒；失败必须说出来，不能假装已复制。 */
async function copyHash(hash: string): Promise<void> {
  copyError.value = '';
  copyErrorHash.value = null;
  if (!(await copyText(hash))) {
    copyError.value = '复制失败，请检查剪贴板权限';
    copyErrorHash.value = hash;
    return;
  }
  copiedHash.value = hash;
  if (copiedTimer !== null) window.clearTimeout(copiedTimer);
  copiedTimer = window.setTimeout(() => {
    copiedTimer = null;
    copiedHash.value = null;
  }, 1400);
}

watch(() => props.query, (value) => {
  // 防抖把尾部空格 trim 掉后不要再回写输入框，否则正在输入的空格会突然消失。
  if (value !== queryDraft.value && value !== queryDraft.value.trim()) queryDraft.value = value;
});

function emitQuerySoon(value: string): void {
  if (queryTimer !== null) window.clearTimeout(queryTimer);
  if (!value.trim()) {
    queryTimer = null;
    emit('update:query', '');
    return;
  }
  queryTimer = window.setTimeout(() => {
    queryTimer = null;
    emit('update:query', value.trim());
  }, 250);
}

function onSearchInput(event: Event): void {
  queryDraft.value = (event.target as HTMLInputElement).value;
  emitQuerySoon(queryDraft.value);
}

function clearQuery(): void {
  queryDraft.value = '';
  emitQuerySoon('');
}

onBeforeUnmount(() => {
  if (queryTimer !== null) window.clearTimeout(queryTimer);
  if (copiedTimer !== null) window.clearTimeout(copiedTimer);
});

function timeLabel(iso: string): string {
  return relativeTime(iso, { longAgo: 'date' });
}

function absoluteTime(iso: string): string {
  const date = new Date(iso);
  return Number.isFinite(date.getTime()) ? date.toLocaleString() : '时间未知';
}

function durationLabel(event: ActivityOperationEvent): string {
  // 失败与否由标题旁的状态胶囊表达；这里只补时长，别再重复一个「失败」。
  if (event.durationMs !== null) return formatDuration(event.durationMs);
  return event.state === 'success' ? '已完成' : operationStateLabel(event.state);
}

const operationIcons: Record<string, Component> = {
  merge: GitMerge,
  'merge-branches': GitMerge,
  pull: Download,
  'pull-branches': Download,
  push: Upload,
  'push-branches': Upload,
  fetch: RefreshCw,
  sync: RefreshCw,
  stash: Archive,
  'switch-branch': GitBranch,
  branch: GitBranch,
  'set-upstream': Link2,
  conflict: AlertTriangle,
  tag: Tag,
  'remote-protocol': Cloud,
  remote: Cloud,
  'undo-commit': Undo2,
  revert: RotateCcw,
  'cherry-pick': GitCommit,
  commit: GitCommit,
};

function operationIcon(type: ActivityOperationEvent['type']): Component {
  return operationIcons[type] ?? Activity;
}
</script>

<template>
  <div class="activity-feed" :aria-busy="loading || refreshing || loadingMore ? 'true' : undefined">
    <button v-if="hasNew" class="activity-new-pill" type="button" aria-label="有新的动态，刷新" @click="emit('refresh-new')">
      <RefreshCw :size="14" aria-hidden="true" />有新的动态 · 点击刷新
    </button>
    <span class="sr-only" role="status">{{ hasNew ? '有新的动态' : '' }}</span>
    <header class="activity-header">
      <div class="activity-heading">
        <h1>
          <!-- 与顶栏「动态」同一个图标：标题和导航对得上，也补一点页面质感 -->
          <span class="activity-heading-badge"><Activity :size="15" aria-hidden="true" /></span>
          动态
        </h1>
        <p>所有仓库的提交和你在本应用里做过的 Git 操作。只读本地副本，不连接远端。</p>
      </div>
      <div class="activity-toolbar">
        <div class="activity-search">
          <Search :size="14" aria-hidden="true" />
          <input
            :value="queryDraft"
            type="search"
            maxlength="120"
            spellcheck="false"
            placeholder="搜索提交、仓库、作者或操作"
            aria-label="搜索动态"
            @input="onSearchInput"
            @keydown.esc.prevent="clearQuery"
          />
          <button v-if="query" class="activity-search-clear" type="button" aria-label="清空搜索" title="清空搜索" @click="clearQuery"><X :size="13" /></button>
        </div>
        <div class="activity-filters">
        <div class="activity-range" role="group" aria-label="动态时间范围">
          <button
            v-for="option in activityRangeOptions"
            :key="option.days"
            type="button"
            :class="{ active: option.days === range }"
            :aria-pressed="option.days === range"
            :title="option.label"
            :data-days="option.days"
            @click="emit('update:range', option.days)"
          >{{ option.short }}</button>
        </div>
        <SelectMenu
          class="select-menu--compact activity-scope"
          :options="repositoryOptions"
          :multiple-values="repositoryScope"
          aria-label="仓库范围"
          multiple
          searchable
          search-placeholder="搜索仓库名称、分组或路径"
          @update:multiple-values="scope => emit('update:repositoryScope', scope === null ? null : scope.map(String))"
        >
          <template #trigger-label>仓库范围 · {{ scopeLabel }}</template>
        </SelectMenu>
        <div class="activity-author" role="group" aria-label="作者筛选">
          <button type="button" :class="{ active: author === 'all' }" :aria-pressed="author === 'all'" @click="emit('update:author', 'all')">全部作者</button>
          <button type="button" :class="{ active: author === 'me' }" :aria-pressed="author === 'me'" @click="emit('update:author', 'me')">只看我</button>
        </div>
        </div>
      </div>
    </header>

    <div v-if="loading && !data" class="activity-skeleton">
      <span class="activity-skeleton-summary" />
      <span v-for="index in 5" :key="index" class="activity-skeleton-card" />
      <p class="sr-only" role="status">正在读取动态…</p>
    </div>

    <div v-else-if="error && !data" class="activity-feed-state" role="alert">
      <AlertTriangle :size="40" />
      <p>动态加载失败</p>
      <span>{{ error }}</span>
      <button class="secondary-button" type="button" @click="emit('retry')">重新加载</button>
    </div>

    <div v-else-if="!data || data.events.length === 0" class="activity-feed-state">
      <Activity :size="40" />
      <p>{{ emptyTitle }}</p>
      <span>{{ emptyHint }}</span>
      <button class="secondary-button" type="button" @click="emit('retry')">刷新</button>
    </div>

    <template v-else>
      <section class="activity-summary" aria-label="动态摘要">
        <div class="activity-summary-stats">
          <span><strong>{{ data.summary.commits }}</strong> 次提交</span>
          <span><strong>{{ data.summary.operations }}</strong> 次操作</span>
          <span><strong>{{ data.summary.repositories }}</strong> 个项目</span>
          <span><strong>{{ data.summary.authors }}</strong> 位作者</span>
        </div>
        <p class="activity-summary-range">{{ data.range.label }} · {{ data.range.start }} ~ {{ data.range.end }}<template v-if="refreshing"> · 更新中…</template></p>
      </section>

      <p v-if="retentionNote" class="activity-note">{{ retentionNote }}</p>
      <p v-if="unreadableText" class="activity-note">{{ unreadableText }}</p>
      <p v-if="truncatedText" class="activity-note">{{ truncatedText }}</p>
      <p v-if="operationsTruncatedText" class="activity-note">{{ operationsTruncatedText }}</p>
      <p v-if="error" class="activity-note activity-note--stale" role="status">{{ error }}——下面仍是上一次的内容</p>

      <ol class="activity-timeline" :class="{ 'activity-timeline--refreshing': refreshing }">
        <li v-for="group in dayGroups" :key="group.date" class="activity-day">
          <h2 class="activity-day-heading">
            <span>{{ group.label }}</span>
            <span v-if="daySummary(group.date)" class="activity-day-meta">{{ daySummary(group.date) }}</span>
          </h2>
          <ol class="activity-cards">
            <li v-for="event in group.events" :key="event.id" class="activity-item">
              <article
                v-if="event.kind === 'commit-group'"
                class="activity-card activity-card--commit"
                :aria-label="event.authorName + ' 在 ' + event.repositoryName + ' 的提交'"
                @click="openCard($event, event.repositoryId)"
              >
                <span class="activity-avatar" :style="{ background: avatarColor(event.authorEmail || event.authorName) }" aria-hidden="true">{{ avatarInitials(event.authorName) }}</span>
                <div class="activity-card-body">
                  <header class="activity-card-head">
                    <span class="activity-line">
                      <strong>{{ event.authorName }}</strong>
                      <span class="activity-in">在</span>
                      <button class="activity-repo" type="button" @click.stop="emit('open-repository', event.repositoryId)" :aria-label="'打开仓库 ' + event.repositoryName">{{ event.repositoryName }}</button>
                      <span>{{ commitCountLabel(event.commits.length) }}</span>
                    </span>
                    <time class="activity-time" :datetime="event.at" :title="absoluteTime(event.at)">{{ timeLabel(event.at) }}</time>
                  </header>
                  <ul class="activity-commits">
                    <li
                      v-for="commit in commitRows(event)"
                      :key="commit.hash"
                      class="activity-commit"
                      @click.stop="openCommit($event, event, commit)"
                    >
                      <!-- 真正的可聚焦入口是这颗 button：提交行整行可点，但键盘/读屏需要一个原生按钮，
                           不能只给 li 挂 tabindex（那样没有按钮语义，也拿不到 Space 的默认激活）。 -->
                      <button
                        class="activity-commit-open"
                        type="button"
                        :title="'查看这次提交 ' + shortHash(commit.hash)"
                        :aria-label="'查看提交 ' + shortHash(commit.hash) + ' ' + (commit.subject || '（无提交说明）')"
                        @click.stop="openCommit($event, event, commit)"
                      >
                        <code class="activity-hash" :title="commit.hash">{{ shortHash(commit.hash) }}</code>
                        <span class="activity-subject">{{ commit.subject || '（无提交说明）' }}</span>
                        <span v-for="reference in commitRefs(commit)" :key="reference" class="activity-ref">{{ reference }}</span>
                      </button>
                      <button
                        class="activity-copy"
                        :class="{ 'activity-copy--done': copiedHash === commit.hash }"
                        type="button"
                        :aria-label="copiedHash === commit.hash ? '已复制提交哈希' : '复制提交 ' + shortHash(commit.hash) + ' 的完整哈希'"
                        :title="copiedHash === commit.hash ? '已复制' : '复制完整 hash'"
                        @click.stop="copyHash(commit.hash)"
                      ><Check v-if="copiedHash === commit.hash" :size="12" /><Copy v-else :size="12" /></button>
                    </li>
                  </ul>
                  <p v-if="copyError && copyErrorHash && event.commits.some((commit) => commit.hash === copyErrorHash)" class="activity-copy-error" role="status">{{ copyError }}</p>
                  <button v-if="event.commits.length > commitPreview" class="activity-expand" type="button" @click.stop="toggle(event.id)">
                    {{ expanded.has(event.id) ? '收起' : '展开其余 ' + (event.commits.length - commitPreview) + ' 条' }}
                  </button>
                </div>
              </article>

              <article
                v-else-if="event.kind === 'operation-batch'"
                class="activity-card activity-card--operation activity-card--batch"
                :data-state="event.state"
                :aria-label="batchTitle(event) + '，' + batchStateLabel(event.state)"
              >
                <span class="activity-operation-icon" :data-state="event.state" aria-hidden="true"><component :is="operationIcon(event.type)" :size="16" /></span>
                <div class="activity-card-body">
                  <header class="activity-card-head">
                    <span class="activity-line">
                      <strong>{{ batchTitle(event) }}</strong>
                      <span class="activity-state-pill" :data-state="event.state">{{ batchStateLabel(event.state) }}</span>
                    </span>
                    <time class="activity-time" :datetime="event.at" :title="absoluteTime(event.at)">{{ timeLabel(event.at) }}</time>
                  </header>
                  <ul class="activity-batch-list">
                    <li v-for="item in batchRows(event)" :key="item.repositoryId" class="activity-batch-item">
                      <button class="activity-repo" type="button" @click.stop="emit('open-repository', item.repositoryId)" :aria-label="'打开仓库 ' + item.repositoryName">{{ item.repositoryName }}</button>
                      <span class="activity-batch-state" :data-state="item.state">{{ operationStateLabel(item.state) }}</span>
                      <span class="activity-batch-message">{{ item.message }}</span>
                    </li>
                  </ul>
                  <button v-if="event.repositories.length > batchPreview" class="activity-expand" type="button" @click.stop="toggle(event.id)">
                    {{ expanded.has(event.id) ? '收起' : '展开其余 ' + (event.repositories.length - batchPreview) + ' 个仓库' }}
                  </button>
                  <p class="activity-meta">{{ event.successCount }} 成功<template v-if="event.failedCount > 0"> · {{ event.failedCount }} 失败</template></p>
                </div>
              </article>

              <article
                v-else
                class="activity-card activity-card--operation"
                :data-state="event.state"
                :aria-label="operationTitle(event) + '，' + operationStateLabel(event.state)"
                @click="openCard($event, event.repositoryId)"
              >
                <span class="activity-operation-icon" :data-state="event.state" aria-hidden="true"><component :is="operationIcon(event.type)" :size="16" /></span>
                <div class="activity-card-body">
                  <header class="activity-card-head">
                    <span class="activity-line">
                      <strong>{{ operationTitle(event) }}</strong>
                      <span class="activity-state-pill" :data-state="event.state">{{ operationStateLabel(event.state) }}</span>
                    </span>
                    <time class="activity-time" :datetime="event.at" :title="absoluteTime(event.at)">{{ timeLabel(event.at) }}</time>
                  </header>
                  <p class="activity-message">{{ event.message }}</p>
                  <ul v-if="event.details && event.details.length > 0" class="activity-details">
                    <li v-for="detail in detailRows(event)" :key="detail">{{ detail }}</li>
                  </ul>
                  <button v-if="event.details && event.details.length > detailPreview" class="activity-expand" type="button" @click.stop="toggle(event.id)">
                    {{ expanded.has(event.id) ? '收起' : '展开其余 ' + (event.details.length - detailPreview) + ' 条' }}
                  </button>
                  <p class="activity-meta">{{ durationLabel(event) }}</p>
                </div>
              </article>
            </li>
          </ol>
        </li>
      </ol>

      <div class="activity-more">
        <button v-if="data.nextCursor" class="secondary-button" type="button" :disabled="loadingMore" @click="emit('load-more')">
          <LoaderCircle v-if="loadingMore" :size="14" class="spinning" />
          {{ loadingMore ? '加载中…' : '加载更多' }}
        </button>
        <p v-else class="activity-end">没有更多了 · 已显示 {{ data.events.length }} 条</p>
      </div>
    </template>
  </div>
</template>

<style scoped>
.activity-new-pill {
  position: fixed;
  z-index: 30;
  left: 50%;
  bottom: 26px;
  transform: translateX(-50%);
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 9px 16px;
  color: var(--color-brand-ink);
  border: 1px solid var(--color-brand);
  border-radius: var(--radius-pill);
  background: var(--color-brand);
  box-shadow: 0 10px 30px rgb(0 0 0 / 45%);
  cursor: pointer;
  font-size: .928571rem;
}

.activity-new-pill:hover {
  background: var(--color-brand-hover);
}

.activity-new-pill:focus-visible {
  outline: 2px solid var(--color-brand);
  outline-offset: 2px;
}

.activity-feed {
  /* 动态是宽列表：跟着窗口撑满，不给固定阅读宽度——左右留白由 .workspace 负责 */
  padding: 6px 0 44px;
}

.activity-header {
  display: flex;
  flex-direction: column;
  gap: 14px;
  margin-bottom: 16px;
}

/* 标题与说明同一行：说明是标题的注解，不是第二段正文；窄了整体换行 */
.activity-heading {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 2px 14px;
}

.activity-heading h1 {
  margin: 0;
  display: inline-flex;
  align-items: center;
  gap: 9px;
  color: var(--color-text-strong);
  font-size: 1.35rem;
  font-weight: 500;
  letter-spacing: -.02em;
}

.activity-heading-badge {
  width: 27px;
  height: 27px;
  flex: none;
  display: grid;
  place-items: center;
  border: 1px solid color-mix(in srgb, var(--color-brand) 26%, transparent);
  border-radius: 8px;
  background: color-mix(in srgb, var(--color-brand) 13%, transparent);
  color: var(--color-brand);
}

.activity-heading p {
  margin: 0;
  color: var(--color-text-muted);
  font-size: .928571rem;
  line-height: 1.5;
}

.activity-toolbar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 10px;
}

.activity-search {
  flex: 1 1 260px;
  min-width: 220px;
  max-width: 420px;
  min-height: 34px;
  display: flex;
  align-items: center;
  gap: 7px;
  padding: 0 10px;
  color: var(--color-text-muted);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-sm);
  background: var(--color-navigation);
}

.activity-search:focus-within {
  border-color: var(--color-brand);
  box-shadow: 0 0 0 3px color-mix(in srgb, var(--color-brand) 13%, transparent);
}

.activity-search input {
  flex: 1;
  min-width: 0;
  height: 32px;
  padding: 0;
  color: var(--color-text);
  border: 0;
  outline: 0;
  background: transparent;
  font-size: .928571rem;
}

.activity-search input::-webkit-search-cancel-button {
  -webkit-appearance: none;
}

.activity-search-clear {
  flex: none;
  width: 20px;
  height: 20px;
  display: grid;
  place-items: center;
  color: var(--color-text-muted);
  border: 0;
  border-radius: 4px;
  background: transparent;
  cursor: pointer;
}

.activity-search-clear:hover {
  color: var(--color-text-strong);
  background: var(--color-track);
}

.activity-filters {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 10px;
}

.activity-range,
.activity-author {

  display: flex;
  gap: 2px;
  padding: 2px;
  border-radius: 6px;
  background: var(--color-track);
}

.activity-range button,
.activity-author button {
  min-height: 30px;
  padding: 0 9px;
  color: var(--color-text-muted);
  border: 0;
  border-radius: 4px;
  background: transparent;
  cursor: pointer;
  font-size: .857143rem;
  white-space: nowrap;
}

.activity-range button:hover,
.activity-author button:hover {
  color: var(--color-text);
}

.activity-range button.active,
.activity-author button.active {
  color: var(--color-text-strong);
  background: var(--color-surface-hover);
  box-shadow: inset 0 0 0 1px var(--color-border);
}

.activity-range button:focus-visible,
.activity-author button:focus-visible,
.activity-repo:focus-visible,
.activity-copy:focus-visible,
.activity-expand:focus-visible {
  outline: 2px solid var(--color-brand);
  outline-offset: 1px;
}

.activity-scope {
  min-width: 220px;
}

.activity-summary {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  justify-content: space-between;
  gap: 8px 20px;
  margin-bottom: 6px;
  padding: 12px 15px;
  border: 1px solid var(--color-border-subtle);
  border-radius: var(--radius-md);
  background: color-mix(in srgb, var(--color-brand) 4%, var(--color-surface));
}

.activity-summary-stats {
  display: flex;
  flex-wrap: wrap;
  gap: 16px;
  color: var(--color-text-muted);
  font-size: .928571rem;
}

.activity-summary-stats strong {
  color: var(--color-text-strong);
  font-size: 1.142857rem;
  font-weight: 500;
}

.activity-summary-range {
  margin: 0;
  color: var(--color-text-muted);
  font: .785714rem var(--code-font-family, 'JetBrains Mono', monospace);
}

.activity-note {
  margin: 8px 0 0;
  color: var(--color-text-muted);
  font-size: .857143rem;
  line-height: 1.5;
}

.activity-note--stale {
  color: var(--color-yellow);
}

.activity-timeline {
  margin: 18px 0 0;
  padding: 0;
  list-style: none;
  transition: opacity 140ms ease;
}

.activity-timeline--refreshing {
  opacity: .6;
}

.activity-day + .activity-day {
  margin-top: 18px;
}

.activity-day-heading {
  position: sticky;
  z-index: 2;
  top: var(--topbar-height);
  display: flex;
  align-items: baseline;
  gap: 10px;
  margin: 0 0 8px;
  padding: 8px 2px;
  color: var(--color-text-strong);
  background: var(--color-canvas);
  font-size: .928571rem;
  font-weight: 500;
}

.activity-day-meta {
  color: var(--color-text-muted);
  font-size: .785714rem;
  font-weight: 400;
}

.activity-cards {
  display: flex;
  flex-direction: column;
  gap: 8px;
  margin: 0;
  padding: 0;
  list-style: none;
}

.activity-card {
  display: flex;
  gap: 12px;
  padding: 12px 14px;
  border: 1px solid var(--color-border-subtle);
  border-radius: var(--radius-md);
  background: var(--color-surface);
  cursor: pointer;
  transition: border-color 140ms ease, background 140ms ease;
}

.activity-card:hover {
  border-color: var(--color-border);
  background: var(--color-surface-hover);
}

.activity-card--batch {
  cursor: default;
}

.activity-batch-list {
  display: flex;
  flex-direction: column;
  gap: 4px;
  margin: 0;
  padding: 0;
  list-style: none;
}

.activity-batch-item {
  min-width: 0;
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 6px;
  font-size: .928571rem;
}

.activity-batch-state {
  flex: none;
  font-size: .785714rem;
}

.activity-batch-state[data-state='success'] {
  color: var(--color-success);
}

.activity-batch-state[data-state='failed'] {
  color: var(--color-red);
}

.activity-batch-message {
  min-width: 0;
  overflow: hidden;
  color: var(--color-text-muted);
  text-overflow: ellipsis;
  white-space: nowrap;
}

.activity-card--operation[data-state='failed'] {
  border-color: color-mix(in srgb, var(--color-red) 45%, var(--color-border-subtle));
}

.activity-avatar,
.activity-operation-icon {
  flex: none;
  width: 32px;
  height: 32px;
  display: grid;
  place-items: center;
  border-radius: 50%;
  color: #fff;
  font-size: .857143rem;
  font-weight: 600;
}

.activity-operation-icon {
  border-radius: 8px;
  background: var(--color-track);
  color: var(--color-text-muted);
}

.activity-operation-icon[data-state='success'] {
  color: var(--color-success);
}

.activity-operation-icon[data-state='partial'] {
  color: var(--color-yellow);
}

.activity-operation-icon[data-state='failed'] {
  color: var(--color-red);
}

.activity-card-body {
  min-width: 0;
  flex: 1;
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.activity-card-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 12px;
}

.activity-line {
  min-width: 0;
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 5px;
  color: var(--color-text-muted);
  font-size: .928571rem;
  line-height: 1.5;
}

.activity-line strong {
  color: var(--color-text-strong);
  font-weight: 500;
}

.activity-in {
  color: var(--color-text-muted);
}

.activity-repo {
  padding: 0;
  color: var(--color-brand);
  border: 0;
  background: none;
  cursor: pointer;
  font: inherit;
  text-decoration: underline;
  text-decoration-color: color-mix(in srgb, var(--color-brand) 40%, transparent);
  text-underline-offset: 2px;
}

.activity-repo:hover {
  color: var(--color-brand-hover);
}

.activity-time {
  flex: none;
  color: var(--color-text-muted);
  font: .785714rem var(--code-font-family, 'JetBrains Mono', monospace);
  white-space: nowrap;
}

.activity-commits {
  display: flex;
  flex-direction: column;
  gap: 4px;
  margin: 0;
  padding: 0;
  list-style: none;
}

.activity-commit {
  min-width: 0;
  display: flex;
  align-items: baseline;
  gap: 7px;
  /* 提交行整行是「看这次提交」的鼠标热区；键盘入口是里面的 .activity-commit-open 按钮 */
  margin: 0 -6px;
  padding: 0;
  border-radius: 6px;
  cursor: pointer;
}

.activity-commit:hover { background: var(--color-surface-hover); }

.activity-commit-open {
  min-width: 0;
  flex: 1 1 auto;
  display: flex;
  align-items: baseline;
  gap: 7px;
  margin: 0;
  padding: 2px 6px;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: inherit;
  font: inherit;
  text-align: left;
  cursor: pointer;
}

.activity-commit-open:focus-visible { outline: 2px solid var(--color-brand); outline-offset: 1px; }

.activity-hash {
  flex: none;
  color: var(--color-info);
  font: .785714rem var(--code-font-family, 'JetBrains Mono', monospace);
}

.activity-subject {
  min-width: 0;
  overflow: hidden;
  color: var(--color-text);
  font-size: .928571rem;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.activity-ref {
  flex: none;
  padding: 1px 6px;
  color: var(--color-text-muted);
  border: 1px solid var(--color-border-subtle);
  border-radius: var(--radius-xs);
  font-size: .785714rem;
}

.activity-copy {
  flex: none;
  width: 22px;
  height: 22px;
  margin-right: 6px;
  display: grid;
  place-items: center;
  color: var(--color-text-muted);
  border: 0;
  border-radius: var(--radius-xs);
  background: transparent;
  cursor: pointer;
  opacity: 0;
}

.activity-commit:hover .activity-copy,
.activity-copy:focus-visible {
  opacity: 1;
}

.activity-copy--done,
.activity-copy--done:hover {
  color: var(--color-success);
  opacity: 1;
}

.activity-copy-error {
  margin: 0;
  color: var(--color-red);
  font-size: .785714rem;
}

.activity-copy:hover {
  color: var(--color-text-strong);
  background: var(--color-track);
}

.activity-expand {
  align-self: flex-start;
  padding: 0;
  color: var(--color-info);
  border: 0;
  background: none;
  cursor: pointer;
  font-size: .857143rem;
}

.activity-expand:hover {
  color: var(--color-info-hover);
}

.activity-message {
  margin: 0;
  color: var(--color-text);
  font-size: .928571rem;
  line-height: 1.5;
  word-break: break-word;
}

.activity-details {
  margin: 0;
  padding-left: 16px;
  color: var(--color-text-muted);
  font-size: .857143rem;
  line-height: 1.6;
}

.activity-meta {
  margin: 0;
  color: var(--color-text-muted);
  font: .785714rem var(--code-font-family, 'JetBrains Mono', monospace);
}

.activity-state-pill {
  padding: 1px 6px;
  border-radius: var(--radius-xs);
  font-size: .785714rem;
}

.activity-state-pill[data-state='success'] {
  color: var(--color-success);
  background: color-mix(in srgb, var(--color-success) 12%, transparent);
}

.activity-state-pill[data-state='partial'] {
  color: var(--color-yellow);
  background: color-mix(in srgb, var(--color-yellow) 12%, transparent);
}

.activity-state-pill[data-state='failed'] {
  color: var(--color-red);
  background: color-mix(in srgb, var(--color-red) 12%, transparent);
}

.activity-more {
  display: flex;
  justify-content: center;
  margin-top: 18px;
}

.activity-end {
  margin: 0;
  color: var(--color-text-muted);
  font-size: .857143rem;
}

.activity-feed-state {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 8px;
  padding: 64px 20px;
  color: var(--color-text-muted);
  text-align: center;
}

.activity-feed-state p {
  margin: 0;
  color: var(--color-text-strong);
  font-size: 1.071429rem;
}

.activity-feed-state span {
  max-width: 520px;
  font-size: .928571rem;
  line-height: 1.6;
}

.activity-skeleton {
  display: flex;
  flex-direction: column;
  gap: 10px;
  margin-top: 16px;
}

.activity-skeleton-summary,
.activity-skeleton-card {
  display: block;
  border-radius: var(--radius-md);
  background: linear-gradient(90deg, var(--color-surface) 25%, var(--color-surface-hover) 50%, var(--color-surface) 75%);
  background-size: 240% 100%;
  animation: activity-shimmer 1.6s linear infinite;
}

.activity-skeleton-summary {
  height: 56px;
}

.activity-skeleton-card {
  height: 96px;
}

@keyframes activity-shimmer {
  to { background-position: -240% 0; }
}

@media (prefers-reduced-motion: reduce) {
  .activity-skeleton-summary,
  .activity-skeleton-card {
    animation: none;
  }

  .activity-timeline {
    transition: none;
  }
}
</style>
