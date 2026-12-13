import { execFile } from 'node:child_process';
import { chmod, copyFile, mkdtemp, readFile, readdir, realpath, rename, rm, stat, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import type { FastifyInstance, InjectOptions } from 'fastify';
import { afterEach, describe, expect, it, vi } from 'vitest';

const execFileAsync = promisify(execFile);
const temporaryDirectories: string[] = [];
const trashedPaths: string[] = [];
// 批量删除真的会调废纸篓，别把测试夹具丢进这台机器的系统废纸篓里。
vi.mock('./system/trash.js', () => {
  const trash = async (filePath: string) => {
    trashedPaths.push(filePath);
    await rm(filePath, { force: true });
  };
  return {
    movePathToTrash: trash,
    movePathsToTrash: async (filePaths: string[]) => {
      for (const filePath of filePaths) await trash(filePath);
    },
    // 按块丢弃的副本备份：复制成副本再「进废纸篓」，语义与 trashCopyOfFile 一致。
    trashCopyOfFile: async (filePath: string, move: (paths: string[]) => Promise<void>) => {
      const backup = `${filePath}.丢弃前备份-integration-test`;
      await copyFile(filePath, backup);
      await move([backup]);
    },
  };
});
const hostHeaders = { host: '127.0.0.1:8787' };

async function git(cwd: string, args: string[]): Promise<string> {
  const output = await execFileAsync('git', ['-C', cwd, ...args], {
    env: { ...process.env, GIT_TERMINAL_PROMPT: '0' },
  });
  return output.stdout.trim();
}

async function jsonRequest<T>(
  app: FastifyInstance,
  options: Omit<InjectOptions, 'headers' | 'payload'> & { payload?: unknown },
  token?: string,
): Promise<{ statusCode: number; body: T }> {
  const response = await app.inject({
    ...options,
    headers: {
      ...hostHeaders,
      ...(token ? { 'x-git-fleet-token': token } : {}),
      ...(options.payload === undefined ? {} : { 'content-type': 'application/json' }),
    },
    payload: options.payload === undefined ? undefined : JSON.stringify(options.payload),
  });
  return { statusCode: response.statusCode, body: response.json<T>() };
}

afterEach(async () => {
  vi.unstubAllEnvs();
  vi.resetModules();
  await Promise.all(temporaryDirectories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })));
});

