import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { mkdir, readdir, rename, rm, stat } from 'node:fs/promises';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { UpdateDownloadStatus } from '../../shared/contracts.js';
import { conflictError, invalidRequestError } from '../errors.js';
import { dataHome } from './release-feed.js';

/**
 * 应用内下载更新安装包。
 *
 * 前端跑在本机 loopback 的 WKWebView 里，直接 `fetch` cloud / GitHub 的安装包会被 CORS
 * 拦下；所以由服务端下载（无跨域限制）并落盘，前端只轮询进度，完成后把文件交给系统
 * 安装器（打开 DMG / exe / AppImage）。这里只负责「下到本地 + 报告进度 + 打开」，不静默
 * 替换正在运行的 App——换装是用户点安装器的事，误自替换的代价太大。
 *
 * 安全：只允许 https 且主机在受信白名单（cloud 与 GitHub 资产域）；配置了
 * `GIT_FLEET_UPDATE_BASE_URL` 时也允许该主机（便于本地/内网更新服务）。
 */

/** 默认允许的下载源主机：cloud 主源 + GitHub 资产域。 */
const DEFAULT_ALLOWED_HOSTS = new Set([
  'c.mooeen.com',
  'github.com',
  'objects.githubusercontent.com',
  'release-assets.githubusercontent.com',
  'api.github.com',
]);

function customUpdateBase(): { host: string; protocol: string } | null {
  const raw = process.env.GIT_FLEET_UPDATE_BASE_URL?.trim();
  if (!raw) return null; // 只有显式配置的自建/本地更新服务才放宽主机，默认不放宽。
  try {
    const url = new URL(raw);
    return { host: url.hostname.toLowerCase(), protocol: url.protocol };
  } catch {
    return null;
  }
}

/** 是否允许从这个 URL 下载：https + 受信主机（或显式配置的更新服务主机）。 */
export function isAllowedUpdateUrl(raw: string): boolean {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return false;
  }
  const host = url.hostname.toLowerCase();
  if (url.protocol === 'https:' && DEFAULT_ALLOWED_HOSTS.has(host)) return true;
  // 自建/本地更新服务：只放行显式配置的那个主机与协议（避免任意内网地址 / 降级 http）。
  const base = customUpdateBase();
  return Boolean(base) && host === base!.host && url.protocol === base!.protocol;
}

/** 从 URL 路径里取一个安全的文件名（去掉查询串、非法字符，防目录穿越）。 */
export function sanitizeUpdateFileName(rawPathname: string): string {
  const last = rawPathname.split('/').pop() ?? '';
  let decoded = last;
  try {
    decoded = decodeURIComponent(last);
  } catch {
    // 非法百分号编码：沿用原串。
  }
  const cleaned = decoded.replace(/[^\w.-]+/g, '_').replace(/^\.+/, '').slice(0, 120);
  return cleaned || 'moo-fleet-update';
}

/** 每个版本一个文件名，跨版本会持续增长；只保留最近几个，避免 Application Support 无限膨胀。 */
export async function pruneUpdateDirectory(directory: string, keep = 3): Promise<string[]> {
  const names = await readdir(directory).catch(() => [] as string[]);
  const files = await Promise.all(names.map(async (name) => {
    if (name.endsWith('.part')) return null;
    const info = await stat(path.join(directory, name)).catch(() => null);
    return info?.isFile() ? { name, mtime: info.mtimeMs } : null;
  }));
  const keepers = new Set(
    files.filter((entry): entry is { name: string; mtime: number } => entry !== null)
      .sort((left, right) => right.mtime - left.mtime)
      .slice(0, keep)
      .map((entry) => entry.name),
  );
  const removed: string[] = [];
  for (const entry of files) {
    if (!entry || keepers.has(entry.name)) continue;
    await rm(path.join(directory, entry.name), { force: true }).catch(() => undefined);
    removed.push(entry.name);
  }
  return removed;
}

