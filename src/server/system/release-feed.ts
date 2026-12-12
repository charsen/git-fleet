import { randomUUID } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { ReleaseCheckResult } from '../../shared/contracts.js';
import { releasesUrl } from '../../shared/app-links.js';
import { buildNumber } from '../../shared/version.js';
import { readBodyCapped, ResponseBodyTooLargeError } from './http-body.js';

/**
 * 查询云端最新发布版本。
 *
 * 统一走 `GET /api/v1/updates/check`；install_id 存在用户数据目录，
 * 升级/重装后保持稳定。旧的 GitHub `releases/latest` 跳转检查已废弃。
 *
 * 约束：
 * - 失败不抛错，统一落在 `reason` 里；检查更新不该让界面报错。
 * - 不做服务端缓存：结果依赖当前版本/平台/架构/install_id，缓存会串人。
 * - 超时 5 秒；前台小动作，不能挂着等。
 * - 地址可用 `GIT_FLEET_UPDATE_BASE_URL` 覆盖，数据目录可用
 *   `GIT_FLEET_DATA_HOME` 覆盖，方便离线验证。
 */

const REQUEST_TIMEOUT_MS = 5_000;

interface ApiPayload {
  ok?: boolean;
  update_available?: boolean;
  mandatory?: boolean;
  action?: string;
  reason?: string | null;
  latest?: { version?: string; build_number?: number | string | null; notes?: string | null } | null;
  download?: { url?: string; size?: number | string; sha256?: string | null } | null;
  store_url?: string | null;
  error?: { code?: string; message?: string } | null;
}

export function dataHome(): string {
  const override = process.env.GIT_FLEET_DATA_HOME?.trim();
  if (override) return override;

  if (process.platform === 'darwin') {
    return path.join(os.homedir(), 'Library', 'Application Support', 'Moo Fleet');
  }
  if (process.platform === 'win32') {
    return path.join(process.env.APPDATA ?? os.homedir(), 'Moo Fleet');
  }
  return path.join(process.env.XDG_DATA_HOME ?? path.join(os.homedir(), '.local', 'share'), 'moo-fleet');
}

/** 匿名安装标识；文件权限 0600，内容只是一个 UUID。 */
export async function installId(): Promise<string> {
  const directory = dataHome();
  const file = path.join(directory, 'install-id');

  try {
    const existing = (await readFile(file, 'utf8')).trim();
    // 只接受服务端格式的 ID。损坏/手改的旧值会让每次检查都 422，
    // 换一个临时 ID 也救不回来——直接重新生成。
    if (/^[A-Za-z0-9][A-Za-z0-9._:-]{3,127}$/.test(existing)) return existing;
  } catch {
    // 首次运行或文件被清理：下面生成。
  }

  const value = randomUUID();
  await mkdir(directory, { recursive: true, mode: 0o700 });
  await writeFile(file, `${value}\n`, { mode: 0o600 });
  return value;
}

// 构建号公式与客户端「同版本重打包」判断共用一份实现。
export { buildNumber } from '../../shared/version.js';

function platform(): string {
  if (process.platform === 'darwin') return 'macos';
  if (process.platform === 'win32') return 'windows';
  return process.platform;
}

function latestBuildNumber(payload: ApiPayload): number | null {
  const raw = Number(payload.latest?.build_number);
  return Number.isFinite(raw) && raw > 0 ? raw : null;
}

function failure(checkedAt: string, reason: string): ReleaseCheckResult {
  return {
    latest: null,
    latestBuild: null,
    releaseUrl: releasesUrl,
    action: null,
    storeUrl: null,
    mandatory: false,
    downloadSize: null,
    downloadSha256: null,
    checkedAt,
    reason,
  };
}

/**
 * 最近一次检查里「下载地址 → 期望大小/摘要」。
 *
 * 下载接口只收到 URL，校验信息必须由服务端自己记住：不能让客户端自报大小/哈希，
 * 否则校验形同虚设。只保留少量条目，避免长时间运行后无限增长。
 */
const artifactExpectations = new Map<string, { size: number | null; sha256: string | null }>();

export function artifactExpectation(url: string): { size: number | null; sha256: string | null } | null {
  return artifactExpectations.get(url) ?? null;
}

function rememberArtifactExpectation(url: string, expectation: { size: number | null; sha256: string | null }): void {
  artifactExpectations.set(url, expectation);
  while (artifactExpectations.size > 8) {
    const oldest = artifactExpectations.keys().next().value;
    if (oldest === undefined) break;
    artifactExpectations.delete(oldest);
  }
}

function reasonText(payload: ApiPayload): string {
  if (payload.error?.message) return payload.error.message;

  switch (payload.reason) {
    case 'no_package_for_platform':
      return '当前平台还没有发布包';
    case 'arch_required':
      return '缺少芯片架构信息';
    case 'restricted':
      return '当前版本暂未对你开放';
    default:
      return '检查更新失败';
  }
}

