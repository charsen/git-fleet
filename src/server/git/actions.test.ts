import { execFile } from 'node:child_process';
import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { afterEach, describe, expect, it } from 'vitest';
import type { RepositoriesConfig, RepositoryConfig } from '../../shared/contracts.js';
import { forcePushRepository, pullRepository, pushForcePreview, pushRepository, syncRepository } from './actions.js';

const execFileAsync = promisify(execFile);
const temporaryDirectories: string[] = [];

interface ActionFixture {
  root: string;
  remote: string;
  seed: string;
  worker: string;
  repository: RepositoryConfig;
  config: RepositoriesConfig;
}

async function git(cwd: string, args: string[]): Promise<string> {
  const output = await execFileAsync('/usr/bin/git', ['-C', cwd, ...args], {
    env: { ...process.env, GIT_TERMINAL_PROMPT: '0' },
  });
  return output.stdout.trim();
}

async function commitFile(cwd: string, file: string, content: string, message: string): Promise<string> {
  await writeFile(path.join(cwd, file), content);
  await git(cwd, ['add', file]);
  await git(cwd, ['-c', 'commit.gpgSign=false', 'commit', '-m', message]);
  return git(cwd, ['rev-parse', 'HEAD']);
}

async function fixture(): Promise<ActionFixture> {
  const root = await mkdtemp(path.join(os.tmpdir(), 'git-fleet-actions-'));
  temporaryDirectories.push(root);
  const remote = path.join(root, 'remote.git');
  const seed = path.join(root, 'seed');
  const worker = path.join(root, 'worker');

  await execFileAsync('/usr/bin/git', ['init', '--bare', '--initial-branch=master', remote]);
  await execFileAsync('/usr/bin/git', ['clone', remote, seed]);
  await git(seed, ['config', 'user.name', 'Git Fleet Test']);
  await git(seed, ['config', 'user.email', 'git-fleet@example.test']);
  await commitFile(seed, 'README.md', 'initial\n', 'initial');
  await git(seed, ['push', '-u', 'origin', 'master']);
  await execFileAsync('/usr/bin/git', ['clone', remote, worker]);
  await git(worker, ['config', 'user.name', 'Git Fleet Test']);
  await git(worker, ['config', 'user.email', 'git-fleet@example.test']);

  const repository: RepositoryConfig = {
    id: 'worker-test',
    name: 'worker',
    root: 'test',
    path: 'worker',
    group: 'tests',
    enabled: true,
    pinned: false,
    order: 10,
    tags: [],
    aiCommitPolicy: 'redacted-patch',
    capabilities: { fetch: true, pull: true, stage: true, commit: true, stash: true, push: true },
  };
  const config: RepositoriesConfig = {
    version: 1,
    settings: {
      roots: { test: root },
      defaultRemote: 'origin',
      scanDepth: 2,
      localScanConcurrency: 2,
      networkConcurrency: 1,
    },
    repositories: [repository],
  };
  return { root, remote, seed, worker, repository, config };
}

async function gitWrapper(root: string, name: string, body: string): Promise<{ bin: string; marker: string }> {
  const bin = path.join(root, `bin-${name}`);
  const marker = path.join(root, `${name}-started`);
  await mkdir(bin);
  const wrapper = path.join(bin, 'git');
  await writeFile(wrapper, `#!/bin/sh\n${body}\nexec /usr/bin/git "$@"\n`);
  await chmod(wrapper, 0o755);
  return { bin, marker };
}

async function waitForMarker(marker: string): Promise<void> {
  const deadline = Date.now() + 5_000;
  while (Date.now() < deadline) {
    if (await readFile(marker, 'utf8').catch(() => '')) return;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error(`Git wrapper marker was not created: ${marker}`);
}

afterEach(async () => {
  await Promise.all(temporaryDirectories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })));
});

