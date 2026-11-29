import { execFile } from 'node:child_process';
import { appendFile, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { afterEach, describe, expect, it } from 'vitest';
import type { RepositoriesConfig, RepositoryConfig } from '../../shared/contracts.js';
import { pullBranches, pullBranchesPlan } from './pull-branches.js';

const execFileAsync = promisify(execFile);
const temporaryDirectories: string[] = [];

interface Fixture {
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

/**
 * 远端有 master 与 dev 两条线；worker 克隆后，seed 又各往两条线补了一笔并推上去，
 * worker `fetch` 后本地 master / dev 都落后 1 个提交，当前停在 dev（跟踪 origin/dev）。
 * 这正是「多分支 Pull」要处理的最常见形态：当前分支能与远端快进，主分支也能。
 */
async function fixture(): Promise<Fixture> {
  const root = await mkdtemp(path.join(os.tmpdir(), 'git-fleet-pull-branches-'));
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
  await git(seed, ['branch', 'dev']);
  await git(seed, ['push', '-u', 'origin', 'dev']);

  await execFileAsync('/usr/bin/git', ['clone', remote, worker]);
  await git(worker, ['config', 'user.name', 'Git Fleet Test']);
  await git(worker, ['config', 'user.email', 'git-fleet@example.test']);
  await git(worker, ['checkout', '-b', 'dev', '--track', 'origin/dev']);

  // 另一台机器往前走了两笔：worker fetch 后看到落后。
  await git(seed, ['checkout', 'master']);
  await commitFile(seed, 'master.txt', 'master work\n', 'master work');
  await git(seed, ['push', 'origin', 'master']);
  await git(seed, ['checkout', 'dev']);
  await commitFile(seed, 'dev.txt', 'dev work\n', 'dev work');
  await git(seed, ['push', 'origin', 'dev']);
  await git(worker, ['fetch', 'origin']);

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

afterEach(async () => {
  while (temporaryDirectories.length) {
    const directory = temporaryDirectories.pop();
    if (directory) await rm(directory, { recursive: true, force: true });
  }
});

/**
 * 远端主分支改名后的形态：远端只有 main，本地仍叫 master，upstream 是 origin/main。
 * 这是真实仓库最常见的一种「本地明明落后、按同名远端分支却查不到」的情况。
 */
async function renamedDefaultBranchFixture(): Promise<Fixture> {
  const base = await fixture();
  const { worker, seed, remote } = base;
  // 先让 dev / master 都追平，测试只关注改名后新增那一笔。
  await git(worker, ['merge', '--ff-only', 'origin/dev']);
  await git(worker, ['checkout', '-q', 'master']);
  await git(worker, ['merge', '--ff-only', 'origin/master']);
  await git(worker, ['checkout', '-q', 'dev']);
  // 远端 master → main，并把 bare 的 HEAD 一起改掉，才能删掉旧的 master。
  await git(seed, ['branch', '-m', 'master', 'main']);
  await git(seed, ['push', 'origin', 'main']);
  await git(remote, ['symbolic-ref', 'HEAD', 'refs/heads/main']);
  await git(seed, ['push', 'origin', '--delete', 'master']);
  // worker 本地分支名仍是 master，改跟踪 origin/main。
  await git(worker, ['fetch', '--prune', 'origin']);
  // 远端改名后 origin/HEAD 也要跟着指向 main，否则读到的默认分支仍是已删除的 master。
  await git(worker, ['remote', 'set-head', 'origin', 'main']);
  await git(worker, ['checkout', '-q', 'master']);
  await git(worker, ['branch', '--set-upstream-to=origin/main', 'master']);
  // 远端再往前走一笔，worker fetch 后 master 落后 1。
  await git(seed, ['checkout', '-q', 'main']);
  await commitFile(seed, 'renamed-main.txt', 'renamed\n', 'renamed main work');
  await git(seed, ['push', 'origin', 'main']);
  await git(worker, ['fetch', 'origin']);
  return base;
}

describe('pullBranchesPlan', () => {
  it('按档位挑出当前分支与主分支，分别标 pull 与 fast-forward，并算出落后数', async () => {
    const { config, repository } = await fixture();
    const plan = await pullBranchesPlan(config, repository, ['current', 'default', 'dev']);

    expect(plan.blocker).toBeNull();
    expect(plan.currentBranch).toBe('dev');
    expect(plan.branches.find((branch) => branch.name === 'dev')).toMatchObject({
      strategy: 'pull',
      behind: 1,
      blocker: null,
    });
    expect(plan.branches.find((branch) => branch.name === 'master')).toMatchObject({
      strategy: 'fast-forward',
      behind: 1,
      blocker: null,
    });
    // 两条分支都落后，都要拉。
    expect(plan.pending).toBe(2);
  });

  it('工作区不干净只挡当前分支那一条，非当前分支仍可快进', async () => {
    const { worker, config, repository } = await fixture();
    await appendFile(path.join(worker, 'README.md'), 'dirty\n');

    const plan = await pullBranchesPlan(config, repository, ['current', 'default']);
    // 当前分支走标准 Pull，脏工作区不能合并。
    expect(plan.branches.find((branch) => branch.name === 'dev')?.blocker).toContain('工作区有未提交改动');
    // 主分支只做 ref 快进、不碰工作区，不受影响。
    expect(plan.branches.find((branch) => branch.name === 'master')?.blocker).toBeNull();
    expect(plan.pending).toBe(1);
  });

  it('开启自动 Stash 后，落后的脏当前分支仍可规划', async () => {
    const { worker, config, repository } = await fixture();
    await appendFile(path.join(worker, 'README.md'), 'dirty-before-stash\n');

    const plan = await pullBranchesPlan(config, repository, ['current', 'default'], { stashFirst: true });
    expect(plan.branches.find((branch) => branch.name === 'dev')).toMatchObject({ behind: 1, blocker: null });
    expect(plan.pending).toBe(2);
  });

  it('工作区不干净但当前分支已是最新时不误标为阻塞', async () => {
    const { worker, config, repository } = await fixture();
    // 当前 dev 先追上远端，再制造未提交改动；此时它没有可拉内容，不应显示脏工作区阻塞。
    await git(worker, ['merge', '--ff-only', 'origin/dev']);
    await appendFile(path.join(worker, 'README.md'), 'dirty-but-current\n');

    const plan = await pullBranchesPlan(config, repository, ['current', 'default']);
    expect(plan.branches.find((branch) => branch.name === 'dev')).toMatchObject({ behind: 0, blocker: null });
    // 主分支仍落后，批次只应把 master 算作待拉取。
    expect(plan.branches.find((branch) => branch.name === 'master')).toMatchObject({ behind: 1, blocker: null });
    expect(plan.pending).toBe(1);
  });

  it('Detached HEAD 时当前分支档位给出跳过原因，主分支照常', async () => {
    const { worker, config, repository } = await fixture();
    await git(worker, ['checkout', '-q', '--detach']);

    const plan = await pullBranchesPlan(config, repository, ['current', 'default']);
    expect(plan.currentBranch).toBeNull();
    expect(plan.skipped.some((item) => item.name === '当前分支')).toBe(true);
    expect(plan.branches.map((branch) => branch.name)).toEqual(['master']);
  });

  it('本地与远端已分叉的非当前分支在预检里直接标阻塞', async () => {
    const { worker, config, repository } = await fixture();
    // 在 master 上补一笔本地提交再切回 dev：master 变成 ahead 1 / behind 1。
    await git(worker, ['checkout', '-q', 'master']);
    await commitFile(worker, 'local-master.txt', 'local\n', 'local master work');
    await git(worker, ['checkout', '-q', 'dev']);

    const plan = await pullBranchesPlan(config, repository, ['default']);
    expect(plan.branches.find((branch) => branch.name === 'master')?.blocker).toBe('本地与远端已分叉，需手动处理');
  });

  it('禁用 fetch 的仓库整体阻塞', async () => {
    const { config, repository } = await fixture();
    const blocked = { ...repository, capabilities: { ...repository.capabilities, fetch: false } };
    const plan = await pullBranchesPlan(config, blocked, ['current', 'default', 'dev']);
    expect(plan.blocker).toBe('仓库配置禁止 fetch 操作');
  });

  it('本地 master 跟踪 origin/main 时按 upstream 算落后，主分支档位也能命中', async () => {
    const { config, repository } = await renamedDefaultBranchFixture();
    const plan = await pullBranchesPlan(config, repository, ['current', 'default', 'dev']);

    expect(plan.blocker).toBeNull();
    expect(plan.currentBranch).toBe('master');
    // 关键回归：远端没有 origin/master，但 origin/main 落后 1，不能因此判成 0。
    expect(plan.branches.find((branch) => branch.name === 'master')).toMatchObject({
      strategy: 'pull',
      behind: 1,
      blocker: null,
    });
    // 主分支档位按 upstream 认出 master，不会因为本地没有 main 就跳过；也不重复列两行。
    expect(plan.branches.filter((branch) => branch.name === 'master')).toHaveLength(1);
    expect(plan.skipped.some((item) => item.name === '主分支')).toBe(false);
    expect(plan.pending).toBe(1);
  });

  it('当前分支是 dev 时，主分支档位仍会独立选中本地 master', async () => {
    const { worker, config, repository } = await renamedDefaultBranchFixture();
    // 当前停在 dev：default 档不能再靠 current 档兜底，必须自己选出 master。
    await git(worker, ['checkout', '-q', 'dev']);

    const plan = await pullBranchesPlan(config, repository, ['default']);
    expect(plan.currentBranch).toBe('dev');
    expect(plan.branches.map((branch) => branch.name)).toEqual(['master']);
    expect(plan.branches[0]).toMatchObject({ strategy: 'fast-forward', behind: 1, blocker: null });
    expect(plan.skipped).toEqual([]);
    expect(plan.pending).toBe(1);
  });

  it('本地没有 main / master 时，主分支档位按 upstream 认出跟踪 origin/main 的分支', async () => {
    const { worker, config, repository } = await renamedDefaultBranchFixture();
    // 连名字都改了：本地只剩 trunk，跟踪的仍是 origin/main。
    await git(worker, ['branch', '-m', 'master', 'trunk']);

    const plan = await pullBranchesPlan(config, repository, ['default']);
    expect(plan.currentBranch).toBe('trunk');
    expect(plan.branches.map((branch) => branch.name)).toEqual(['trunk']);
    // 它是当前分支，所以走标准 Pull 而不是纯 ref 快进。
    expect(plan.branches[0]).toMatchObject({ strategy: 'pull', behind: 1, blocker: null });
    expect(plan.skipped).toEqual([]);
    expect(plan.pending).toBe(1);
  });
});

describe('pullBranches', () => {
  it('先快进非当前分支，再拉当前分支，两条本地 ref 都追上远端', async () => {
    const { worker, remote, config, repository } = await fixture();
    const output = await pullBranches(config, repository, worker, { branches: ['dev', 'master'] });

    // 非当前分支（master）排在当前分支（dev）前面执行。
    expect(output.branches.map((branch) => [branch.name, branch.state])).toEqual([
      ['master', 'pulled'],
      ['dev', 'pulled'],
    ]);
    expect(await git(worker, ['rev-parse', 'master'])).toBe(await git(remote, ['rev-parse', 'refs/heads/master']));
    expect(await git(worker, ['rev-parse', 'dev'])).toBe(await git(remote, ['rev-parse', 'refs/heads/dev']));
    expect(output.summary).toContain('已更新');
  });

  it('分叉的非当前分支被远端拒绝，本地 ref 一步没动，其余分支照常', async () => {
    const { worker, remote, config, repository } = await fixture();
    // 让 master 分叉：本地补一笔，远端还有一笔未合入。
    await git(worker, ['checkout', '-q', 'master']);
    const localMaster = await commitFile(worker, 'local-master.txt', 'local\n', 'local master work');
    await git(worker, ['checkout', '-q', 'dev']);

    const output = await pullBranches(config, repository, worker, { branches: ['dev', 'master'] });
    expect(output.branches.find((branch) => branch.name === 'master')?.state).toBe('failed');
    expect(output.branches.find((branch) => branch.name === 'master')?.message).toContain('分叉');
    // 被拒的分支没被强制覆盖，仍是本地那笔提交。
    expect(await git(worker, ['rev-parse', 'master'])).toBe(localMaster);
    // 同一次里当前分支（dev）不受影响，仍然拉成功。
    expect(output.branches.find((branch) => branch.name === 'dev')?.state).toBe('pulled');
    expect(await git(worker, ['rev-parse', 'dev'])).toBe(await git(remote, ['rev-parse', 'refs/heads/dev']));
  });

  it('ffOnly 勾选时，当前分支分叉直接失败且不产生合并提交，非当前分支仍可快进', async () => {
    const { worker, remote, config, repository } = await fixture();
    // 当前分支 dev 分叉：本地补一笔，远端还有一笔未合入。
    const localDev = await commitFile(worker, 'local-dev.txt', 'local\n', 'local dev work');

    const output = await pullBranches(config, repository, worker, { branches: ['dev', 'master'], ffOnly: true });
    const dev = output.branches.find((branch) => branch.name === 'dev');
    expect(dev?.state).toBe('failed');
    expect(dev?.message).toContain('只允许快进');
    // 当前分支一步没动，也没有合并提交。
    expect(await git(worker, ['rev-parse', 'dev'])).toBe(localDev);
    // 非当前分支不受影响，照常快进。
    expect(output.branches.find((branch) => branch.name === 'master')?.state).toBe('pulled');
    expect(await git(worker, ['rev-parse', 'master'])).toBe(await git(remote, ['rev-parse', 'refs/heads/master']));
  });

  it('rebase 选项让当前分支线性整合，不产生合并提交', async () => {
    const { worker, config, repository } = await fixture();
    // 当前分支 dev 分叉：本地补一笔，远端还有一笔未合入。
    await commitFile(worker, 'local-rebase.txt', 'local\n', 'local rebase work');

    const output = await pullBranches(config, repository, worker, { branches: ['dev'], rebase: true });
    expect(output.branches.find((branch) => branch.name === 'dev')?.state).toBe('pulled');
    const parents = (await git(worker, ['rev-list', '--parents', '-n', '1', 'HEAD'])).split(/\s+/);
    expect(parents).toHaveLength(2);
    expect(await git(worker, ['show', 'HEAD:local-rebase.txt'])).toBe('local');
  });

  it('已经是最新的分支记为 up-to-date，不重复拉', async () => {
    const { worker, config, repository } = await fixture();
    await pullBranches(config, repository, worker, { branches: ['dev', 'master'] });

    const again = await pullBranches(config, repository, worker, { branches: ['dev', 'master'] });
    expect(again.branches.map((branch) => branch.state)).toEqual(['up-to-date', 'up-to-date']);
    expect(again.summary).toContain('已是最新');
  });

  it('请求里包含本地不存在的分支时记为 skipped，不抛错', async () => {
    const { worker, config, repository } = await fixture();
    const output = await pullBranches(config, repository, worker, { branches: ['release-nope'] });
    expect(output.branches[0]).toMatchObject({ name: 'release-nope', state: 'skipped' });
    expect(output.branches[0]?.message).toBe('本地没有这条分支');
  });

  it('非当前分支跟踪 origin/main 时按 upstream 快进，不新建同名 main', async () => {
    const { worker, remote, config, repository } = await renamedDefaultBranchFixture();
    // 当前分支切回 dev，让 master 走「非当前分支只快进 ref」那条路。
    await git(worker, ['checkout', '-q', 'dev']);

    const output = await pullBranches(config, repository, worker, { branches: ['master'] });
    expect(output.branches[0]).toMatchObject({ name: 'master', state: 'pulled' });
    expect(await git(worker, ['rev-parse', 'master'])).toBe(await git(remote, ['rev-parse', 'refs/heads/main']));
    // 只更新既有本地分支，不凭空创建 main。
    expect(await git(worker, ['branch', '--list', 'main'])).toBe('');
    expect(await git(worker, ['rev-parse', '--abbrev-ref', 'master@{upstream}'])).toBe('origin/main');
  });
});
