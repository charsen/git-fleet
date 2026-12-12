import type { StashDetail, StashEntry } from '../../shared/contracts.js';
import { conflictError, invalidRequestError, notFoundError, safetyBlockedError } from '../errors.js';
import { safeRepositoryPath } from './files.js';
import { gitStatusTimeoutMs, runGit, runGitText } from './runner.js';

const stashRefPattern = /^stash@\{\d+\}$/;
const stashHashPattern = /^[a-f0-9]{40,64}$/;
/** 与 Commit 补丁同一量级的上限，避免超长 Stash 把响应撑爆。 */
const maxStashPatchBytes = 200_000;

function ensureStashIdentity(ref: string, expectedHash: string): void {
  if (!stashRefPattern.test(ref) || !stashHashPattern.test(expectedHash)) {
    throw invalidRequestError('Stash 参数无效');
  }
}

/** porcelain v1 -z 的路径；重命名/复制会多一条原路径记录，必须一起吃掉。 */
function parseWorktreePaths(stdout: Buffer): string[] {
  const records = stdout.toString('utf8').split('\0');
  const paths: string[] = [];
  for (let index = 0; index < records.length; index += 1) {
    const record = records[index];
    if (!record || record.length < 4) continue;
    const indexStatus = record[0] ?? ' ';
    const worktreeStatus = record[1] ?? ' ';
    if (['R', 'C'].includes(indexStatus) || ['R', 'C'].includes(worktreeStatus)) index += 1;
    paths.push(record.slice(3));
  }
  return paths;
}

function pathsOverlap(a: string, b: string): boolean {
  return a === b || a.startsWith(b + '/') || b.startsWith(a + '/');
}

/**
 * Stash 应用前的重叠检查。
 *
 * 只阻止「与 Stash 涉及路径重叠」的本地改动；无关的未跟踪文件、别的目录改动不该
 * 把恢复入口全部挡死（Git 本身也只在重叠时拒绝）。真正重叠时列出前几个路径，
 * 让用户知道该先处理什么，而不是只说「工作区不干净」。
 */
async function ensureNoOverlappingWorktreeChanges(cwd: string, stashHash: string): Promise<void> {
  const status = await runGit(cwd, ['status', '--porcelain=v1', '-z', '--untracked-files=all'], gitStatusTimeoutMs);
  if (status.exitCode !== 0) throw new Error(status.stderr || '读取工作区状态失败');
  if (status.stdout.byteLength === 0) return;
  const changed = parseWorktreePaths(status.stdout);
  const listed = await runGit(cwd, ['stash', 'show', '--name-only', '-z', '--include-untracked', stashHash], 30_000);
  if (listed.exitCode !== 0) throw new Error(listed.stderr || '读取 Stash 文件列表失败');
  const stashPaths = listed.stdout.toString('utf8').split('\0').filter(Boolean);
  const conflicting = changed.filter((path) => stashPaths.some((stashPath) => pathsOverlap(path, stashPath)));
  if (!conflicting.length) return;
  const preview = conflicting.slice(0, 3).join('、');
  throw safetyBlockedError(
    `工作区有与 Stash 重叠的改动（${preview}${conflicting.length > 3 ? ` 等 ${conflicting.length} 项` : ''}），请先提交或备份后再应用 Stash`,
  );
}

async function restoreDroppedEntries(cwd: string, entries: StashEntry[]): Promise<void> {
  for (const entry of entries) {
    const result = await runGit(cwd, ['stash', 'store', '--message', entry.message, entry.hash]);
    if (result.exitCode !== 0) {
      throw conflictError(`Stash 列表已变化，误删条目恢复失败：${result.stderr || entry.hash}`);
    }
  }
}

function stashHashCounts(entries: StashEntry[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const entry of entries) counts.set(entry.hash, (counts.get(entry.hash) ?? 0) + 1);
  return counts;
}

function entriesMissingFrom(snapshot: StashEntry[], current: StashEntry[]): StashEntry[] {
  const remainingCounts = stashHashCounts(current);
  return snapshot.filter((entry) => {
    const count = remainingCounts.get(entry.hash) ?? 0;
    if (count === 0) return true;
    remainingCounts.set(entry.hash, count - 1);
    return false;
  });
}

function entriesAddedSince(snapshot: StashEntry[], current: StashEntry[]): StashEntry[] {
  return entriesMissingFrom(current, snapshot);
}

