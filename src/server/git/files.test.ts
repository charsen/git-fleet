import { execFile } from 'node:child_process';
import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { RepositoryConfig } from '../../shared/contracts.js';
import { suggestCommit } from '../ai/provider.js';
import {
  commitPreview,
  commitStaged,
  discardAllLocalChanges,
  discardFileChange,
  discardTrackedChanges,
  discardUncommittedFiles,
  fileDiff,
  hasSensitivePath,
  listRepositoryFiles,
  redactPatch,
  resolveCurrentFileAction,
  resolveFileIds,
  stageFiles,
  unstageFiles,
} from './files.js';

const execFileAsync = promisify(execFile);
const temporaryDirectories: string[] = [];

async function git(cwd: string, args: string[]): Promise<string> {
  const output = await execFileAsync('git', ['-C', cwd, ...args]);
  return output.stdout.trim();
}

async function waitForFileValue(file: string, expected: string): Promise<void> {
  const deadline = Date.now() + 5_000;
  while (Date.now() < deadline) {
    if ((await readFile(file, 'utf8').catch(() => '')) === expected) return;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error(`Timed out waiting for ${file} to contain ${expected}`);
}

function rejectionOf<T>(promise: Promise<T>): Promise<Error> {
  return promise.then(
    () => {
      throw new Error('Expected promise to reject');
    },
    (error: unknown) => (error instanceof Error ? error : new Error(String(error))),
  );
}

afterEach(async () => {
  vi.unstubAllEnvs();
  await Promise.all(temporaryDirectories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })));
});

/** 记录每次「移到废纸篓」的路径和内容，再删掉；用来断言备份真的存在且内容正确。 */
function trashRecorder(): { entries: Array<{ path: string; content: Buffer | null }>; moveToTrash: (absolutePaths: string[]) => Promise<void> } {
  const entries: Array<{ path: string; content: Buffer | null }> = [];
  return {
    entries,
    async moveToTrash(absolutePaths) {
      for (const absolutePath of absolutePaths) {
        const content = await readFile(absolutePath).catch(() => null);
        entries.push({ path: absolutePath, content });
        await rm(absolutePath, { recursive: true, force: true });
      }
    },
  };
}

