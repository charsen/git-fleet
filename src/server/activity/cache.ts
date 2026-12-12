import { createHash } from 'node:crypto';
import path from 'node:path';
import { lstat, mkdir, readFile, readdir, rename, stat, writeFile } from 'node:fs/promises';
import type { OperationRecord } from '../../shared/contracts.js';
import { runGitText } from '../git/runner.js';
import { operationLogRetentionDaysValue, operationLogSnapshots } from '../operations/service.js';
import type { ActivityCommitRaw } from './merge.js';

/**
 * 动态页的存储层：单仓提交扫描 + 操作日志。
 *
 * 两件事都只解决同一个问题——重建一次时间线不该重新解析几十个仓库的 git 日志、
 * 也不该重读几十 MB 操作日志。失效条件都写在各自的注释里；业务口径（哪些提交、
 * 哪些操作进动态）仍在 service.ts，这里只管「算过的答案怎么存、什么时候不能用」。
 */
export type ParsedCommit = Omit<ActivityCommitRaw, 'repositoryId' | 'repositoryName'>;

/**
 * 单仓提交扫描缓存。
 *
 * 动态页每次切范围/筛选、以及每分钟一次的新动态轮询，都会重建整窗事件；
 * 若每次都重跑 `git log`，几十个仓库的重复读取会白烧 CPU。这里按仓库缓存
 * 「最近 N 条提交」的解析结果，用 refs + HEAD 的签名判断是否失效——有提交、
 * fetch、建删分支都会改变签名，没变就直接复用。窗口裁剪在缓存之后做，
 * 所以同一份缓存能服务 7 天到 365 天的所有范围。
 */
const commitScanCacheMaxEntries = 80;
/**
 * 单仓提交扫描的**磁盘**缓存，一仓一个文件。
 *
 * 不写成一个大 JSON：几十个真实仓库加起来能有十几 MB，任何一仓 fetch 出新提交都要
 * 重写整份，重启后还得先解析全部仓才用得上。一仓一文件时只读写变化的那一仓，
 * 加载也按需（见 loadCommitRecord）。
 */
const commitCacheVersion = 2;
const commitCacheMaxBytes = 32 * 1024 * 1024;
const commitCacheWriteDelayMs = 1_000;
const commitCacheTimers = new Map<string, ReturnType<typeof setTimeout>>();


interface CommitScanCacheEntry {
  signature: string;
  /** 未按时间窗口裁剪的最近 N 条提交 */
  commits: ParsedCommit[];
  /** 输出被截断或取满单仓上限 */
  hitLimit: boolean;
  savedAt: number;
}

const commitScanCache = new Map<string, CommitScanCacheEntry>();

/**
 * 操作日志的按文件增量缓存。
 *
 * 日志是 append-only 的：记录每个文件已读到的字节偏移和已筛出的记录，下次只解析
 * 新增的尾巴。自动 Fetch 每十几分钟写一轮、每次几十条，若整段重读 30 天日志，
 * 一次重建要多花几十毫秒；增量读取后只解析这几十行。
 */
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

const operationPrefixBytes = 64 * 1024;

function logPrefixHash(buffer: Buffer): string {
  return createHash('sha1').update(buffer.subarray(0, operationPrefixBytes)).digest('hex');
}

const operationFileCache = new Map<string, OperationFileCacheEntry>();

/** 单个文件最多保留多少条动态操作；再多的用户操作也够动态页翻很久了。 */
const feedOperationLimit = 5_000;
const operationCacheVersion = 1;
const operationCacheMaxBytes = 8_000_000;

let operationCacheLoaded = false;

/**
 * 目录现算，不在模块顶层定死
 *
 * `GIT_FLEET_HOME` 是进程级配置，测试要在导入之后才 stub 环境变量；顶层捕获会把缓存
 * 写进仓库目录（与 analytics 的 scan-cache 同一个坑）。
 */