export async function listStashes(cwd: string): Promise<StashEntry[]> {
  const result = await runGit(cwd, ['stash', 'list', '-z', '--format=%gd%x00%H%x00%gs%x00%cI']);
  if (result.exitCode !== 0) throw new Error(result.stderr || '读取 Stash 列表失败');
  const fields = result.stdout.toString('utf8').split('\0');
  if (fields.at(-1) === '') fields.pop();
  if (fields.length % 4 !== 0) throw new Error('读取 Stash 列表失败');

  const entries: StashEntry[] = [];
  for (let index = 0; index < fields.length; index += 4) {
    const ref = fields[index] ?? '';
    const hash = fields[index + 1] ?? '';
    const message = fields[index + 2] ?? '';
    const createdAt = fields[index + 3] ?? '';
    if (!stashRefPattern.test(ref) || !stashHashPattern.test(hash)) throw new Error('读取 Stash 列表失败');
    entries.push({ ref, hash, message, createdAt, stat: '' });
  }

  return Promise.all(
    entries.map(async (entry) => {
      // `stash show` omits files saved with `--include-untracked` unless the
      // flag is repeated during inspection. Keep the UI summary honest for
      // backups that contain both tracked and untracked files; it is a no-op
      // for ordinary stashes.
      const stat = await runGitText(cwd, ['stash', 'show', '--stat', '--no-color', '--include-untracked', entry.ref]).catch(() => '');
      return {
        ...entry,
        stat,
        // `git stash list --format=%gs` 的两种形态：`WIP on <branch>: ...` / `On <branch>: ...`。
        // 解析出来源分支后，多条备份才分得清是哪条线上的工作。
        branch: /^(?:WIP on|On) ([^:]+):/.exec(entry.message)?.[1] ?? null,
        // 末行形如 `3 files changed, 10 insertions(+), 2 deletions(-)`；单文件是 `1 file changed`。
        fileCount: Number(/\b(\d+) files? changed/.exec(stat)?.[1] ?? NaN) || null,
      };
    }),
  );
}

function trimLeadingLineBreaks(value: string): string {
  return value.replace(/^\n+/, '');
}

/**
 * 单条 Stash 的补丁预览。先确认它仍在列表里，避免对已经被 drop 的悬空对象
 * 出补丁；`--include-untracked` 与列表里的 stat 保持同一口径，否则带未跟踪
 * 文件的 Stash 会显示成空补丁。
 */
export async function stashDetail(cwd: string, hash: string): Promise<StashDetail> {
  if (!stashHashPattern.test(hash)) throw invalidRequestError('Stash 哈希无效');

  const entry = (await listStashes(cwd)).find((item) => item.hash === hash);
  if (!entry) throw notFoundError('找不到该 Stash，可能已被删除，请刷新后重试');

  const result = await runGit(
    cwd,
    ['stash', 'show', '--patch', '--no-color', '--no-ext-diff', '--include-untracked', hash],
    15_000,
    undefined,
    maxStashPatchBytes,
  );
  if (result.exitCode !== 0) throw new Error(result.stderr || '读取 Stash 补丁失败');

  return { hash, patch: trimLeadingLineBreaks(result.stdout.toString('utf8')), truncated: result.stdoutTruncated };
}

/**
 * `paths` 省略（或为空数组）时备份整个工作区；传入时只备份这些路径（`git stash push -- <paths>`）。
 *
 * 已实测的行为边界（别凭直觉改）：
 * - 选中文件里已暂存与未暂存的改动会一起收走，未选中的文件原样保留。
 * - `--include-untracked` 与 pathspec 组合时只收选中路径下的未跟踪文件，不会误收其它未跟踪文件。
 * - 选中无改动的路径不会报错，Git 静默跳过；所以预检必须带同样的 pathspec，
 *   否则「整仓有改动、选中文件没改动」会创建一条空 Stash。
 * - 仓库任意位置有未解决冲突时，即使 conflicts 文件没被选中，`stash push` 也会整体失败
 *   （`needs merge` / `could not write index`）；调用方要先挡掉这种状态。
 * - 恢复侧 `apply` 不带 `--index`，原本已暂存的文件恢复后是未暂存状态（UI 已提示）。
 */
export async function createStash(
  cwd: string,
  message: string,
  includeUntracked: boolean,
  paths?: string[],
): Promise<StashEntry> {
  // 空数组按「没有指定范围」处理：`git stash push --` 与不带 pathspec 等价，但后面的
  // 文案会误称「选中文件」，调用方也会以为传了范围。去重则避免重复 pathspec。
  const scopedPaths = paths?.length ? [...new Set(paths)] : undefined;
  // 空结果的文案只有「范围」这一个变量，两处抛错共用一份，避免只改一处。
  const nothingToStash = scopedPaths ? '选中的文件没有可 Stash 的改动' : '工作区没有可 Stash 的改动';
  // 安全校验放在任何 Git 调用之前，别为非法路径白跑一次 stash 列表。
  if (scopedPaths) for (const relativePath of scopedPaths) safeRepositoryPath(cwd, relativePath);
  const before = await listStashes(cwd);
  const statusArgs = [
    'status',
    '--porcelain=v1',
    '-z',
    includeUntracked ? '--untracked-files=all' : '--untracked-files=no',
  ];
  // 预检与 push 用同一份 pathspec：只问「这些文件有没有可备份的改动」。
  // 每个路径加 `:(literal)`，否则文件名里的 `*` / `?` / 开头冒号会被 Git 当
  // pathspec 魔法：一个叫 `:(glob)*` 的文件会把整个工作区都 stash 走。
  // 不能用全局 --literal-pathspecs：runner 里记过它会破坏 stash --include-untracked。
  const scopedPathspecs = scopedPaths?.map((relativePath) => `:(literal)${relativePath}`);
  if (scopedPathspecs) statusArgs.push('--', ...scopedPathspecs);
  const status = await runGit(cwd, statusArgs, gitStatusTimeoutMs);
  if (status.exitCode !== 0) throw new Error(status.stderr || '读取工作区状态失败');
  if (status.stdout.byteLength === 0) throw conflictError(nothingToStash);

  const label = message.trim() || `Moo Fleet backup ${new Date().toISOString()}`;
  const args = ['stash', 'push', '--message', label];
  if (includeUntracked) args.push('--include-untracked');
  if (scopedPathspecs) args.push('--', ...scopedPathspecs);
  const result = await runGit(cwd, args, 120_000);
  if (result.exitCode !== 0) throw new Error(result.stderr || '创建 Stash 失败');

  const after = await listStashes(cwd);
  const added = entriesAddedSince(before, after);
  if (added.length === 1) return added[0] as StashEntry;

  const labelSubject = label.split(/\r?\n/, 1)[0] ?? label;
  const matching = added.filter((entry) => entry.message.endsWith(`: ${labelSubject}`));
  if (matching.length === 1) return matching[0] as StashEntry;
  if (added.length > 0) throw conflictError('Stash 已创建，但列表同时发生变化，请刷新后确认');
  throw conflictError(nothingToStash);
}