describe('file staging and commit flow', () => {
  it('commits exactly the staged fingerprint with a generated message', async () => {
    vi.stubEnv('GIT_FLEET_AI_ENABLED', 'false');
    const repositoryPath = await mkdtemp(path.join(os.tmpdir(), 'git-fleet-commit-'));
    temporaryDirectories.push(repositoryPath);
    await git(repositoryPath, ['init', '--initial-branch=master']);
    await git(repositoryPath, ['config', 'user.name', 'Git Fleet Test']);
    await git(repositoryPath, ['config', 'user.email', 'git-fleet@example.test']);
    await writeFile(path.join(repositoryPath, 'README.md'), 'initial\n');
    await git(repositoryPath, ['add', 'README.md']);
    await git(repositoryPath, ['-c', 'commit.gpgSign=false', 'commit', '-m', 'initial']);

    await writeFile(path.join(repositoryPath, 'README.md'), 'updated\n');
    await writeFile(path.join(repositoryPath, 'notes.md'), 'new notes\n');
    const files = await listRepositoryFiles('test-repository', repositoryPath);
    const paths = resolveFileIds(
      'test-repository',
      files.map((file) => file.id),
    );
    await stageFiles(repositoryPath, paths);
    const preview = await commitPreview(repositoryPath);
    expect(preview.files).toEqual(['README.md', 'notes.md']);

    const repository: RepositoryConfig = {
      id: 'test-repository',
      name: 'test-repository',
      root: 'test',
      path: '.',
      group: 'tests',
      enabled: true,
      pinned: false,
      order: 10,
      tags: [],
      aiCommitPolicy: 'redacted-patch',
      capabilities: { fetch: true, pull: true, stage: true, commit: true, stash: true, push: true },
    };
    const suggestion = await suggestCommit(repositoryPath, repository, preview, 'zh-CN');
    expect(suggestion.source).toBe('local');
    const execution = await commitStaged(repositoryPath, suggestion.message, preview.fingerprint);
    expect(execution.hash).toMatch(/^[a-f0-9]{40}$/);
    expect(execution.treeMatches).toBe(true);
    expect(await git(repositoryPath, ['status', '--porcelain'])).toBe('');
  });

  it('rejects a branch or HEAD change even when staged content is unchanged', async () => {
    const repositoryPath = await mkdtemp(path.join(os.tmpdir(), 'git-fleet-commit-context-'));
    temporaryDirectories.push(repositoryPath);
    await git(repositoryPath, ['init', '--initial-branch=main']);
    await git(repositoryPath, ['config', 'user.name', 'Fleet Test']);
    await git(repositoryPath, ['config', 'user.email', 'fleet@example.test']);
    await writeFile(path.join(repositoryPath, 'base.txt'), 'base\n');
    await git(repositoryPath, ['add', '.']);
    await git(repositoryPath, ['-c', 'commit.gpgSign=false', 'commit', '-m', 'initial']);
    await git(repositoryPath, ['branch', 'dev']);
    await writeFile(path.join(repositoryPath, 'next.txt'), 'selected\n');
    await git(repositoryPath, ['add', '.']);
    const preview = await commitPreview(repositoryPath);
    const originalHead = await git(repositoryPath, ['rev-parse', 'HEAD']);
    await git(repositoryPath, ['switch', 'dev']);
    await expect(commitStaged(repositoryPath, 'should not commit', preview.fingerprint)).rejects.toThrow('分支/HEAD 已切换');
    expect(await git(repositoryPath, ['rev-parse', 'HEAD'])).toBe(originalHead);
    await git(repositoryPath, ['switch', 'main']);
    await git(repositoryPath, ['-c', 'commit.gpgSign=false', 'commit', '--amend', '--only', '-m', 'changed parent']);
    await expect(commitStaged(repositoryPath, 'should not commit', preview.fingerprint)).rejects.toThrow('分支/HEAD 已切换');
    expect(await git(repositoryPath, ['diff', '--cached', '--name-only'])).toBe('next.txt');
  });

  it('allows an initial commit on an unborn branch', async () => {
    const repositoryPath = await mkdtemp(path.join(os.tmpdir(), 'git-fleet-initial-commit-'));
    temporaryDirectories.push(repositoryPath);
    await git(repositoryPath, ['init', '--initial-branch=main']);
    await git(repositoryPath, ['config', 'user.name', 'Fleet Test']);
    await git(repositoryPath, ['config', 'user.email', 'fleet@example.test']);
    await writeFile(path.join(repositoryPath, 'first.txt'), 'initial\n');
    await git(repositoryPath, ['add', '.']);
    const preview = await commitPreview(repositoryPath);
    const result = await commitStaged(repositoryPath, 'initial', preview.fingerprint);
    expect(result.treeMatches).toBe(true);
    expect(await git(repositoryPath, ['status', '--porcelain'])).toBe('');
  });

  it('detects when a pre-commit hook changes the committed tree', async () => {
    const repositoryPath = await mkdtemp(path.join(os.tmpdir(), 'git-fleet-hook-'));
    temporaryDirectories.push(repositoryPath);
    await git(repositoryPath, ['init', '--initial-branch=master']);
    await git(repositoryPath, ['config', 'user.name', 'Git Fleet Test']);
    await git(repositoryPath, ['config', 'user.email', 'git-fleet@example.test']);
    await writeFile(path.join(repositoryPath, 'README.md'), 'initial\n');
    await git(repositoryPath, ['add', 'README.md']);
    await git(repositoryPath, ['-c', 'commit.gpgSign=false', 'commit', '-m', 'initial']);

    await writeFile(path.join(repositoryPath, 'notes.md'), 'previewed\n');
    await git(repositoryPath, ['add', 'notes.md']);
    const preview = await commitPreview(repositoryPath);
    const hookPath = path.join(repositoryPath, '.git', 'hooks', 'pre-commit');
    await writeFile(hookPath, '#!/bin/sh\nprintf "hooked\\n" >> README.md\ngit add README.md\n');
    await chmod(hookPath, 0o755);

    const execution = await commitStaged(repositoryPath, 'test: hook mutation', preview.fingerprint);

    expect(execution.treeMatches).toBe(false);
    expect(await git(repositoryPath, ['show', '--format=', '--name-only', 'HEAD'])).toContain('README.md');
  });

  it('rejects an index change between fingerprint validation and the expected tree snapshot', async () => {
    const repositoryPath = await mkdtemp(path.join(os.tmpdir(), 'git-fleet-commit-index-race-'));
    temporaryDirectories.push(repositoryPath);
    await git(repositoryPath, ['init', '--initial-branch=master']);
    await git(repositoryPath, ['config', 'user.name', 'Git Fleet Test']);
    await git(repositoryPath, ['config', 'user.email', 'git-fleet@example.test']);
    await writeFile(path.join(repositoryPath, 'README.md'), 'initial\n');
    await git(repositoryPath, ['add', 'README.md']);
    await git(repositoryPath, ['-c', 'commit.gpgSign=false', 'commit', '-m', 'initial']);
    await writeFile(path.join(repositoryPath, 'previewed.txt'), 'previewed\n');
    await git(repositoryPath, ['add', 'previewed.txt']);
    const preview = await commitPreview(repositoryPath);
    await writeFile(path.join(repositoryPath, 'unexpected.txt'), 'staged during validation\n');

    const fakeBin = path.join(repositoryPath, '.git-fleet-test-bin');
    const counterPath = path.join(repositoryPath, '.git', 'write-tree-count');
    // 用「放手文件」而不是固定 sleep 来开这扇窗：机器一忙（四个 worker 同时在起 git
    // 进程），0.25 秒可能在测试自己的 `git add` 落地之前就过完了，于是提交顺利成功、
    // 这条用例静默失败成「promise 没有 reject」。等到测试改完暂存区再放手，就不再
    // 依赖机器当时有多忙。上限 8 秒，避免脚本写坏时把用例挂死到超时。
    const releasePath = path.join(repositoryPath, '.git', 'write-tree-release');
    await mkdir(fakeBin);
    const gitWrapper = path.join(fakeBin, 'git');
    await writeFile(
      gitWrapper,
      `#!/bin/sh\ncase " $* " in\n  *" write-tree "*)\n    count=0\n    if [ -f "${counterPath}" ]; then count=$(cat "${counterPath}"); fi\n    count=$((count + 1))\n    printf '%s' "$count" > "${counterPath}"\n    if [ "$count" -eq 2 ]; then i=0; while [ ! -f "${releasePath}" ] && [ "$i" -lt 400 ]; do sleep 0.02; i=$((i + 1)); done; fi\n    ;;\nesac\nexec /usr/bin/git "$@"\n`,
    );
    await chmod(gitWrapper, 0o755);

    const originalPath = process.env.PATH;
    process.env.PATH = `${fakeBin}:${originalPath ?? ''}`;
    try {
      const committing = commitStaged(repositoryPath, 'test: guarded commit', preview.fingerprint);
      const committingError = rejectionOf(committing);
      await waitForFileValue(counterPath, '2');
      await execFileAsync('/usr/bin/git', ['-C', repositoryPath, 'add', 'unexpected.txt']);
      await writeFile(releasePath, '1');

      expect((await committingError).message).toContain('暂存区已变化');
      expect(await git(repositoryPath, ['show', '-1', '--no-patch', '--format=%s'])).toBe('initial');
      expect(await git(repositoryPath, ['diff', '--cached', '--name-only'])).toContain('unexpected.txt');
    } finally {
      process.env.PATH = originalPath;
    }
  });

  it('rejects an index change while assembling the commit preview', async () => {
    const repositoryPath = await mkdtemp(path.join(os.tmpdir(), 'git-fleet-preview-index-race-'));
    temporaryDirectories.push(repositoryPath);
    await git(repositoryPath, ['init', '--initial-branch=master']);
    await git(repositoryPath, ['config', 'user.name', 'Git Fleet Test']);
    await git(repositoryPath, ['config', 'user.email', 'git-fleet@example.test']);
    await writeFile(path.join(repositoryPath, 'README.md'), 'initial\n');
    await git(repositoryPath, ['add', 'README.md']);
    await git(repositoryPath, ['-c', 'commit.gpgSign=false', 'commit', '-m', 'initial']);
    await writeFile(path.join(repositoryPath, 'previewed.txt'), 'previewed\n');
    await git(repositoryPath, ['add', 'previewed.txt']);
    await writeFile(path.join(repositoryPath, 'unexpected.txt'), 'staged during preview\n');

    const fakeBin = path.join(repositoryPath, '.git-fleet-preview-bin');
    const fingerprintReady = path.join(repositoryPath, '.git', 'preview-fingerprint-ready');
    const diffDelayed = path.join(repositoryPath, '.git', 'preview-diff-delayed');
    /** 与上一条同源：固定 sleep 在满负载下可能是「太短的窗口」，改成等测试放手。 */
    const previewRelease = path.join(repositoryPath, '.git', 'preview-diff-release');
    await mkdir(fakeBin);
    const gitWrapper = path.join(fakeBin, 'git');
    await writeFile(
      gitWrapper,
      `#!/bin/sh\ncase " $* " in\n  *" write-tree "*)\n    output=$(/usr/bin/git "$@") || exit $?\n    printf '1' > "${fingerprintReady}"\n    printf '%s\\n' "$output"\n    exit 0\n    ;;\n  *" diff --cached --stat "*)\n    while [ ! -f "${fingerprintReady}" ]; do sleep 0.01; done\n    printf '1' > "${diffDelayed}"\n    i=0; while [ ! -f "${previewRelease}" ] && [ "$i" -lt 400 ]; do sleep 0.02; i=$((i + 1)); done\n    ;;\nesac\nexec /usr/bin/git "$@"\n`,
    );
    await chmod(gitWrapper, 0o755);

    const originalPath = process.env.PATH;
    process.env.PATH = `${fakeBin}:${originalPath ?? ''}`;
    try {
      const previewing = commitPreview(repositoryPath);
      const previewingError = rejectionOf(previewing);
      await waitForFileValue(diffDelayed, '1');
      await execFileAsync('/usr/bin/git', ['-C', repositoryPath, 'add', 'unexpected.txt']);
      await writeFile(previewRelease, '1');

      expect((await previewingError).message).toContain('暂存区已变化');
      expect(await git(repositoryPath, ['diff', '--cached', '--name-only'])).toContain('unexpected.txt');
    } finally {
      process.env.PATH = originalPath;
    }
  });

  it('bounds large diff previews while fingerprinting the complete staged tree', async () => {
    const repositoryPath = await mkdtemp(path.join(os.tmpdir(), 'git-fleet-large-diff-'));
    temporaryDirectories.push(repositoryPath);
    await git(repositoryPath, ['init', '--initial-branch=master']);
    await git(repositoryPath, ['config', 'user.name', 'Git Fleet Test']);
    await git(repositoryPath, ['config', 'user.email', 'git-fleet@example.test']);
    await writeFile(path.join(repositoryPath, 'large.txt'), 'initial\n');
    await git(repositoryPath, ['add', 'large.txt']);
    await git(repositoryPath, ['-c', 'commit.gpgSign=false', 'commit', '-m', 'initial']);

    await writeFile(path.join(repositoryPath, 'large.txt'), `${'large diff line\n'.repeat(20_000)}`);
    await git(repositoryPath, ['add', 'large.txt']);

    const preview = await commitPreview(repositoryPath);
    const diff = await fileDiff(repositoryPath, 'large.txt', 'staged');

    expect(preview.truncated).toBe(true);
    expect(Buffer.byteLength(preview.patch)).toBeLessThanOrEqual(120_000);
    expect(preview.fingerprint).toMatch(/^[a-f0-9]{64}$/);
    // 截断靠字段表达，不能把提示语拼进补丁正文——那句话会被渲染成一行灰字。
    expect(diff.truncated).toBe(true);
    expect(diff.patch).not.toContain('已截断');
    expect(Buffer.byteLength(diff.patch)).toBeLessThanOrEqual(120_000);
  });

  it('preserves trailing whitespace on the final changed line of a diff', async () => {
    const repositoryPath = await mkdtemp(path.join(os.tmpdir(), 'git-fleet-diff-whitespace-'));
    temporaryDirectories.push(repositoryPath);
    await git(repositoryPath, ['init', '--initial-branch=master']);
    await git(repositoryPath, ['config', 'user.name', 'Git Fleet Test']);
    await git(repositoryPath, ['config', 'user.email', 'git-fleet@example.test']);
    await writeFile(path.join(repositoryPath, 'space.txt'), 'before\n');
    await git(repositoryPath, ['add', 'space.txt']);
    await git(repositoryPath, ['-c', 'commit.gpgSign=false', 'commit', '-m', 'initial']);
    await writeFile(path.join(repositoryPath, 'space.txt'), 'after  \n');

    const diff = await fileDiff(repositoryPath, 'space.txt', 'unstaged');

    expect(diff.truncated).toBe(false);
    expect(diff.patch.endsWith('+after  ')).toBe(true);
    expect(diff.patch.endsWith('\n')).toBe(false);
  });

  it('keeps staged and unstaged diff layers independently readable', async () => {
    const repositoryPath = await mkdtemp(path.join(os.tmpdir(), 'git-fleet-layered-diff-'));
    temporaryDirectories.push(repositoryPath);
    await git(repositoryPath, ['init', '--initial-branch=master']);
    await git(repositoryPath, ['config', 'user.name', 'Git Fleet Test']);
    await git(repositoryPath, ['config', 'user.email', 'git-fleet@example.test']);
    await writeFile(path.join(repositoryPath, 'layered.txt'), 'base\n');
    await git(repositoryPath, ['add', 'layered.txt']);
    await git(repositoryPath, ['-c', 'commit.gpgSign=false', 'commit', '-m', 'initial']);

    await writeFile(path.join(repositoryPath, 'layered.txt'), 'staged change\n');
    await git(repositoryPath, ['add', 'layered.txt']);
    await writeFile(path.join(repositoryPath, 'layered.txt'), 'worktree change\n');

    const staged = (await fileDiff(repositoryPath, 'layered.txt', 'staged')).patch;
    const unstaged = (await fileDiff(repositoryPath, 'layered.txt', 'unstaged')).patch;

    expect(staged).toContain('-base');
    expect(staged).toContain('+staged change');
    expect(staged).not.toContain('worktree change');
    expect(unstaged).toContain('-staged change');
    expect(unstaged).toContain('+worktree change');
    expect(unstaged).not.toContain('+staged change');
  });

  it('shows an untracked file with a special path as an all-additions diff', async () => {
    const repositoryPath = await mkdtemp(path.join(os.tmpdir(), 'git-fleet-untracked-diff-'));
    temporaryDirectories.push(repositoryPath);
    await git(repositoryPath, ['init', '--initial-branch=master']);
    const relativePath = 'draft notes\nv2.ts';
    await writeFile(path.join(repositoryPath, relativePath), 'const draft = true;\nexport { draft };\n');

    const diff = (await fileDiff(repositoryPath, relativePath, 'unstaged')).patch;

    expect(diff).toContain('new file mode');
    expect(diff).toContain('+const draft = true;');
    expect(diff).toContain('+export { draft };');
  });

  it('keeps Git binary detection for an untracked file', async () => {
    const repositoryPath = await mkdtemp(path.join(os.tmpdir(), 'git-fleet-untracked-binary-'));
    temporaryDirectories.push(repositoryPath);
    await git(repositoryPath, ['init', '--initial-branch=master']);
    await writeFile(path.join(repositoryPath, 'preview.bin'), Buffer.from([0, 1, 2, 3, 255]));

    const diff = (await fileDiff(repositoryPath, 'preview.bin', 'unstaged')).patch;

    expect(diff).toContain('Binary files');
    expect(diff).toContain('differ');
    expect(diff).not.toContain('\u0000');
  });

  it('backs up a tracked worktree change through Trash before restoring it', async () => {
    const repositoryPath = await mkdtemp(path.join(os.tmpdir(), 'git-fleet-discard-'));
    temporaryDirectories.push(repositoryPath);
    await git(repositoryPath, ['init', '--initial-branch=master']);
    await git(repositoryPath, ['config', 'user.name', 'Git Fleet Test']);
    await git(repositoryPath, ['config', 'user.email', 'git-fleet@example.test']);
    await writeFile(path.join(repositoryPath, 'README.md'), 'initial\n');
    await git(repositoryPath, ['add', 'README.md']);
    await git(repositoryPath, ['-c', 'commit.gpgSign=false', 'commit', '-m', 'initial']);
    await writeFile(path.join(repositoryPath, 'README.md'), 'changed\n');

    const file = (await listRepositoryFiles('discard-repository', repositoryPath)).find((item) => item.path === 'README.md');
    expect(file).toBeDefined();
    const moveToTrash = vi.fn(async (absolutePath: string) => rm(absolutePath));
    const result = await discardFileChange(repositoryPath, file!, moveToTrash);

    expect(result).toEqual({ action: 'restore', path: 'README.md' });
    expect(moveToTrash).toHaveBeenCalledWith(path.join(repositoryPath, 'README.md'));
    expect(await readFile(path.join(repositoryPath, 'README.md'), 'utf8')).toBe('initial\n');
  });

  it('rejects a stale discard token when external editing changes the file without changing its Git status', async () => {
    const repositoryPath = await mkdtemp(path.join(os.tmpdir(), 'git-fleet-stale-discard-'));
    temporaryDirectories.push(repositoryPath);
    await git(repositoryPath, ['init', '--initial-branch=master']);
    await git(repositoryPath, ['config', 'user.name', 'Git Fleet Test']);
    await git(repositoryPath, ['config', 'user.email', 'git-fleet@example.test']);
    await writeFile(path.join(repositoryPath, 'README.md'), 'initial\n');
    await git(repositoryPath, ['add', 'README.md']);
    await git(repositoryPath, ['-c', 'commit.gpgSign=false', 'commit', '-m', 'initial']);
    await writeFile(path.join(repositoryPath, 'README.md'), 'first edit\n');
    const listed = (await listRepositoryFiles('stale-discard-repository', repositoryPath)).find((item) => item.path === 'README.md');
    expect(listed).toBeDefined();

    await writeFile(path.join(repositoryPath, 'README.md'), 'second external edit with a different size\n');
    const currentFiles = await listRepositoryFiles('stale-discard-repository', repositoryPath);

    expect(() => resolveCurrentFileAction('stale-discard-repository', listed!.id, currentFiles)).toThrow(
      '文件内容或状态已变化',
    );
    expect(await readFile(path.join(repositoryPath, 'README.md'), 'utf8')).toBe('second external edit with a different size\n');
  });

  it('允许以 .. 开头但不是上级目录的文件名', async () => {
    const repositoryPath = await mkdtemp(path.join(os.tmpdir(), 'git-fleet-dotdot-name-'));
    temporaryDirectories.push(repositoryPath);
    await git(repositoryPath, ['init', '--initial-branch=master']);
    await writeFile(path.join(repositoryPath, '..foo'), 'content\n');

    await stageFiles(repositoryPath, ['..foo']);
    expect(await git(repositoryPath, ['status', '--porcelain'])).toContain('..foo');
  });

  it('未跟踪的嵌套仓库不会被当成文件移进废纸篓', async () => {
    const repositoryPath = await mkdtemp(path.join(os.tmpdir(), 'git-fleet-nested-repo-'));
    temporaryDirectories.push(repositoryPath);
    await git(repositoryPath, ['init', '--initial-branch=master']);
    const nested = path.join(repositoryPath, 'nested');
    await mkdir(nested);
    await git(nested, ['init', '--initial-branch=master']);
    await writeFile(path.join(nested, 'work.txt'), 'uncommitted inside\n');

    const entry = (await listRepositoryFiles('nested-repository', repositoryPath))
      .find((item) => item.path === 'nested/' || item.path === 'nested');
    expect(entry).toBeDefined();
    const moveToTrash = vi.fn(async (absolutePath: string) => rm(absolutePath, { recursive: true, force: true }));

    await expect(discardFileChange(repositoryPath, entry!, moveToTrash)).rejects.toThrow('嵌套仓库');
    expect(moveToTrash).not.toHaveBeenCalled();
    expect(await readFile(path.join(nested, 'work.txt'), 'utf8')).toBe('uncommitted inside\n');
  });

  it('moves an untracked file through the injected Trash handler and blocks staged files', async () => {
    const repositoryPath = await mkdtemp(path.join(os.tmpdir(), 'git-fleet-trash-'));
    temporaryDirectories.push(repositoryPath);
    await git(repositoryPath, ['init', '--initial-branch=master']);
    await writeFile(path.join(repositoryPath, 'scratch.txt'), 'temporary\n');

    const untracked = (await listRepositoryFiles('trash-repository', repositoryPath)).find((item) => item.path === 'scratch.txt');
    expect(untracked).toBeDefined();
    const moveToTrash = vi.fn(async (absolutePath: string) => rm(absolutePath));
    await expect(discardFileChange(repositoryPath, untracked!, moveToTrash)).resolves.toEqual({
      action: 'trash',
      path: 'scratch.txt',
    });
    expect(moveToTrash).toHaveBeenCalledWith(path.join(repositoryPath, 'scratch.txt'));
    await expect(readFile(path.join(repositoryPath, 'scratch.txt'), 'utf8')).rejects.toMatchObject({ code: 'ENOENT' });

    await writeFile(path.join(repositoryPath, 'staged.txt'), 'staged\n');
    await git(repositoryPath, ['add', 'staged.txt']);
    const staged = (await listRepositoryFiles('trash-repository', repositoryPath)).find((item) => item.path === 'staged.txt');
    await expect(discardFileChange(repositoryPath, staged!, moveToTrash)).rejects.toThrow('请先取消暂存');
  });
});

