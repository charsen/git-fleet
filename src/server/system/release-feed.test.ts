import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { artifactExpectation, buildNumber, checkLatestRelease, installId } from './release-feed.js';

const originalBase = process.env.GIT_FLEET_UPDATE_BASE_URL;
const originalHome = process.env.GIT_FLEET_DATA_HOME;

let dataHome: string;

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function availablePayload(): Record<string, unknown> {
  return {
    ok: true,
    update_available: true,
    mandatory: false,
    action: 'download',
    latest: { version: '0.2.1', build_number: 201, notes: '修复若干问题' },
    download: { url: 'https://cdn.test/moo-fleet-0.2.1.dmg' },
    reason: null,
  };
}

beforeEach(async () => {
  dataHome = await mkdtemp(path.join(os.tmpdir(), 'moo-fleet-update-'));
  process.env.GIT_FLEET_DATA_HOME = dataHome;
  process.env.GIT_FLEET_UPDATE_BASE_URL = 'https://updates.test';
});

afterEach(async () => {
  vi.unstubAllGlobals();
  await rm(dataHome, { recursive: true, force: true });

  if (originalBase === undefined) delete process.env.GIT_FLEET_UPDATE_BASE_URL;
  else process.env.GIT_FLEET_UPDATE_BASE_URL = originalBase;

  if (originalHome === undefined) delete process.env.GIT_FLEET_DATA_HOME;
  else process.env.GIT_FLEET_DATA_HOME = originalHome;
});

describe('buildNumber', () => {
  it('与打包脚本使用同一公式', () => {
    expect(buildNumber('0.2.1')).toBe(201);
    expect(buildNumber('1.2.3')).toBe(10203);
    expect(buildNumber('v0.4.2')).toBe(402);
    expect(buildNumber('0.4.2-rc.1')).toBe(402);
    expect(buildNumber('dev')).toBeNull();
  });
});

