import { createHash } from 'node:crypto';
import path from 'node:path';
import { lstat, readFile, readdir, stat } from 'node:fs/promises';
import type { OperationRecord } from '../../shared/contracts.js';
import { runGitText } from '../git/runner.js';
import { operationLogRetentionDaysValue, operationLogSnapshots, type OperationLogSnapshot } from '../operations/service.js';
import type { ActivityCommitRaw } from './merge.js';

/**
 * 动态页的内存缓存：单仓提交扫描 + 操作日志。
 *
 * 只解决一件事——重建一次时间线不该重新把几十个仓库的 git 日志、几十 MB 操作日志
 * 再解析一遍。都不落盘：进程重启后第一次打开动态页会重新扫一轮（几十毫秒级），
 * 换来的是没有磁盘格式、没有版本迁移、没有残留文件要清理。
 *
 * 业务口径（哪些提交、哪些操作进动态）在 service.ts，这里只管「算过的答案」。
 */
export type ParsedCommit = Omit<ActivityCommitRaw, 'repositoryId' | 'repositoryName'>;

/** 缓存多少个仓库的扫描结果；超过后按写入顺序丢最早的。 */
const commitScanCacheMaxEntries = 80;

interface CommitScanCacheEntry {
  /** 引用指纹，见 repositoryFingerprint */
  signature: string;
  /** 未按时间窗口裁剪的最近 N 条提交 */
  commits: ParsedCommit[];
  /** 输出被截断或取满单仓上限 */
  hitLimit: boolean;
  /**
   * 按「窗口起点」缓存的窗口内提交总数（含 merge），用来判断 max-count
   * 是否真的把窗口内的提交截掉了。引用一变整条缓存就会重建，不会有陈旧值。
   */
  windowTotals: Map<string, number | null>;
}

const commitScanCache = new Map<string, CommitScanCacheEntry>();

/** 单文件最多保留多少条动态操作；再多的用户操作也够动态页翻很久了。 */
const feedOperationLimit = 5_000;
const operationPrefixBytes = 64 * 1024;

interface OperationFileCacheEntry {
  size: number;
  mtimeMs: number;
  ino: number;
  /**
   * 前 64 KB 的 sha1。
   *
   * 光比大小/ino 不够：操作日志会被**整份重写**（验收夹具按时间排序后覆盖写、
   * 手工修日志也一样），重写后 inode 不变、还可能变大——只按「变大了就增量读」
   * 会把新内容当成尾巴，前半段永远读不到（症状是批量卡整批消失）。
   */
  prefix: string;
  /** 已消费到的字节偏移（总在完整行之后） */
  offset: number;
  records: OperationRecord[];
}

const operationFileCache = new Map<string, OperationFileCacheEntry>();

function logPrefixHash(buffer: Buffer): string {
  return createHash('sha1').update(buffer.subarray(0, operationPrefixBytes)).digest('hex');
}

/** 一个路径的「内容可能变了」判据；不存在时用 - 占位，与「存在但为空」区分开。 */
async function pathSignature(target: string): Promise<string> {
  try {
    const info = await lstat(target);
    return info.mtimeMs + ':' + info.size + ':' + info.ino;
  } catch {
    return '-';
  }
}

/** 递归列出引用目录下的文件状态；引用层级（refs/remotes/<remote>/<branch>）不会太深。 */
async function collectRefStats(directory: string, relative: string, out: string[], depth: number): Promise<void> {
  if (depth > 6) throw new Error('引用目录层级异常');
  const entries = await readdir(directory, { withFileTypes: true });
  for (const entry of entries) {
    const childRelative = relative === '' ? entry.name : relative + '/' + entry.name;
    const absolute = path.join(directory, entry.name);
    if (entry.isDirectory()) {
      await collectRefStats(absolute, childRelative, out, depth + 1);
      continue;
    }
    out.push(childRelative + '=' + await pathSignature(absolute));
  }
}

/**
 * 引用指纹：用文件状态判断「引用有没有动」，省掉每个仓库一次 git 进程。
 *
 * git log --branches --remotes --tags HEAD 能看到的提交完全由 .git 里的引用决定：
 * HEAD、packed-refs、shallow 与 refs/{heads,remotes,tags} 下的文件。新提交、fetch、
 * 建删分支或 tag、git gc 打包，都会改动它们的 mtime / inode / 内容，所以这些状态
 * 合起来等价于 rev-parse 的答案，而代价只是几次 stat。
 *
 * 读不出来、.git 不是目录（worktree / submodule 的 gitdir 在别处）时返回 null，
 * 调用方退回 git rev-parse。宁可多起一次进程，也不能拿旧数据糊弄用户。
 */