describe('batch delete of uncommitted files', () => {
  it('moves every untracked file through Trash in one pass', async () => {
    const repositoryPath = await mkdtemp(path.join(os.tmpdir(), 'git-fleet-batch-trash-'));
    temporaryDirectories.push(repositoryPath);
    await git(repositoryPath, ['init', '--initial-branch=master']);
    await writeFile(path.join(repositoryPath, 'a.txt'), 'a\n');
    await writeFile(path.join(repositoryPath, 'b.txt'), 'b\n');

    const files = await listRepositoryFiles('batch-trash-repository', repositoryPath);
    const moveToTrash = vi.fn(async (absolutePaths: string[]) => {
      for (const absolutePath of absolutePaths) await rm(absolutePath);
    });
    const result = await discardUncommittedFiles(repositoryPath, files, moveToTrash);

    expect(result.trashed.sort()).toEqual(['a.txt', 'b.txt']);
    expect(result.indexedOnly).toEqual([]);
    expect(result.failed).toEqual([]);
    // 整批一次进程：逐个文件起一次子进程是批量删除的主要成本。
    expect(moveToTrash).toHaveBeenCalledTimes(1);
    expect(moveToTrash).toHaveBeenCalledWith([
      path.join(repositoryPath, 'a.txt'),
      path.join(repositoryPath, 'b.txt'),
    ]);
    await expect(readFile(path.join(repositoryPath, 'a.txt'), 'utf8')).rejects.toMatchObject({ code: 'ENOENT' });
    await expect(readFile(path.join(repositoryPath, 'b.txt'), 'utf8')).rejects.toMatchObject({ code: 'ENOENT' });
  });

  it('unstages checked new files before trashing them', async () => {
    const repositoryPath = await mkdtemp(path.join(os.tmpdir(), 'git-fleet-batch-staged-'));
    temporaryDirectories.push(repositoryPath);
    await git(repositoryPath, ['init', '--initial-branch=master']);
    await writeFile(path.join(repositoryPath, 'a.txt'), 'a\n');
    await writeFile(path.join(repositoryPath, 'b.txt'), 'b\n');
    // 勾选即 git add：这里要覆盖的正是「已暂存的新文件」这一形态。
    await git(repositoryPath, ['add', 'a.txt', 'b.txt']);

    const files = await listRepositoryFiles('batch-staged-repository', repositoryPath);
    expect(files.map((file) => [file.path, file.indexStatus, file.staged, file.untracked])).toEqual([
      ['a.txt', 'A', true, false],
      ['b.txt', 'A', true, false],
    ]);

    const moveToTrash = vi.fn(async (absolutePaths: string[]) => {
      for (const absolutePath of absolutePaths) await rm(absolutePath);
    });
    const result = await discardUncommittedFiles(repositoryPath, files, moveToTrash);

    expect(result.trashed.sort()).toEqual(['a.txt', 'b.txt']);
    expect(await git(repositoryPath, ['status', '--porcelain'])).toBe('');
  });

  it('rejects a tracked modification before removing anything', async () => {
    const repositoryPath = await mkdtemp(path.join(os.tmpdir(), 'git-fleet-batch-tracked-'));
    temporaryDirectories.push(repositoryPath);
    await git(repositoryPath, ['init', '--initial-branch=master']);
    await git(repositoryPath, ['config', 'user.name', 'Git Fleet Test']);
    await git(repositoryPath, ['config', 'user.email', 'git-fleet@example.test']);
    await writeFile(path.join(repositoryPath, 'README.md'), 'initial\n');
    await git(repositoryPath, ['add', 'README.md']);
    await git(repositoryPath, ['-c', 'commit.gpgSign=false', 'commit', '-m', 'initial']);
    await writeFile(path.join(repositoryPath, 'README.md'), 'changed\n');
    await writeFile(path.join(repositoryPath, 'scratch.txt'), 'temporary\n');

    const files = await listRepositoryFiles('batch-tracked-repository', repositoryPath);
    const moveToTrash = vi.fn(async (absolutePaths: string[]) => {
      for (const absolutePath of absolutePaths) await rm(absolutePath);
    });
    await expect(discardUncommittedFiles(repositoryPath, files, moveToTrash)).rejects.toThrow('只能删除未提交的新文件');

    // 校验必须跑在任何写入之前：非法项不能让前面那些文件先被删掉。
    expect(moveToTrash).not.toHaveBeenCalled();
    expect(await readFile(path.join(repositoryPath, 'scratch.txt'), 'utf8')).toBe('temporary\n');
    expect(await readFile(path.join(repositoryPath, 'README.md'), 'utf8')).toBe('changed\n');
  });

  it('only unstages a new file whose worktree copy is already gone', async () => {
    const repositoryPath = await mkdtemp(path.join(os.tmpdir(), 'git-fleet-batch-missing-'));
    temporaryDirectories.push(repositoryPath);
    await git(repositoryPath, ['init', '--initial-branch=master']);
    await writeFile(path.join(repositoryPath, 'gone.txt'), 'gone\n');
    await git(repositoryPath, ['add', 'gone.txt']);
    await rm(path.join(repositoryPath, 'gone.txt'));

    const files = await listRepositoryFiles('batch-missing-repository', repositoryPath);
    expect(files[0]).toMatchObject({ path: 'gone.txt', indexStatus: 'A', worktreeStatus: 'D' });

    const { entries, moveToTrash } = trashRecorder();
    const result = await discardUncommittedFiles(repositoryPath, files, moveToTrash);

    // AD：工作区没有文件，但索引里那份内容必须先进废纸篓，再取消暂存。
    expect(result).toEqual({ trashed: [], indexedOnly: ['gone.txt'], backedUp: ['gone.txt'], failed: [] });
    expect(entries).toHaveLength(1);
    expect(entries[0]!.path).toContain('丢弃前备份索引');
    expect(entries[0]!.content?.toString()).toBe('gone\n');
    expect(await git(repositoryPath, ['status', '--porcelain'])).toBe('');
  });

  it('backs up the staged version of an AM new file before unstaging it', async () => {
    const repositoryPath = await mkdtemp(path.join(os.tmpdir(), 'git-fleet-batch-am-'));
    temporaryDirectories.push(repositoryPath);
    await git(repositoryPath, ['init', '--initial-branch=master']);
    await writeFile(path.join(repositoryPath, 'am.txt'), 'staged version\n');
    await git(repositoryPath, ['add', 'am.txt']);
    await writeFile(path.join(repositoryPath, 'am.txt'), 'worktree version\n');

    const files = await listRepositoryFiles('batch-am-repository', repositoryPath);
    expect(files[0]).toMatchObject({ path: 'am.txt', indexStatus: 'A', worktreeStatus: 'M' });

    const { entries, moveToTrash } = trashRecorder();
    const result = await discardUncommittedFiles(repositoryPath, files, moveToTrash);

    expect(result.trashed).toEqual(['am.txt']);
    expect(result.backedUp).toEqual(['am.txt']);
    // 两份内容都要在废纸篓里：索引的暂存版本 + 工作区版本。
    const contents = entries.map((entry) => entry.content?.toString()).sort();
    expect(contents).toEqual(['staged version\n', 'worktree version\n']);
    expect(entries.some((entry) => entry.path.includes('丢弃前备份索引'))).toBe(true);
    expect(await git(repositoryPath, ['status', '--porcelain'])).toBe('');
  });

  it('refuses conflicted files', async () => {
    const repositoryPath = await mkdtemp(path.join(os.tmpdir(), 'git-fleet-batch-conflict-'));
    temporaryDirectories.push(repositoryPath);
    await git(repositoryPath, ['init', '--initial-branch=master']);
    const moveToTrash = vi.fn(async (absolutePaths: string[]) => {
      for (const absolutePath of absolutePaths) await rm(absolutePath);
    });
    const conflicted = {
      id: 'both',
      path: 'both.txt',
      originalPath: null,
      indexStatus: 'U',
      worktreeStatus: 'U',
      staged: true,
      unstaged: true,
      untracked: false,
      conflicted: true,
    };

    await expect(discardUncommittedFiles(repositoryPath, [conflicted], moveToTrash)).rejects.toThrow(
      '冲突文件必须手工处理',
    );
    expect(moveToTrash).not.toHaveBeenCalled();
  });

  it('reports a single Trash failure without dropping the rest of the batch', async () => {
    const repositoryPath = await mkdtemp(path.join(os.tmpdir(), 'git-fleet-batch-partial-'));
    temporaryDirectories.push(repositoryPath);
    await git(repositoryPath, ['init', '--initial-branch=master']);
    await writeFile(path.join(repositoryPath, 'a.txt'), 'a\n');
    await writeFile(path.join(repositoryPath, 'b.txt'), 'b\n');

    const files = await listRepositoryFiles('batch-partial-repository', repositoryPath);
    const moveToTrash = vi.fn(async (absolutePaths: string[]) => {
      if (absolutePaths.some((absolutePath) => absolutePath.endsWith('a.txt'))) throw new Error('废纸篓不可用');
      for (const absolutePath of absolutePaths) await rm(absolutePath);
    });
    const result = await discardUncommittedFiles(repositoryPath, files, moveToTrash);

    expect(result.trashed).toEqual(['b.txt']);
    expect(result.failed).toEqual([{ path: 'a.txt', message: '废纸篓不可用' }]);
    // 整批失败后逐个重来：a 仍失败，b 成功，才说得清失败的是哪一个。
    expect(moveToTrash).toHaveBeenCalledTimes(3);
    expect(await readFile(path.join(repositoryPath, 'a.txt'), 'utf8')).toBe('a\n');
    await expect(readFile(path.join(repositoryPath, 'b.txt'), 'utf8')).rejects.toMatchObject({ code: 'ENOENT' });
  });

  it('does not re-trash files a failed batch already removed', async () => {
    const repositoryPath = await mkdtemp(path.join(os.tmpdir(), 'git-fleet-batch-half-'));
    temporaryDirectories.push(repositoryPath);
    await git(repositoryPath, ['init', '--initial-branch=master']);
    await writeFile(path.join(repositoryPath, 'a.txt'), 'a\n');
    await writeFile(path.join(repositoryPath, 'b.txt'), 'b\n');

    const files = await listRepositoryFiles('batch-half-repository', repositoryPath);
    const moveToTrash = vi.fn(async (absolutePaths: string[]) => {
      // 批量调用删掉了 a 才失败：回退时不能把已经不存在的 a 再调用一次。
      if (absolutePaths.length > 1) {
        await rm(path.join(repositoryPath, 'a.txt'), { force: true });
        throw new Error('废纸篓部分失败');
      }
      for (const absolutePath of absolutePaths) await rm(absolutePath);
    });
    const result = await discardUncommittedFiles(repositoryPath, files, moveToTrash);

    expect(result.trashed.sort()).toEqual(['a.txt', 'b.txt']);
    expect(result.failed).toEqual([]);
    expect(moveToTrash).toHaveBeenCalledTimes(2);
  });
});