describe('safe Git actions', () => {
  it('推送被服务端钩子拒绝时不误报「先 Pull」，而是指出受保护/钩子拦截', async () => {
    const { remote, worker, repository, config } = await fixture();
    // 在裸仓装一个拒绝所有写入的 pre-receive 钩子，模拟受保护分支 / 服务器侧钩子。
    const hookDir = path.join(remote, 'hooks');
    const hook = path.join(hookDir, 'pre-receive');
    await writeFile(hook, '#!/bin/sh\necho "branch is protected" 1>&2\nexit 1\n');
    await chmod(hook, 0o755);

    await commitFile(worker, 'local.txt', 'local\n', 'local update');
    const error = await pushRepository(config, repository, worker).then(
      () => null,
      (reason: unknown) => reason as Error,
    );
    expect(error).toBeInstanceOf(Error);
    // 关键：不是「远端已有新提交，请先 Pull」——那是非快进专用引导，这里会白跑。
    expect(error!.message).not.toContain('远端已有新提交');
    expect(error!.message).toMatch(/受保护|钩子|权限|凭证/);
  });

  it('pulls by fast-forward and pushes with an explicit upstream ref', async () => {
    const { remote, seed, worker, repository, config } = await fixture();
    await commitFile(seed, 'README.md', 'remote update\n', 'remote update');
    await git(seed, ['push']);

    const pull = await pullRepository(config, repository, worker);
    expect(pull.skipped).toBe(false);
    expect(pull.status.behind).toBe(0);

    await commitFile(worker, 'local.txt', 'local commit\n', 'local update');
    const push = await pushRepository(config, repository, worker);
    expect(push.skipped).toBe(false);
    expect(push.status.ahead).toBe(0);
    expect(await git(remote, ['rev-parse', 'refs/heads/master'])).toBe(await git(worker, ['rev-parse', 'HEAD']));
  });

  it('本地分支名与 upstream 不同名时，Push 的成功消息写明实际远端目标', async () => {
    const { remote, worker, repository, config } = await fixture();
    await git(worker, ['switch', '-c', 'Test', '--track', 'origin/master']);
    const head = await commitFile(worker, 'local.txt', 'local\n', 'local work');

    const push = await pushRepository(config, repository, worker);

    expect(push.message).toBe('Push 完成：Test → origin/master');
    expect(await git(remote, ['rev-parse', 'refs/heads/master'])).toBe(head);
    // 没有同名远端分支：这不是 bug 的修复假象——Push 按 upstream 写进了 master。
    expect(await git(remote, ['branch', '--list', 'Test'])).toBe('');
  });

  it('Pull 按当前分支真正跟踪的远端 Fetch，多远端仓库不会停在旧 tracking ref', async () => {
    const { root, seed, worker, repository, config } = await fixture();
    // 第二个远端：worker 的 master 改为跟踪 fork/master，而 config.defaultRemote 仍是 origin。
    const fork = path.join(root, 'fork.git');
    await execFileAsync('/usr/bin/git', ['init', '--bare', '--initial-branch=master', fork]);
    await git(worker, ['remote', 'add', 'fork', fork]);
    await git(worker, ['push', 'fork', 'master']);
    await git(worker, ['fetch', '--all']);
    await git(worker, ['branch', '--set-upstream-to=fork/master', 'master']);
    await git(seed, ['remote', 'add', 'fork', fork]);
    const forkHead = await commitFile(seed, 'fork-only.md', 'fork\n', 'fork only commit');
    await git(seed, ['push', 'fork', 'master']);

    const pushed = await pullRepository(config, repository, path.join(root, 'worker'), {});
    expect(pushed.skipped).toBe(false);
    expect(await git(worker, ['rev-parse', 'refs/remotes/fork/master'])).toBe(forkHead);
    expect(await git(worker, ['rev-parse', 'HEAD'])).toBe(forkHead);
    // origin 的 tracking ref 不应被当成判断依据：它仍停在旧提交。
    expect(await git(worker, ['rev-parse', 'refs/remotes/origin/master'])).not.toBe(forkHead);
  });

  it('上游分支在远端被删除时，Pull 给出可操作的中文原因而不是 git 原文', async () => {
    const { root, worker, repository, config } = await fixture();
    // 删除远端 master（bare 仓拒绝删除当前分支，直接改引用），再 prune 掉本地 tracking ref。
    const { remote } = await (async () => ({ remote: path.join(root, 'remote.git') }))();
    await git(remote, ['update-ref', '-d', 'refs/heads/master']);
    await git(worker, ['fetch', '--prune', 'origin']);

    const failure = await pullRepository(config, repository, path.join(root, 'worker'), {}).then(
      () => null,
      (error: unknown) => (error instanceof Error ? error.message : String(error)),
    );
    expect(failure).toContain('不存在');
    expect(failure).toContain('修复 upstream');
    expect(failure).not.toContain('Needed a single revision');
  });

  it('integrates a diverged branch on Pull (merge commit)', async () => {
    const { seed, worker, repository, config } = await fixture();
    await commitFile(seed, 'README.md', 'remote change\n', 'remote change');
    await git(seed, ['push']);
    await commitFile(worker, 'local.txt', 'local change\n', 'local change');

    const pull = await pullRepository(config, repository, worker);
    expect(pull.skipped).toBe(false);
    expect(pull.status.behind).toBe(0);
    // 分叉 Pull 产生 merge commit（两个父）
    const parents = (await git(worker, ['rev-list', '--parents', '-n', '1', 'HEAD'])).split(/\s+/);
    expect(parents).toHaveLength(3);
  });

  it('rebase integrates a diverged branch on Pull without a merge commit', async () => {
    const { seed, worker, repository, config } = await fixture();
    await commitFile(seed, 'README.md', 'remote change\n', 'remote change');
    await git(seed, ['push']);
    await commitFile(worker, 'local.txt', 'local change\n', 'local change');

    const pull = await pullRepository(config, repository, worker, { rebase: true });
    expect(pull.skipped).toBe(false);
    expect(pull.status.behind).toBe(0);
    const parents = (await git(worker, ['rev-list', '--parents', '-n', '1', 'HEAD'])).split(/\s+/);
    expect(parents).toHaveLength(2); // 线性，无 merge commit
    expect(await git(worker, ['show', 'HEAD:local.txt'])).toBe('local change');
  });

  it('ffOnly fast-forwards when the branch is only behind', async () => {
    const { seed, worker, repository, config } = await fixture();
    await commitFile(seed, 'README.md', 'remote update\n', 'remote update');
    await git(seed, ['push']);

    const pull = await pullRepository(config, repository, worker, { ffOnly: true });
    expect(pull.skipped).toBe(false);
    expect(pull.status.behind).toBe(0);
    const parents = (await git(worker, ['rev-list', '--parents', '-n', '1', 'HEAD'])).split(/\s+/);
    expect(parents).toHaveLength(2);
    expect(await git(worker, ['show', 'HEAD:README.md'])).toBe('remote update');
  });

  it('ffOnly stops on divergence without creating a merge commit', async () => {
    const { seed, worker, repository, config } = await fixture();
    await commitFile(seed, 'README.md', 'remote change\n', 'remote change');
    await git(seed, ['push']);
    await commitFile(worker, 'local.txt', 'local change\n', 'local change');
    const before = await git(worker, ['rev-parse', 'HEAD']);

    await expect(pullRepository(config, repository, worker, { ffOnly: true })).rejects.toThrow('只允许快进');
    // 一点都没动：HEAD 不变、没有 merge 提交、也没有留下 MERGE_HEAD。
    expect(await git(worker, ['rev-parse', 'HEAD'])).toBe(before);
    const parents = (await git(worker, ['rev-list', '--parents', '-n', '1', 'HEAD'])).split(/\s+/);
    expect(parents).toHaveLength(2);
    expect(await git(worker, ['rev-parse', '--verify', '--quiet', 'MERGE_HEAD']).catch(() => '')).toBe('');
  });

  it('pushes only the confirmed HEAD when an external Commit appears after final validation', async () => {
    const { root, remote, worker, repository, config } = await fixture();
    const confirmedHead = await commitFile(worker, 'confirmed.txt', 'confirmed before push\n', 'confirmed push');
    const { bin, marker } = await gitWrapper(
      root,
      'push-command',
      `case " $* " in\n  *" push --porcelain "*) printf '1' > "${path.join(root, 'push-command-started')}"; sleep 0.25 ;;\nesac`,
    );

    const originalPath = process.env.PATH;
    process.env.PATH = `${bin}:${originalPath ?? ''}`;
    try {
      const pushing = pushRepository(config, repository, worker);
      await waitForMarker(marker);
      const lateHead = await commitFile(worker, 'late.txt', 'created after push validation\n', 'late external commit');

      const output = await pushing;
      expect(await git(remote, ['rev-parse', 'refs/heads/master'])).toBe(confirmedHead);
      expect(await git(remote, ['rev-parse', 'refs/heads/master'])).not.toBe(lateHead);
      expect(output.status.ahead).toBe(1);
      expect(output.message).toContain('新 commit 未被推送');
    } finally {
      process.env.PATH = originalPath;
    }
  });

  it('rejects Push when HEAD changes before the final validation', async () => {
    const { root, remote, worker, repository, config } = await fixture();
    const remoteBefore = await git(remote, ['rev-parse', 'refs/heads/master']);
    await commitFile(worker, 'confirmed.txt', 'confirmed before push\n', 'confirmed push');
    const { bin, marker } = await gitWrapper(
      root,
      'push-validation',
      `case " $* " in\n  *" check-ref-format refs/heads/master "*) printf '1' > "${path.join(root, 'push-validation-started')}"; sleep 0.25 ;;\nesac`,
    );

    const originalPath = process.env.PATH;
    process.env.PATH = `${bin}:${originalPath ?? ''}`;
    try {
      const pushing = pushRepository(config, repository, worker);
      await waitForMarker(marker);
      await commitFile(worker, 'later.txt', 'created before final push validation\n', 'later external commit');

      await expect(pushing).rejects.toThrow('当前分支或 HEAD 已变化');
      expect(await git(remote, ['rev-parse', 'refs/heads/master'])).toBe(remoteBefore);
    } finally {
      process.env.PATH = originalPath;
    }
  });

  it('pulls only the confirmed upstream Commit when an external Fetch moves the tracking ref', async () => {
    const { root, seed, worker, repository, config } = await fixture();
    const confirmedUpstream = await commitFile(seed, 'confirmed.txt', 'confirmed remote update\n', 'confirmed remote update');
    await git(seed, ['push']);
    const { bin, marker } = await gitWrapper(
      root,
      'pull-merge',
      `case " $* " in\n  *" merge --no-edit "*) printf '1' > "${path.join(root, 'pull-merge-started')}"; sleep 0.25 ;;\nesac`,
    );

    const originalPath = process.env.PATH;
    process.env.PATH = `${bin}:${originalPath ?? ''}`;
    try {
      const pulling = pullRepository(config, repository, worker);
      await waitForMarker(marker);
      const lateUpstream = await commitFile(seed, 'late-remote.txt', 'late remote update\n', 'late remote update');
      await git(seed, ['push']);
      await git(worker, ['fetch', 'origin']);

      const output = await pulling;
      expect(await git(worker, ['rev-parse', 'HEAD'])).toBe(confirmedUpstream);
      expect(await git(worker, ['rev-parse', 'HEAD'])).not.toBe(lateUpstream);
      expect(output.status.behind).toBe(1);
    } finally {
      process.env.PATH = originalPath;
    }
  });

  it('rejects Pull when an external tool switches branches before final validation', async () => {
    const { root, seed, worker, repository, config } = await fixture();
    const initialHead = await git(worker, ['rev-parse', 'HEAD']);
    await git(worker, ['branch', '--track', 'other', 'origin/master']);
    await commitFile(seed, 'remote.txt', 'remote update\n', 'remote update');
    await git(seed, ['push']);
    const { bin, marker } = await gitWrapper(
      root,
      'pull-branch-validation',
      `case " $* " in\n  *"--count=1 --format=%(upstream)"*) printf '1' > "${path.join(root, 'pull-branch-validation-started')}"; sleep 0.25 ;;\nesac`,
    );

    const originalPath = process.env.PATH;
    process.env.PATH = `${bin}:${originalPath ?? ''}`;
    try {
      const pulling = pullRepository(config, repository, worker);
      await waitForMarker(marker);
      await git(worker, ['switch', 'other']);

      await expect(pulling).rejects.toThrow('当前分支或 HEAD 已变化');
      expect(await git(worker, ['rev-parse', 'refs/heads/master'])).toBe(initialHead);
      expect(await git(worker, ['rev-parse', 'refs/heads/other'])).toBe(initialHead);
      expect(await git(worker, ['branch', '--show-current'])).toBe('other');
    } finally {
      process.env.PATH = originalPath;
    }
  });

  it('rejects Pull when a worktree change appears before final validation', async () => {
    const { root, seed, worker, repository, config } = await fixture();
    const initialHead = await git(worker, ['rev-parse', 'HEAD']);
    await commitFile(seed, 'remote.txt', 'remote update\n', 'remote update');
    await git(seed, ['push']);
    const { bin, marker } = await gitWrapper(
      root,
      'pull-worktree-validation',
      `case " $* " in\n  *"--count=1 --format=%(upstream)"*) printf '1' > "${path.join(root, 'pull-worktree-validation-started')}"; sleep 0.25 ;;\nesac`,
    );

    const originalPath = process.env.PATH;
    process.env.PATH = `${bin}:${originalPath ?? ''}`;
    try {
      const pulling = pullRepository(config, repository, worker);
      await waitForMarker(marker);
      await writeFile(path.join(worker, 'late.txt'), 'created before final pull validation\n');

      await expect(pulling).rejects.toThrow('工作区不干净');
      expect(await git(worker, ['rev-parse', 'HEAD'])).toBe(initialHead);
      expect(await git(worker, ['status', '--porcelain', '--', 'late.txt'])).toContain('?? late.txt');
    } finally {
      process.env.PATH = originalPath;
    }
  });
});

