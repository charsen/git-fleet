import type { MergeBranchRequest, MergePreview, MergePreviewRequest, StashEntry } from '../../shared/contracts.js';
import { mergePausedErrorCode } from '../../shared/contracts.js';
import { conflictError, safetyBlockedError } from '../errors.js';
import { listBranches } from './branches.js';
import { gitStatusTimeoutMs, runGit, runGitText } from './runner.js';
import { repositoryInternalState } from './scanner.js';
import { createStash, popStash } from './stash.js';

/** 只报告前若干条重叠路径，避免弹窗被长清单撑爆。 */
const maxReportedConflicts = 20;

function nulSeparated(stdout: Buffer): string[] {
  return stdout.toString('utf8').split('\0').filter(Boolean);
}

/**
 * 解析 `git status --porcelain=v1 -z`：记录以 NUL 分隔，
 * 重命名/复制条目会紧跟着一条原路径记录，必须一起吃掉。
 */
function parseStatusEntries(stdout: Buffer): Array<{ path: string; untracked: boolean }> {
  const records = stdout.toString('utf8').split('\0');
  const entries: Array<{ path: string; untracked: boolean }> = [];
  for (let index = 0; index < records.length; index += 1) {
    const record = records[index];
    if (!record || record.length < 4) continue;
    const indexStatus = record[0] ?? ' ';
    const worktreeStatus = record[1] ?? ' ';
    if (indexStatus === 'R' || indexStatus === 'C' || worktreeStatus === 'R' || worktreeStatus === 'C') index += 1;
    entries.push({ path: record.slice(3), untracked: indexStatus === '?' && worktreeStatus === '?' });
  }
  return entries;
}

function conflictBlocker(paths: string[]): string {
  return `以下本地改动会被本次合并覆盖：${paths.join('、')}。请先提交，或选择先把它们存入 Stash`;
}

/** Preview and execution both resolve exact namespace identities, never arbitrary revisions. */
export async function previewBranchMerge(cwd: string, input: MergePreviewRequest): Promise<MergePreview> {
  const snapshot = await listBranches(cwd);
  if (snapshot.currentBranch !== input.expectedBranch || snapshot.head !== input.expectedHead) {
    throw conflictError('当前分支或 HEAD 已变化，请刷新后重新选择合并');
  }
  const source = input.source.kind === 'local'
    ? snapshot.branches.find(branch => branch.name === input.source.name)
    : snapshot.remoteBranches.find(branch => branch.name === input.source.name);
  if (!source || source.head !== input.expectedSourceHead) throw conflictError('来源分支已变化，请刷新后重新选择合并');
  if (input.source.kind === 'local' && input.source.name === snapshot.currentBranch) throw safetyBlockedError('不能将当前分支合并到自身');
  const [status, internal, included, fastForward, count, commonAncestor] = await Promise.all([
    runGit(cwd, ['status', '--porcelain=v1', '-z', '--untracked-files=all'], gitStatusTimeoutMs),
    repositoryInternalState(cwd),
    runGit(cwd, ['merge-base', '--is-ancestor', source.head, snapshot.head]),
    runGit(cwd, ['merge-base', '--is-ancestor', snapshot.head, source.head]),
    runGitText(cwd, ['rev-list', '--count', `${snapshot.head}..${source.head}`]),
    runGit(cwd, ['merge-base', snapshot.head, source.head]),
  ]);
  if (status.exitCode !== 0) throw new Error(status.stderr || '无法读取工作区');
  if (included.exitCode > 1 || fastForward.exitCode > 1 || commonAncestor.exitCode > 1) throw new Error('无法读取分支提交关系');
  const hasCommonAncestor = commonAncestor.exitCode === 0;
  // Git 只在合并需要写入的文件同时有本地改动时才拒绝；这里用同一判据提前说明，
  // 未跟踪文件与无关改动都不再挡路。
  const touched = hasCommonAncestor
    ? new Set(nulSeparated((await runGit(cwd, ['diff', '--name-only', '-z', '--no-renames', commonAncestor.stdout.toString('utf8').trim(), source.head], 30_000)).stdout))
    : new Set<string>();
  const entries = parseStatusEntries(status.stdout);
  // 不能只比完整路径：未跟踪条目在 status 里是目录（`dir`），而源分支新增的是
  // `dir/file.txt`；精确比较会漏掉这种「目录被文件占用」的冲突，预检说「不影响」，
  // 真正 merge 时被 Git 拒绝。两个方向的前缀都要算。
  const overlaps = entries.filter((entry) => {
    if (touched.has(entry.path)) return true;
    const entryPrefix = entry.path.endsWith('/') ? entry.path : entry.path + '/';
    for (const path of touched) {
      if (path.startsWith(entryPrefix) || entry.path.startsWith(path + '/')) return true;
    }
    return false;
  });
  const blocker = internal.operation ? `请先完成或中止当前 ${internal.operation} 操作`
    : !hasCommonAncestor ? '两个分支没有共同历史，不能合并' : null;
  return {
    source: input.source, sourceHead: source.head, targetBranch: input.expectedBranch,
    targetHead: snapshot.head, incomingCommits: Number(count),
    dirty: entries.length > 0,
    conflicting: overlaps.slice(0, maxReportedConflicts).map(entry => entry.path),
    conflictingUntracked: overlaps.some(entry => entry.untracked),
    blocker,
    kind: included.exitCode === 0 ? 'up-to-date' : fastForward.exitCode === 0 ? 'fast-forward' : 'merge-commit',
  };
}