function activityDataDirectory(): string {
  return path.join(path.resolve(process.env.GIT_FLEET_HOME ?? process.cwd()), '.data');
}

function operationCacheFile(): string {
  return path.join(activityDataDirectory(), 'activity-operations-cache.json');
}

let operationCacheTimer: ReturnType<typeof setTimeout> | null = null;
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
async function repositoryFingerprint(cwd: string): Promise<string | null> {
  const refs = await refsFingerprint(cwd);
  if (refs !== null) return refs;
  try {
    const output = await runGitText(cwd, ['rev-parse', '--branches', '--remotes', '--tags', 'HEAD'], 5_000);
    return 'git:' + output;
  } catch {
    return null;
  }
}

function isCachedCommit(value: unknown): value is ParsedCommit {
  if (!value || typeof value !== 'object') return false;
  const commit = value as Record<string, unknown>;
  return typeof commit.hash === 'string'
    && typeof commit.subject === 'string'
    && typeof commit.at === 'string'
    && typeof commit.authorName === 'string'
    && typeof commit.authorEmail === 'string'
    && Array.isArray(commit.branches)
    && Array.isArray(commit.tags);
}

function commitCacheDirectory(): string {
  return path.join(activityDataDirectory(), 'activity-commit-scan');
}

/** 路径本身可能带分隔符与中文，文件名叫它的 sha1 更安全 */
function commitRecordPath(cwd: string): string {
  return path.join(commitCacheDirectory(), createHash('sha1').update(cwd).digest('hex') + '.json');
}

/**
 * 读一仓的磁盘缓存。签名或路径不符、形状不对、文件缺失——一律当没有缓存，
 * 重跑一次 git log 也比拿半份错数据强。
 */
async function loadCommitRecord(cwd: string, signature: string): Promise<CommitScanCacheEntry | null> {
  try {
    const raw = await readFile(commitRecordPath(cwd), 'utf8');
    if (raw.length > commitCacheMaxBytes) return null;
    const record = JSON.parse(raw) as {
      version?: number;
      cwd?: unknown;
      signature?: unknown;
      hitLimit?: unknown;
      savedAt?: unknown;
      commits?: unknown;
    };
    if (record.version !== commitCacheVersion || record.cwd !== cwd || record.signature !== signature) return null;
    if (!Array.isArray(record.commits)) return null;
    const commits = record.commits.filter(isCachedCommit);
    // 有任何一条认不出来就说明格式已经不对了；不能把它当成「这个仓库没有提交」
    if (commits.length !== record.commits.length) return null;
    return {
      signature,
      commits,
      hitLimit: record.hitLimit === true,
      savedAt: Number(record.savedAt) || Date.now(),
    };
  } catch {
    return null;
  }
}

async function writeCommitRecord(cwd: string): Promise<void> {
  commitCacheTimers.delete(cwd);
  const entry = commitScanCache.get(cwd);
  if (!entry) return;
  try {
    const payload = JSON.stringify({
      version: commitCacheVersion,
      cwd,
      signature: entry.signature,
      hitLimit: entry.hitLimit,
      savedAt: entry.savedAt,
      commits: entry.commits,
    });
    if (payload.length > commitCacheMaxBytes) return;
    const target = commitRecordPath(cwd);
    const temporary = target + '.' + process.pid + '.tmp';
    await mkdir(commitCacheDirectory(), { recursive: true, mode: 0o700 });
    await writeFile(temporary, payload, { mode: 0o600 });
    // 先写临时文件再改名：中途被杀不会留下半个 JSON
    await rename(temporary, target);
  } catch {
    // 缓存写失败只影响下次冷启动，不影响当前请求
  }
}

/** 同一个仓库在延迟窗口内多次扫描只写一次。 */
function scheduleCommitRecordSave(cwd: string): void {
  const timer = commitCacheTimers.get(cwd);
  if (timer) clearTimeout(timer);
  commitCacheTimers.set(
    cwd,
    setTimeout(() => {
      void writeCommitRecord(cwd);
    }, commitCacheWriteDelayMs),
  );
}