describe('Moo Fleet API workflow', () => {
  it('adds a local repository and completes the staged Commit flow with an audited operation', async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'git-fleet-api-flow-'));
    temporaryDirectories.push(root);
    const home = path.join(root, 'home');
    const repositoriesRoot = path.join(root, 'Repositories-研发');
    const repositoryPath = path.join(repositoriesRoot, 'demo');
    const remotePath = path.join(root, 'remote.git');
    await git(root, ['init', '--bare', remotePath]);
    await git(root, ['init', '--initial-branch=master', repositoryPath]);
    await git(repositoryPath, ['config', 'user.name', 'Git Fleet API Test']);
    await git(repositoryPath, ['config', 'user.email', 'api@example.test']);
    await writeFile(path.join(repositoryPath, 'README.md'), 'initial\n');
    await git(repositoryPath, ['add', 'README.md']);
    await git(repositoryPath, ['-c', 'commit.gpgSign=false', 'commit', '-m', 'initial']);
    await git(repositoryPath, ['remote', 'add', 'origin', remotePath]);
    await git(repositoryPath, ['push', '--set-upstream', 'origin', 'master:master']);
    await git(repositoryPath, ['branch', '--unset-upstream']);

    vi.stubEnv('GIT_FLEET_HOME', home);
    vi.stubEnv('GIT_FLEET_AI_ENABLED', 'false');
    vi.stubEnv('GIT_FLEET_AI_API_KEY', '');
    vi.stubEnv('GIT_FLEET_PORT', '8787');
    // 原生外壳那条导出路径会把文件写进「下载目录」。测试必须改指临时目录，
    // 否则每跑一次都会在用户真实的 ~/Downloads 里留下一份带 Key 的文件。
    vi.stubEnv('GIT_FLEET_EXPORT_DIR', path.join(root, 'downloads'));
    vi.resetModules();
    const { buildApp } = await import('./app.js');
    const app = await buildApp();

    try {
      const unauthorized = await jsonRequest<{ error: string }>(app, {
        method: 'POST',
        url: '/api/repository-roots',
        payload: { path: repositoriesRoot },
      });
      expect(unauthorized).toMatchObject({ statusCode: 403, body: { error: '本地会话已失效，请刷新页面' } });

      const session = await jsonRequest<{ token: string }>(app, { method: 'GET', url: '/api/session' });
      expect(session.statusCode).toBe(200);
      const token = session.body.token;

      const savedKey = await jsonRequest<{ configured: boolean }>(
        app,
        { method: 'PUT', url: '/api/settings/deepseek-api-key', payload: { apiKey: 'integration-test-key-value' } },
        token,
      );
      expect(savedKey).toMatchObject({ statusCode: 200, body: { configured: true } });
      const tokenPath = path.join(home, 'deepseek_token');
      await chmod(tokenPath, 0o644);
      const readKey = await jsonRequest<{ apiKey: string }>(
        app,
        { method: 'POST', url: '/api/settings/deepseek-api-key/read' },
        token,
      );
      expect(readKey).toMatchObject({ statusCode: 200, body: { apiKey: 'integration-test-key-value' } });
      expect((await stat(tokenPath)).mode & 0o777).toBe(0o600);
      expect((await readdir(home)).filter((name) => name.startsWith('deepseek_token.') && name.endsWith('.tmp'))).toEqual([]);

      // 导出包含 Key 明文，是全站唯一「读也要鉴权」的接口：同一个 GET 不带 token 必须被拒。
      const blockedExport = await jsonRequest<{ error: string }>(app, { method: 'GET', url: '/api/config/export' });
      expect(blockedExport).toMatchObject({ statusCode: 403, body: { error: '本地会话已失效，请刷新页面' } });
      const exported = await jsonRequest<{
        appearance: { theme: string };
        ai: { apiKey: string };
        repositories: unknown[];
      }>(app, { method: 'GET', url: '/api/config/export' }, token);
      expect(exported.statusCode).toBe(200);
      expect(exported.body.ai.apiKey).toBe('integration-test-key-value');
      expect(exported.body.appearance.theme).toBe('fleet-blue');
      expect(Array.isArray(exported.body.repositories)).toBe(true);

      // 原生外壳走的是「服务端落盘」这条：必须真的写出文件，且权限 0600
      // （里面有 Key 明文）。WKWebView 的 blob 下载是静默失效的，所以这条路径
      // 一旦坏了，用户拿到的是「提示已导出、下载目录什么都没有」。
      const blockedExportFile = await jsonRequest<{ error: string }>(app, {
        method: 'POST',
        url: '/api/config/export/file',
      });
      expect(blockedExportFile).toMatchObject({ statusCode: 403 });
      const exportFile = await jsonRequest<{ path: string; fileName: string; bytes: number; repositories: number }>(
        app,
        { method: 'POST', url: '/api/config/export/file' },
        token,
      );
      expect(exportFile.statusCode).toBe(200);
      expect(typeof exportFile.body.repositories).toBe('number');
      expect(exportFile.body.path.startsWith(path.join(root, 'downloads'))).toBe(true);
      const written = JSON.parse(await readFile(exportFile.body.path, 'utf8')) as { ai: { apiKey: string } };
      expect(written.ai.apiKey).toBe('integration-test-key-value');
      expect((await stat(exportFile.body.path)).mode & 0o777).toBe(0o600);

      // pick-file 会弹系统对话框，集成测试里只验证「不带 token 被拦」这一半。
      const blockedPick = await jsonRequest<{ error: string }>(app, { method: 'POST', url: '/api/config/pick-file' });
      expect(blockedPick).toMatchObject({ statusCode: 403 });

      const preferences = await jsonRequest<{
        profile: { viewPreferences: { repositorySort: string; repositoryFilter: string; repositoryGroup: string | null; batchScope: string } };
      }>(
        app,
        {
          method: 'PATCH',
          url: '/api/settings/view-preferences',
          payload: { repositorySort: 'group', repositoryFilter: 'behind', repositoryGroup: 'Test', batchScope: 'all' },
        },
        token,
      );
      expect(preferences).toMatchObject({
        statusCode: 200,
        body: {
          profile: {
            viewPreferences: { repositorySort: 'group', repositoryFilter: 'behind', repositoryGroup: 'Test', batchScope: 'all' },
          },
        },
      });
      const themeSwitch = await jsonRequest<{ profile: { theme: string } }>(
        app,
        { method: 'PATCH', url: '/api/settings/theme', payload: { theme: 'monokai' } },
        token,
      );
      expect(themeSwitch).toMatchObject({ statusCode: 200, body: { profile: { theme: 'monokai' } } });
      // 只改主题的接口不应当被用来顺带提交表单里的其它字段。
      const themeRejectsExtraFields = await jsonRequest<{ error: string }>(
        app,
        { method: 'PATCH', url: '/api/settings/theme', payload: { theme: 'monokai', displayName: 'Someone Else' } },
        token,
      );
      expect(themeRejectsExtraFields.statusCode).toBe(400);

      expect((await stat(path.join(home, 'config'))).mode & 0o777).toBe(0o700);
      expect((await stat(path.join(home, 'config/profile.yaml'))).mode & 0o777).toBe(0o600);
      expect((await stat(path.join(home, 'config/profile.yaml.bak'))).mode & 0o777).toBe(0o600);

      const roots = await jsonRequest<{
        roots: Record<string, string>;
        rootId: string;
        canonicalPath: string;
        created: boolean;
      }>(
        app,
        { method: 'POST', url: '/api/repository-roots', payload: { path: repositoriesRoot } },
        token,
      );
      expect(roots.statusCode).toBe(200);
      const canonicalRepositoriesRoot = await realpath(repositoriesRoot);
      expect(roots.body).toMatchObject({
        canonicalPath: canonicalRepositoriesRoot,
        created: true,
      });
      const rootId = roots.body.rootId;
      expect(roots.body.roots[rootId]).toBe(canonicalRepositoriesRoot);

      const added = await jsonRequest<{ id: string; name: string }>(
        app,
        {
          method: 'POST',
          url: '/api/repositories',
          payload: { rootId, relativePath: 'demo', name: 'Demo API', group: 'Tests', tags: ['api'] },
        },
        token,
      );
      expect(added).toMatchObject({ statusCode: 201, body: { name: 'Demo API' } });
      const repositoryId = added.body.id;

      const recentCommits = await jsonRequest<{
        commits: Array<{ hash: string; subject: string; author: string; committedAt: string }>;
      }>(app, { method: 'GET', url: `/api/repositories/${repositoryId}/commits` });
      expect(recentCommits.statusCode).toBe(200);
      expect(recentCommits.body.commits).toHaveLength(1);
      expect(recentCommits.body.commits[0]).toMatchObject({ subject: 'initial', author: 'Git Fleet API Test' });

      await writeFile(path.join(repositoryPath, 'README.md'), 'updated through API\n');
      await writeFile(path.join(repositoryPath, 'notes.md'), 'new through API\n');
      const files = await jsonRequest<{ files: Array<{ id: string; path: string; staged: boolean }> }>(app, {
        method: 'GET',
        url: `/api/repositories/${repositoryId}/files`,
      });
      expect(files.statusCode).toBe(200);
      expect(files.body.files.map((file) => file.path)).toHaveLength(2);
      expect(files.body.files.map((file) => file.path)).toEqual(expect.arrayContaining(['README.md', 'notes.md']));

      const readmeFile = files.body.files.find((file) => file.path === 'README.md');
      expect(readmeFile).toBeDefined();
      const discarded = await jsonRequest<{
        result: { action: string; path: string };
        files: Array<{ id: string; path: string; staged: boolean }>;
      }>(
        app,
        {
          method: 'POST',
          url: `/api/repositories/${repositoryId}/files/discard`,
          payload: { fileId: readmeFile!.id },
        },
        token,
      );
      expect(discarded).toMatchObject({
        statusCode: 200,
        body: { result: { action: 'restore', path: 'README.md' } },
      });
      expect(await readFile(path.join(repositoryPath, 'README.md'), 'utf8')).toBe('initial\n');

      // 勾选即 git add：勾上的新文件在索引里是 `A`，单文件删除接口会拒绝它们，
      // 批量入口负责「先取消暂存，再进废纸篓」。
      await writeFile(path.join(repositoryPath, 'bulk-a.txt'), 'a\n');
      await writeFile(path.join(repositoryPath, 'bulk-b.txt'), 'b\n');
      const bulkListed = await jsonRequest<{ files: Array<{ id: string; path: string }> }>(app, {
        method: 'GET',
        url: `/api/repositories/${repositoryId}/files`,
      });
      const bulkIds = bulkListed.body.files.filter((file) => file.path.startsWith('bulk-')).map((file) => file.id);
      expect(bulkIds).toHaveLength(2);

      const bulkStaged = await jsonRequest<{ files: Array<{ id: string; path: string; indexStatus: string }> }>(
        app,
        { method: 'POST', url: `/api/repositories/${repositoryId}/stage`, payload: { fileIds: bulkIds } },
        token,
      );
      expect(bulkStaged.statusCode).toBe(200);
      // 暂存只回文件清单：客户端从不读这个响应里的仓库状态，多扫一次是纯浪费。
      expect(bulkStaged.body).not.toHaveProperty('status');
      const stagedBulk = bulkStaged.body.files.filter((file) => file.path.startsWith('bulk-'));
      expect(stagedBulk.map((file) => file.indexStatus)).toEqual(['A', 'A']);

      const unauthorizedBulk = await jsonRequest<{ error: string }>(app, {
        method: 'POST',
        url: `/api/repositories/${repositoryId}/files/discard-untracked`,
        payload: { fileIds: stagedBulk.map((file) => file.id) },
      });
      expect(unauthorizedBulk.statusCode).toBe(403);

      const bulkDiscarded = await jsonRequest<{
        result: { trashed: string[]; indexedOnly: string[]; failed: Array<{ path: string; message: string }> };
        files: Array<{ path: string }>;
      }>(
        app,
        {
          method: 'POST',
          url: `/api/repositories/${repositoryId}/files/discard-untracked`,
          payload: { fileIds: stagedBulk.map((file) => file.id) },
        },
        token,
      );
      expect(bulkDiscarded.statusCode).toBe(200);
      expect(bulkDiscarded.body.result).toMatchObject({ indexedOnly: [], failed: [] });
      expect([...bulkDiscarded.body.result.trashed].sort()).toEqual(['bulk-a.txt', 'bulk-b.txt']);
      expect(bulkDiscarded.body.files.map((file) => file.path)).not.toContain('bulk-a.txt');
      expect(trashedPaths.filter((filePath) => filePath.includes('bulk-'))).toHaveLength(2);
      // 两个新文件既不留在索引里，也不留在工作区；只剩下那条还没处理的新文件。
      expect(await git(repositoryPath, ['status', '--porcelain'])).toBe('?? notes.md');

      await writeFile(path.join(repositoryPath, 'README.md'), 'updated through API\n');
      const filesAfterDiscard = await jsonRequest<{ files: Array<{ id: string; path: string; staged: boolean }> }>(app, {
        method: 'GET',
        url: `/api/repositories/${repositoryId}/files`,
      });

      const staged = await jsonRequest<{ files: Array<{ path: string; staged: boolean }> }>(
        app,
        {
          method: 'POST',
          url: `/api/repositories/${repositoryId}/stage`,
          payload: { fileIds: filesAfterDiscard.body.files.map((file) => file.id) },
        },
        token,
      );
      expect(staged.statusCode).toBe(200);
      expect(staged.body.files.every((file) => file.staged)).toBe(true);

      const preview = await jsonRequest<{ fingerprint: string; files: string[]; truncated: boolean }>(
        app,
        { method: 'POST', url: `/api/repositories/${repositoryId}/commit/preview`, payload: {} },
        token,
      );
      expect(preview).toMatchObject({
        statusCode: 200,
        body: { files: ['README.md', 'notes.md'], truncated: false },
      });
      expect(preview.body.fingerprint).toMatch(/^[a-f0-9]{64}$/);

      await writeFile(path.join(repositoryPath, 'late-staged.txt'), 'staged after preview\n');
      await git(repositoryPath, ['add', 'late-staged.txt']);
      const staleSuggestion = await jsonRequest<{ error: string }>(
        app,
        {
          method: 'POST',
          url: `/api/repositories/${repositoryId}/commit/suggest`,
          payload: { fingerprint: preview.body.fingerprint },
        },
        token,
      );
      expect(staleSuggestion).toMatchObject({ statusCode: 409 });
      expect(staleSuggestion.body.error).toContain('暂存区已变化');
      await git(repositoryPath, ['reset', '--', 'late-staged.txt']);
      await rm(path.join(repositoryPath, 'late-staged.txt'));

      vi.stubEnv('GIT_FLEET_AI_ENABLED', 'true');
      vi.stubEnv('GIT_FLEET_AI_API_KEY', 'integration-ai-key');
      let markFetchStarted: (() => void) | undefined;
      let releaseFetch: (() => void) | undefined;
      const fetchStarted = new Promise<void>((resolve) => { markFetchStarted = resolve; });
      const fetchReleased = new Promise<void>((resolve) => { releaseFetch = resolve; });
      vi.stubGlobal('fetch', vi.fn(async () => {
        markFetchStarted?.();
        await fetchReleased;
        return new Response(
          JSON.stringify({
            choices: [{ message: { content: JSON.stringify({
              type: 'test',
              scope: 'api',
              subject: 'test: 验证建议快照',
              body: [],
              summary: '验证 AI 建议绑定 staged 快照',
            }) } }],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }));
      const suggestionDuringIndexChange = jsonRequest<{ error: string }>(
        app,
        {
          method: 'POST',
          url: `/api/repositories/${repositoryId}/commit/suggest`,
          payload: { fingerprint: preview.body.fingerprint },
        },
        token,
      );
      await fetchStarted;
      await writeFile(path.join(repositoryPath, 'late-during-ai.txt'), 'staged while AI is running\n');
      await git(repositoryPath, ['add', 'late-during-ai.txt']);
      releaseFetch?.();
      await expect(suggestionDuringIndexChange).resolves.toMatchObject({ statusCode: 409 });
      await git(repositoryPath, ['reset', '--', 'late-during-ai.txt']);
      await rm(path.join(repositoryPath, 'late-during-ai.txt'));

      vi.stubEnv('GIT_FLEET_AI_ENABLED', 'false');
      vi.stubEnv('GIT_FLEET_AI_API_KEY', '');
      vi.unstubAllGlobals();

      const suggestion = await jsonRequest<{ source: string; message: string; fingerprint: string }>(
        app,
        {
          method: 'POST',
          url: `/api/repositories/${repositoryId}/commit/suggest`,
          payload: { fingerprint: preview.body.fingerprint },
        },
        token,
      );
      expect(suggestion).toMatchObject({
        statusCode: 200,
        body: { source: 'local', fingerprint: preview.body.fingerprint },
      });

      const staleCommit = await jsonRequest<{ error: string }>(
        app,
        {
          method: 'POST',
          url: `/api/repositories/${repositoryId}/commit`,
          payload: {
            message: suggestion.body.message,
            fingerprint: '0'.repeat(64),
            pushAfterCommit: false,
          },
        },
        token,
      );
      expect(staleCommit).toMatchObject({ statusCode: 409 });
      expect(staleCommit.body.error).toContain('暂存区已变化');
      expect(await git(repositoryPath, ['rev-list', '--count', 'HEAD'])).toBe('1');

      const committed = await jsonRequest<{
        operation: { type: string; state: string };
        result: { hash: string; treeMatches: boolean };
        pushOperation: null;
      }>(
        app,
        {
          method: 'POST',
          url: `/api/repositories/${repositoryId}/commit`,
          payload: {
            message: suggestion.body.message,
            fingerprint: preview.body.fingerprint,
            pushAfterCommit: false,
          },
        },
        token,
      );
      expect(committed).toMatchObject({
        statusCode: 200,
        body: {
          operation: { type: 'commit', state: 'success' },
          result: { treeMatches: true },
          pushOperation: null,
        },
      });
      expect(committed.body.result.hash).toMatch(/^[a-f0-9]{40}$/);
      expect(await git(repositoryPath, ['status', '--porcelain'])).toBe('');
      expect(await git(repositoryPath, ['show', '-1', '--no-patch', '--format=%s'])).toBe(suggestion.body.message.split('\n')[0]);

      await writeFile(path.join(repositoryPath, 'README.md'), 'stash through API\n');
      const createdStash = await jsonRequest<{
        operation: { type: string; state: string };
        result: { stash: { ref: string; hash: string }; stashes: Array<{ ref: string; hash: string }> };
      }>(
        app,
        {
          method: 'POST',
          url: `/api/repositories/${repositoryId}/stashes`,
          payload: { message: 'api drop test', includeUntracked: true },
        },
        token,
      );
      expect(createdStash).toMatchObject({
        statusCode: 200,
        body: { operation: { type: 'stash', state: 'success' }, result: { stashes: [{ ref: 'stash@{0}' }] } },
      });

      const staleDrop = await jsonRequest<{ error: string }>(
        app,
        {
          method: 'POST',
          url: `/api/repositories/${repositoryId}/stashes/drop`,
          payload: { ref: createdStash.body.result.stash.ref, expectedHash: '0'.repeat(40) },
        },
        token,
      );
      expect(staleDrop).toMatchObject({ statusCode: 409 });
      expect(staleDrop.body.error).toContain('Stash 列表已变化');

      const droppedStash = await jsonRequest<{
        operation: { type: string; state: string; message: string };
        result: { stashes: unknown[]; status: { stashCount: number } };
      }>(
        app,
        {
          method: 'POST',
          url: `/api/repositories/${repositoryId}/stashes/drop`,
          payload: { ref: createdStash.body.result.stash.ref, expectedHash: createdStash.body.result.stash.hash },
        },
        token,
      );
      expect(droppedStash).toMatchObject({
        statusCode: 200,
        body: {
          operation: { type: 'stash', state: 'success', message: 'stash@{0} 已永久删除' },
          result: { stashes: [], status: { stashCount: 0 } },
        },
      });

      const upstreamPlan = await jsonRequest<{
        branch: string;
        head: string;
        upstream: string | null;
        recommendedUpstream: string | null;
        canPublish: boolean;
        candidates: Array<{ upstream: string; reason: string; ahead: number | null; behind: number | null }>;
      }>(app, { method: 'GET', url: `/api/repositories/${repositoryId}/upstream/repair` });
      expect(upstreamPlan).toMatchObject({
        statusCode: 200,
        body: {
          branch: 'master',
          upstream: null,
          recommendedUpstream: 'origin/master',
          canPublish: false,
          candidates: [{ upstream: 'origin/master', reason: 'same-name', ahead: 1, behind: 0 }],
        },
      });

      const staleUpstream = await jsonRequest<{ error: string }>(
        app,
        {
          method: 'POST',
          url: `/api/repositories/${repositoryId}/upstream`,
          payload: {
            mode: 'track',
            upstream: 'origin/master',
            expectedBranch: upstreamPlan.body.branch,
            expectedHead: '0'.repeat(40),
          },
        },
        token,
      );
      expect(staleUpstream).toMatchObject({ statusCode: 409 });
      expect(staleUpstream.body.error).toContain('分支或 HEAD 已变化');

      const trackedUpstream = await jsonRequest<{
        operation: { type: string; state: string; message: string };
        result: {
          upstream: string;
          status: { upstream: string | null; ahead: number | null; behind: number | null; state: string };
          branches: { branches: Array<{ name: string; current: boolean; upstream: string | null }> };
        };
      }>(
        app,
        {
          method: 'POST',
          url: `/api/repositories/${repositoryId}/upstream`,
          payload: {
            mode: 'track',
            upstream: 'origin/master',
            expectedBranch: upstreamPlan.body.branch,
            expectedHead: upstreamPlan.body.head,
          },
        },
        token,
      );
      expect(trackedUpstream).toMatchObject({
        statusCode: 200,
        body: {
          operation: { type: 'set-upstream', state: 'success', message: '已关联 upstream：origin/master' },
          result: {
            upstream: 'origin/master',
            status: { upstream: 'origin/master', ahead: 1, behind: 0, state: 'ahead' },
          },
        },
      });
      expect(trackedUpstream.body.result.branches.branches).toContainEqual(
        expect.objectContaining({ name: 'master', current: true, upstream: 'origin/master' }),
      );
      expect(await git(repositoryPath, ['config', '--get', 'branch.master.remote'])).toBe('origin');
      expect(await git(repositoryPath, ['config', '--get', 'branch.master.merge'])).toBe('refs/heads/master');

      const fetched = await jsonRequest<{
        operation: { type: string; state: string; message: string };
        result: { config: { id: string }; ahead: number | null; behind: number | null };
      }>(
        app,
        { method: 'POST', url: `/api/repositories/${repositoryId}/fetch` },
        token,
      );
      expect(fetched).toMatchObject({
        statusCode: 200,
        body: {
          operation: {
            type: 'fetch',
            state: 'success',
            message: 'Fetch 完成：未发现当前分支的新提交',
          },
          result: { config: { id: repositoryId }, ahead: 1, behind: 0 },
        },
      });

      await git(repositoryPath, ['branch', 'feature/api-switch']);
      const branches = await jsonRequest<{
        currentBranch: string | null;
        head: string;
        branches: Array<{ name: string; current: boolean; worktreePath: string | null }>;
        worktrees: Array<{ path: string; branch: string | null; current: boolean }>;
      }>(app, { method: 'GET', url: `/api/repositories/${repositoryId}/branches` });
      expect(branches).toMatchObject({ statusCode: 200, body: { currentBranch: 'master' } });
      expect(branches.body.branches).toContainEqual(
        expect.objectContaining({ name: 'feature/api-switch', current: false, worktreePath: null }),
      );
      expect(branches.body.worktrees).toContainEqual(expect.objectContaining({ branch: 'master', current: true }));

      const staleSwitch = await jsonRequest<{ error: string }>(
        app,
        {
          method: 'POST',
          url: `/api/repositories/${repositoryId}/branches/switch`,
          payload: { branch: 'feature/api-switch', expectedBranch: 'master', expectedHead: '0'.repeat(40) },
        },
        token,
      );
      expect(staleSwitch).toMatchObject({ statusCode: 409 });
      expect(staleSwitch.body.error).toContain('分支或 HEAD 已变化');

      const switched = await jsonRequest<{
        operation: { type: string; state: string };
        result: { status: { branch: string | null }; files: unknown[]; branches: { currentBranch: string | null } };
      }>(
        app,
        {
          method: 'POST',
          url: `/api/repositories/${repositoryId}/branches/switch`,
          payload: { branch: 'feature/api-switch', expectedBranch: 'master', expectedHead: branches.body.head },
        },
        token,
      );
      expect(switched).toMatchObject({
        statusCode: 200,
        body: {
          operation: { type: 'switch-branch', state: 'success' },
          result: { status: { branch: 'feature/api-switch' }, branches: { currentBranch: 'feature/api-switch' } },
        },
      });
      expect(await git(repositoryPath, ['branch', '--show-current'])).toBe('feature/api-switch');

      const dashboard = await jsonRequest<{
        profile: { profile: { viewPreferences: { repositorySort: string; repositoryFilter: string; repositoryGroup: string | null; batchScope: string } } };
        repositories: Array<{ config: { id: string }; state: string; staged: number; modified: number }>;
        scan: { startedAt: string; completedAt: string; durationMs: number };
      }>(app, { method: 'GET', url: '/api/dashboard' });
      expect(dashboard.statusCode).toBe(200);
      expect(dashboard.body.profile.profile.viewPreferences).toEqual({
        repositorySort: 'group',
        repositoryFilter: 'behind',
        repositoryGroup: 'Test',
        batchScope: 'all',
      });
      expect(dashboard.body.scan.durationMs).toBeGreaterThanOrEqual(0);
      expect(new Date(dashboard.body.scan.completedAt).getTime()).toBeGreaterThanOrEqual(
        new Date(dashboard.body.scan.startedAt).getTime(),
      );
      expect(dashboard.body.repositories).toContainEqual(
        expect.objectContaining({ config: expect.objectContaining({ id: repositoryId }), staged: 0, modified: 0 }),
      );

      const restricted = await jsonRequest<{ capabilities: { fetch: boolean } }>(
        app,
        {
          method: 'PATCH',
          url: `/api/repositories/${repositoryId}/config`,
          payload: { capabilities: { fetch: false } },
        },
        token,
      );
      expect(restricted).toMatchObject({ statusCode: 200, body: { capabilities: { fetch: false } } });

      const invalidBatch = await jsonRequest<{ error: string }>(
        app,
        { method: 'POST', url: '/api/batches', payload: { type: 'fetch', repositoryIds: ['missing-repository'] } },
        token,
      );
      expect(invalidBatch).toMatchObject({ statusCode: 400 });
      expect(invalidBatch.body.error).toContain('未知或已禁用');

      // 批量不提供「同步」：整合 + 自动推送放在一次批量里风险太高，只能进单仓处理。
      // 界面已经把计数压成 0，这里再钉住 API 边界本身也拒绝。
      const syncBatch = await jsonRequest<{ error: string }>(
        app,
        { method: 'POST', url: '/api/batches', payload: { type: 'sync', repositoryIds: [repositoryId] } },
        token,
      );
      expect(syncBatch).toMatchObject({ statusCode: 400 });

      const duplicateBatch = await jsonRequest<{ error: string }>(
        app,
        { method: 'POST', url: '/api/batches', payload: { type: 'fetch', repositoryIds: [repositoryId, repositoryId] } },
        token,
      );
      expect(duplicateBatch).toMatchObject({ statusCode: 400 });
      expect(duplicateBatch.body.error).toContain('重复项');

      const selectedBatch = await jsonRequest<{ batch: { id: string; total: number } }>(
        app,
        { method: 'POST', url: '/api/batches', payload: { type: 'fetch', repositoryIds: [repositoryId] } },
        token,
      );
      expect(selectedBatch).toMatchObject({ statusCode: 202, body: { batch: { total: 1 } } });
      let selectedBatchState = '';
      for (let attempt = 0; attempt < 50 && selectedBatchState !== 'completed'; attempt += 1) {
        const current = await jsonRequest<{ batches: Array<{ id: string; state: string; skipped: number }> }>(
          app,
          { method: 'GET', url: '/api/operations' },
        );
        const batch = current.body.batches.find((item) => item.id === selectedBatch.body.batch.id);
        selectedBatchState = batch?.state ?? '';
        if (selectedBatchState !== 'completed') await new Promise((resolve) => setTimeout(resolve, 5));
        else expect(batch?.skipped).toBe(1);
      }
      expect(selectedBatchState).toBe('completed');

      const operations = await jsonRequest<{ operations: Array<{ repositoryId: string; type: string; state: string }> }>(
        app,
        { method: 'GET', url: '/api/operations' },
      );
      expect(operations.body.operations).toContainEqual(
        expect.objectContaining({ repositoryId, type: 'commit', state: 'success' }),
      );
      expect(operations.body.operations).toContainEqual(
        expect.objectContaining({ repositoryId, type: 'commit', state: 'failed' }),
      );
      expect(operations.body.operations).toContainEqual(
        expect.objectContaining({ repositoryId, type: 'switch-branch', state: 'success' }),
      );
      expect(operations.body.operations).toContainEqual(
        expect.objectContaining({ repositoryId, type: 'switch-branch', state: 'failed' }),
      );
      expect(operations.body.operations).toContainEqual(
        expect.objectContaining({ repositoryId, type: 'set-upstream', state: 'success' }),
      );
      expect(operations.body.operations).toContainEqual(
        expect.objectContaining({ repositoryId, type: 'set-upstream', state: 'failed' }),
      );
      const operationLogFiles = await readdir(path.join(home, '.data', 'operations'));
      const operationLog = await readFile(path.join(home, '.data', 'operations', operationLogFiles[0] ?? ''), 'utf8');
      expect(operationLog).toContain('"type":"commit"');
      expect(operationLog).toContain('"type":"switch-branch"');
      expect(operationLog).toContain('"type":"set-upstream"');
      expect(operationLog).not.toContain(repositoryPath);
      expect(await readFile(path.join(home, 'config', 'repositories.yaml'), 'utf8')).toContain('name: Demo API');

      // `.git` 被删掉时仍然要给出可读原因：请求路径只做了一次 `.git` 存在性快检，
      // 快检为假才回退到 git，所以这条文案依赖回退分支。
      await rename(path.join(repositoryPath, '.git'), path.join(repositoryPath, '.git-moved'));
      try {
        const brokenRepository = await jsonRequest<{ error: string }>(app, {
          method: 'GET',
          url: `/api/repositories/${repositoryId}/files`,
        });
        expect(brokenRepository.statusCode).toBe(400);
        expect(brokenRepository.body.error).toContain('已经不是一个 Git 仓库');
      } finally {
        await rename(path.join(repositoryPath, '.git-moved'), path.join(repositoryPath, '.git'));
      }
    } finally {
      await app.close();
    }
  }, 20000);

  it('backs up only the checked files through the API, resolving tokens before touching Git', async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'git-fleet-api-partial-stash-'));
    temporaryDirectories.push(root);
    const home = path.join(root, 'home');
    const repositoriesRoot = path.join(root, 'Repositories');
    const repositoryPath = path.join(repositoriesRoot, 'demo');
    await git(root, ['init', '--initial-branch=master', repositoryPath]);
    await git(repositoryPath, ['config', 'user.name', 'Git Fleet API Test']);
    await git(repositoryPath, ['config', 'user.email', 'api@example.test']);
    await writeFile(path.join(repositoryPath, 'selected.txt'), 'initial\n');
    await writeFile(path.join(repositoryPath, 'other.txt'), 'initial\n');
    await git(repositoryPath, ['add', '.']);
    await git(repositoryPath, ['-c', 'commit.gpgSign=false', 'commit', '-m', 'initial']);

    vi.stubEnv('GIT_FLEET_HOME', home);
    vi.stubEnv('GIT_FLEET_AI_ENABLED', 'false');
    vi.stubEnv('GIT_FLEET_AI_API_KEY', '');
    vi.stubEnv('GIT_FLEET_PORT', '8787');
    vi.stubEnv('GIT_FLEET_EXPORT_DIR', path.join(root, 'downloads'));
    vi.resetModules();
    const { buildApp } = await import('./app.js');
    const app = await buildApp();

    try {
      const session = await jsonRequest<{ token: string }>(app, { method: 'GET', url: '/api/session' });
      const token = session.body.token;
      const roots = await jsonRequest<{ rootId: string }>(
        app,
        { method: 'POST', url: '/api/repository-roots', payload: { path: repositoriesRoot } },
        token,
      );
      const added = await jsonRequest<{ id: string }>(
        app,
        {
          method: 'POST',
          url: '/api/repositories',
          payload: { rootId: roots.body.rootId, relativePath: 'demo', name: 'Partial Stash', group: 'Tests', tags: ['api'] },
        },
        token,
      );
      expect(added.statusCode).toBe(201);
      const repositoryId = added.body.id;

      await writeFile(path.join(repositoryPath, 'selected.txt'), 'selected change\n');
      await writeFile(path.join(repositoryPath, 'other.txt'), 'other change\n');
      const listed = await jsonRequest<{ files: Array<{ id: string; path: string }> }>(app, {
        method: 'GET',
        url: `/api/repositories/${repositoryId}/files`,
      });
      const selected = listed.body.files.find((file) => file.path === 'selected.txt');
      expect(selected).toBeDefined();

      // 伪造的 token 必须被挡在 Git 之外，否则就能拿任意路径拼进 stash push。
      const forged = await jsonRequest<{ error: string }>(
        app,
        {
          method: 'POST',
          url: `/api/repositories/${repositoryId}/stashes`,
          payload: {
            message: 'forged',
            includeUntracked: true,
            fileIds: ['2f6a3d9e-7c41-4b8a-9f2d-6b1c0a5e8d74'],
          },
        },
        token,
      );
      expect(forged.statusCode).toBe(409);
      expect(forged.body.error).toContain('文件列表已过期');
      expect(await git(repositoryPath, ['stash', 'list'])).toBe('');

      // 勾选即 git add；stage 会换发文件 token，所以按 stage 的响应取当前 id。
      const staged = await jsonRequest<{ files: Array<{ id: string; path: string }> }>(
        app,
        { method: 'POST', url: `/api/repositories/${repositoryId}/stage`, payload: { fileIds: [selected!.id] } },
        token,
      );
      const stagedSelected = staged.body.files.find((file) => file.path === 'selected.txt');
      expect(stagedSelected).toBeDefined();

      const created = await jsonRequest<{
        operation: { message: string };
        result: { stashes: Array<{ ref: string }> };
      }>(
        app,
        {
          method: 'POST',
          url: `/api/repositories/${repositoryId}/stashes`,
          payload: { message: 'checked only', includeUntracked: true, fileIds: [stagedSelected!.id] },
        },
        token,
      );
      expect(created.statusCode).toBe(200);
      expect(created.body.operation.message).toContain('选中文件');
      expect(created.body.result.stashes).toHaveLength(1);

      const status = await git(repositoryPath, ['status', '--porcelain']);
      expect(status).toContain('other.txt');
      expect(status).not.toContain('selected.txt');
      const stashStat = await git(repositoryPath, ['stash', 'show', '--stat', '--include-untracked', 'stash@{0}']);
      expect(stashStat).toContain('selected.txt');
      expect(stashStat).not.toContain('other.txt');
    } finally {
      await app.close();
    }
  }, 20000);

  it('discards a single diff hunk and all local changes through the API with trash backups', async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'git-fleet-api-discard-all-'));
    temporaryDirectories.push(root);
    const home = path.join(root, 'home');
    const repositoriesRoot = path.join(root, 'Repositories-研发');
    const repositoryPath = path.join(repositoriesRoot, 'demo');
    await git(root, ['init', '--initial-branch=master', repositoryPath]);
    await git(repositoryPath, ['config', 'user.name', 'Git Fleet API Test']);
    await git(repositoryPath, ['config', 'user.email', 'api@example.test']);
    await writeFile(path.join(repositoryPath, 'README.md'), 'initial\n');
    await git(repositoryPath, ['add', 'README.md']);
    await git(repositoryPath, ['-c', 'commit.gpgSign=false', 'commit', '-m', 'initial']);

    vi.stubEnv('GIT_FLEET_HOME', home);
    vi.stubEnv('GIT_FLEET_AI_ENABLED', 'false');
    vi.stubEnv('GIT_FLEET_AI_API_KEY', '');
    vi.stubEnv('GIT_FLEET_PORT', '8787');
    vi.resetModules();
    const { buildApp } = await import('./app.js');
    const app = await buildApp();

    try {
      const session = await jsonRequest<{ token: string }>(app, { method: 'GET', url: '/api/session' });
      const token = session.body.token;
      const roots = await jsonRequest<{ rootId: string }>(
        app,
        { method: 'POST', url: '/api/repository-roots', payload: { path: repositoriesRoot } },
        token,
      );
      const added = await jsonRequest<{ id: string }>(
        app,
        { method: 'POST', url: '/api/repositories', payload: { rootId: roots.body.rootId, relativePath: 'demo', name: 'Demo Discard', group: 'Tests', tags: [] } },
        token,
      );
      const repositoryId = added.body.id;
      const backupsBefore = trashedPaths.length;

      // 按块丢弃：工作区唯一一处改动被撤销，内容回到 HEAD；副本先进了废纸篓。
      await writeFile(path.join(repositoryPath, 'README.md'), 'changed through API\n');
      const listed = await jsonRequest<{ files: Array<{ id: string; path: string }> }>(app, {
        method: 'GET',
        url: `/api/repositories/${repositoryId}/files`,
      });
      const readme = listed.body.files.find((file) => file.path === 'README.md')!;
      const discarded = await jsonRequest<{
        result: { path: string; kind: string; applied: number[]; backedUp?: boolean };
        files: Array<{ path: string }>;
      }>(
        app,
        { method: 'POST', url: `/api/repositories/${repositoryId}/hunks`, payload: { fileId: readme.id, kind: 'discard', hunkIndexes: [0] } },
        token,
      );
      expect(discarded.statusCode).toBe(200);
      expect(discarded.body.result).toMatchObject({ path: 'README.md', kind: 'discard', applied: [0], backedUp: true });
      expect(await readFile(path.join(repositoryPath, 'README.md'), 'utf8')).toBe('initial\n');
      expect(trashedPaths.slice(backupsBefore).some((filePath) => filePath.includes('README.md'))).toBe(true);
      expect(await git(repositoryPath, ['status', '--porcelain'])).toBe('');

      // 丢弃全部：已跟踪改动还原 + 未跟踪新文件进废纸篓，工作区回到干净。
      await writeFile(path.join(repositoryPath, 'README.md'), 'changed again\n');
      await writeFile(path.join(repositoryPath, 'new-file.txt'), 'new\n');
      const discardAll = await jsonRequest<{
        result: { restored: string[]; trashed: string[]; backedUp: string[]; skipped: Array<{ path: string; reason: string }> };
        files: Array<{ path: string }>;
      }>(
        app,
        { method: 'POST', url: `/api/repositories/${repositoryId}/files/discard-all` },
        token,
      );
      expect(discardAll.statusCode).toBe(200);
      expect(discardAll.body.result.restored).toEqual(['README.md']);
      // trashed 只含被删除的新文件；README 的工作区内容属于备份（backedUp）。
      expect(discardAll.body.result.trashed).toEqual(['new-file.txt']);
      expect(discardAll.body.result.backedUp).toEqual(['README.md']);
      expect(discardAll.body.result.skipped).toEqual([]);
      expect(await readFile(path.join(repositoryPath, 'README.md'), 'utf8')).toBe('initial\n');
      expect(await git(repositoryPath, ['status', '--porcelain'])).toBe('');

      // 空工作区再执行一次是安静的 no-op。
      const noop = await jsonRequest<{ result: { restored: string[]; trashed: string[]; skipped: unknown[] } }>(
        app,
        { method: 'POST', url: `/api/repositories/${repositoryId}/files/discard-all` },
        token,
      );
      expect(noop.statusCode).toBe(200);
      expect(noop.body.result).toMatchObject({ restored: [], trashed: [], skipped: [] });

      // 无 token 依旧 403，与其它写接口同一道门。
      const unauthorized = await jsonRequest<{ error: string }>(
        app,
        { method: 'POST', url: `/api/repositories/${repositoryId}/files/discard-all` },
      );
      expect(unauthorized.statusCode).toBe(403);
    } finally {
      await app.close();
    }
  }, 20000);

  it('rejects a partial backup while any conflict remains, naming the conflicted file', async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'git-fleet-api-partial-stash-conflict-'));
    temporaryDirectories.push(root);
    const home = path.join(root, 'home');
    const repositoriesRoot = path.join(root, 'Repositories');
    const repositoryPath = path.join(repositoriesRoot, 'demo');
    await git(root, ['init', '--initial-branch=master', repositoryPath]);
    await git(repositoryPath, ['config', 'user.name', 'Git Fleet API Test']);
    await git(repositoryPath, ['config', 'user.email', 'api@example.test']);
    await writeFile(path.join(repositoryPath, 'conflicted.txt'), 'base\n');
    await writeFile(path.join(repositoryPath, 'selected.txt'), 'base\n');
    await git(repositoryPath, ['add', '.']);
    await git(repositoryPath, ['-c', 'commit.gpgSign=false', 'commit', '-m', 'initial']);

    await git(repositoryPath, ['switch', '-c', 'side']);
    await writeFile(path.join(repositoryPath, 'conflicted.txt'), 'side\n');
    await git(repositoryPath, ['-c', 'commit.gpgSign=false', 'commit', '-am', 'side']);
    await git(repositoryPath, ['switch', 'master']);
    await writeFile(path.join(repositoryPath, 'conflicted.txt'), 'master\n');
    await git(repositoryPath, ['-c', 'commit.gpgSign=false', 'commit', '-am', 'master']);
    await expect(git(repositoryPath, ['merge', 'side'])).rejects.toThrow();
    await writeFile(path.join(repositoryPath, 'selected.txt'), 'selected change\n');

    vi.stubEnv('GIT_FLEET_HOME', home);
    vi.stubEnv('GIT_FLEET_AI_ENABLED', 'false');
    vi.stubEnv('GIT_FLEET_AI_API_KEY', '');
    vi.stubEnv('GIT_FLEET_PORT', '8787');
    vi.stubEnv('GIT_FLEET_EXPORT_DIR', path.join(root, 'downloads'));
    vi.resetModules();
    const { buildApp } = await import('./app.js');
    const app = await buildApp();

    try {
      const session = await jsonRequest<{ token: string }>(app, { method: 'GET', url: '/api/session' });
      const token = session.body.token;
      const roots = await jsonRequest<{ rootId: string }>(
        app,
        { method: 'POST', url: '/api/repository-roots', payload: { path: repositoriesRoot } },
        token,
      );
      const added = await jsonRequest<{ id: string }>(
        app,
        {
          method: 'POST',
          url: '/api/repositories',
          payload: { rootId: roots.body.rootId, relativePath: 'demo', name: 'Conflicted Stash', group: 'Tests', tags: ['api'] },
        },
        token,
      );
      const repositoryId = added.body.id;

      const listed = await jsonRequest<{ files: Array<{ id: string; path: string }> }>(app, {
        method: 'GET',
        url: `/api/repositories/${repositoryId}/files`,
      });
      const selected = listed.body.files.find((file) => file.path === 'selected.txt');
      expect(selected).toBeDefined();
      const staged = await jsonRequest<{ files: Array<{ id: string; path: string }> }>(
        app,
        { method: 'POST', url: `/api/repositories/${repositoryId}/stage`, payload: { fileIds: [selected!.id] } },
        token,
      );
      const stagedSelected = staged.body.files.find((file) => file.path === 'selected.txt');
      expect(stagedSelected).toBeDefined();

      // 冲突文件没被选中，但 `git stash push` 仍会因索引里的 unmerged 条目整体失败。
      // 服务端必须提前挡住并指出是哪个文件，而不是把 "could not write index" 抛给用户。
      // 用一个过期的 token 来问：冲突比「列表过期」更根本，报错必须是冲突那条，
      // 否则用户会被指去刷新列表，刷完仍然被 Git 拒绝。
      const staleWhileConflicted = await jsonRequest<{ error: string }>(
        app,
        {
          method: 'POST',
          url: `/api/repositories/${repositoryId}/stashes`,
          payload: {
            message: 'stale + conflicted',
            includeUntracked: true,
            fileIds: ['2f6a3d9e-7c41-4b8a-9f2d-6b1c0a5e8d74'],
          },
        },
        token,
      );
      expect(staleWhileConflicted.statusCode).toBe(409);
      expect(staleWhileConflicted.body.error).toContain('先解决冲突再备份：conflicted.txt');

      const rejected = await jsonRequest<{ error: string }>(
        app,
        {
          method: 'POST',
          url: `/api/repositories/${repositoryId}/stashes`,
          payload: { message: 'conflicted', includeUntracked: true, fileIds: [stagedSelected!.id] },
        },
        token,
      );
      expect(rejected.statusCode).toBe(409);
      expect(rejected.body.error).toContain('先解决冲突再备份：conflicted.txt');
      expect(await git(repositoryPath, ['stash', 'list'])).toBe('');
    } finally {
      await app.close();
    }
  }, 20000);
});