export async function checkLatestRelease(currentVersion: string): Promise<ReleaseCheckResult> {
  const checkedAt = new Date().toISOString();

  let id: string;
  try {
    id = await installId();
  } catch {
    // 数据目录不可写时仍然检查，只是这次换一个临时 ID。
    id = randomUUID();
  }

  let url: URL;
  try {
    url = new URL('/api/v1/updates/check', process.env.GIT_FLEET_UPDATE_BASE_URL ?? 'https://c.mooeen.com');
  } catch {
    return failure(checkedAt, '更新服务地址配置不正确');
  }

  const build = buildNumber(currentVersion);
  url.search = new URLSearchParams({
    app: 'moo-git-fleet',
    current_version: currentVersion,
    ...(build !== null ? { current_build: String(build) } : {}),
    platform: platform(),
    arch: process.arch,
    channel: 'stable',
    install_id: id,
  }).toString();

  let response: Response;
  try {
    response = await fetch(url, {
      headers: { 'user-agent': `moo-fleet/${currentVersion}` },
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
  } catch (error) {
    const timedOut = error instanceof Error && (error.name === 'TimeoutError' || error.name === 'AbortError');
    return failure(checkedAt, timedOut ? '连接更新服务器超时' : '无法连接更新服务器，请检查网络或代理');
  }

  if (response.status === 404) return failure(checkedAt, '软件还没有在更新服务登记');
  if (response.status === 429) return failure(checkedAt, '检查过于频繁，请稍后再试');
  if (!response.ok) return failure(checkedAt, `更新服务返回 ${response.status}`);

  let payload: ApiPayload;
  try {
    // 检查结果只有几个字段；异常端点不能把整段流读进内存。
    payload = JSON.parse(await readBodyCapped(response, 256 * 1024)) as ApiPayload;
  } catch (error) {
    return failure(
      checkedAt,
      error instanceof ResponseBodyTooLargeError
        ? '更新服务返回的内容过大'
        : '更新服务返回了无法识别的内容',
    );
  }

  if (!payload || payload.ok !== true) {
    return failure(checkedAt, reasonText(payload ?? {}));
  }

  if (payload.update_available !== true) {
    if (payload.reason === 'no_package_for_platform' || payload.reason === 'arch_required' || payload.reason === 'restricted') {
      return failure(checkedAt, reasonText(payload));
    }

    return {
      latest: payload.latest?.version ?? null,
      latestBuild: latestBuildNumber(payload),
      releaseUrl: releasesUrl,
      action: null,
      storeUrl: null,
      mandatory: false,
      downloadSize: null,
      downloadSha256: null,
      checkedAt,
      reason: null,
    };
  }

  const version = payload.latest?.version;
  const mandatory = payload.mandatory === true;

  // 商店分发版不能应用内下载：保留 action，把链接交给界面显示「去商店更新」，
  // 不要把它当安装包地址塞给下载控件（主机白名单会拒、下载到的会是网页）。
  if (payload.action === 'open_store') {
    if (!version || !payload.store_url) {
      return failure(checkedAt, '更新服务没有返回版本或商店地址');
    }
    return {
      latest: version,
      latestBuild: latestBuildNumber(payload),
      releaseUrl: releasesUrl,
      action: 'open_store',
      storeUrl: payload.store_url,
      mandatory,
      downloadSize: null,
      downloadSha256: null,
      checkedAt,
      reason: null,
    };
  }

  const downloadUrl = payload.download?.url;
  if (!version || !downloadUrl) {
    return failure(checkedAt, '更新服务没有返回版本或下载地址');
  }

  const rawSize = Number(payload.download?.size);
  const downloadSize = Number.isFinite(rawSize) && rawSize > 0 ? rawSize : null;
  const rawSha = typeof payload.download?.sha256 === 'string' ? payload.download.sha256.trim().toLowerCase() : '';
  const downloadSha256 = /^[a-f0-9]{64}$/.test(rawSha) ? rawSha : null;
  if (downloadSize !== null || downloadSha256 !== null) {
    rememberArtifactExpectation(downloadUrl, { size: downloadSize, sha256: downloadSha256 });
  } else {
    // 同一个地址这次没给校验信息：清掉旧条目，别拿上一次的摘要去校验新文件。
    artifactExpectations.delete(downloadUrl);
  }

  return {
    latest: version,
    latestBuild: latestBuildNumber(payload),
    releaseUrl: downloadUrl,
    action: 'download',
    storeUrl: null,
    mandatory,
    downloadSize,
    downloadSha256,
    checkedAt,
    reason: null,
  };
}
