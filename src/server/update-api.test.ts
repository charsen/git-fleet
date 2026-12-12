import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { expect, it, vi } from 'vitest';

async function startApp(root: string) {
  vi.stubEnv('GIT_FLEET_HOME', path.join(root, 'home'));
  vi.stubEnv('GIT_FLEET_DATA_HOME', path.join(root, 'data'));
  vi.stubEnv('GIT_FLEET_CLAUDE_HOME', path.join(root, 'claude'));
  vi.stubEnv('GIT_FLEET_CODEX_HOME', path.join(root, 'codex'));
  vi.stubEnv('GIT_FLEET_PORT', '8787');
  vi.resetModules();
  const { buildApp } = await import('./app.js');
  const app = await buildApp();
  const host = { host: '127.0.0.1:8787' };
  const token = (await app.inject({ method: 'GET', url: '/api/session', headers: host })).json().token;
  return { app, host, headers: { ...host, 'x-git-fleet-token': token } };
}

it('更新下载接口：状态只读、写需要 token、地址与打开前置条件受控', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'fleet-update-api-'));
  const { app, host, headers } = await startApp(root);
  try {
    const status = await app.inject({ method: 'GET', url: '/api/update/download/status', headers: host });
    expect(status.statusCode).toBe(200);
    expect(status.json()).toMatchObject({ status: 'idle', verified: false, url: null });

    const anonymous = await app.inject({
      method: 'POST', url: '/api/update/download', headers: host, payload: { url: 'https://c.mooeen.com/x.dmg' },
    });
    expect(anonymous.statusCode).toBe(403);

    const forbiddenHost = await app.inject({
      method: 'POST', url: '/api/update/download', headers,
      payload: { url: 'https://evil.example.com/x.dmg' },
    });
    expect(forbiddenHost.statusCode).toBe(400);
    expect(forbiddenHost.json().error).toContain('不被允许');

    const notDownloaded = await app.inject({
      method: 'POST', url: '/api/update/download/open', headers, payload: { reveal: false },
    });
    expect(notDownloaded.statusCode).toBe(409);
    expect(notDownloaded.json().error).toContain('还没有下载完成');
  } finally {
    await app.close();
    vi.unstubAllEnvs();
    vi.resetModules();
    await rm(root, { recursive: true, force: true });
  }
}, 30_000);
