import { execFile, spawn } from 'node:child_process';
import { appendFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { afterEach, expect, it, vi } from 'vitest';
import type { ActivityFeedData, RepositoryConfig } from '../shared/contracts.js';

const execute = promisify(execFile);
let root: string | undefined;
afterEach(async () => {
  vi.unstubAllEnvs();
  vi.resetModules();
  if (root) await rm(root, { recursive: true, force: true });
});

const hoursAgo = (hours: number): Date => new Date(Date.now() - hours * 60 * 60 * 1000);

/** 用 fast-import 快速造 N 条提交（逐条改同一文件，时间一分钟一条、都在窗口内）。 */
function importLinearCommits(directory: string, count: number): Promise<void> {
  const newest = Math.floor((Date.now() - 60_000) / 1000);
  const lines: string[] = [];
  for (let index = 0; index < count; index += 1) {
    const message = 'bulk commit ' + index;
    const at = newest - (count - 1 - index) * 60;
    const content = 'state ' + index;
    lines.push('commit refs/heads/main');
    lines.push(`committer Bulk <bulk@example.test> ${at} +0000`);
    lines.push('data ' + Buffer.byteLength(message));
    lines.push(message);
    lines.push('M 100644 inline note.txt');
    lines.push('data ' + Buffer.byteLength(content));
    lines.push(content);
    lines.push('');
  }
  return new Promise((resolve, reject) => {
    const child = spawn('git', ['-C', directory, 'fast-import', '--quiet']);
    child.on('error', reject);
    child.on('close', (code) => (code === 0 ? resolve() : reject(new Error('fast-import exit ' + code))));
    child.stdin.end(lines.join('\n'));
  });
}


async function commitAt(directory: string, message: string, at: Date, author = { name: 'Me', email: 'me@example.test' }): Promise<void> {
  await writeFile(path.join(directory, 'note.txt'), message + '\n', { flag: 'a' });
  await execute('git', ['-C', directory, 'add', '.']);
  await execute('git', [
    '-C', directory,
    '-c', 'user.name=' + author.name,
    '-c', 'user.email=' + author.email,
    '-c', 'commit.gpgsign=false',
    'commit', '-qm', message,
  ], {
    env: {
      ...process.env,
      GIT_AUTHOR_DATE: at.toISOString(),
      GIT_COMMITTER_DATE: at.toISOString(),
    },
  });
}

function operation(overrides: Record<string, unknown>): Record<string, unknown> {
  return {
    id: 'op-' + Math.random().toString(16).slice(2),
    batchId: null,
    repositoryId: 'alpha',
    repositoryName: 'alpha',
    type: 'push',
    state: 'success',
    startedAt: hoursAgo(1).toISOString(),
    finishedAt: hoursAgo(1).toISOString(),
    durationMs: 1200,
    message: '已推送',
    details: null,
    ...overrides,
  };
}

it('动态接口按范围、仓库、作者筛选，并分页返回提交与操作', async () => {
  root = await mkdtemp(path.join(os.tmpdir(), 'mf-activity-api-'));
  for (const [variable, directory] of [
    ['GIT_FLEET_HOME', 'fleet'], ['GIT_FLEET_CLAUDE_HOME', 'claude'], ['GIT_FLEET_CODEX_HOME', 'codex'],
  ]) vi.stubEnv(variable, path.join(root, directory));
  vi.stubEnv('GIT_FLEET_PORT', '8787');
  vi.resetModules();

  const repositories: RepositoryConfig[] = [];
  const makeRepo = async (name: string, identity: { name: string; email: string }) => {
    const directory = path.join(root!, name);
    await mkdir(directory);
    await execute('git', ['-C', directory, 'init', '-q', '-b', 'main']);
    await execute('git', ['-C', directory, 'config', 'user.name', identity.name]);
    await execute('git', ['-C', directory, 'config', 'user.email', identity.email]);
    await execute('git', ['-C', directory, 'config', 'commit.gpgsign', 'false']);
    repositories.push({
      id: name, name, root: 'fixture', path: directory, group: 'Demo', enabled: true, pinned: false,
      order: 0, tags: [], aiCommitPolicy: 'disabled',
      capabilities: { fetch: true, pull: true, push: true, stage: true, commit: true, stash: true },
    });
    return directory;
  };

  const alpha = await makeRepo('alpha', { name: 'Me', email: 'me@example.test' });
  // 同一个人的第二个身份：按仓库配置不同邮箱时，「只看我」也要认。
  const beta = await makeRepo('beta', { name: 'Me (work)', email: 'me-work@example.test' });
  await commitAt(alpha, 'alpha recent', hoursAgo(1));
  await commitAt(alpha, 'alpha grouped', hoursAgo(2));
  await commitAt(alpha, 'alpha ten days', hoursAgo(24 * 10));
  await commitAt(alpha, 'alpha outsider', hoursAgo(12), { name: 'Outsider', email: 'outsider@example.test' });
  await commitAt(beta, 'beta three days', hoursAgo(24 * 3), { name: 'Me (work)', email: 'me-work@example.test' });
  await commitAt(beta, 'beta forty days', hoursAgo(24 * 40), { name: 'Me (work)', email: 'me-work@example.test' });

  // 空仓库不算坏仓库；目录不存在才算读不到。
  const empty = await makeRepo('empty', { name: 'Me', email: 'me@example.test' });
  void empty;
  repositories.push({
    ...repositories[0]!, id: 'missing', name: 'missing', path: path.join(root!, 'missing-directory'), order: 3,
  });

  const globalConfig = path.join(root, 'gitconfig');
  await writeFile(globalConfig, '[user]\n\tname = Me\n\temail = me@example.test\n');
  vi.stubEnv('GIT_CONFIG_GLOBAL', globalConfig);
  const { updateRepositories } = await import('./config/store.js');
  await updateRepositories(() => ({
    version: 1,
    settings: { roots: {}, defaultRemote: 'origin', scanDepth: 2, localScanConcurrency: 2, networkConcurrency: 2 },
    repositories,
  }));

  // 操作日志：自动 Fetch 成功不进动态；失败的 Fetch 要留下；提交本身交给提交卡。
  const records = [
    operation({ id: 'push-recent', repositoryId: 'alpha', repositoryName: 'alpha', type: 'push', state: 'success', finishedAt: hoursAgo(0.5).toISOString(), startedAt: hoursAgo(0.52).toISOString() }),
    operation({ id: 'fetch-ok', repositoryId: 'alpha', repositoryName: 'alpha', type: 'fetch', state: 'success', finishedAt: hoursAgo(0.3).toISOString() }),
    operation({ id: 'fetch-failed', repositoryId: 'beta', repositoryName: 'beta', type: 'fetch', state: 'failed', message: '连接超时', finishedAt: hoursAgo(24).toISOString() }),
    operation({ id: 'commit-op', repositoryId: 'alpha', repositoryName: 'alpha', type: 'commit', state: 'success', finishedAt: hoursAgo(1).toISOString() }),
    operation({ id: 'merge-beta', repositoryId: 'beta', repositoryName: 'beta', type: 'merge', state: 'success', finishedAt: hoursAgo(24 * 5).toISOString() }),
    operation({ id: 'batch-push-alpha', repositoryId: 'alpha', repositoryName: 'alpha', type: 'push', state: 'success', batchId: 'batch-1', message: '已推送 main', finishedAt: hoursAgo(0.62).toISOString() }),
    operation({ id: 'batch-push-beta', repositoryId: 'beta', repositoryName: 'beta', type: 'push', state: 'success', batchId: 'batch-1', message: '已推送 dev', finishedAt: hoursAgo(0.55).toISOString() }),
    operation({ id: 'push-old', repositoryId: 'alpha', repositoryName: 'alpha', type: 'push', state: 'success', finishedAt: hoursAgo(24 * 20).toISOString() }),
  ].sort((left, right) => String(left.finishedAt).localeCompare(String(right.finishedAt)));
  const operationsDirectory = path.join(root, 'fleet', '.data', 'operations');
  await mkdir(operationsDirectory, { recursive: true });
  await writeFile(
    path.join(operationsDirectory, 'operations-' + new Date().toISOString().slice(0, 10) + '.jsonl'),
    records.map((record) => JSON.stringify(record)).join('\n') + '\n',
  );

  const { buildApp } = await import('./app.js');
  const app = await buildApp();
  const get = (query = '') => app.inject({ method: 'GET', url: '/api/activity' + query, headers: { host: '127.0.0.1:8787' } });
  const selection = (ids: string[]) => '&repositoryIds=' + encodeURIComponent(JSON.stringify(ids));
  try {
    const all = await get();
    expect(all.statusCode).toBe(200);
    const data = all.json<ActivityFeedData>();
    expect(data.range).toMatchObject({ days: 15 });
    // 默认包含两个仓库近 15 天的提交（alpha 3 + beta 1）和 4 条操作事件
    // （push、批量推送、失败的 Fetch、beta 的 merge）；旧 push（20 天）在窗口外。
    expect(data.summary).toMatchObject({ commits: 5, operations: 4, repositories: 2 });
    expect(data.sources.commits.unreadable.count).toBe(1);
    expect(data.sources.commits.unreadable.names).toEqual(['missing']);
    expect(data.sources.operations.truncated).toBe(false);
    const ids = data.events.map((event) => event.id);
    expect(ids[0]).toBe('push-recent');
    expect(ids).toContain('fetch-failed');
    expect(ids).toContain('merge-beta');
    expect(ids).toContain('batch:batch-1');
    expect(ids).not.toContain('fetch-ok');
    expect(ids).not.toContain('commit-op');
    const group = data.events.find((event) => event.kind === 'commit-group' && event.repositoryId === 'alpha' && event.commits.length > 1);
    expect(group).toBeTruthy();
    const batch = data.events.find((event) => event.kind === 'operation-batch');
    expect(batch).toMatchObject({ type: 'push', state: 'success', successCount: 2, failedCount: 0 });
    expect(batch?.repositories.map((item) => item.repositoryId).sort()).toEqual(['alpha', 'beta']);

    const seven = (await get('?range=7')).json<ActivityFeedData>();
    expect(seven.summary.commits).toBe(4); // 十天前那条不在 7 天窗口
    expect(seven.summary.operations).toBe(4); // push、批量 push、失败 Fetch、5 天前的 merge 都在窗口

    const scope = (await get('?range=30' + selection(['beta']))).json<ActivityFeedData>();
    expect(scope.summary.commits).toBe(1);
    expect(scope.events.every((event) => event.kind === 'operation-batch'
      ? event.repositories.every((item) => item.repositoryId === 'beta')
      : event.repositoryId === 'beta')).toBe(true);
    expect(scope.sources.commits.scanned).toBe(1);

    const me = (await get('?author=me')).json<ActivityFeedData>();
    expect(me.summary.commits).toBe(4); // 三个全局身份 + beta 的工作邮箱；outsider 不算
    expect(me.summary.authors).toBe(2);
    // 操作是「我」在本应用里做的，不受作者筛选影响。
    expect(me.summary.operations).toBe(4);

    const oldRange = (await get('?range=365')).json<ActivityFeedData>();
    expect(oldRange.summary.commits).toBe(6); // 40 天前的 beta 提交也算进来

    // 分页：按游标逐页取，不重不漏，最后返回空页。
    const first = (await get('?limit=2')).json<ActivityFeedData>();
    expect(first.events).toHaveLength(2);
    expect(first.nextCursor).toBeTruthy();
    const second = (await get('?limit=2&cursor=' + encodeURIComponent(first.nextCursor!))).json<ActivityFeedData>();
    const firstIds = first.events.map((event) => event.id);
    expect(second.events.some((event) => firstIds.includes(event.id))).toBe(false);

    // 坏游标与非法参数：游标回落到第一页；仓库参数非法则 400，和热力图一致。
    const badCursor = (await get('?limit=2&cursor=broken')).json<ActivityFeedData>();
    expect(badCursor.events.map((event) => event.id)).toEqual(first.events.map((event) => event.id));
    expect((await get('?repositoryIds=' + encodeURIComponent('{}'))).statusCode).toBe(400);

    // 搜索：匹配提交消息/作者/仓库/操作文案，摘要跟着命中结果走。
    const searchedCommit = (await get('?q=' + encodeURIComponent('outsider'))).json<ActivityFeedData>();
    expect(searchedCommit.summary.commits).toBe(1);
    expect(searchedCommit.events).toHaveLength(1);
    const searchedAuthor = (await get('?q=' + encodeURIComponent('me-work@example.test'))).json<ActivityFeedData>();
    expect(searchedAuthor.summary.commits).toBe(1);
    const searchedOperation = (await get('?q=' + encodeURIComponent('推送'))).json<ActivityFeedData>();
    expect(searchedOperation.summary.operations).toBeGreaterThanOrEqual(1);
    expect(searchedOperation.events.every((event) => event.kind !== 'commit-group')).toBe(true);
    const noMatch = (await get('?q=' + encodeURIComponent('zzz-no-such-dynamic'))).json<ActivityFeedData>();
    expect(noMatch.events).toEqual([]);
    expect(noMatch.summary).toMatchObject({ commits: 0, operations: 0 });

    // 单仓扫描缓存必须按 refs 失效：新增提交后 refresh=1 要立即出现，不能吃旧缓存。
    await commitAt(alpha, 'alpha after cache', new Date(Date.now() - 30 * 60_000));
    const afterCache = (await get('?q=' + encodeURIComponent('after cache') + '&refresh=1')).json<ActivityFeedData>();
    expect(afterCache.summary.commits).toBe(1);
    expect(afterCache.events[0]).toMatchObject({ kind: 'commit-group' });

    // 操作日志缓存也要按文件签名失效：追加一条操作后 refresh=1 必须看到它。
    await appendFile(
      path.join(operationsDirectory, 'operations-' + new Date().toISOString().slice(0, 10) + '.jsonl'),
      JSON.stringify(operation({
        id: 'user-after-cache',
        repositoryId: 'alpha',
        repositoryName: 'alpha',
        type: 'tag',
        state: 'success',
        message: '已创建标签 cache-test',
        startedAt: new Date(Date.now() - 1000).toISOString(),
        finishedAt: new Date().toISOString(),
      })) + '\n',
    );
    const opsFresh = (await get('?q=' + encodeURIComponent('cache-test') + '&refresh=1')).json<ActivityFeedData>();
    expect(opsFresh.summary.operations).toBe(1);
    expect(opsFresh.events[0]).toMatchObject({ kind: 'operation' });

    // 缓存只在内存：清空后重新解析整段日志，结果必须与命中时一致。
    const { clearActivityCache } = await import('./activity/service.js');
    clearActivityCache();
    const rescan = (await get('?q=' + encodeURIComponent('cache-test') + '&refresh=1')).json<ActivityFeedData>();
    expect(rescan.summary.operations).toBe(1);

    // 整份重写不能被当成追加：日志按时间排序后覆盖写会让「变大」但前缀已变，
    // 只读尾巴就会把前半段新记录丢掉（验收夹具里正是这种写法）。
    const opsFile = path.join(operationsDirectory, 'operations-' + new Date().toISOString().slice(0, 10) + '.jsonl');
    const opsText = await readFile(opsFile, 'utf8');
    await writeFile(
      opsFile,
      JSON.stringify(operation({
        id: 'user-prepended',
        repositoryId: 'alpha',
        repositoryName: 'alpha',
        type: 'push',
        state: 'success',
        message: '已推送 prepend-test',
        startedAt: hoursAgo(6).toISOString(),
        finishedAt: hoursAgo(6).toISOString(),
      })) + '\n' + opsText,
    );
    const rewritten = (await get('?q=' + encodeURIComponent('prepend-test') + '&refresh=1')).json<ActivityFeedData>();
    expect(rewritten.summary.operations).toBe(1);

    // 引用指纹必须覆盖 tag：新建 tag 后 refresh=1 要立刻看到装饰，不能吃旧缓存。
    await execute('git', ['-C', alpha, 'tag', 'v-cache-probe']);
    const tagged = (await get('?q=' + encodeURIComponent('v-cache-probe') + '&refresh=1')).json<ActivityFeedData>();
    const taggedGroup = tagged.events.find((event) => event.kind === 'commit-group');
    expect(tagged.summary.commits).toBe(1);
    expect(taggedGroup?.commits?.some((commit) => commit.tags.includes('v-cache-probe'))).toBe(true);

    clearActivityCache();
    const rescannedCommits = (await get('?q=' + encodeURIComponent('alpha ten days') + '&refresh=1')).json<ActivityFeedData>();
    expect(rescannedCommits.summary.commits).toBe(1);

    // 引用指纹必须覆盖 refs/remotes：fetch 回来的提交要立刻出现在时间线里。
    const bare = path.join(root!, 'origin.git');
    await execute('git', ['init', '-q', '--bare', bare]);
    await execute('git', ['-C', alpha, 'remote', 'add', 'origin', bare]);
    await execute('git', ['-C', alpha, 'push', '-q', 'origin', 'main']);
    const mirror = path.join(root!, 'mirror');
    await execute('git', ['clone', '-q', bare, mirror]);
    await commitAt(mirror, 'remote only commit', hoursAgo(2), { name: 'Remote', email: 'remote@example.test' });
    await execute('git', ['-C', mirror, 'push', '-q', 'origin', 'main']);
    // 还没 fetch：本地没有这条提交，搜索必须是空的
    expect((await get('?q=' + encodeURIComponent('remote only commit') + '&refresh=1')).json<ActivityFeedData>().summary.commits).toBe(0);
    await execute('git', ['-C', alpha, 'fetch', '-q', 'origin']);
    const fetched = (await get('?q=' + encodeURIComponent('remote only commit') + '&refresh=1')).json<ActivityFeedData>();
    expect(fetched.summary.commits).toBe(1);

    // 引用被 gc 打包进 packed-refs 后仍然要能失效：只盯 refs/ 下的散文件会永远看不到新提交。
    await execute('git', ['-C', beta, 'gc', '-q', '--prune=now']);
    await get('?refresh=1');
    await commitAt(beta, 'beta after gc', hoursAgo(1));
    const afterGc = (await get('?q=' + encodeURIComponent('beta after gc') + '&refresh=1')).json<ActivityFeedData>();
    expect(afterGc.summary.commits).toBe(1);

    // 未来时间（时钟偏斜 / 手工 GIT_COMMITTER_DATE）不能进窗口：否则会顶到时间线第一条，
    // 并在 range.end 之外多出一个日期头。
    await commitAt(alpha, 'alpha from the future', new Date(Date.now() + 60 * 60_000));
    const future = (await get('?q=' + encodeURIComponent('from the future') + '&refresh=1')).json<ActivityFeedData>();
    expect(future.events).toEqual([]);
    expect(future.summary.commits).toBe(0);

    // 旧版本写下的操作记录可能没有 batchId 字段：失败的 Fetch 不能被当成批次丢掉。
    await appendFile(
      opsFile,
      JSON.stringify({
        ...operation({
          id: 'legacy-fetch',
          repositoryId: 'alpha',
          repositoryName: 'alpha',
          type: 'fetch',
          state: 'failed',
          message: 'legacy-fetch-message',
          startedAt: hoursAgo(2).toISOString(),
          finishedAt: hoursAgo(2).toISOString(),
        }),
        batchId: undefined,
      }) + '\n',
    );
    const legacy = (await get('?q=' + encodeURIComponent('legacy-fetch-message') + '&refresh=1')).json<ActivityFeedData>();
    expect(legacy.summary.operations).toBe(1);

    // 刷新参数绕过 15 秒缓存，仍然返回同一份结构。
    expect((await get('?refresh=1')).statusCode).toBe(200);
  } finally {
    await app.close();
  }
});

it('手动刷新后的时间线替换缓存，紧接的请求不再退回旧窗口', async () => {
  root = await mkdtemp(path.join(os.tmpdir(), 'mf-activity-refresh-'));
  for (const [variable, directory] of [
    ['GIT_FLEET_HOME', 'fleet'], ['GIT_FLEET_CLAUDE_HOME', 'claude'], ['GIT_FLEET_CODEX_HOME', 'codex'],
  ]) vi.stubEnv(variable, path.join(root, directory));
  vi.stubEnv('GIT_FLEET_PORT', '8789');
  vi.resetModules();

  const repositoryPath = path.join(root, 'alpha');
  await mkdir(repositoryPath);
  await execute('git', ['-C', repositoryPath, 'init', '-q', '-b', 'main']);
  const repository: RepositoryConfig = {
    id: 'alpha', name: 'alpha', root: 'fixture', path: repositoryPath, group: 'Demo', enabled: true, pinned: false,
    order: 0, tags: [], aiCommitPolicy: 'disabled',
    capabilities: { fetch: true, pull: true, push: true, stage: true, commit: true, stash: true },
  };
  const { updateRepositories } = await import('./config/store.js');
  await updateRepositories(() => ({
    version: 1,
    settings: { roots: {}, defaultRemote: 'origin', scanDepth: 2, localScanConcurrency: 2, networkConcurrency: 2 },
    repositories: [repository],
  }));

  const operationsDirectory = path.join(root, 'fleet', '.data', 'operations');
  await mkdir(operationsDirectory, { recursive: true });
  const logPath = path.join(operationsDirectory, 'operations-' + new Date().toISOString().slice(0, 10) + '.jsonl');
  const record = (id: string, hours: number) => operation({
    id,
    repositoryId: 'alpha',
    repositoryName: 'alpha',
    type: 'push',
    state: 'success',
    message: '已推送 ' + id,
    startedAt: hoursAgo(hours).toISOString(),
    finishedAt: hoursAgo(hours).toISOString(),
  });
  const writeLog = async (records: Array<Record<string, unknown>>) => {
    await writeFile(logPath, records.map((entry) => JSON.stringify(entry)).join('\n') + '\n');
  };
  await writeLog([record('recent', 1), record('middle', 2), record('oldest', 3)]);

  const { buildApp } = await import('./app.js');
  const app = await buildApp();
  const get = (query = '') => app.inject({ method: 'GET', url: '/api/activity' + query, headers: { host: '127.0.0.1:8789' } });
  try {
    const first = (await get('?limit=1&refresh=1')).json<ActivityFeedData>();
    expect(first.summary.operations).toBe(3);
    expect(first.events.map((event) => event.id)).toEqual(['recent']);

    // 整份重写日志：新增一条落在第一页与第二页之间的操作，前缀变了必须整段重读。
    await writeLog([record('recent', 1), record('inserted', 1.5), record('middle', 2), record('oldest', 3)]);
    const refreshed = (await get('?limit=1&refresh=1')).json<ActivityFeedData>();
    expect(refreshed.summary.operations).toBe(4);

    // 刷新后 15 秒内的下一次请求必须基于刷新结果，而不是刷新前的缓存：
    // 旧实现只在缓存过期时才写回，refresh=1 重建的 base 被丢掉，翻页/切回会退回旧窗口。
    const afterRefresh = (await get('?limit=1')).json<ActivityFeedData>();
    expect(afterRefresh.summary.operations).toBe(4);
    const secondPage = (await get('?limit=1&cursor=' + encodeURIComponent(first.nextCursor!))).json<ActivityFeedData>();
    expect(secondPage.events.map((event) => event.id)).toEqual(['inserted']);
  } finally {
    await app.close();
  }
});

it('HEAD 不可解析的仓库不会整仓消失，坏引用才标为读不到', async () => {
  root = await mkdtemp(path.join(os.tmpdir(), 'mf-activity-head-'));
  for (const [variable, directory] of [
    ['GIT_FLEET_HOME', 'fleet'], ['GIT_FLEET_CLAUDE_HOME', 'claude'], ['GIT_FLEET_CODEX_HOME', 'codex'],
  ]) vi.stubEnv(variable, path.join(root, directory));
  vi.stubEnv('GIT_FLEET_PORT', '8790');
  vi.resetModules();

  const repositories: RepositoryConfig[] = [];
  const make = async (name: string) => {
    const directory = path.join(root!, name);
    await mkdir(directory);
    await execute('git', ['-C', directory, 'init', '-q', '-b', 'main']);
    await execute('git', ['-C', directory, 'config', 'user.name', 'Me']);
    await execute('git', ['-C', directory, 'config', 'user.email', 'me@example.test']);
    await execute('git', ['-C', directory, 'config', 'commit.gpgsign', 'false']);
    repositories.push({
      id: name, name, root: 'fixture', path: directory, group: 'Demo', enabled: true, pinned: false,
      order: 0, tags: [], aiCommitPolicy: 'disabled',
      capabilities: { fetch: true, pull: true, push: true, stage: true, commit: true, stash: true },
    });
    return directory;
  };

  // gh-pages 式的 orphan HEAD：HEAD 尚未出生，但 main 上的提交仍然存在。
  const orphan = await make('orphan');
  await commitAt(orphan, 'main still has commits', hoursAgo(2));
  await execute('git', ['-C', orphan, 'checkout', '-q', '--orphan', 'gh-pages']);

  // 坏引用：refs/heads/broken 指向不存在的对象，整仓读不到。
  const broken = await make('broken');
  await commitAt(broken, 'broken repo commit', hoursAgo(1));
  await writeFile(path.join(broken, '.git', 'refs', 'heads', 'broken'), 'f'.repeat(40) + '\n');

  const { updateRepositories } = await import('./config/store.js');
  await updateRepositories(() => ({
    version: 1,
    settings: { roots: {}, defaultRemote: 'origin', scanDepth: 2, localScanConcurrency: 2, networkConcurrency: 2 },
    repositories,
  }));

  const { buildApp } = await import('./app.js');
  const app = await buildApp();
  try {
    const data = (await app.inject({
      method: 'GET',
      url: '/api/activity?refresh=1',
      headers: { host: '127.0.0.1:8790' },
    })).json<ActivityFeedData>();
    expect(data.summary.commits).toBe(1);
    expect(data.events.some((event) => event.kind === 'commit-group' && event.repositoryId === 'orphan')).toBe(true);
    expect(data.sources.commits.unreadable).toMatchObject({ count: 1, names: ['broken'] });
    expect(data.sources.commits.scanned).toBe(1);
  } finally {
    await app.close();
  }
});

it('仓库配置变化会立刻换掉动态缓存，不等 15 秒 TTL', async () => {
  root = await mkdtemp(path.join(os.tmpdir(), 'mf-activity-config-cache-'));
  for (const [variable, directory] of [
    ['GIT_FLEET_HOME', 'fleet'], ['GIT_FLEET_CLAUDE_HOME', 'claude'], ['GIT_FLEET_CODEX_HOME', 'codex'],
  ]) vi.stubEnv(variable, path.join(root, directory));
  vi.stubEnv('GIT_FLEET_PORT', '8791');
  vi.resetModules();

  const repositoryPath = path.join(root, 'alpha');
  await mkdir(repositoryPath);
  await execute('git', ['-C', repositoryPath, 'init', '-q', '-b', 'main']);
  await execute('git', ['-C', repositoryPath, 'config', 'user.name', 'Me']);
  await execute('git', ['-C', repositoryPath, 'config', 'user.email', 'me@example.test']);
  await execute('git', ['-C', repositoryPath, 'config', 'commit.gpgsign', 'false']);
  await commitAt(repositoryPath, 'alpha before disable', hoursAgo(1));
  const repository: RepositoryConfig = {
    id: 'alpha', name: 'alpha', root: 'fixture', path: repositoryPath, group: 'Demo', enabled: true, pinned: false,
    order: 0, tags: [], aiCommitPolicy: 'disabled',
    capabilities: { fetch: true, pull: true, push: true, stage: true, commit: true, stash: true },
  };
  const { updateRepositories } = await import('./config/store.js');
  await updateRepositories(() => ({
    version: 1,
    settings: { roots: {}, defaultRemote: 'origin', scanDepth: 2, localScanConcurrency: 2, networkConcurrency: 2 },
    repositories: [repository],
  }));

  const { buildApp } = await import('./app.js');
  const app = await buildApp();
  const get = (query = '') => app.inject({ method: 'GET', url: '/api/activity' + query, headers: { host: '127.0.0.1:8791' } });
  try {
    const before = (await get('?refresh=1')).json<ActivityFeedData>();
    expect(before.summary.commits).toBe(1);
    await updateRepositories((current) => ({
      ...current,
      repositories: current.repositories.map((entry) => ({ ...entry, enabled: false })),
    }));
    // 不刷新、直接再取：缓存键带配置指纹，必须立刻按「没有启用仓库」重建。
    const after = (await get()).json<ActivityFeedData>();
    expect(after.summary.commits).toBe(0);
    expect(after.sources.commits.scanned).toBe(0);
  } finally {
    await app.close();
  }
});

it('操作记录超过展示上限时标出 truncated', async () => {
  root = await mkdtemp(path.join(os.tmpdir(), 'mf-activity-op-limit-'));
  for (const [variable, directory] of [
    ['GIT_FLEET_HOME', 'fleet'], ['GIT_FLEET_CLAUDE_HOME', 'claude'], ['GIT_FLEET_CODEX_HOME', 'codex'],
  ]) vi.stubEnv(variable, path.join(root, directory));
  vi.stubEnv('GIT_FLEET_PORT', '8792');
  vi.resetModules();

  const repositoryPath = path.join(root, 'alpha');
  await mkdir(repositoryPath);
  await execute('git', ['-C', repositoryPath, 'init', '-q', '-b', 'main']);
  const { updateRepositories } = await import('./config/store.js');
  await updateRepositories(() => ({
    version: 1,
    settings: { roots: {}, defaultRemote: 'origin', scanDepth: 2, localScanConcurrency: 2, networkConcurrency: 2 },
    repositories: [{
      id: 'alpha', name: 'alpha', root: 'fixture', path: repositoryPath, group: 'Demo', enabled: true, pinned: false,
      order: 0, tags: [], aiCommitPolicy: 'disabled',
      capabilities: { fetch: true, pull: true, push: true, stage: true, commit: true, stash: true },
    }],
  }));

  const operationsDirectory = path.join(root, 'fleet', '.data', 'operations');
  await mkdir(operationsDirectory, { recursive: true });
  const now = Date.now();
  const records = Array.from({ length: 5_001 }, (_, index) => operation({
    id: 'op-' + index,
    repositoryId: 'alpha',
    repositoryName: 'alpha',
    type: 'push',
    state: 'success',
    startedAt: new Date(now - index * 1_000).toISOString(),
    finishedAt: new Date(now - index * 1_000).toISOString(),
  }));
  await writeFile(
    path.join(operationsDirectory, 'operations-' + new Date().toISOString().slice(0, 10) + '.jsonl'),
    records.map((record) => JSON.stringify(record)).join('\n') + '\n',
  );

  const { buildApp } = await import('./app.js');
  const app = await buildApp();
  try {
    const data = (await app.inject({
      method: 'GET',
      url: '/api/activity?limit=1&refresh=1',
      headers: { host: '127.0.0.1:8792' },
    })).json<ActivityFeedData>();
    expect(data.sources.operations.truncated).toBe(true);
    expect(data.summary.operations).toBe(5_000);
    expect(data.events).toHaveLength(1);
  } finally {
    await app.close();
  }
});

it('取满 2000 条时按窗口真实总数判断是否真的截断', async () => {
  root = await mkdtemp(path.join(os.tmpdir(), 'mf-activity-truncate-'));
  for (const [variable, directory] of [
    ['GIT_FLEET_HOME', 'fleet'], ['GIT_FLEET_CLAUDE_HOME', 'claude'], ['GIT_FLEET_CODEX_HOME', 'codex'],
  ]) vi.stubEnv(variable, path.join(root, directory));
  vi.stubEnv('GIT_FLEET_PORT', '8793');
  vi.resetModules();

  const repositories: RepositoryConfig[] = [];
  const make = async (name: string, commitCount: number) => {
    const directory = path.join(root!, name);
    await mkdir(directory);
    await execute('git', ['-C', directory, 'init', '-q', '-b', 'main']);
    await importLinearCommits(directory, commitCount);
    repositories.push({
      id: name, name, root: 'fixture', path: directory, group: 'Demo', enabled: true, pinned: false,
      order: 0, tags: [], aiCommitPolicy: 'disabled',
      capabilities: { fetch: true, pull: true, push: true, stage: true, commit: true, stash: true },
    });
  };
  // 恰好 2000 条：取满上限但不是截断；2001 条：真的有 1 条窗口内提交被丢掉。
  await make('exact-limit', 2_000);
  await make('over-limit', 2_001);

  const { updateRepositories } = await import('./config/store.js');
  await updateRepositories(() => ({
    version: 1,
    settings: { roots: {}, defaultRemote: 'origin', scanDepth: 2, localScanConcurrency: 2, networkConcurrency: 2 },
    repositories,
  }));

  const { buildApp } = await import('./app.js');
  const app = await buildApp();
  try {
    const data = (await app.inject({
      method: 'GET',
      url: '/api/activity?range=15&limit=1&refresh=1',
      headers: { host: '127.0.0.1:8793' },
    })).json<ActivityFeedData>();
    expect(data.sources.commits.scanned).toBe(2);
    expect(data.sources.commits.truncated).toBe(1);
    expect(data.summary.commits).toBe(4_000);
  } finally {
    await app.close();
  }
});