/** 单实例下载：开始新下载前清掉上次崩溃留下的 .part。 */
export async function sweepPartialDownloads(directory: string): Promise<string[]> {
  const names = await readdir(directory).catch(() => [] as string[]);
  const partials = names.filter((name) => name.endsWith('.part'));
  await Promise.all(partials.map((name) => rm(path.join(directory, name), { force: true }).catch(() => undefined)));
  return partials;
}

let state: UpdateDownloadStatus = {
  status: 'idle',
  receivedBytes: 0,
  totalBytes: null,
  filePath: null,
  fileName: null,
  error: null,
  verified: false,
  url: null,
};

/** 一段数据都没收到就中止的阈值；有进展会重置。 */
const idleTimeoutMs = 60_000;

export interface ExpectedArtifact {
  size: number | null;
  sha256: string | null;
}
let controller: AbortController | null = null;

function snapshot(): UpdateDownloadStatus {
  return { ...state };
}

export function updateDownloadStatus(): UpdateDownloadStatus {
  return snapshot();
}

async function runDownload(
  url: string,
  destination: string,
  signal: AbortSignal,
  expected: ExpectedArtifact | null,
  abort: () => void,
): Promise<void> {
  let temporary = `${destination}.part`;
  let idleTimer: NodeJS.Timeout | undefined;
  const armIdleTimer = () => {
    clearTimeout(idleTimer);
    idleTimer = setTimeout(abort, idleTimeoutMs);
  };
  try {
    const response = await fetch(url, {
      signal,
      redirect: 'follow',
      headers: { 'user-agent': 'moo-fleet-updater' },
    });
    if (!response.ok || !response.body) throw new Error(`下载失败：HTTP ${response.status}`);
    // 第一跳已经校验过 https + 白名单，但 redirect:'follow' 的最终地址不再经过
    // 白名单；至少确认它没有降级成明文 http（内容本身另有 SHA-256 校验）。
    const finalUrl = new URL(response.url || url);
    const custom = customUpdateBase();
    const safeProtocol = finalUrl.protocol === 'https:'
      || (custom?.protocol === finalUrl.protocol && finalUrl.hostname.toLowerCase() === custom.host);
    if (!safeProtocol) throw new Error('更新下载被重定向到不安全的地址，已停止');
    // Cloud 固定入口以哈希结尾；跟随七牛跳转后才有安装包文件名。
    // 某些资产服务的最终 URL 只有不透明 ID，此时保留入口原名，避免丢掉原有扩展名。
    const responseName = sanitizeUpdateFileName(new URL(response.url || url).pathname);
    const finalDestination = path.extname(responseName)
      ? path.join(path.dirname(destination), responseName) : destination;
    temporary = `${finalDestination}.part`;
    state.fileName = path.basename(finalDestination);
    const length = Number(response.headers.get('content-length'));
    state.totalBytes = Number.isFinite(length) && length > 0 ? length : null;
    const source = Readable.fromWeb(response.body as unknown as import('node:stream/web').ReadableStream);
    const hash = createHash('sha256');
    armIdleTimer();
    source.on('data', (chunk: Buffer) => {
      state.receivedBytes += chunk.length;
      hash.update(chunk);
      armIdleTimer();
    });
    await pipeline(source, createWriteStream(temporary, { mode: 0o600 }));
    clearTimeout(idleTimer);
    // 完整但内容错误的包同样危险（错上传/被替换/200 HTML），必须按服务端给的
    // size + SHA-256 校验；少一个字节或摘要不一致都删掉，不交给系统打开。
    const digest = hash.digest('hex');
    if (expected?.size !== null && expected?.size !== undefined && state.receivedBytes !== expected.size) {
      throw new Error(`安装包大小不一致（期望 ${expected.size} 字节，实际 ${state.receivedBytes} 字节），已删除`);
    }
    if (expected?.sha256 && digest !== expected.sha256) {
      throw new Error('安装包 SHA-256 校验失败，已删除下载文件');
    }
    await rm(finalDestination, { force: true }).catch(() => undefined);
    await rename(temporary, finalDestination);
    await pruneUpdateDirectory(path.dirname(finalDestination)).catch(() => undefined);
    state = {
      ...state,
      status: 'done',
      filePath: finalDestination,
      totalBytes: state.totalBytes ?? state.receivedBytes,
      verified: Boolean(expected?.sha256),
    };
  } catch (error) {
    clearTimeout(idleTimer);
    await rm(temporary, { force: true }).catch(() => undefined);
    const aborted = error instanceof Error && (error.name === 'AbortError' || error.name === 'TimeoutError');
    const network = error instanceof TypeError || (error instanceof Error && error.message === 'fetch failed');
    state = {
      ...state,
      status: 'error',
      error: aborted
        ? '下载超时或已取消，请重试'
        : network
          ? '无法连接下载服务器，请检查网络或代理'
          : error instanceof Error ? error.message : '下载失败',
    };
  } finally {
    controller = null;
  }
}