function rememberCommitScanInMemory(cwd: string, entry: CommitScanCacheEntry): void {
  commitScanCache.set(cwd, entry);
  while (commitScanCache.size > commitScanCacheMaxEntries) {
    const oldest = commitScanCache.keys().next().value as string | undefined;
    if (!oldest) break;
    commitScanCache.delete(oldest);
  }
}

function rememberCommitScan(cwd: string, entry: CommitScanCacheEntry): void {
  rememberCommitScanInMemory(cwd, entry);
  scheduleCommitRecordSave(cwd);
}

/** 把缓存/扫描到的原始提交裁到窗口，并补上仓库身份。 */
function isCachedOperation(value: unknown): value is OperationRecord {
  if (!value || typeof value !== 'object') return false;
  const record = value as { id?: unknown; type?: unknown; state?: unknown };
  return typeof record.id === 'string' && typeof record.type === 'string' && typeof record.state === 'string';
}

/** 启动后第一次用到时再读盘：没有缓存或格式不符就退回重读日志。 */
async function hydrateOperationFileCache(): Promise<void> {
  if (operationCacheLoaded) return;
  operationCacheLoaded = true;
  try {
    const text = await readFile(operationCacheFile(), 'utf8');
    if (text.length > operationCacheMaxBytes) return;
    const data = JSON.parse(text) as { version?: number; files?: Record<string, OperationFileCacheEntry> };
    if (data.version !== operationCacheVersion || !data.files || typeof data.files !== 'object') return;
    for (const [name, entry] of Object.entries(data.files)) {
      if (!entry || !Array.isArray(entry.records)) continue;
      if (!Number.isFinite(entry.size) || !Number.isFinite(entry.offset)) continue;
      operationFileCache.set(name, {
        size: entry.size,
        mtimeMs: Number(entry.mtimeMs) || 0,
        ino: Number(entry.ino) || 0,
        // 老缓存没有 prefix：给一个不可能匹配的值，逼它整段重读一次
        prefix: typeof entry.prefix === 'string' ? entry.prefix : 'stale',
        offset: Math.max(0, entry.offset),
        records: entry.records.filter(isCachedOperation).slice(-feedOperationLimit),
      });
    }
  } catch {
    // 没有缓存 / JSON 损坏 / 权限不足：当作首次启动，整段重读日志。
  }
}

/** 落盘做防抖：连续几次请求只写一次；失败不影响请求。 */
function scheduleOperationCacheSave(): void {
  if (operationCacheTimer !== null) return;
  operationCacheTimer = setTimeout(() => {
    operationCacheTimer = null;
    void saveOperationCache();
  }, 500);
  operationCacheTimer.unref?.();
}

async function saveOperationCache(): Promise<void> {
  try {
    const files: Record<string, OperationFileCacheEntry> = {};
    for (const [name, entry] of operationFileCache) files[name] = entry;
    const payload = JSON.stringify({ version: operationCacheVersion, files });
    if (payload.length > operationCacheMaxBytes) return;
    await mkdir(activityDataDirectory(), { recursive: true, mode: 0o700 });
    const target = operationCacheFile();
    const tempPath = target + '.' + process.pid + '.tmp';
    await writeFile(tempPath, payload, { mode: 0o600 });
    await rename(tempPath, target);
  } catch {
    // 缓存写失败只影响下次冷启动，不影响当前请求。
  }
}

/** 解析一段日志文本里**完整**的行；末尾不足一行的字节留给下一次追加。 */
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
      if (!accept(parsed)) continue;
      records.push({ ...parsed, batchId: parsed.batchId ?? null });
    } catch {
      // 单行损坏不影响其余记录。
    }
  }
  return { records, consumed: Buffer.byteLength(complete, 'utf8') };
}