/**
 * 合并前的 Auto Stash 在「复核失败」时必须回到工作区：复核是为了安全而拒绝，
 * 不能让用户看到「本地改动会冲突」的提示、工作区却已经变干净、改动躺在 stash 里。
 * pop 失败时把 stash 名字写进错误，至少还能手动找回。
 */
async function restoreMergeStashAndRethrow(
  cwd: string,
  stashed: StashEntry | null,
  error: unknown,
): Promise<never> {
  if (!stashed) throw error;
  const message = error instanceof Error ? error.message : String(error);
  try {
    await popStash(cwd, stashed.ref, stashed.hash);
  } catch (popError) {
    const reason = popError instanceof Error ? popError.message : '请手动处理';
    throw new Error(`${message}；合并前的本地改动仍在 ${stashed.ref}，自动恢复失败：${reason}`, { cause: popError });
  }
  throw error;
}

export async function mergeBranch(cwd: string, input: MergeBranchRequest): Promise<{ skipped: boolean; stashed: StashEntry | null }> {
  const preview = await previewBranchMerge(cwd, input);
  if (preview.blocker) throw safetyBlockedError(preview.blocker);
  if (preview.kind === 'up-to-date') return { skipped: true, stashed: null };
  if (preview.conflicting.length > 0 && !input.stashFirst) throw safetyBlockedError(conflictBlocker(preview.conflicting));
  const stashed = input.stashFirst && preview.dirty
    ? await createStash(cwd, `Moo Fleet 合并前备份 ${input.expectedBranch} ← ${input.source.name}`, input.stashIncludeUntracked)
    : null;
  // Recheck after the relatively expensive history reads, immediately before writing.
  // 这一段任何一条不满足都要先把 Auto Stash 恢复回工作区再拒绝。
  try {
    const latest = await previewBranchMerge(cwd, input);
    if (latest.blocker) throw safetyBlockedError(latest.blocker);
    if (latest.conflicting.length > 0) throw safetyBlockedError(conflictBlocker(latest.conflicting));
    const [branch, head, sourceHead] = await Promise.all([
      runGitText(cwd, ['symbolic-ref', '--quiet', '--short', 'HEAD']),
      runGitText(cwd, ['rev-parse', '--verify', 'HEAD']),
      runGitText(cwd, ['rev-parse', '--verify', `refs/${input.source.kind === 'local' ? 'heads' : 'remotes'}/${input.source.name}`]),
    ]);
    if (branch !== input.expectedBranch || head !== input.expectedHead || sourceHead !== input.expectedSourceHead) throw conflictError('分支状态已变化，请刷新后重新选择合并');
  } catch (error) {
    await restoreMergeStashAndRethrow(cwd, stashed, error);
  }
  const result = await runGit(cwd, [
    '-c', 'merge.autoStash=false', '-c', 'core.editor=true',
    'merge', input.noFastForward ? '--no-ff' : '--ff', '--no-autostash', '--no-squash', '--commit', '--no-edit',
    '-m', `Merge ${input.source.kind === 'remote' ? 'remote-tracking ' : ''}branch '${input.source.name}' into ${input.expectedBranch}`,
    '--', preview.sourceHead,
  ], 300_000);
  // 合并前如果自动 stash 过，冲突时 pop 不回去；错误里必须写清改动还在哪，
  // 否则用户看到工作区变干净、Stash 面板又没刷新，会以为改动丢了。
  const stashNote = stashed ? `；合并前的本地改动保存在 ${stashed.ref}，解决冲突后可手动应用` : '';
  if (result.exitCode !== 0) {
    const internal = await repositoryInternalState(cwd);
    if (internal.operation === 'merge') throw conflictError(`合并已暂停，请在工作区处理后继续；也可以中止合并${result.stderr ? `。Git 提示：${result.stderr}` : ''}${stashNote}`, { code: mergePausedErrorCode });
    throw conflictError(`${result.stderr || result.stdout.toString('utf8').trim() || '合并失败'}${stashNote}`);
  }
  return { skipped: false, stashed };
}