describe('AI redaction and sensitive paths', () => {
  it('遮住带引号的值、变体键名、私钥块、JWT、URL 凭据和 YAML 块标量', () => {
    const patch = [
      '+password = "hunter2"',
      '+  "password": "hunter2",',
      '+SECRET_KEY_BASE=abcdef',
      '+DB_PASS=hunter2',
      '+mysql://root:hunter2@db/app',
      '+authorization: Bearer eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.signature123',
      '+AKIAABCDEFGHIJKLMNOP',
      '+-----BEGIN OPENSSH PRIVATE KEY-----',
      '+b3BlbnNzaC1rZXk=',
      '+-----END OPENSSH PRIVATE KEY-----',
      '+password: |',
      '+  hunter2',
      '+safe_variable = 1',
    ].join('\n');
    const redacted = redactPatch(patch);
    expect(redacted).not.toContain('hunter2');
    expect(redacted).not.toContain('abcdef');
    expect(redacted).not.toContain('b3BlbnNzaC1rZXk=');
    expect(redacted).not.toContain('AKIAABCDEFGHIJKLMNOP');
    expect(redacted).toContain('[REDACTED');
    expect(redacted).toContain('+safe_variable = 1');
  });

  it('重命名的敏感文件按旧路径与新路径一起判断', async () => {
    const repositoryPath = await mkdtemp(path.join(os.tmpdir(), 'git-fleet-rename-sensitive-'));
    temporaryDirectories.push(repositoryPath);
    await git(repositoryPath, ['init', '--initial-branch=master']);
    await git(repositoryPath, ['config', 'user.name', 'Git Fleet Test']);
    await git(repositoryPath, ['config', 'user.email', 'git-fleet@example.test']);
    await writeFile(path.join(repositoryPath, '.env'), 'API_TOKEN=abc\nKEEP=1\nOTHER=2\n');
    await git(repositoryPath, ['add', '.']);
    await git(repositoryPath, ['-c', 'commit.gpgSign=false', 'commit', '-m', 'base']);
    await git(repositoryPath, ['mv', '.env', 'notes.txt']);
    // 只改一个值、保留另一行，让 Git 真正按重命名处理（R），而不是 D + A。
    await writeFile(path.join(repositoryPath, 'notes.txt'), 'API_TOKEN=xyz\nKEEP=1\nOTHER=2\n');
    await git(repositoryPath, ['add', '-A']);

    const preview = await commitPreview(repositoryPath);
    expect(preview.files).toEqual(['notes.txt']);
    // --name-only 只给 notes.txt；敏感判断必须看到被重命名的 .env。
    expect(preview.sensitive).toBe(true);
  });

  it('敏感路径覆盖变体、重命名两端与常见密钥文件', () => {
    for (const path of ['.env', 'prod.env', '.env.local', 'secrets.yaml', 'secrets.json', 'id_ecdsa',
      'service-account.json', 'kubeconfig', '.netrc', 'apple.p8', '密码.env', 'deploy/private.pem',
      'config/secrets/prod.yaml']) {
      expect(hasSensitivePath([path]), path).toBe(true);
    }
    expect(hasSensitivePath(['src/app.ts', 'README.md'])).toBe(false);
  });
});

