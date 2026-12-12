import { execFileSync } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { expect, it, vi } from 'vitest';

const git = (cwd: string, args: string[]): string =>
  execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();

it('ffOnly 在分叉时停止，不产生合并提交', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'fleet-pull-api-'));
  const remote = path.join(root, 'remote.git');
  const a = path.join(root, 'a');
  const b = path.join(root, 'b');
  try {
    git(root, ['init', '--bare', remote]);
    git(root, ['clone', remote, a]);
    git(a, ['config', 'user.name', 'A']);
    git(a, ['config', 'user.email', 'a@example.test']);
    execFileSync('sh', ['-c', `echo base > f.txt && git add f.txt && git commit -qm base && git push -q origin HEAD:main`], { cwd: a });
    git(root, ['clone', remote, b]);
    git(b, ['config', 'user.name', 'B']);
    git(b, ['config', 'user.email', 'b@example.test']);
    execFileSync('sh', ['-c', `echo remote > r.txt && git add r.txt && git commit -qm remote && git push -q origin HEAD:main`], { cwd: a });
    execFileSync('sh', ['-c', `echo local > l.txt && git add l.txt && git commit -qm local`], { cwd: b });
    const before = git(b, ['rev-parse', 'HEAD']);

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
      const headers = { ...host, 'x-git-fleet-token': token };
      const rootId = (await app.inject({
        method: 'POST', url: '/api/repository-roots', headers, payload: { path: root },
      })).json().rootId;
      await app.inject({
        method: 'POST', url: '/api/repositories', headers, payload: { rootId, relativePath: 'b' },
      });
      const repositoryId = (await app.inject({ method: 'GET', url: '/api/repositories', headers })).json()
        .repositories[0].config.id;
      const pull = await app.inject({
        method: 'POST', url: `/api/repositories/${repositoryId}/pull`, headers, payload: { ffOnly: true },
      });
      expect(pull.statusCode).toBe(409);
      expect(pull.json().error).toContain('只允许快进');
      expect(git(b, ['rev-parse', 'HEAD'])).toBe(before);
      expect(git(b, ['log', '--format=%s', '-2']).split('\n')).toEqual(['local', 'base']);
    } finally {
      await app.close();
    }
  } finally {
    vi.unstubAllEnvs();
    vi.resetModules();
    await rm(root, { recursive: true, force: true });
  }
}, 30_000);