export async function applyStash(cwd: string, ref: string, expectedHash: string): Promise<StashEntry> {
  ensureStashIdentity(ref, expectedHash);

  const currentHash = await runGitText(cwd, ['rev-parse', '--verify', ref]).catch(() => '');
  if (currentHash !== expectedHash) throw conflictError('Stash 列表已变化，请刷新后重试');
  const entry = (await listStashes(cwd)).find((item) => item.ref === ref && item.hash === expectedHash);
  if (!entry) throw conflictError('Stash 列表已变化，请刷新后重试');
  await ensureNoOverlappingWorktreeChanges(cwd, expectedHash);

  // A stash ref is positional and can be renumbered by another Git process.
  // The commit hash is the stable identity selected by the user.
  const result = await runGit(cwd, ['stash', 'apply', expectedHash], 120_000);
  if (result.exitCode !== 0) {
    throw conflictError(`Stash 应用产生冲突或失败，工作区可能已部分修改：${result.stderr || '请检查 Git 状态'}`);
  }
  return entry;
}

export async function dropStash(cwd: string, ref: string, expectedHash: string): Promise<StashEntry> {
  ensureStashIdentity(ref, expectedHash);
  const currentHash = await runGitText(cwd, ['rev-parse', '--verify', ref]).catch(() => '');
  if (currentHash !== expectedHash) throw conflictError('Stash 列表已变化，请刷新后重试');
  const snapshot = await listStashes(cwd);
  const entry = snapshot.find((item) => item.ref === ref && item.hash === expectedHash);
  if (!entry) throw conflictError('Stash 列表已变化，请刷新后重试');

  const finalHash = await runGitText(cwd, ['rev-parse', '--verify', ref]).catch(() => '');
  if (finalHash !== expectedHash) throw conflictError('Stash 列表已变化，请刷新后重试');

  const result = await runGit(cwd, ['stash', 'drop', ref]);
  if (result.exitCode !== 0) throw new Error(result.stderr || '删除 Stash 失败');

  // The ref check and `stash drop` are separate Git processes. If another
  // process inserts a Stash between them, Git can legally delete the old
  // entry at the same position. Detect that outcome and restore its commit.
  const remaining = await listStashes(cwd);
  const expectedCountBefore = snapshot.filter((item) => item.hash === expectedHash).length;
  const expectedCountAfter = remaining.filter((item) => item.hash === expectedHash).length;
  if (expectedCountAfter >= expectedCountBefore) {
    const accidentallyDropped = entriesMissingFrom(snapshot, remaining).filter((item) => item.hash !== expectedHash);
    await restoreDroppedEntries(cwd, accidentallyDropped);
    throw conflictError('Stash 列表已变化，已恢复误删条目，请刷新后重试');
  }
  if (expectedCountAfter !== expectedCountBefore - 1) {
    throw conflictError('Stash 列表已变化，请刷新后重试');
  }

  return entry;
}

/**
 * 应用并删除同一条 Stash（等价于 `git stash pop`）。
 *
 * 这里复用 applyStash / dropStash，而不是直接调 `git stash pop`：那两步各自的
 * 身份复核、双次 clean 检查与误删恢复语义都已经过验证，组合起来同样安全。
 * 应用成功但删除失败时不会丢数据——改动已经进工作区，条目仍在列表里，
 * 错误信息会明确说明这一点，用户刷新后可以自己决定再删一次。
 */
export async function popStash(cwd: string, ref: string, expectedHash: string): Promise<StashEntry> {
  const entry = await applyStash(cwd, ref, expectedHash);
  try {
    await dropStash(cwd, ref, expectedHash);
  } catch (error) {
    const detail = error instanceof Error ? error.message : '未知错误';
    throw conflictError(`Stash 已应用到工作区，但删除条目失败，它仍留在列表中：${detail}`);
  }
  return entry;
}