async function refsFingerprint(cwd: string): Promise<string | null> {
  const dotGit = path.join(cwd, '.git');
  try {
    if (!(await stat(dotGit)).isDirectory()) return null;
    const parts = [(await readFile(path.join(dotGit, 'HEAD'), 'utf8')).trim()];
    for (const name of ['HEAD', 'packed-refs', 'shallow', 'ORIG_HEAD']) {
      parts.push(name + '=' + await pathSignature(path.join(dotGit, name)));
    }
    const refsDirectory = path.join(dotGit, 'refs');
    const refs: string[] = [];
    try {
      await collectRefStats(refsDirectory, '', refs, 0);
    } catch (error) {
      // refs 目录还不存在（刚 init、还没有任何提交）：这是确定的空集合，不是错误
      if (!(error instanceof Error && (error as NodeJS.ErrnoException).code === 'ENOENT')) throw error;
    }
    refs.sort();
    parts.push(refs.join('\n'));
    return 'refs:' + parts.join('|');
  } catch {
    return null;
  }
}

/** 仓库指纹：优先用文件状态，读不出来时退回 git rev-parse。 */
export async function repositoryFingerprint(cwd: string): Promise<string | null> {
  const refs = await refsFingerprint(cwd);
  if (refs !== null) return refs;
  try {
    const output = await runGitText(cwd, ['rev-parse', '--branches', '--remotes', '--tags', 'HEAD'], 5_000);
    return 'git:' + output;
  } catch {
    return null;
  }
}

/** 读一仓的提交扫描结果；指纹没变才复用。 */
export function readCommitScan(cwd: string, fingerprint: string): CommitScanCacheEntry | null {
  const cached = commitScanCache.get(cwd);
  if (!cached) return null;
  if (cached.signature !== fingerprint) {
    // 引用动过：旧结果立刻作废，别让它占着位置
    commitScanCache.delete(cwd);
    return null;
  }
  // 命中即刷新写入顺序：仓库数超过上限时按 LRU 淘汰，否则「最常看的那些仓」
  // 会跟一堆只看过一次的仓一起被轮换掉，每次重建都得重跑 git log。
  commitScanCache.delete(cwd);
  commitScanCache.set(cwd, cached);
  return cached;
}

/** 写回一仓的结果；超出上限时丢最早写入的那一仓。 */
export function writeCommitScan(cwd: string, scan: { fingerprint: string; commits: ParsedCommit[]; hitLimit: boolean }): void {
  commitScanCache.set(cwd, {
    signature: scan.fingerprint,
    commits: scan.commits,
    hitLimit: scan.hitLimit,
    windowTotals: new Map(),
  });
  while (commitScanCache.size > commitScanCacheMaxEntries) {
    const oldest = commitScanCache.keys().next().value as string | undefined;
    if (!oldest) break;
    commitScanCache.delete(oldest);
  }
}

/** 记住某次窗口统计，供后续同窗口请求复用（最多 8 个窗口起点）。 */
export function rememberWindowTotal(cwd: string, fingerprint: string, startAt: string, total: number | null): void {
  const cached = commitScanCache.get(cwd);
  if (!cached || cached.signature !== fingerprint) return;
  while (cached.windowTotals.size >= 8) {
    const oldest = cached.windowTotals.keys().next().value as string | undefined;
    if (!oldest) break;
    cached.windowTotals.delete(oldest);
  }
  cached.windowTotals.set(startAt, total);
}

/** 解析一段日志里完整的行；末尾不足一行的字节留给下一次追加。 */
function parseOperationChunk(
  text: string,
  accept: (record: OperationRecord) => boolean,
): { records: OperationRecord[]; consumed: number } {
  const lastNewline = text.lastIndexOf('\n');
  if (lastNewline < 0) return { records: [], consumed: 0 };
  const complete = text.slice(0, lastNewline + 1);
  const records: OperationRecord[] = [];
  for (const line of complete.split('\n')) {
    if (!line) continue;
    try {
      const parsed = JSON.parse(line) as OperationRecord;
      // 先补默认再交给 accept：旧版本写下的记录可能没有 batchId 字段，
      // 用 undefined 去判「是不是批次」会把单仓失败 Fetch 误判成批次而丢掉。
      const record = { ...parsed, batchId: parsed.batchId ?? null };
      if (!accept(record)) continue;
      records.push(record);
    } catch {
      // 单行损坏不影响其余记录。
    }
  }
  return { records, consumed: Buffer.byteLength(complete, 'utf8') };
}

