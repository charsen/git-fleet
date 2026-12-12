import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { access, mkdtemp, readFile, rm, utimes, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { isAllowedUpdateUrl, openDownloadedUpdate, pruneUpdateDirectory, sanitizeUpdateFileName, startUpdateDownload, sweepPartialDownloads, updateDownloadStatus } from './update-download.js';

const temporary: string[] = [];
afterEach(async () => {
  while (temporary.length) {
    const dir = temporary.pop();
    if (dir) await rm(dir, { recursive: true, force: true });
  }
});

describe('isAllowedUpdateUrl', () => {
  it('只放行 https 的 cloud / GitHub 资产域', () => {
    expect(isAllowedUpdateUrl('https://c.mooeen.com/files/moo-git-fleet-0.2.11-macos-arm64.dmg')).toBe(true);
    expect(isAllowedUpdateUrl('https://github.com/o/r/releases/download/v0.2.11/x.dmg')).toBe(true);
    expect(isAllowedUpdateUrl('https://objects.githubusercontent.com/abc')).toBe(true);
    expect(isAllowedUpdateUrl('https://release-assets.githubusercontent.com/abc')).toBe(true);
  });

  it('拒绝 http、陌生主机、非法 URL', () => {
    expect(isAllowedUpdateUrl('http://c.mooeen.com/x.dmg')).toBe(false);
    expect(isAllowedUpdateUrl('https://evil.example.com/x.dmg')).toBe(false);
    expect(isAllowedUpdateUrl('https://127.0.0.1/x.dmg')).toBe(false);
    expect(isAllowedUpdateUrl('not a url')).toBe(false);
  });

  it('配置了自建更新服务时放行该主机', () => {
    const prev = process.env.GIT_FLEET_UPDATE_BASE_URL;
    process.env.GIT_FLEET_UPDATE_BASE_URL = 'http://127.0.0.1:9999';
    try {
      expect(isAllowedUpdateUrl('http://127.0.0.1:9999/pkg.dmg')).toBe(true);
      expect(isAllowedUpdateUrl('https://evil.example.com/x.dmg')).toBe(false);
    } finally {
      if (prev === undefined) delete process.env.GIT_FLEET_UPDATE_BASE_URL;
      else process.env.GIT_FLEET_UPDATE_BASE_URL = prev;
    }
  });
});

describe('sweepPartialDownloads', () => {
  it('清掉所有的 .part，但不动已完成的安装包', async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'mf-update-sweep-'));
    temporary.push(dir);
    await writeFile(path.join(dir, 'a.dmg.part'), 'x');
    await writeFile(path.join(dir, 'b.exe.part'), 'y');
    await writeFile(path.join(dir, 'keep.dmg'), 'z');
    const removed = await sweepPartialDownloads(dir);
    expect(removed.sort()).toEqual(['a.dmg.part', 'b.exe.part']);
    await expect(access(path.join(dir, 'a.dmg.part'))).rejects.toThrow();
    await expect(access(path.join(dir, 'keep.dmg'))).resolves.toBeUndefined();
  });
});

describe('pruneUpdateDirectory', () => {
  it('只保留最近 3 个安装包，旧版本删除', async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'mf-update-prune-'));
    temporary.push(dir);
    for (let index = 0; index < 4; index += 1) {
      const file = path.join(dir, `Moo-Fleet-0.2.${index}.dmg`);
      await writeFile(file, 'x');
      const at = new Date(2026, 0, index + 1);
      await utimes(file, at, at);
    }
    const removed = await pruneUpdateDirectory(dir, 3);
    expect(removed).toEqual(['Moo-Fleet-0.2.0.dmg']);
    await expect(access(path.join(dir, 'Moo-Fleet-0.2.0.dmg'))).rejects.toThrow();
    await expect(access(path.join(dir, 'Moo-Fleet-0.2.3.dmg'))).resolves.toBeUndefined();
  });
});