describe('checkLatestRelease', () => {
  it('maps an available update and sends install identity', async () => {
    const fetcher = vi.fn(async (_input: string | URL | Request, _init?: RequestInit) => json(availablePayload()));
    vi.stubGlobal('fetch', fetcher);

    const result = await checkLatestRelease('0.2.0');

    expect(result.latest).toBe('0.2.1');
    expect(result.latestBuild).toBe(201);
    expect(result.releaseUrl).toBe('https://cdn.test/moo-fleet-0.2.1.dmg');
    expect(result.reason).toBeNull();

    const request = new URL(String(fetcher.mock.calls[0]?.[0]));
    expect(request.pathname).toBe('/api/v1/updates/check');
    expect(request.searchParams.get('app')).toBe('moo-git-fleet');
    expect(request.searchParams.get('current_version')).toBe('0.2.0');
    expect(request.searchParams.get('current_build')).toBe('200');
    expect(request.searchParams.get('channel')).toBe('stable');

    const stored = (await readFile(path.join(dataHome, 'install-id'), 'utf8')).trim();
    expect(stored).toMatch(/^[0-9a-f-]{36}$/);
    expect(request.searchParams.get('install_id')).toBe(stored);
  });

  it('keeps the same install id across checks', async () => {
    const fetcher = vi.fn(async (_input: string | URL | Request, _init?: RequestInit) => json(availablePayload()));
    vi.stubGlobal('fetch', fetcher);

    await checkLatestRelease('0.2.0');
    await checkLatestRelease('0.2.0');

    const ids = fetcher.mock.calls.map(([input]) => new URL(String(input)).searchParams.get('install_id'));
    expect(ids[0]).toBe(ids[1]);
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it('reports up to date without a failure reason', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => json({
      ok: true,
      update_available: false,
      latest: { version: '0.2.0' },
      reason: null,
    })));

    const result = await checkLatestRelease('0.2.0');

    expect(result.latest).toBe('0.2.0');
    expect(result.reason).toBeNull();
  });

  it('does not pretend restricted versions are up to date', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => json({
      ok: true,
      update_available: false,
      reason: 'restricted',
    })));

    const result = await checkLatestRelease('0.2.0');

    expect(result.latest).toBeNull();
    expect(result.reason).toContain('暂未');
  });

  it('turns an unknown app into a readable reason', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => json({ ok: false, error: { message: '软件不存在' } }, 404)));

    const result = await checkLatestRelease('0.2.0');

    expect(result.latest).toBeNull();
    expect(result.reason).toContain('还没有在更新服务登记');
  });

  it('turns a timeout into a readable reason', async () => {
    const abort = new Error('The operation was aborted due to timeout');
    abort.name = 'TimeoutError';
    vi.stubGlobal('fetch', vi.fn(async () => { throw abort; }));

    expect((await checkLatestRelease('0.2.0')).reason).toContain('超时');
  });

  it('同一地址不再返回校验信息时清掉旧摘要', async () => {
    const withSha = {
      ...availablePayload(),
      download: { url: 'https://cdn.test/reused.dmg', size: 100, sha256: 'ab'.repeat(32) },
    };
    const withoutSha = {
      ...availablePayload(),
      download: { url: 'https://cdn.test/reused.dmg' },
    };
    vi.stubGlobal('fetch', vi.fn()
      .mockResolvedValueOnce(json(withSha))
      .mockResolvedValueOnce(json(withoutSha)));

    await checkLatestRelease('0.2.0');
    expect(artifactExpectation('https://cdn.test/reused.dmg')).not.toBeNull();
    await checkLatestRelease('0.2.0');
    expect(artifactExpectation('https://cdn.test/reused.dmg')).toBeNull();
  });

  it('更新服务返回超大内容时按失败处理', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('x'.repeat(300 * 1024), { status: 200 })));
    const result = await checkLatestRelease('0.2.0');
    expect(result.latest).toBeNull();
    expect(result.reason).toContain('过大');
  });

  it('商店分发保留 open_store，不把商店页当安装包地址', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(json({
      ...availablePayload(),
      action: 'open_store',
      store_url: 'https://apps.apple.com/app/id123',
      download: null,
      mandatory: true,
    })));

    const result = await checkLatestRelease('0.2.0');
    expect(result.action).toBe('open_store');
    expect(result.storeUrl).toBe('https://apps.apple.com/app/id123');
    expect(result.releaseUrl).toBe('https://github.com/charsen/moo-git-fleet/releases');
    expect(result.mandatory).toBe(true);
    expect(result.downloadSha256).toBeNull();
  });

  it('损坏的 install-id 会被重新生成', async () => {
    await writeFile(path.join(dataHome, 'install-id'), 'bad id with spaces!\n', { mode: 0o600 });
    const id = await installId();
    expect(id).toMatch(/^[A-Za-z0-9][A-Za-z0-9._:-]{3,127}$/);
    expect((await readFile(path.join(dataHome, 'install-id'), 'utf8')).trim()).toBe(id);
  });

  it('把安装包大小与 SHA-256 带出并记住，供下载后校验', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(json({
      ...availablePayload(),
      download: {
        url: 'https://cdn.test/moo-fleet-0.2.1.dmg',
        size: 123456,
        sha256: 'ab'.repeat(32),
      },
    })));

    const result = await checkLatestRelease('0.2.0');
    expect(result.downloadSize).toBe(123456);
    expect(result.downloadSha256).toBe('ab'.repeat(32));
    expect(artifactExpectation('https://cdn.test/moo-fleet-0.2.1.dmg')).toEqual({
      size: 123456,
      sha256: 'ab'.repeat(32),
    });
  });

  it('does not expose a version without a download address', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => json({
      ok: true,
      update_available: true,
      action: 'download',
      latest: { version: '0.2.1' },
      download: null,
    })));

    const result = await checkLatestRelease('0.2.0');

    expect(result.latest).toBeNull();
    expect(result.reason).toContain('下载地址');
  });
});
