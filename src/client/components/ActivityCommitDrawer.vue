<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { ArrowLeft, Check, Copy, ExternalLink, LoaderCircle } from 'lucide-vue-next';
import type { CommitDetail } from '../../shared/contracts';
import { api } from '../api';
import { displaySubject } from '../commit-subject';
import RepositoryChanges from './RepositoryChanges.vue';

/** 从动态卡点进来的一次提交；仓库身份只用于取详情，展示以提交为主。 */
export interface ActivityCommitTarget {
  repositoryId: string;
  repositoryName: string;
  hash: string;
  subject: string;
  authorName: string;
  at: string;
}

const props = defineProps<{ target: ActivityCommitTarget }>();
const emit = defineEmits<{ close: []; 'open-repository': [repositoryId: string] }>();

const loading = ref(true);
const body = ref<HTMLElement | null>(null);
const error = ref('');
const detail = ref<CommitDetail | null>(null);
const copied = ref(false);
/** 请求序号：快速连点两条提交时，晚到的旧结果不能覆盖新结果。 */
let requestSeq = 0;

watch(
  () => props.target,
  (target) => { void load(target); },
  { immediate: true },
);

async function load(target: ActivityCommitTarget): Promise<void> {
  const requestId = ++requestSeq;
  loading.value = true;
  error.value = '';
  try {
    const next = await api.commitDetail(target.repositoryId, target.hash);
    if (requestId !== requestSeq) return;
    detail.value = next;
  } catch (cause) {
    if (requestId !== requestSeq) return;
    detail.value = null;
    error.value = cause instanceof Error ? cause.message : String(cause);
  } finally {
    if (requestId === requestSeq) loading.value = false;
  }
}

const title = computed(() => displaySubject(detail.value?.subject || props.target.subject) || '（无提交说明）');

function absoluteTime(iso: string | undefined): string {
  if (!iso) return '时间未知';
  const date = new Date(iso);
  return Number.isFinite(date.getTime()) ? date.toLocaleString() : '时间未知';
}

/**
 * 键盘滚动。
 *
 * 抽屉打开后焦点落在「返回动态」上，PageDown / ↑↓ / Home / End 在 WKWebView 里
 * 只会去找文档滚动（此时已被锁住），抽屉内容一动不动。这里显式转给抽屉自己的
 * 滚动容器：可用键盘翻，又不把主界面带着走。
 */
function onKeydown(event: KeyboardEvent): void {
  if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
  const target = event.target;
  if (target instanceof HTMLElement && (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName))) return;
  const element = body.value;
  if (!element) return;
  const page = Math.max(120, Math.round(element.clientHeight * 0.85));
  const delta = event.key === 'PageDown' ? page
    : event.key === 'PageUp' ? -page
    : event.key === 'ArrowDown' ? 48
    : event.key === 'ArrowUp' ? -48
    : 0;
  if (delta === 0) {
    if (event.key === 'Home') {
      event.preventDefault();
      element.scrollTo({ top: 0 });
    } else if (event.key === 'End') {
      event.preventDefault();
      element.scrollTo({ top: element.scrollHeight });
    }
    return;
  }
  event.preventDefault();
  element.scrollBy({ top: delta });
}

async function copyHash(): Promise<void> {
  try {
    await navigator.clipboard.writeText(detail.value?.hash ?? props.target.hash);
    copied.value = true;
    window.setTimeout(() => { copied.value = false; }, 1400);
  } catch {
    // 剪贴板不可用时保持原按钮，不假装复制成功。
  }
}
</script>