describe('file tokens', () => {
  it('reuses the same file token while content is unchanged so background refresh stays inert', async () => {
    const repositoryPath = await mkdtemp(path.join(os.tmpdir(), 'git-fleet-stable-token-'));
    temporaryDirectories.push(repositoryPath);
    await git(repositoryPath, ['init', '--initial-branch=master']);
    await git(repositoryPath, ['config', 'user.name', 'Git Fleet Test']);
    await git(repositoryPath, ['config', 'user.email', 'git-fleet@example.test']);
    await writeFile(path.join(repositoryPath, 'README.md'), 'initial\n');
    await git(repositoryPath, ['add', 'README.md']);
    await git(repositoryPath, ['-c', 'commit.gpgSign=false', 'commit', '-m', 'initial']);
    await writeFile(path.join(repositoryPath, 'README.md'), 'updated\n');
    await writeFile(path.join(repositoryPath, 'notes.md'), 'new notes\n');

    const first = await listRepositoryFiles('stable-token-repository', repositoryPath);
    const second = await listRepositoryFiles('stable-token-repository', repositoryPath);
    expect(second.map((file) => [file.path, file.id])).toEqual(first.map((file) => [file.path, file.id]));
    // 写接口的 schema 按 UUID 校验 fileId，稳定 token 必须是合法的 UUIDv5 形态。
    expect(first.every((file) => /^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(file.id))).toBe(true);

    const readmeToken = first.find((file) => file.path === 'README.md')!.id;
    const notesToken = first.find((file) => file.path === 'notes.md')!.id;
    await writeFile(path.join(repositoryPath, 'README.md'), 'updated again with a different size\n');
    const third = await listRepositoryFiles('stable-token-repository', repositoryPath);
    expect(third.find((file) => file.path === 'README.md')!.id).not.toBe(readmeToken);
    expect(third.find((file) => file.path === 'notes.md')!.id).toBe(notesToken);
  });
});

  it('把 :(glob) 这类文件名当字面量：单文件暂存/还原不会作用到整仓', async () => {
    const repositoryPath = await mkdtemp(path.join(os.tmpdir(), 'git-fleet-literal-pathspec-'));
    temporaryDirectories.push(repositoryPath);
    await git(repositoryPath, ['init', '--initial-branch=master']);
    await git(repositoryPath, ['config', 'user.name', 'Git Fleet Test']);
    await git(repositoryPath, ['config', 'user.email', 'git-fleet@example.test']);
    await writeFile(path.join(repositoryPath, 'a.txt'), 'a0\n');
    await writeFile(path.join(repositoryPath, ':(glob)*'), 'magic0\n');
    await git(repositoryPath, ['add', '.']);
    await git(repositoryPath, ['-c', 'commit.gpgSign=false', 'commit', '-m', 'initial']);
    await writeFile(path.join(repositoryPath, 'a.txt'), 'a1\n');
    await writeFile(path.join(repositoryPath, ':(glob)*'), 'magic1\n');

    // 只暂存这个魔法文件名：a.txt 必须仍是未暂存。
    await stageFiles(repositoryPath, [':(glob)*']);
    expect(await git(repositoryPath, ['diff', '--cached', '--name-only'])).toBe(':(glob)*');
    await unstageFiles(repositoryPath, [':(glob)*']);
    expect(await git(repositoryPath, ['diff', '--cached', '--name-only'])).toBe('');

    // 只还原这个文件：a.txt 的改动必须原样保留。
    const files = await listRepositoryFiles('literal-pathspec-repository', repositoryPath);
    const magic = files.find((file) => file.path === ':(glob)*')!;
    await discardFileChange(repositoryPath, magic, async (absolutePath) => {
      await writeFile(absolutePath, await readFile(absolutePath));
    });
    expect(await readFile(path.join(repositoryPath, ':(glob)*'), 'utf8')).toBe('magic0\n');
    expect(await readFile(path.join(repositoryPath, 'a.txt'), 'utf8')).toBe('a1\n');
  });

