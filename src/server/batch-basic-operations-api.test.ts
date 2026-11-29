import { execFile } from 'node:child_process';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { afterEach, expect, it, vi } from 'vitest';

/**
 * 普通批量 Fetch / Pull / Push 的接口级回归。
 *
 * 三类入口共用批量队列，但安全边界不同：Fetch 不碰工作区，Pull 只处理当前分支，
 * Push 只推已有提交。这里用独立 bare remote 造出「远端领先」「本地领先」两种现场，
 * 直接验证批次完成后远端/本地 ref 的落点，而不是只看按钮计数。
 */

const temporaryDirectories: string[] = [];
const execute = promisify(execFile);

async function git(cwd: string, args: string[]): Promise<string> {
  const output = await execute('git', ['-C', cwd, ...args], { env: { ...process.env, GIT_TERMINAL_PROMPT: '0' } });
  return output.stdout.trim();
}

async function createRepository(root: string, name: string): Promise<{ cwd: string; remote: string }> {
  const cwd = path.join(root, 'repos', name);
  const remote = path.join(root, `${name}.git`);
  await execute('git', ['init', '--bare', '-q', '--initial-branch=main', remote]);
  await execute('git', ['init', '-q', '-b', 'main', cwd]);
  await git(cwd, ['config', 'user.name', 'Batch Basic Test']);
  await git(cwd, ['config', 'user.email', 'batch-basic@example.test']);
  await writeFile(path.join(cwd, 'README.md'), 'base\n');
  await git(cwd, ['add', '.']);
  await git(cwd, ['-c', 'commit.gpgSign=false', 'commit', '-qm', 'base']);
  await git(cwd, ['remote', 'add', 'origin', remote]);
  await git(cwd, ['push', '-q', '-u', 'origin', 'main']);
  return { cwd, remote };
}

async function cloneRemote(remote: string, target: string): Promise<string> {
  await execute('git', ['clone', '-q', remote, target]);
  const cwd = target;
  await git(cwd, ['config', 'user.name', 'Seed']);
  await git(cwd, ['config', 'user.email', 'seed@example.test']);
  return cwd;
}

async function startApp(root: string, names: string[]) {
  vi.stubEnv('GIT_FLEET_HOME', path.join(root, 'home'));
  vi.stubEnv('GIT_FLEET_CLAUDE_HOME', path.join(root, 'claude'));
  vi.stubEnv('GIT_FLEET_CODEX_HOME', path.join(root, 'codex'));
  vi.stubEnv('GIT_FLEET_PORT', '8791');
  vi.resetModules();
  const { buildApp } = await import('./app.js');
  const app = await buildApp();
  const host = { host: '127.0.0.1:8791' };
  const token = (await app.inject({ method: 'GET', url: '/api/session', headers: host })).json().token;
  const headers = { ...host, 'x-git-fleet-token': token };
  const registeredRoot = await app.inject({ method: 'POST', url: '/api/repository-roots', headers, payload: { path: path.join(root, 'repos') } });
  const ids: Record<string, string> = {};
  for (const name of names) {
    const registered = await app.inject({
      method: 'POST',
      url: '/api/repositories',
      headers,
      payload: { rootId: registeredRoot.json().rootId, relativePath: name, name, group: 'Tests', tags: [] },
    });
    expect(registered.statusCode).toBe(201);
    ids[name] = registered.json().id;
  }
  return {
    app,
    headers,
    ids,
    start: (payload: Record<string, unknown>) => app.inject({ method: 'POST', url: '/api/batches', headers, payload }),
    async awaitBatch(batchId: string) {
      for (let attempt = 0; attempt < 200; attempt += 1) {
        const current = await app.inject({ method: 'GET', url: '/api/operations', headers });
        const batch = current.json().batches.find((item: { id: string }) => item.id === batchId);
        if (batch?.state === 'completed') return batch;
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
      throw new Error('批次未在预期时间内完成');
    },
    operations: async () => (await app.inject({ method: 'GET', url: '/api/operations', headers })).json().operations,
  };
}

afterEach(async () => {
  vi.unstubAllEnvs();
  while (temporaryDirectories.length) {
    const directory = temporaryDirectories.pop();
    if (directory) await rm(directory, { recursive: true, force: true });
  }
});

it('普通批量 Fetch 更新远端跟踪分支', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'fleet-batch-basic-fetch-'));
  temporaryDirectories.push(root);
  const { cwd } = await createRepository(root, 'fetch-alpha');
  const seed = await cloneRemote(path.join(root, 'fetch-alpha.git'), path.join(root, 'fetch-seed'));
  await writeFile(path.join(seed, 'remote.txt'), 'remote\n');
  await git(seed, ['add', 'remote.txt']);
  await git(seed, ['-c', 'commit.gpgSign=false', 'commit', '-qm', 'remote move']);
  await git(seed, ['push', '-q', 'origin', 'main']);
  const remoteHead = await git(seed, ['rev-parse', 'HEAD']);
  const { app, headers, ids, start, awaitBatch } = await startApp(root, ['fetch-alpha']);

  const started = await start({ type: 'fetch', repositoryIds: [ids['fetch-alpha']] });
  expect(started.statusCode).toBe(202);
  const batch = await awaitBatch(started.json().batch.id);
  expect(batch).toMatchObject({ type: 'fetch', success: 1, failed: 0 });
  expect(await git(cwd, ['rev-parse', 'origin/main'])).toBe(remoteHead);
  expect((await app.inject({ method: 'GET', url: '/api/operations', headers })).json().operations).toContainEqual(
    expect.objectContaining({ type: 'fetch', state: 'success' }),
  );
});