/** 开始下载；同一时间只允许一个。返回起始状态（后续靠轮询）。 */
export async function startUpdateDownload(
  rawUrl: string,
  expected: ExpectedArtifact | null = null,
): Promise<UpdateDownloadStatus> {
  if (state.status === 'downloading') throw conflictError('已有更新正在下载，请稍候');
  if (!isAllowedUpdateUrl(rawUrl)) throw invalidRequestError('更新下载地址不被允许');
  const url = new URL(rawUrl);
  const fileName = sanitizeUpdateFileName(url.pathname);
  const directory = path.join(dataHome(), 'updates');
  await mkdir(directory, { recursive: true, mode: 0o700 });
  await sweepPartialDownloads(directory);
  // 即使用户这次没下完，也顺手把旧版本安装包收敛到最近 3 个。
  await pruneUpdateDirectory(directory).catch(() => undefined);
  const destination = path.join(directory, fileName);
  state = {
    status: 'downloading',
    receivedBytes: 0,
    totalBytes: null,
    filePath: null,
    fileName,
    error: null,
    verified: false,
    url: url.toString(),
  };
  controller = new AbortController();
  const signal = controller.signal;
  void runDownload(url.toString(), destination, signal, expected, () => controller?.abort());
  return snapshot();
}

/** 打开/定位已下载的安装包（交给系统默认程序）。 */
export async function openDownloadedUpdate(reveal: boolean): Promise<void> {
  if (state.status !== 'done' || !state.filePath) throw conflictError('还没有下载完成的更新');
  if (!state.verified) {
    throw conflictError('这个安装包没有通过 SHA-256 校验，已阻止打开；请重新检查更新并下载');
  }
  const target = state.filePath;
  await stat(target).catch(() => {
    throw conflictError('安装包已不在磁盘上，请重新下载');
  });
  const platform = process.platform;
  let command: string;
  let args: string[];
  if (platform === 'darwin') {
    command = 'open';
    args = reveal ? ['-R', target] : [target];
  } else if (platform === 'win32') {
    command = reveal ? 'explorer.exe' : 'cmd.exe';
    args = reveal ? [`/select,${target}`] : ['/c', 'start', '', target];
  } else {
    command = 'xdg-open';
    args = [reveal ? path.dirname(target) : target];
  }
  await new Promise<void>((resolve, reject) => {
    const child = spawn(command, args, { detached: true, shell: false, stdio: 'ignore' });
    child.once('error', reject);
    child.once('exit', (code) => {
      child.unref();
      // Windows 的 explorer.exe 即使成功也常返回 1，不能按退出码判失败；
      // macOS/Linux 的 open/xdg-open 非零就是真的没打开（文件被清理、无处理器等）。
      if (platform === 'win32' || code === 0) resolve();
      else reject(new Error(`无法打开安装包（系统命令退出码 ${code ?? '未知'}）`));
    });
  });
}