<template>
  <aside
    class="activity-commit-drawer"
    @keydown="onKeydown"
    role="dialog"
    aria-modal="true"
    aria-labelledby="activity-commit-title"
    data-focus-layer
    tabindex="-1"
  >
    <header class="commit-drawer-bar">
      <button class="compact-button" type="button" aria-label="关闭提交详情（Esc）" @click="emit('close')">
        <ArrowLeft :size="15" />返回动态
      </button>
      <button class="commit-drawer-repo" type="button" :aria-label="'打开仓库 ' + target.repositoryName" @click="emit('open-repository', target.repositoryId)">
        {{ target.repositoryName }}<ExternalLink :size="12" aria-hidden="true" />
      </button>
    </header>

    <div ref="body" class="commit-drawer-body">
      <p v-if="loading" class="commit-drawer-state"><LoaderCircle :size="15" class="spinning" />正在读取提交…</p>
      <p v-else-if="error" class="commit-drawer-state" role="alert">{{ error }}</p>
      <template v-else-if="detail">
        <!-- 与仓库抽屉里的提交详情同一套排版：标题、hash/作者/时间、提交说明，再交给 RepositoryChanges 出文件清单 -->
        <header class="workspace-commit-meta">
          <h3 id="activity-commit-title">{{ title }}</h3>
          <div>
            <code :title="detail.hash">{{ detail.hash.slice(0, 12) }}</code>
            <button
              class="commit-copy-button"
              :class="{ copied }"
              :title="copied ? '已复制' : '复制完整 commit hash'"
              :aria-label="copied ? '已复制 commit hash' : '复制完整 commit hash'"
              @click="copyHash"
            ><Check v-if="copied" :size="12" aria-hidden="true" /><Copy v-else :size="12" aria-hidden="true" /></button>
            <span>{{ detail.author || target.authorName }}</span>
            <time :datetime="detail.committedAt">{{ absoluteTime(detail.committedAt) }}</time>
          </div>
          <p v-if="detail.body.trim()" class="workspace-commit-message">{{ detail.body }}</p>
          <span v-if="detail.parents.length > 1" class="workspace-history-note">合并提交 · 这里只显示相对主线（第一父）的变化</span>
          <span v-else-if="!detail.parents.length" class="workspace-history-note">这是仓库的第一个提交，没有可对比的上一版</span>
        </header>
        <RepositoryChanges
          :files="detail.files ?? []"
          :identity="detail.hash"
          :truncated="detail.truncated"
          empty-message="这次提交没有文件改动"
          :diff-label="'提交 ' + detail.hash.slice(0, 7) + ' 的变化'"
        />
      </template>
    </div>
  </aside>
</template>

<style scoped>
.activity-commit-drawer {
  position: fixed;
  z-index: 45;
  top: 0;
  right: 0;
  width: min(880px, calc(100vw - 48px));
  height: 100vh;
  height: 100dvh;
  display: flex;
  flex-direction: column;
  padding: 20px 26px 0;
  overflow: hidden;
  border-left: 1px solid var(--color-border);
  background: var(--color-reading);
  backdrop-filter: blur(20px);
  box-shadow: -30px 0 80px rgb(0 0 0 / 48%);
}

.commit-drawer-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding-bottom: 14px;
  border-bottom: 1px solid var(--color-border-subtle);
}

.commit-drawer-repo {
  min-width: 0;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 4px 8px;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: var(--color-text-muted);
  cursor: pointer;
  font-size: 0.928571rem;
  overflow-wrap: anywhere;
}

.commit-drawer-repo:hover { background: var(--color-surface-hover); color: var(--color-text); }

.commit-drawer-body {
  min-height: 0;
  margin: 0 -26px;
  padding: 16px 26px 26px;
  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
  gap: 14px;
  overflow-x: hidden;
  overflow-y: auto;
  overscroll-behavior: contain;
  scrollbar-gutter: stable;
}

.commit-drawer-state {
  margin: 0;
  display: flex;
  align-items: center;
  gap: 8px;
  color: var(--color-text-muted);
  font-size: 0.928571rem;
}

@media (max-width: 1180px) {
  .activity-commit-drawer { width: min(760px, calc(100vw - 28px)); padding: 16px 18px 0; }
  .commit-drawer-body { margin: 0 -18px; padding: 14px 18px 20px; }
}
</style>