it('普通批量 Pull 只拉当前分支并更新工作区', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'fleet-batch-basic-pull-'));
  temporaryDirectories.push(root);
  const { cwd } = await createRepository(root, 'pull-alpha');
  const seed = await cloneRemote(path.join(root, 'pull-alpha.git'), path.join(root, 'pull-seed'));
  await writeFile(path.join(seed, 'remote.txt'), 'remote\n');
  await git(seed, ['add', 'remote.txt']);
  await git(seed, ['-c', 'commit.gpgSign=false', 'commit', '-qm', 'remote move']);
  await git(seed, ['push', '-q', 'origin', 'main']);
  const remoteHead = await git(seed, ['rev-parse', 'HEAD']);
  const { ids, start, awaitBatch } = await startApp(root, ['pull-alpha']);

  const started = await start({ type: 'pull', repositoryIds: [ids['pull-alpha']] });
  expect(started.statusCode).toBe(202);
  const batch = await awaitBatch(started.json().batch.id);
  expect(batch).toMatchObject({ type: 'pull', success: 1, failed: 0 });
  expect(await git(cwd, ['rev-parse', 'HEAD'])).toBe(remoteHead);
});

it('普通批量 Push 把本地提交推到远端', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'fleet-batch-basic-push-'));
  temporaryDirectories.push(root);
  const { cwd, remote } = await createRepository(root, 'push-alpha');
  await writeFile(path.join(cwd, 'local.txt'), 'local\n');
  await git(cwd, ['add', 'local.txt']);
  await git(cwd, ['-c', 'commit.gpgSign=false', 'commit', '-qm', 'local move']);
  const localHead = await git(cwd, ['rev-parse', 'HEAD']);
  const { ids, start, awaitBatch } = await startApp(root, ['push-alpha']);

  const started = await start({ type: 'push', repositoryIds: [ids['push-alpha']] });
  expect(started.statusCode).toBe(202);
  const batch = await awaitBatch(started.json().batch.id);
  expect(batch).toMatchObject({ type: 'push', success: 1, failed: 0 });
  expect(await git(remote, ['rev-parse', 'refs/heads/main'])).toBe(localHead);
});