/** 把各文件缓存里的记录按保留期过滤、按时间倒序截断，得到最终要展示的操作。 */
function collectCachedOperations(): { records: OperationRecord[]; truncated: boolean } {
  const retentionStart = Date.now() - operationLogRetentionDaysValue() * 86_400_000;
  const records: OperationRecord[] = [];
  for (const entry of operationFileCache.values()) {
    for (const record of entry.records) {
      const at = Date.parse(record.finishedAt ?? record.startedAt ?? '');
      if (Number.isFinite(at) && at >= retentionStart) records.push(record);
    }
  }
  const truncated = records.length > feedOperationLimit;
  if (truncated) {
    records.sort((left, right) =>
      Date.parse(right.finishedAt ?? right.startedAt ?? '') - Date.parse(left.finishedAt ?? left.startedAt ?? ''));
    records.length = feedOperationLimit;
  }
  return { records, truncated };
}

/** 把一个分片的新增内容并进缓存；签名不变时零 IO。 */
async function syncOperationFile(
  snapshot: OperationLogSnapshot,
  accept: (record: OperationRecord) => boolean,
): Promise<void> {
  const cached = operationFileCache.get(snapshot.name);
  if (cached && cached.ino === snapshot.ino && cached.size === snapshot.size && cached.mtimeMs === snapshot.mtimeMs) return;
  const buffer = await readFile(snapshot.path).catch(() => null);
  if (!buffer) return;
  // 文件只在末尾追加、且前缀没被改写：从上次消费的位置读尾巴。
  // 前缀对不上说明整份被重写过（排序后覆盖写），必须重读。
  if (cached && cached.ino === snapshot.ino && snapshot.size > cached.size
    && cached.prefix === logPrefixHash(buffer)) {
    const parsed = parseOperationChunk(buffer.subarray(cached.offset).toString('utf8'), accept);
    if (parsed.records.length > 0) {
      cached.records.push(...parsed.records);
      if (cached.records.length > feedOperationLimit) cached.records.splice(0, cached.records.length - feedOperationLimit);
    }
    cached.offset += parsed.consumed;
    cached.size = snapshot.size;
    cached.mtimeMs = snapshot.mtimeMs;
    cached.ino = snapshot.ino;
    return;
  }
  // 新文件、被重写或变短：整段重读。
  const parsed = parseOperationChunk(buffer.toString('utf8'), accept);
  operationFileCache.set(snapshot.name, {
    size: snapshot.size,
    mtimeMs: snapshot.mtimeMs,
    ino: snapshot.ino,
    prefix: logPrefixHash(buffer),
    offset: parsed.consumed,
    records: parsed.records,
  });
}

/** 读取「值得进动态」的操作记录：按文件增量解析 + 按保留期过滤。 */
export async function readFeedOperations(
  accept: (record: OperationRecord) => boolean,
): Promise<{ records: OperationRecord[]; truncated: boolean }> {
  let snapshots: Awaited<ReturnType<typeof operationLogSnapshots>>;
  try {
    snapshots = await operationLogSnapshots();
  } catch {
    // 操作目录暂时读不到（权限变化、被杀软占用、句柄耗尽）时保留已有缓存：
    // 退化成「0 条操作」会让动态整块只剩提交，用户会以为操作记录被清空了。
    return collectCachedOperations();
  }
  const present = new Set(snapshots.map((snapshot) => snapshot.name));
  for (const name of [...operationFileCache.keys()]) {
    if (!present.has(name)) operationFileCache.delete(name);
  }
  // 从最新分片往前读，攒够上限就停：动态只展示最新 5000 条操作，冷启动没必要
  // 把 30 天（默认每天 5 MB 上限）的 JSONL 全解析一遍。未读到的旧分片不会进缓存，
  // 下次调用继续按需补；命中缓存时这里只剩 stat，成本很低。
  const retentionStart = Date.now() - operationLogRetentionDaysValue() * 86_400_000;
  let retained = 0;
  let stoppedBeforeOldest = false;
  const ordered = [...snapshots].reverse();
  for (const [index, snapshot] of ordered.entries()) {
    await syncOperationFile(snapshot, accept);
    const entry = operationFileCache.get(snapshot.name);
    if (entry) {
      retained += entry.records.reduce((count, record) => {
        const at = Date.parse(record.finishedAt ?? record.startedAt ?? '');
        return Number.isFinite(at) && at >= retentionStart ? count + 1 : count;
      }, 0);
    }
    if (retained >= feedOperationLimit) {
      // 后面还有更旧的分片没读：它们即便为空也不能断言「没有更多」，
      // 保守标成截断，避免页面对「更早还有操作」只字不提。
      stoppedBeforeOldest = index < ordered.length - 1;
      break;
    }
  }
  const collected = collectCachedOperations();
  return { records: collected.records, truncated: collected.truncated || stoppedBeforeOldest };
}

/** 丢掉全部缓存；下一次请求重新扫。 */
export function resetActivityCaches(): void {
  commitScanCache.clear();
  operationFileCache.clear();
}