describe('batch restore of checked tracked files', () => {
  const setup = async () => {
    const repositoryPath = await mkdtemp(path.join(os.tmpdir(), 'git-fleet-batch-restore-'));
    temporaryDirectories.push(repositoryPath);
    await git(repositoryPath, ['init', '--initial-branch=master']);
    await git(repositoryPath, ['config', 'user.name', 'Git Fleet Test']);
    await git(repositoryPath, ['config', 'user.email', 'git-fleet@example.test']);
    for (const name of ['a.txt', 'b.txt']) await writeFile(path.join(repositoryPath, name), 'initial\n');
    await git(repositoryPath, ['add', 'a.txt', 'b.txt']);
    await git(repositoryPath, ['-c', 'commit.gpgSign=false', 'commit', '-m', 'initial']);
    return repositoryPath;
  };

  it('restores staged+unstaged tracked files to HEAD, backing up worktree content through Trash', async () => {
    const repositoryPath = await setup();
    // a.txt: 改 + 暂存（staged），再改（unstaged）——两个状态都有
    await writeFile(path.join(repositoryPath, 'a.txt'), 'staged edit\n');
    await git(repositoryPath, ['add', 'a.txt']);
    await writeFile(path.join(repositoryPath, 'a.txt'), 'worktree edit\n');
    // b.txt: 只改未暂存
    await writeFile(path.join(repositoryPath, 'b.txt'), 'changed\n');

    const files = await listRepositoryFiles('batch-restore-repository', repositoryPath);
    const { entries, moveToTrash } = trashRecorder();
    const result = await discardTrackedChanges(repositoryPath, files, moveToTrash);

    expect(result.restored.sort()).toEqual(['a.txt', 'b.txt']);
    expect(result.backedUp.sort()).toEqual(['a.txt', 'b.txt']);
    expect(result.skipped).toEqual([]);
    // 两个文件都回到 HEAD 内容
    expect(await readFile(path.join(repositoryPath, 'a.txt'), 'utf8')).toBe('initial\n');
    expect(await readFile(path.join(repositoryPath, 'b.txt'), 'utf8')).toBe('initial\n');
    // MM：工作区版本和索引版本是两份不同的内容，必须都进废纸篓。
    expect(entries.some((entry) => entry.path.endsWith('a.txt') && entry.content?.toString() === 'worktree edit\n')).toBe(true);
    expect(entries.some((entry) => entry.path.includes('丢弃前备份索引') && entry.content?.toString() === 'staged edit\n')).toBe(true);
    // 暂存也被清掉：工作区无任何改动
    const after = await listRepositoryFiles('batch-restore-repository', repositoryPath);
    expect(after.filter((f) => f.path === 'a.txt' || f.path === 'b.txt').every((f) => !f.staged && !f.unstaged)).toBe(true);
  });

  it('backs up a staged-only file before restoring it', async () => {
    const repositoryPath = await setup();
    // a.txt 只有暂存改动、工作区与索引一致（M ）：这份内容只存在于未提交状态。
    await writeFile(path.join(repositoryPath, 'a.txt'), 'staged only\n');
    await git(repositoryPath, ['add', 'a.txt']);

    const files = await listRepositoryFiles('batch-restore-staged-only-repository', repositoryPath);
    const { entries, moveToTrash } = trashRecorder();
    const result = await discardTrackedChanges(repositoryPath, files, moveToTrash);

    expect(result.restored).toEqual(['a.txt']);
    expect(result.backedUp).toEqual(['a.txt']);
    expect(entries.some((entry) => entry.path.endsWith('a.txt') && entry.content?.toString() === 'staged only\n')).toBe(true);
    expect(await readFile(path.join(repositoryPath, 'a.txt'), 'utf8')).toBe('initial\n');
  });

  it('backs up index-only content after the staged file is deleted from the worktree', async () => {
    const repositoryPath = await setup();
    await writeFile(path.join(repositoryPath, 'a.txt'), 'staged then deleted\n');
    await git(repositoryPath, ['add', 'a.txt']);
    await rm(path.join(repositoryPath, 'a.txt'));

    const files = await listRepositoryFiles('batch-restore-index-only-repository', repositoryPath);
    const { entries, moveToTrash } = trashRecorder();
    const result = await discardTrackedChanges(repositoryPath, files, moveToTrash);

    expect(result.restored).toEqual(['a.txt']);
    expect(result.backedUp).toEqual(['a.txt']);
    expect(entries.some((entry) => entry.path.includes('丢弃前备份索引') && entry.content?.toString() === 'staged then deleted\n')).toBe(true);
    expect(await readFile(path.join(repositoryPath, 'a.txt'), 'utf8')).toBe('initial\n');
  });

  it('refuses a staged new file instead of letting restore delete it without a backup', async () => {
    const repositoryPath = await setup();
    await writeFile(path.join(repositoryPath, 'new.txt'), 'new content\n');
    await git(repositoryPath, ['add', 'new.txt']);

    const files = await listRepositoryFiles('batch-restore-new-file-repository', repositoryPath);
    const { entries, moveToTrash } = trashRecorder();
    const result = await discardTrackedChanges(repositoryPath, files, moveToTrash);

    expect(result.restored).toEqual([]);
    expect(result.skipped).toEqual([{ path: 'new.txt', reason: '未提交的新文件请用「删除未提交文件」' }]);
    expect(entries).toEqual([]);
    // 文件原样保留，索引也仍是 A。
    expect(await readFile(path.join(repositoryPath, 'new.txt'), 'utf8')).toBe('new content\n');
    expect(await git(repositoryPath, ['status', '--porcelain'])).toContain('A  new.txt');
  });

  it('skips submodules instead of trashing the whole checkout', async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'git-fleet-batch-restore-submodule-'));
    temporaryDirectories.push(root);
    const modulePath = path.join(root, 'module');
    const repositoryPath = path.join(root, 'repository');
    await mkdir(modulePath);
    await git(modulePath, ['init', '-q', '-b', 'main']);
    await git(modulePath, ['config', 'user.name', 'Git Fleet Test']);
    await git(modulePath, ['config', 'user.email', 'git-fleet@example.test']);
    await writeFile(path.join(modulePath, 'inside.txt'), 'module content\n');
    await git(modulePath, ['add', '.']);
    await git(modulePath, ['-c', 'commit.gpgSign=false', 'commit', '-qm', 'module']);
    await mkdir(repositoryPath);
    await git(repositoryPath, ['init', '-q', '-b', 'main']);
    await git(repositoryPath, ['config', 'user.name', 'Git Fleet Test']);
    await git(repositoryPath, ['config', 'user.email', 'git-fleet@example.test']);
    await git(repositoryPath, ['config', 'protocol.file.allow', 'always']);
    await git(repositoryPath, ['-c', 'protocol.file.allow=always', 'submodule', 'add', '-q', modulePath, 'lib']);
    await git(repositoryPath, ['-c', 'commit.gpgSign=false', 'commit', '-qm', 'add submodule']);
    await writeFile(path.join(repositoryPath, 'lib', 'inside.txt'), 'dirty submodule\n');

    const files = await listRepositoryFiles('batch-restore-submodule-repository', repositoryPath);
    const { entries, moveToTrash } = trashRecorder();
    const result = await discardTrackedChanges(repositoryPath, files, moveToTrash);

    expect(result.skipped).toEqual([{ path: 'lib', reason: '子模块需要手工处理（请用 git submodule update）' }]);
    expect(entries).toEqual([]);
    expect(await readFile(path.join(repositoryPath, 'lib', 'inside.txt'), 'utf8')).toBe('dirty submodule\n');
    // 测试 helper 会 trim 输出，只比状态与路径。
    expect(await git(repositoryPath, ['status', '--porcelain'])).toBe('M lib');
  });

  it('restores a deleted tracked file without backing up (nothing on disk)', async () => {
    const repositoryPath = await setup();
    await git(repositoryPath, ['rm', '-q', 'b.txt']); // 工作区删除，index 里也删了(D)

    const files = await listRepositoryFiles('batch-restore-del-repository', repositoryPath);
    const moveToTrash = vi.fn(async () => {});
    const result = await discardTrackedChanges(repositoryPath, files, moveToTrash);

    expect(result.restored).toContain('b.txt');
    expect(result.backedUp).not.toContain('b.txt');
    expect(await readFile(path.join(repositoryPath, 'b.txt'), 'utf8')).toBe('initial\n');
  });

  it('skips untracked new files and conflicted files, reporting them', async () => {
    const repositoryPath = await setup();
    await writeFile(path.join(repositoryPath, 'a.txt'), 'changed\n');
    await writeFile(path.join(repositoryPath, 'brand-new.txt'), 'new\n'); // 未跟踪

    const files = await listRepositoryFiles('batch-restore-skip-repository', repositoryPath);
    const moveToTrash = vi.fn(async (absolutePaths: string[]) => { for (const p of absolutePaths) await rm(p); });
    const result = await discardTrackedChanges(repositoryPath, files, moveToTrash);

    expect(result.restored).toEqual(['a.txt']);
    expect(result.skipped.map((s) => s.path)).toContain('brand-new.txt');
    // 未跟踪文件没被删
    expect(await readFile(path.join(repositoryPath, 'brand-new.txt'), 'utf8')).toBe('new\n');
  });
});