describe('sanitizeUpdateFileName', () => {
  it('取最后一段并去掉非法字符，杜绝目录穿越', () => {
    expect(sanitizeUpdateFileName('/files/Moo-Fleet-0.2.11-macos-arm64.dmg')).toBe('Moo-Fleet-0.2.11-macos-arm64.dmg');
    expect(sanitizeUpdateFileName('/x/..%2F..%2Fevil.dmg')).not.toContain('/');
    expect(sanitizeUpdateFileName('/x/')).toBe('moo-fleet-update');
    // 查询串不进文件名（URL.pathname 本来就不含查询串；这里验证纯路径段）。
    expect(sanitizeUpdateFileName('/a/b/Moo-Fleet.exe')).toBe('Moo-Fleet.exe');
  });
});

describe('startUpdateDownload', () => {
  it.each([
    {
      entry: `/downloads/releases/upload/${'a'.repeat(64)}`,
      target: '/cdn/Moo-Fleet-macos-arm64.dmg?e=fixture&token=fixture',
      expected: 'Moo-Fleet-macos-arm64.dmg',
    },
    {
      entry: `/downloads/releases/upload/${'b'.repeat(64)}`,
      target: '/cdn/Moo-Fleet-windows-x64.exe?e=fixture&token=fixture',
      expected: 'Moo-Fleet-windows-x64.exe',
    },
    {
      entry: '/releases/Moo-Fleet-macos-x64.dmg',
      target: '/assets/opaque-id',
      expected: 'Moo-Fleet-macos-x64.dmg',
    },
  ])('跟随 $entry 跳转后以 $expected 落盘', async ({ entry, target, expected }) => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'mf-update-redirect-'));
    temporary.push(dir);
    const payload = Buffer.from('isolated update package');
    const server = createServer((request, response) => {
      if (request.url === entry) {
        response.writeHead(302, { location: target });
        response.end();
        return;
      }
      response.writeHead(200, { 'content-length': String(payload.length) });
      response.end(payload);
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
    const prevBase = process.env.GIT_FLEET_UPDATE_BASE_URL;
    const prevHome = process.env.GIT_FLEET_DATA_HOME;
    process.env.GIT_FLEET_UPDATE_BASE_URL = base;
    process.env.GIT_FLEET_DATA_HOME = dir;
    try {
      await startUpdateDownload(base + entry);
      for (let i = 0; i < 300 && updateDownloadStatus().status === 'downloading'; i += 1) {
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
      const result = updateDownloadStatus();
      expect(result.status).toBe('done');
      expect(result.fileName).toBe(expected);
      expect(result.filePath).toBe(path.join(dir, 'updates', expected));
      expect(await readFile(result.filePath!)).toEqual(payload);
      expect(result.receivedBytes).toBe(payload.length);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      if (prevBase === undefined) delete process.env.GIT_FLEET_UPDATE_BASE_URL;
      else process.env.GIT_FLEET_UPDATE_BASE_URL = prevBase;
      if (prevHome === undefined) delete process.env.GIT_FLEET_DATA_HOME;
      else process.env.GIT_FLEET_DATA_HOME = prevHome;
    }
  });

  it('从配置的更新服务流式下载，报告进度并落盘', async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'mf-update-'));
    temporary.push(dir);
    const payload = Buffer.alloc(220 * 1024, 7);
    const server = createServer((_request, response) => {
      response.writeHead(200, { 'content-length': String(payload.length), 'content-type': 'application/octet-stream' });
      response.end(payload);
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    const port = (server.address() as { port: number }).port;

    const prevBase = process.env.GIT_FLEET_UPDATE_BASE_URL;
    const prevHome = process.env.GIT_FLEET_DATA_HOME;
    process.env.GIT_FLEET_UPDATE_BASE_URL = `http://127.0.0.1:${port}`;
    process.env.GIT_FLEET_DATA_HOME = dir;
    try {
      const started = await startUpdateDownload(`http://127.0.0.1:${port}/Moo-Fleet-0.2.11-macos-arm64.dmg`);
      expect(started.status).toBe('downloading');

      let current = started;
      for (let i = 0; i < 300 && current.status === 'downloading'; i += 1) {
        await new Promise((resolve) => setTimeout(resolve, 10));
        current = updateDownloadStatus();
      }
      expect(current.status).toBe('done');
      expect(current.fileName).toBe('Moo-Fleet-0.2.11-macos-arm64.dmg');
      expect(current.receivedBytes).toBe(payload.length);
      expect(current.totalBytes).toBe(payload.length);
      expect(current.filePath?.startsWith(path.join(dir, 'updates'))).toBe(true);
      const saved = await readFile(current.filePath!);
      expect(saved.equals(payload)).toBe(true);
    } finally {
      server.close();
      if (prevBase === undefined) delete process.env.GIT_FLEET_UPDATE_BASE_URL;
      else process.env.GIT_FLEET_UPDATE_BASE_URL = prevBase;
      if (prevHome === undefined) delete process.env.GIT_FLEET_DATA_HOME;
      else process.env.GIT_FLEET_DATA_HOME = prevHome;
    }
  });

  async function servePayload(payload: Buffer): Promise<{ base: string; close: () => Promise<void> }> {
    const server = createServer((_request, response) => {
      response.writeHead(200, { 'content-length': String(payload.length) });
      response.end(payload);
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const port = (server.address() as { port: number }).port;
    return { base: `http://127.0.0.1:${port}`, close: () => new Promise<void>((resolve) => server.close(() => resolve())) };
  }

  async function waitForSettled(): Promise<void> {
    for (let i = 0; i < 300 && updateDownloadStatus().status === 'downloading'; i += 1) {
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
  }

  it('摘要与大小都对上才标记 verified', async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'mf-update-verify-'));
    temporary.push(dir);
    const payload = Buffer.from('verified update package');
    const sha256 = createHash('sha256').update(payload).digest('hex');
    const server = await servePayload(payload);
    const prevBase = process.env.GIT_FLEET_UPDATE_BASE_URL;
    const prevHome = process.env.GIT_FLEET_DATA_HOME;
    process.env.GIT_FLEET_UPDATE_BASE_URL = server.base;
    process.env.GIT_FLEET_DATA_HOME = dir;
    try {
      await startUpdateDownload(`${server.base}/Moo-Fleet.dmg`, { size: payload.length, sha256 });
      await waitForSettled();
      const current = updateDownloadStatus();
      expect(current.status).toBe('done');
      expect(current.verified).toBe(true);
      expect(current.url).toBe(`${server.base}/Moo-Fleet.dmg`);
    } finally {
      await server.close();
      if (prevBase === undefined) delete process.env.GIT_FLEET_UPDATE_BASE_URL;
      else process.env.GIT_FLEET_UPDATE_BASE_URL = prevBase;
      if (prevHome === undefined) delete process.env.GIT_FLEET_DATA_HOME;
      else process.env.GIT_FLEET_DATA_HOME = prevHome;
    }
  });

  it('摘要不一致时删除文件并报错', async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'mf-update-badsha-'));
    temporary.push(dir);
    const payload = Buffer.from('tampered update package');
    const server = await servePayload(payload);
    const prevBase = process.env.GIT_FLEET_UPDATE_BASE_URL;
    const prevHome = process.env.GIT_FLEET_DATA_HOME;
    process.env.GIT_FLEET_UPDATE_BASE_URL = server.base;
    process.env.GIT_FLEET_DATA_HOME = dir;
    try {
      await startUpdateDownload(`${server.base}/Moo-Fleet.dmg`, { size: payload.length, sha256: '0'.repeat(64) });
      await waitForSettled();
      const current = updateDownloadStatus();
      expect(current.status).toBe('error');
      expect(current.error).toContain('SHA-256');
      expect(current.filePath).toBeNull();
      await expect(access(path.join(dir, 'updates', 'Moo-Fleet.dmg'))).rejects.toThrow();
    } finally {
      await server.close();
      if (prevBase === undefined) delete process.env.GIT_FLEET_UPDATE_BASE_URL;
      else process.env.GIT_FLEET_UPDATE_BASE_URL = prevBase;
      if (prevHome === undefined) delete process.env.GIT_FLEET_DATA_HOME;
      else process.env.GIT_FLEET_DATA_HOME = prevHome;
    }
  });

  it('网络错误用中文提示，不把 fetch failed 直接抛给界面', async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'mf-update-network-'));
    temporary.push(dir);
    const prevBase = process.env.GIT_FLEET_UPDATE_BASE_URL;
    const prevHome = process.env.GIT_FLEET_DATA_HOME;
    process.env.GIT_FLEET_UPDATE_BASE_URL = 'http://127.0.0.1:9';
    process.env.GIT_FLEET_DATA_HOME = dir;
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('fetch failed')));
    try {
      await startUpdateDownload('http://127.0.0.1:9/Moo-Fleet.dmg');
      await waitForSettled();
      expect(updateDownloadStatus().status).toBe('error');
      expect(updateDownloadStatus().error).toContain('无法连接下载服务器');
    } finally {
      vi.unstubAllGlobals();
      if (prevBase === undefined) delete process.env.GIT_FLEET_UPDATE_BASE_URL;
      else process.env.GIT_FLEET_UPDATE_BASE_URL = prevBase;
      if (prevHome === undefined) delete process.env.GIT_FLEET_DATA_HOME;
      else process.env.GIT_FLEET_DATA_HOME = prevHome;
    }
  });

  it('已校验的安装包被删除后，打开会明确报错', async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'mf-update-missing-'));
    temporary.push(dir);
    const payload = Buffer.from('missing later package');
    const sha256 = createHash('sha256').update(payload).digest('hex');
    const server = await servePayload(payload);
    const prevBase = process.env.GIT_FLEET_UPDATE_BASE_URL;
    const prevHome = process.env.GIT_FLEET_DATA_HOME;
    process.env.GIT_FLEET_UPDATE_BASE_URL = server.base;
    process.env.GIT_FLEET_DATA_HOME = dir;
    try {
      await startUpdateDownload(`${server.base}/Moo-Fleet.dmg`, { size: payload.length, sha256 });
      await waitForSettled();
      const current = updateDownloadStatus();
      expect(current.verified).toBe(true);
      await rm(current.filePath!, { force: true });
      await expect(openDownloadedUpdate(false)).rejects.toThrow('不在磁盘上');
    } finally {
      await server.close();
      if (prevBase === undefined) delete process.env.GIT_FLEET_UPDATE_BASE_URL;
      else process.env.GIT_FLEET_UPDATE_BASE_URL = prevBase;
      if (prevHome === undefined) delete process.env.GIT_FLEET_DATA_HOME;
      else process.env.GIT_FLEET_DATA_HOME = prevHome;
    }
  });

  it('没有校验信息的安装包拒绝打开', async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'mf-update-unverified-'));
    temporary.push(dir);
    const payload = Buffer.from('unverified package');
    const server = await servePayload(payload);
    const prevBase = process.env.GIT_FLEET_UPDATE_BASE_URL;
    const prevHome = process.env.GIT_FLEET_DATA_HOME;
    process.env.GIT_FLEET_UPDATE_BASE_URL = server.base;
    process.env.GIT_FLEET_DATA_HOME = dir;
    try {
      await startUpdateDownload(`${server.base}/Moo-Fleet.dmg`);
      await waitForSettled();
      expect(updateDownloadStatus().verified).toBe(false);
      await expect(openDownloadedUpdate(false)).rejects.toThrow('没有通过 SHA-256');
    } finally {
      await server.close();
      if (prevBase === undefined) delete process.env.GIT_FLEET_UPDATE_BASE_URL;
      else process.env.GIT_FLEET_UPDATE_BASE_URL = prevBase;
      if (prevHome === undefined) delete process.env.GIT_FLEET_DATA_HOME;
      else process.env.GIT_FLEET_DATA_HOME = prevHome;
    }
  });

  it('拒绝非白名单地址（不会发起下载）', async () => {
    await expect(startUpdateDownload('https://evil.example.com/x.dmg')).rejects.toThrow('不被允许');
  });
});
