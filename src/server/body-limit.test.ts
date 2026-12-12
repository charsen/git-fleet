import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { expect, it, vi } from 'vitest';

it('超过 1 MB 的 JSON 请求体在解析前就被拒绝', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'fleet-body-limit-'));
  vi.stubEnv('GIT_FLEET_HOME', path.join(root, 'home'));
  vi.stubEnv('GIT_FLEET_DATA_HOME', path.join(root, 'data'));
  vi.stubEnv('GIT_FLEET_CLAUDE_HOME', path.join(root, 'claude'));
  vi.stubEnv('GIT_FLEET_CODEX_HOME', path.join(root, 'codex'));
  vi.stubEnv('GIT_FLEET_PORT', '8787');
  vi.resetModules();
  const { buildApp } = await import('./app.js');
  const app = await buildApp();
  const host = { host: '127.0.0.1:8787' };
  try {
    const token = (await app.inject({ method: 'GET', url: '/api/session', headers: host })).json().token;
    const response = await app.inject({
      method: 'POST',
      url: '/api/feedback',
      headers: { ...host, 'x-git-fleet-token': token, 'content-type': 'application/json' },
      payload: JSON.stringify({ content: 'x'.repeat(1_100_000), version: '0.4.2' }),
    });
    expect(response.statusCode).toBe(413);
  } finally {
    await app.close();
    vi.unstubAllEnvs();
    vi.resetModules();
    await rm(root, { recursive: true, force: true });
  }
}, 30_000);