describe('force push with lease', () => {
  it('previews the divergence and overwrites the remote only with the confirmed head', async () => {
    const { remote, seed, worker, repository, config } = await fixture();
    // 本地改写历史：提交后 amend，远端则前进一个提交。
    await commitFile(worker, 'local.txt', 'local\n', 'local commit');
    await git(worker, ['-c', 'commit.gpgSign=false', 'commit', '--amend', '-m', 'local amended']);
    const localHead = await git(worker, ['rev-parse', 'HEAD']);
    await commitFile(seed, 'remote.txt', 'remote\n', 'remote commit');
    await git(seed, ['push']);
    await git(worker, ['fetch', 'origin']);

    const preview = await pushForcePreview(config, repository, worker);
    expect(preview.ahead).toHaveLength(1);
    expect(preview.behind).toHaveLength(1);
    expect(preview.remoteHead).toBe(await git(remote, ['rev-parse', 'refs/heads/master']));

    const result = await forcePushRepository(config, repository, worker, preview.remoteHead, preview.localHead);
    expect(result.message).toContain('强制推送完成');
    expect(await git(remote, ['rev-parse', 'refs/heads/master'])).toBe(localHead);
  });

  it('refuses when the local head moved after the user confirmed', async () => {
    const { seed, worker, repository, config } = await fixture();
    await commitFile(worker, 'local.txt', 'local\n', 'local commit');
    await commitFile(seed, 'remote-a.txt', 'a\n', 'remote a');
    await git(seed, ['push']);
    await git(worker, ['fetch', 'origin']);
    const preview = await pushForcePreview(config, repository, worker);

    // 确认之后、执行之前本机又提交了一次：推上去的会是没在确认框里看过的历史。
    await commitFile(worker, 'after.txt', 'after\n', 'after preview');

    await expect(forcePushRepository(config, repository, worker, preview.remoteHead, preview.localHead))
      .rejects.toThrow('本机分支在确认后');
    expect(await git(seed, ['rev-parse', 'refs/heads/master'])).toBe(preview.remoteHead);
  });

  it('refuses when the remote moved after the user confirmed', async () => {
    const { seed, worker, repository, config } = await fixture();
    await commitFile(worker, 'local.txt', 'local\n', 'local commit');
    await commitFile(seed, 'remote-a.txt', 'a\n', 'remote a');
    await git(seed, ['push']);
    await git(worker, ['fetch', 'origin']);
    const preview = await pushForcePreview(config, repository, worker);

    // 确认之后、执行之前远端又前进。
    await commitFile(seed, 'remote-b.txt', 'b\n', 'remote b');
    await git(seed, ['push']);
    await expect(forcePushRepository(config, repository, worker, preview.remoteHead, preview.localHead)).rejects.toThrow('远端分支在确认后已变化');
  });
});

