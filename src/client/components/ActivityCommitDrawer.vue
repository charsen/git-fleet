<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { ArrowLeft, Check, Copy, FileDiff, LoaderCircle } from 'lucide-vue-next';
import type { CommitDetail } from '../../shared/contracts';
import { api } from '../api';
import { shortHash } from '../activity';
import { presentGitDiff } from '../diff-presentation';
import DiffView from './DiffView.vue';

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

/**
 * 每个文件一份补丁。整份补丁被截断时后端给 `patch: null`——那种文件只列名字并标注，
 * 不拿半份 diff 冒充完整预览。
 */
const files = computed(() =>
  (detail.value?.files ?? []).map((file) => ({
    ...file,
    presentation: file.patch ? presentGitDiff(file.patch, file.path) : null,
  })),
);

const title = computed(() => detail.value?.subject || props.target.subject || '（无提交说明）');

function absoluteTime(iso: string): string {
  const date = new Date(iso);
  return Number.isFinite(date.getTime()) ? date.toLocaleString() : '时间未知';
}

async function copyHash(): Promise<void> {
  try {
    await navigator.clipboard.writeText(props.target.hash);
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
    role="dialog"
    aria-modal="true"
    aria-labelledby="activity-commit-title"
    data-focus-layer
    tabindex="-1"
  >
    <header class="commit-drawer-header">
      <button class="compact-button" type="button" aria-label="关闭提交详情（Esc）" @click="emit('close')">
        <ArrowLeft :size="15" />返回动态
      </button>
      <div class="commit-drawer-heading">
        <h2 id="activity-commit-title" class="commit-drawer-title">{{ title }}</h2>
        <p class="commit-drawer-meta">
          <button class="commit-repo-link" type="button" :aria-label="'打开仓库 ' + target.repositoryName" @click="emit('open-repository', target.repositoryId)">{{ target.repositoryName }}</button>
          <span aria-hidden="true">·</span>
          <code class="commit-hash">{{ shortHash(target.hash) }}</code>
          <button class="commit-copy" :class="{ done: copied }" type="button" :aria-label="copied ? '已复制提交哈希' : '复制完整提交哈希'" @click="copyHash">
            <Check v-if="copied" :size="13" /><Copy v-else :size="13" />
          </button>
          <span aria-hidden="true">·</span>
          <span>{{ detail?.author ?? target.authorName }}</span>
          <span aria-hidden="true">·</span>
          <time :datetime="detail?.committedAt ?? target.at">{{ absoluteTime(detail?.committedAt ?? target.at) }}</time>
        </p>
      </div>
    </header>

    <div class="commit-drawer-body">
      <p v-if="loading" class="commit-drawer-state"><LoaderCircle :size="15" class="spinning" />正在读取提交…</p>
      <p v-else-if="error" class="commit-drawer-state" role="alert">{{ error }}</p>
      <template v-else-if="detail">
        <pre v-if="detail.stat.trim()" class="commit-drawer-stat">{{ detail.stat.trim() }}</pre>
        <p v-if="detail.truncated" class="commit-drawer-note">这次提交的补丁太大，只显示前一段；完整内容请在仓库里查看。</p>
        <section v-for="file in files" :key="file.path" class="commit-file" :aria-label="file.path">
          <header class="commit-file-head">
            <span class="commit-file-status" :data-status="file.status" aria-hidden="true">{{ file.status }}</span>
            <code class="commit-file-path">{{ file.originalPath ? file.originalPath + ' → ' + file.path : file.path }}</code>
          </header>
          <DiffView v-if="file.presentation" :presentation="file.presentation" :label="'提交差异 ' + file.path" />
          <p v-else class="commit-file-note"><FileDiff :size="14" aria-hidden="true" />整份补丁被截断，这个文件没有完整预览</p>
        </section>
        <p v-if="files.length === 0 && !detail.patch.trim()" class="commit-drawer-state">这次提交没有文件改动（例如空提交）。</p>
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
  width: min(760px, calc(100vw - 48px));
  height: 100vh;
  height: 100dvh;
  display: flex;
  flex-direction: column;
  padding: 22px 26px 0;
  overflow: hidden;
  border-left: 1px solid var(--color-border);
  background: var(--color-reading);
  backdrop-filter: blur(20px);
  box-shadow: -30px 0 80px rgb(0 0 0 / 48%);
}

.commit-drawer-header {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 10px;
  padding-bottom: 14px;
  border-bottom: 1px solid var(--color-border-subtle);
}

/* 「返回动态」只是返回入口，不该拉成整行宽的横条 */
.commit-drawer-header > .compact-button { align-self: flex-start; }

.commit-drawer-heading {
  min-width: 0;
}

.commit-drawer-title {
  margin: 0;
  color: var(--color-text-strong);
  font-size: 1.071429rem;
  line-height: 1.45;
  overflow-wrap: anywhere;
}

.commit-drawer-meta {
  margin: 6px 0 0;
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
  color: var(--color-text-muted);
  font-size: 0.928571rem;
}

.commit-repo-link {
  min-width: 0;
  padding: 0;
  border: 0;
  background: transparent;
  color: var(--color-info-hover);
  cursor: pointer;
  font: inherit;
  overflow-wrap: anywhere;
}

.commit-repo-link:hover { text-decoration: underline; }

.commit-hash {
  font: 0.928571rem var(--code-font-family, 'JetBrains Mono', monospace);
  color: var(--color-text);
}

.commit-copy {
  width: 22px;
  height: 22px;
  display: inline-grid;
  place-items: center;
  padding: 0;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: var(--color-text-muted);
  cursor: pointer;
}

.commit-copy:hover { background: var(--color-surface-hover); color: var(--color-text); }
.commit-copy.done { color: var(--color-success, var(--color-brand)); }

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

.commit-drawer-stat {
  margin: 0;
  padding: 10px 12px;
  border: 1px solid var(--color-border-subtle);
  border-radius: var(--radius-md);
  background: var(--color-surface);
  color: var(--color-text);
  font: 0.928571rem var(--code-font-family, 'JetBrains Mono', monospace);
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}

.commit-drawer-note {
  margin: 0;
  color: var(--color-yellow);
  font-size: 0.928571rem;
}

.commit-file {
  border: 1px solid var(--color-border-subtle);
  border-radius: var(--radius-md);
  background: var(--color-reading);
  overflow: hidden;
  /* 外层是 flex 列：默认 flex-shrink:1 会把每个文件块压扁，补丁只剩四行头，
     滚动交给 .commit-drawer-body。 */
  flex: none;
}

/*
 * 补丁行不换行，宽了就横向滚：折行会把「一行代码」拆成几段，够难读的。
 * min-height 归零——DiffView 在抽屉里默认 300px 高，一次只改一行的提交会空出大半屏；
 * 大补丁仍然在自己的盒子内纵向滚动。
 */
.commit-file :deep(.diff-view) {
  min-height: 0;
  max-height: 60vh;
  overflow: auto;
  overscroll-behavior: contain;
}

.commit-file-head {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 8px 12px;
  border-bottom: 1px solid var(--color-border-subtle);
  background: var(--color-surface);
}

.commit-file-status {
  min-width: 18px;
  color: var(--color-text-muted);
  font: 600 0.857143rem var(--code-font-family, 'JetBrains Mono', monospace);
}

.commit-file-status[data-status='A'] { color: var(--color-success, var(--color-brand)); }
.commit-file-status[data-status='D'] { color: var(--color-danger, var(--color-yellow)); }

.commit-file-path {
  min-width: 0;
  color: var(--color-text);
  font: 0.928571rem var(--code-font-family, 'JetBrains Mono', monospace);
  overflow-wrap: anywhere;
}

.commit-file-note {
  margin: 0;
  padding: 10px 12px;
  display: flex;
  align-items: center;
  gap: 7px;
  color: var(--color-text-muted);
  font-size: 0.928571rem;
}

@media (max-width: 1180px) {
  .activity-commit-drawer { width: min(680px, calc(100vw - 28px)); padding: 18px 18px 0; }
  .commit-drawer-body { margin: 0 -18px; padding: 14px 18px 20px; }
}
</style>