/** 按文件增量读取「值得进动态」的操作记录，再按保留期过滤。 */
/** 读取「值得进动态」的操作记录：按文件增量解析 + 按保留期过滤。 */
export async function readFeedOperations(
  accept: (record: OperationRecord) => boolean,
): Promise<OperationRecord[]> {
  await hydrateOperationFileCache();
  const snapshots = await operationLogSnapshots().catch(() => []);
  const present = new Set(snapshots.map((snapshot) => snapshot.name));
  let changed = false;
  for (const name of [...operationFileCache.keys()]) {
    if (!present.has(name)) {
      operationFileCache.delete(name);
      changed = true;
    }
  }
  for (const snapshot of snapshots) {
    const cached = operationFileCache.get(snapshot.name);
    if (cached && cached.ino === snapshot.ino && cached.size === snapshot.size && cached.mtimeMs === snapshot.mtimeMs) continue;
    const buffer = await readFile(snapshot.path).catch(() => null);
    if (!buffer) continue;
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
      changed = true;
      continue;
    }
    // 新文件、被重写或变短：整段重读。
    const parsed = parseOperationChunk(buffer.toString('utf8'), accept);
    changed = true;
    operationFileCache.set(snapshot.name, {
      size: snapshot.size,
      mtimeMs: snapshot.mtimeMs,
      ino: snapshot.ino,
      prefix: logPrefixHash(buffer),
      offset: parsed.consumed,
      records: parsed.records,
    });
  }
  if (changed) scheduleOperationCacheSave();
  const retentionStart = Date.now() - operationLogRetentionDaysValue() * 86_400_000;
  const records: OperationRecord[] = [];
  for (const entry of operationFileCache.values()) {
    for (const record of entry.records) {
      const at = Date.parse(record.finishedAt ?? record.startedAt ?? '');
      if (Number.isFinite(at) && at >= retentionStart) records.push(record);
    }
  }
  // 和旧实现一样保留 5000 条上限；按时间取最近的，避免异常日志拖慢构建与渲染。
  if (records.length > feedOperationLimit) {
    records.sort((left, right) =>
      Date.parse(right.finishedAt ?? right.startedAt ?? '') - Date.parse(left.finishedAt ?? left.startedAt ?? ''));
    records.length = feedOperationLimit;
  }
  return records;
}


/** 读一仓的提交扫描结果：内存 → 磁盘，指纹对不上就当没有。 */
export async function readCommitScan(cwd: string, fingerprint: string): Promise<CommitScanCacheEntry | null> {
  const cached = commitScanCache.get(cwd);
  if (cached && cached.signature === fingerprint) return cached;
  // 内存里没有，但上一次进程可能已经算好了：指纹一致就直接拿来用，
  // 把「重启后第一次看动态」从重跑 N 次 git log 变成读 N 个小文件。
  const persisted = await loadCommitRecord(cwd, fingerprint);
  if (persisted) rememberCommitScanInMemory(cwd, persisted);
  return persisted;
}

/** 写回一仓的结果；同一仓 1 秒内的多次扫描只落盘一次。 */
export function writeCommitScan(cwd: string, scan: { fingerprint: string; commits: ParsedCommit[]; hitLimit: boolean }): void {
  rememberCommitScan(cwd, {
    signature: scan.fingerprint,
    commits: scan.commits,
    hitLimit: scan.hitLimit,
    savedAt: Date.now(),
  });
}

export { repositoryFingerprint };

/** 丢掉全部缓存（含磁盘索引）；下一次请求重新扫。 */
export function resetActivityCaches(): void {
  commitScanCache.clear();
  for (const timer of commitCacheTimers.values()) clearTimeout(timer);
  commitCacheTimers.clear();
  operationFileCache.clear();
  operationCacheLoaded = false;
  if (operationCacheTimer !== null) {
    clearTimeout(operationCacheTimer);
    operationCacheTimer = null;
  }
}