describe('syncRepository', () => {
  it('fast-forwards when only behind', async () => {
    const { seed, worker, repository, config } = await fixture();
    await commitFile(seed, 'README.md', 'remote update\n', 'remote update');
    await git(seed, ['push']);

    const sync = await syncRepository(config, repository, worker);
    expect(sync.skipped).toBe(false);
    expect(sync.status.behind).toBe(0);
    expect(await git(worker, ['rev-parse', 'HEAD'])).toBe(await git(seed, ['rev-parse', 'HEAD']));
  });

  it('merges a diverged branch and auto-pushes the result', async () => {
    const { remote, seed, worker, repository, config } = await fixture();
    // 远端领先：seed 改了 README
    await commitFile(seed, 'README.md', 'remote change\n', 'remote change');
    await git(seed, ['push']);
    // 本地领先：worker 改了另一个文件
    const localHead = await commitFile(worker, 'local.txt', 'local change\n', 'local change');

    const sync = await syncRepository(config, repository, worker);
    expect(sync.skipped).toBe(false);
    expect(sync.status.behind).toBe(0);
    // merge 后自动 push，本地不再领先
    expect(sync.status.ahead).toBe(0);
    // 分叉合并后应产生一个 merge commit（两个父提交）
    const parents = (await git(worker, ['rev-list', '--parents', '-n', '1', 'HEAD'])).split(/\s+/);
    expect(parents).toHaveLength(3); // HEAD + 两个父
    // 本地提交仍在历史里
    expect(await git(worker, ['merge-base', '--is-ancestor', localHead, 'HEAD'])).toBe('');
    // 远端已被推送，包含 merge commit
    expect(await git(remote, ['rev-parse', 'refs/heads/master'])).toBe(await git(worker, ['rev-parse', 'HEAD']));
  });

  it('auto-pushes when only ahead', async () => {
    const { remote, worker, repository, config } = await fixture();
    const localHead = await commitFile(worker, 'local.txt', 'local only\n', 'local only');

    const sync = await syncRepository(config, repository, worker);
    expect(sync.skipped).toBe(false);
    expect(sync.status.ahead).toBe(0);
    expect(await git(remote, ['rev-parse', 'refs/heads/master'])).toBe(localHead);
  });

  /**
   * 关掉 push 能力往往就是「这个仓库不许我推上去」。此前同步会在入口直接抛
   * 「仓库配置禁止 push 操作」，连拉取那一半也不做——用户点的是「同步」，
   * 却被告知不能 push，两头都对不上。
   */
  it('push 能力关闭时同步仍然完成拉取，只是不推送', async () => {
    const { remote, seed, worker, repository, config } = await fixture();
    repository.capabilities.push = false;
    await writeFile(path.join(seed, 'remote.txt'), 'remote change\n');
    await git(seed, ['add', 'remote.txt']);
    await git(seed, ['-c', 'commit.gpgSign=false', 'commit', '-m', 'feat: remote change']);
    await git(seed, ['push']);
    const remoteHead = await git(remote, ['rev-parse', 'refs/heads/master']);

    const sync = await syncRepository(config, repository, worker);
    expect(sync.skipped).toBe(false);
    expect(sync.message).toContain('已拉取');
    expect(sync.message).toContain('已禁用推送');
    // 拉取真的发生了：本地 HEAD 追上了远端。
    expect(await git(worker, ['rev-parse', 'HEAD'])).toBe(remoteHead);
    expect(sync.status.behind).toBe(0);
  });

  it('push 能力关闭且只有领先提交时，同步如实报告未推送', async () => {
    const { remote, worker, repository, config } = await fixture();
    repository.capabilities.push = false;
    const remoteBefore = await git(remote, ['rev-parse', 'refs/heads/master']);
    const localHead = await commitFile(worker, 'local.txt', 'local only\n', 'local only');

    const sync = await syncRepository(config, repository, worker);
    expect(sync.skipped).toBe(true);
    expect(sync.skipReason).toBe('disabled');
    expect(sync.message).toContain('已禁用推送');
    expect(await git(remote, ['rev-parse', 'refs/heads/master'])).toBe(remoteBefore);
    expect(await git(worker, ['rev-parse', 'HEAD'])).toBe(localHead);
  });

  it('pauses with merge-paused code on conflict', async () => {
    const { seed, worker, repository, config } = await fixture();
    // 两边改同一文件同一位置，制造冲突
    await writeFile(path.join(seed, 'conflict.txt'), 'remote\n');
    await git(seed, ['add', 'conflict.txt']);
    await git(seed, ['-c', 'commit.gpgSign=false', 'commit', '-m', 'remote conflict']);
    await git(seed, ['push']);
    await writeFile(path.join(worker, 'conflict.txt'), 'local\n');
    await git(worker, ['add', 'conflict.txt']);
    await git(worker, ['-c', 'commit.gpgSign=false', 'commit', '-m', 'local conflict']);

    const error = await syncRepository(config, repository, worker).catch((err: unknown) => err);
    expect(error).toBeInstanceOf(Error);
    const code = (error as { code?: string }).code;
    expect(code).toBe('merge-paused');
  });

  it('skips when up to date', async () => {
    const { worker, repository, config } = await fixture();
    const sync = await syncRepository(config, repository, worker);
    expect(sync.skipped).toBe(true);
    expect(sync.skipReason).toBe('not-needed');
  });

  it('rejects when worktree is dirty', async () => {
    const { seed, worker, repository, config } = await fixture();
    await commitFile(seed, 'README.md', 'remote update\n', 'remote update');
    await git(seed, ['push']);
    await writeFile(path.join(worker, 'dirty.txt'), 'uncommitted\n');

    await expect(syncRepository(config, repository, worker)).rejects.toThrow('工作区不干净');
  });

  it('auto-stashes and restores local changes around a pull', async () => {
    const { seed, worker, repository, config } = await fixture();
    await commitFile(seed, 'README.md', 'remote update\n', 'remote update');
    await git(seed, ['push']);
    // 本地未提交改动
    await writeFile(path.join(worker, 'wip.txt'), 'work in progress\n');

    const pull = await pullRepository(config, repository, worker, { stashFirst: true });
    expect(pull.skipped).toBe(false);
    expect(pull.status.behind).toBe(0);
    // 拉取完成后，本地改动被自动恢复
    expect(await git(worker, ['status', '--porcelain', '--', 'wip.txt'])).toContain('?? wip.txt');
    // stash 列表应已清空（pop 恢复后无残留）
    const stashes = await git(worker, ['stash', 'list']);
    expect(stashes).toBe('');
  });

  it('auto-stashes around a diverged sync', async () => {
    const { seed, worker, repository, config } = await fixture();
    await commitFile(seed, 'README.md', 'remote change\n', 'remote change');
    await git(seed, ['push']);
    await commitFile(worker, 'local.txt', 'local change\n', 'local change');
    await writeFile(path.join(worker, 'wip.txt'), 'work in progress\n');

    const sync = await syncRepository(config, repository, worker, { stashFirst: true });
    expect(sync.skipped).toBe(false);
    expect(sync.status.ahead).toBe(0);
    // 改动被恢复
    expect(await git(worker, ['status', '--porcelain', '--', 'wip.txt'])).toContain('?? wip.txt');
    expect(await git(worker, ['stash', 'list'])).toBe('');
  });

  it('rebase produces a linear history without a merge commit', async () => {
    const { remote, seed, worker, repository, config } = await fixture();
    await commitFile(seed, 'README.md', 'remote change\n', 'remote change');
    await git(seed, ['push']);
    const localHead = await commitFile(worker, 'local.txt', 'local change\n', 'local change');

    const sync = await syncRepository(config, repository, worker, { rebase: true });
    expect(sync.skipped).toBe(false);
    expect(sync.status.ahead).toBe(0);
    // rebase 后 HEAD 只有一个父提交（线性历史，无 merge commit）
    const parents = (await git(worker, ['rev-list', '--parents', '-n', '1', 'HEAD'])).split(/\s+/);
    expect(parents).toHaveLength(2); // HEAD + 一个父
    // 本地提交内容仍在（rebase 重放后 hash 变化，但内容保留）
    expect(await git(worker, ['show', 'HEAD:local.txt'])).toBe('local change');
    // 远端已推送
    expect(await git(remote, ['rev-parse', 'refs/heads/master'])).toBe(await git(worker, ['rev-parse', 'HEAD']));
    expect(localHead).not.toBe(await git(worker, ['rev-parse', 'HEAD']));
  });

  it('restores the auto-stash even when integration pauses on conflict', async () => {    const { seed, worker, repository, config } = await fixture();
    // 制造冲突：两边改同一文件同一位置
    await writeFile(path.join(seed, 'conflict.txt'), 'remote\n');
    await git(seed, ['add', 'conflict.txt']);
    await git(seed, ['-c', 'commit.gpgSign=false', 'commit', '-m', 'remote conflict']);
    await git(seed, ['push']);
    await writeFile(path.join(worker, 'conflict.txt'), 'local\n');
    await git(worker, ['add', 'conflict.txt']);
    await git(worker, ['-c', 'commit.gpgSign=false', 'commit', '-m', 'local conflict']);
    // 另有未提交改动，勾选 Auto Stash
    await writeFile(path.join(worker, 'wip.txt'), 'work in progress\n');

    const error = await pullRepository(config, repository, worker, { stashFirst: true }).catch((err: unknown) => err);
    expect(error).toBeInstanceOf(Error);
    expect((error as { code?: string }).code).toBe('merge-paused');
    // 关键：冲突暂停时，用户的未提交改动仍被恢复到工作区（在 stash 列表，非丢失）
    expect(await git(worker, ['stash', 'list'])).not.toBe('');
  });

  it('auto-stash 已生成但 Fetch 失败：改动必须回到工作区', async () => {
    const { root, worker, repository, config } = await fixture();
    await writeFile(path.join(worker, 'wip.txt'), 'work in progress\n');
    await writeFile(path.join(worker, 'README.md'), 'local edit\n');
    // 远端点到一个不存在的路径，Fetch 必然失败——此时 Auto Stash 已经生成。
    await git(worker, ['remote', 'set-url', 'origin', path.join(root, 'gone.git')]);

    const error = await pullRepository(config, repository, worker, { stashFirst: true }).catch((err: unknown) => err);
    expect(error).toBeInstanceOf(Error);
    // 报错可以是任何 Git 失败，但工作区必须还是用户原来那份，stash 列表里不留东西。
    expect(await git(worker, ['status', '--porcelain', '--', 'wip.txt'])).toContain('?? wip.txt');
    expect(await readFile(path.join(worker, 'README.md'), 'utf8')).toBe('local edit\n');
    expect(await git(worker, ['stash', 'list'])).toBe('');
  });

  it('同步推送失败时也不把改动留在 stash 里', async () => {
    const { root, seed, worker, repository, config } = await fixture();
    await commitFile(seed, 'README.md', 'remote change\n', 'remote change');
    await git(seed, ['push']);
    await commitFile(worker, 'local.txt', 'local\n', 'local');
    await writeFile(path.join(worker, 'wip.txt'), 'work in progress\n');
    // Fetch 能通、Push 不通：这是「合并已经落库、只是没推上去」的真实情形。
    await git(worker, ['remote', 'set-url', '--push', 'origin', path.join(root, 'gone.git')]);

    const error = await syncRepository(config, repository, worker, { stashFirst: true }).catch((err: unknown) => err);
    expect(error).toBeInstanceOf(Error);
    expect(await git(worker, ['status', '--porcelain', '--', 'wip.txt'])).toContain('?? wip.txt');
    expect(await git(worker, ['stash', 'list'])).toBe('');
  });
});