describe('discard all local changes', () => {
  /** 含全部形态的夹具：已暂存改动、未暂存改动、已删除、未跟踪新文件、已暂存新文件。 */
  const setupMixed = async () => {
    const repositoryPath = await mkdtemp(path.join(os.tmpdir(), 'git-fleet-discard-all-'));
    temporaryDirectories.push(repositoryPath);
    await git(repositoryPath, ['init', '--initial-branch=master']);
    await git(repositoryPath, ['config', 'user.name', 'Git Fleet Test']);
    await git(repositoryPath, ['config', 'user.email', 'git-fleet@example.test']);
    for (const name of ['staged.txt', 'unstaged.txt', 'deleted.txt', 'kept.txt']) {
      await writeFile(path.join(repositoryPath, name), 'initial\n');
    }
    await git(repositoryPath, ['add', 'staged.txt', 'unstaged.txt', 'deleted.txt', 'kept.txt']);
    await git(repositoryPath, ['-c', 'commit.gpgSign=false', 'commit', '-m', 'initial']);

    // 已暂存改动（只暂存、工作区无进一步改动）
    await writeFile(path.join(repositoryPath, 'staged.txt'), 'staged edit\n');
    await git(repositoryPath, ['add', 'staged.txt']);
    // 未暂存改动
    await writeFile(path.join(repositoryPath, 'unstaged.txt'), 'unstaged edit\n');
    // 工作区删除（未暂存）
    await rm(path.join(repositoryPath, 'deleted.txt'));
    // 未跟踪新文件 + 已暂存新文件（A）
    await writeFile(path.join(repositoryPath, 'untracked-new.txt'), 'new\n');
    await writeFile(path.join(repositoryPath, 'added-new.txt'), 'added\n');
    await git(repositoryPath, ['add', 'added-new.txt']);
    // 没有改动的文件保持原样
    return repositoryPath;
  };

  it('restores tracked files, trashes uncommitted new files, and reports the rest', async () => {
    const repositoryPath = await setupMixed();
    const files = await listRepositoryFiles('discard-all-repository', repositoryPath);
    const moveToTrash = vi.fn(async (absolutePaths: string[]) => {
      for (const absolutePath of absolutePaths) await rm(absolutePath);
    });

    const result = await discardAllLocalChanges(repositoryPath, files, moveToTrash);

    // 已跟踪的三个（staged / unstaged / deleted）全部还原到 HEAD。
    expect(result.restored.sort()).toEqual(['deleted.txt', 'staged.txt', 'unstaged.txt']);
    // trashed 只含真被删除的新文件；backedUp 是还原前备份了工作区/索引内容的已跟踪文件。
    expect(result.trashed.sort()).toEqual(['added-new.txt', 'untracked-new.txt']);
    // staged.txt 只有暂存改动，工作区仍有内容，必须备份后再还原；deleted.txt 盘上已无内容，不备份。
    expect(result.backedUp.sort()).toEqual(['staged.txt', 'unstaged.txt']);
    expect(result.skipped).toEqual([]);
    // 工作区回到干净：kept.txt 是唯一剩下的文件，内容不变。
    expect(await git(repositoryPath, ['status', '--porcelain'])).toBe('');
    expect(await readFile(path.join(repositoryPath, 'kept.txt'), 'utf8')).toBe('initial\n');
    // 工作区仍有内容的还原先备份过废纸篓；deleted.txt 盘上已无内容，不备份。
    expect(moveToTrash).toHaveBeenCalled();
  });

  it('backs up index-only content before discarding a staged file deleted from the worktree', async () => {
    const repositoryPath = await mkdtemp(path.join(os.tmpdir(), 'git-fleet-discard-all-index-only-'));
    temporaryDirectories.push(repositoryPath);
    await git(repositoryPath, ['init', '--initial-branch=master']);
    await git(repositoryPath, ['config', 'user.name', 'Git Fleet Test']);
    await git(repositoryPath, ['config', 'user.email', 'git-fleet@example.test']);
    await writeFile(path.join(repositoryPath, 'only-index.txt'), 'initial\n');
    await git(repositoryPath, ['add', 'only-index.txt']);
    await git(repositoryPath, ['-c', 'commit.gpgSign=false', 'commit', '-m', 'initial']);
    // 先暂存新内容，再把工作区文件删掉：内容只剩索引里这一份（MD）。
    await writeFile(path.join(repositoryPath, 'only-index.txt'), 'index only edit\n');
    await git(repositoryPath, ['add', 'only-index.txt']);
    await rm(path.join(repositoryPath, 'only-index.txt'));

    const files = await listRepositoryFiles('discard-all-index-only-repository', repositoryPath);
    const { entries, moveToTrash } = trashRecorder();
    const result = await discardAllLocalChanges(repositoryPath, files, moveToTrash);

    expect(result.restored).toEqual(['only-index.txt']);
    expect(result.backedUp).toEqual(['only-index.txt']);
    expect(entries.some((entry) => entry.path.includes('丢弃前备份索引') && entry.content?.toString() === 'index only edit\n')).toBe(true);
    expect(await readFile(path.join(repositoryPath, 'only-index.txt'), 'utf8')).toBe('initial\n');
    expect(await git(repositoryPath, ['status', '--porcelain'])).toBe('');
  });

  it('skips renamed entries instead of half-restoring both paths', async () => {
    const repositoryPath = await setupMixed();
    // 造一个已暂存的重命名：old.txt → renamed.txt（HEAD 里只有 old.txt）。
    await writeFile(path.join(repositoryPath, 'old.txt'), 'initial\n');
    await git(repositoryPath, ['add', 'old.txt']);
    await git(repositoryPath, ['-c', 'commit.gpgSign=false', 'commit', '-m', 'add old']);
    await git(repositoryPath, ['mv', 'old.txt', 'renamed.txt']);

    const files = await listRepositoryFiles('discard-all-rename-repository', repositoryPath);
    expect(files.some((file) => file.path === 'renamed.txt' && file.originalPath === 'old.txt')).toBe(true);

    const moveToTrash = vi.fn(async (absolutePaths: string[]) => {
      for (const absolutePath of absolutePaths) await rm(absolutePath);
    });
    const result = await discardAllLocalChanges(repositoryPath, files, moveToTrash);

    expect(result.skipped).toEqual([{ path: 'renamed.txt', reason: '重命名需要手工处理' }]);
    // 半还原防住了：renamed.txt 还在，old.txt 没有凭空消失。
    expect(await readFile(path.join(repositoryPath, 'renamed.txt'), 'utf8')).toBe('initial\n');
    expect(await git(repositoryPath, ['status', '--porcelain'])).toContain('R  old.txt -> renamed.txt');
  });

  it('leaves conflicted files untouched and reports them', async () => {
    const repositoryPath = await setupMixed();
    // 人工制造冲突：branch A 改 staged.txt 并提交，切回 master 改同一文件，cherry-pick 制造未合并。
    await git(repositoryPath, ['checkout', '-q', '-b', 'side']);
    await writeFile(path.join(repositoryPath, 'staged.txt'), 'side edit\n');
    await git(repositoryPath, ['-c', 'commit.gpgSign=false', 'commit', '-am', 'side']);
    await git(repositoryPath, ['checkout', '-q', 'master']);
    await writeFile(path.join(repositoryPath, 'staged.txt'), 'master edit\n');
    await git(repositoryPath, ['-c', 'commit.gpgSign=false', 'commit', '-am', 'master edit']);
    await git(repositoryPath, ['cherry-pick', 'side']).catch(() => undefined);
    expect(await git(repositoryPath, ['status', '--porcelain'])).toContain('UU staged.txt');

    const files = await listRepositoryFiles('discard-all-conflict-repository', repositoryPath);
    const moveToTrash = vi.fn(async (absolutePaths: string[]) => {
      for (const absolutePath of absolutePaths) await rm(absolutePath);
    });
    const result = await discardAllLocalChanges(repositoryPath, files, moveToTrash);

    expect(result.skipped.map((item) => item.path)).toContain('staged.txt');
    expect(result.skipped.find((item) => item.path === 'staged.txt')!.reason).toContain('冲突');
    // 冲突文件内容原样保留（仍是带冲突标记的现场）。
    expect(await readFile(path.join(repositoryPath, 'staged.txt'), 'utf8')).toContain('<<<<<<<');
    await git(repositoryPath, ['cherry-pick', '--abort']);
  });

  it('is a no-op on a clean worktree', async () => {
    const repositoryPath = await setupMixed();
    // 先把工作区清干净：直接全量还原一次。
    const files = await listRepositoryFiles('discard-all-clean-repository', repositoryPath);
    const moveToTrash = vi.fn(async (absolutePaths: string[]) => {
      for (const absolutePath of absolutePaths) await rm(absolutePath);
    });
    await discardAllLocalChanges(repositoryPath, files, moveToTrash);

    const cleanFiles = await listRepositoryFiles('discard-all-clean-repository', repositoryPath);
    const result = await discardAllLocalChanges(repositoryPath, cleanFiles, moveToTrash);
    expect(result.restored).toEqual([]);
    expect(result.trashed).toEqual([]);
    expect(result.skipped).toEqual([]);
    expect(await git(repositoryPath, ['status', '--porcelain'])).toBe('');
  });
});
