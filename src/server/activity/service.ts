import { createHash } from 'node:crypto';
import os from 'node:os';
import path from 'node:path';
import { lstat, mkdir, readdir, readFile, rename, stat, writeFile } from 'node:fs/promises';
import type {
  ActivityFeedData,
  ActivityFeedEvent,
  OperationRecord,
  RepositoryConfig,
} from '../../shared/contracts.js';
import {
  resolveActivityWindow,
  type ActivityRangeDays,
  type ActivityWindow,
} from '../../shared/activity-range.js';
import { mapWithConcurrency } from '../concurrency.js';
import { loadRepositories, resolveRepositoryPath } from '../config/store.js';
import { runGit, runGitText } from '../git/runner.js';
import { parseBranchDecorations, parseTagDecorations } from '../git/commits.js';
import { operationLogRetentionDaysValue, operationLogSnapshots } from '../operations/service.js';
import {
  buildActivityEvents,
  decodeActivityCursor,
  filterActivityEvents,
  filterCommitsByAuthor,
  groupOperationBatches,
  paginateActivity,
  summarizeActivity,
  summarizeActivityEvents,
  type ActivityCommitRaw,
  type OperationEventWithBatch,
} from './merge.js';

/** 同时扫描的仓库数；与热力图同一套取舍：cpu 密集、上限 10。 */
const scanConcurrency = Math.max(4, Math.min(10, Math.floor(os.availableParallelism() * 0.75)));
/** 单仓提交上限。365 天窗口下活跃仓库可能上千条，超过就只取最近的，并在来源里标注。 */
const commitLimitPerRepository = 2_000;
const logTimeoutMs = 30_000;
const maxLogBytes = 8_000_000;
const cacheTtlMs = 15_000;
const cacheMaxEntries = 8;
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

type ParsedCommit = ReturnType<typeof parseActivityCommits>[number];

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

export interface ActivityQuery {
  days: ActivityRangeDays;
  /** null 为全部启用仓库；空数组为明确的空选择 */
  repositoryScope: string[] | null;
  author: 'all' | 'me';
  /** 提交消息/作者/仓库/操作文案的搜索词；null 或空串表示不筛 */
  query: string | null;
  cursor: string | null;
  limit: number;
  refresh: boolean;
}

interface RepositoryScan {
  repositoryId: string;
  commits: ActivityCommitRaw[];
  truncated: boolean;
  unreadable: boolean;
  reason: string | null;
  /** 本机在这个仓库里用的提交邮箱（含全局回退），用于「只看我」 */
  emails: string[];
}

interface ActivityBase {
  events: ActivityFeedEvent[];
  summary: ActivityFeedData['summary'];
  sources: ActivityFeedData['sources'];
}

interface CacheEntry {
  createdAt: number;
  base: ActivityBase;
}

const cache = new Map<string, CacheEntry>();

function cacheKey(options: ActivityQuery): string {
  return JSON.stringify([
    options.days,
    options.repositoryScope === null ? null : [...options.repositoryScope].sort(),
    options.author,
  ]);
}

function rememberCache(key: string, base: ActivityBase): void {
  cache.set(key, { createdAt: Date.now(), base });
  while (cache.size > cacheMaxEntries) {
    const oldest = cache.keys().next().value as string | undefined;
    if (!oldest) break;
    cache.delete(oldest);
  }
}

/** 只给测试和「刷新」按钮用：丢掉某个范围的缓存，下一次请求重新扫。 */
export function clearActivityCache(): void {
  cache.clear();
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

/** 从 git 的失败信息里取一行能直接给用户看的原因。 */
function gitFailureReason(error: unknown): string {
  const text = error instanceof Error ? error.message : String(error);
  const firstLine = text.split('\n').map((line) => line.trim()).find(Boolean) ?? '';
  if (!firstLine) return 'git 命令执行失败';
  return firstLine.length > 200 ? firstLine.slice(0, 200) + '…' : firstLine;
}

const commitLogFormat = '--format=%H%x00%s%x00%an%x00%ae%x00%cI%x00%D';

/**
 * 解析 git log -z 的输出。
 *
 * 用 committer date 而不是 author date：动态回答「这件事什么时候落到仓库里」，
 * 热力图回答「本人当时几点在写」，两者口径不同，不要合并。
 */
export function parseActivityCommits(output: string): Array<Omit<ActivityCommitRaw, 'repositoryId' | 'repositoryName'>> {
  const fields = output.split('\0');
  if (fields.at(-1) === '') fields.pop();
  if (fields.length % 6 !== 0) throw new Error('读取动态提交失败');
  const commits: Array<Omit<ActivityCommitRaw, 'repositoryId' | 'repositoryName'>> = [];
  for (let index = 0; index < fields.length; index += 6) {
    const hash = fields[index] ?? '';
    const subject = fields[index + 1] ?? '';
    const authorName = fields[index + 2] ?? '';
    const authorEmail = fields[index + 3] ?? '';
    const committedAt = fields[index + 4] ?? '';
    const decoration = fields[index + 5] ?? '';
    if (!/^[a-f0-9]{40,64}$/.test(hash) || !authorName || !Number.isFinite(Date.parse(committedAt))) {
      throw new Error('读取动态提交失败');
    }
    commits.push({
      hash,
      subject,
      at: new Date(committedAt).toISOString(),
      authorName,
      authorEmail,
      branches: parseBranchDecorations(decoration),
      tags: parseTagDecorations(decoration),
    });
  }
  return commits;
}

/** 目录是不是 Git 仓库；只用来区分「空仓库（正常）」和「读不到（要去修）」。 */
async function isGitRepository(cwd: string): Promise<boolean> {
  try {
    await runGitText(cwd, ['rev-parse', '--git-dir'], 5_000);
    return true;
  } catch {
    return false;
  }
}

/** 本机在某个仓库里的提交邮箱；没有本地配置时回退全局配置。 */
async function repositoryEmails(cwd: string, globalEmail: string | null): Promise<string[]> {
  const email = await runGitText(cwd, ['config', '--get', 'user.email'], 5_000).catch(() => '');
  const trimmed = email.trim();
  const emails = new Set<string>();
  if (trimmed) emails.add(trimmed.toLowerCase());
  if (globalEmail) emails.add(globalEmail.toLowerCase());
  return [...emails];
}

function emptyScan(repository: RepositoryConfig): RepositoryScan {
  return {
    repositoryId: repository.id,
    commits: [],
    truncated: false,
    unreadable: false,
    reason: null,
    emails: [],
  };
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
function finalizeRepositoryScan(
  repository: RepositoryConfig,
  parsed: ParsedCommit[],
  hitLimit: boolean,
  window: ActivityWindow,
  emails: string[],
): RepositoryScan {
  const start = Date.parse(window.startAt);
  const commits = parsed
    .filter((commit) => Date.parse(commit.at) >= start)
    .map((commit) => ({ ...commit, repositoryId: repository.id, repositoryName: repository.name }));
  // 只有「取满了上限、而且最老的一条仍在窗口内」才说明窗口内的提交被截掉了；
  // 最老的一条已经早于窗口起点，说明窗口被完整覆盖。
  const oldest = parsed.at(-1);
  const truncated = hitLimit && oldest !== undefined && Date.parse(oldest.at) >= start;
  return {
    repositoryId: repository.id,
    commits,
    truncated,
    unreadable: false,
    reason: null,
    emails,
  };
}

async function scanRepository(
  repository: RepositoryConfig,
  cwd: string,
  window: ActivityWindow,
  needEmails: boolean,
  globalEmail: string | null,
): Promise<RepositoryScan> {
  const emails = needEmails ? await repositoryEmails(cwd, globalEmail) : [];
  const signature = await repositoryFingerprint(cwd);
  if (signature !== null) {
    let cached = commitScanCache.get(cwd);
    if (!cached) {
      // 内存里没有，但上一次进程可能已经算好了：签名一致就直接拿来用，
      // 把「重启后第一次看动态」从重跑 N 次 git log 变成读 N 个小文件。
      const persisted = await loadCommitRecord(cwd, signature);
      if (persisted) {
        rememberCommitScanInMemory(cwd, persisted);
        cached = persisted;
      }
    }
    // 指纹覆盖了全部引用，相等就说明提交集合没变；不再另设 TTL，否则重启或长时间
    // 空闲后还要白白重跑一遍 git log。
    if (cached && cached.signature === signature) {
      return finalizeRepositoryScan(repository, cached.commits, cached.hitLimit, window, emails);
    }
  }
  const args = [
    'log',
    '--branches',
    '--remotes',
    '--tags',
    'HEAD',
    '--no-merges',
    // 不用 --since：它靠「遇到比截止时间更老的提交就停止遍历」来省时间，一旦
    // 历史上出现时钟倒挂（rebase、补提交），会连带着把更新的祖先一起截掉。
    // 这里取最近 N 条再按日期过滤：多走一点历史，换来稳定的口径。
    '--max-count=' + commitLimitPerRepository,
    '-z',
    commitLogFormat,
  ];
  let result: Awaited<ReturnType<typeof runGit>>;
  try {
    result = await runGit(cwd, args, logTimeoutMs, undefined, maxLogBytes);
  } catch (error) {
    // 目录不存在时 spawn 直接 ENOENT，不会返回 exitCode：与「git log 失败」同一类。
    if (await isGitRepository(cwd)) return { ...emptyScan(repository), emails };
    return { ...emptyScan(repository), emails, unreadable: true, reason: gitFailureReason(error) };
  }
  if (result.exitCode !== 0) {
    // 空仓库（unborn HEAD）也是「还没有提交」，不是坏仓库：区分开才不会让刚
    // 初始化的项目在动态来源里标红。
    if (await isGitRepository(cwd)) return { ...emptyScan(repository), emails };
    return {
      ...emptyScan(repository),
      emails,
      unreadable: true,
      reason: gitFailureReason(result.stderr || 'git log 执行失败'),
    };
  }
  let parsed: ParsedCommit[];
  try {
    parsed = parseActivityCommits(result.stdout.toString('utf8'));
  } catch (error) {
    // 输出形状不对时按「这个仓库读不到」处理：整页失败会连累其它几十个仓库。
    return { ...emptyScan(repository), emails, unreadable: true, reason: gitFailureReason(error) };
  }
  const hitLimit = result.stdoutTruncated || parsed.length >= commitLimitPerRepository;
  if (signature !== null) {
    rememberCommitScan(cwd, { signature, commits: parsed, hitLimit, savedAt: Date.now() });
  }
  return finalizeRepositoryScan(repository, parsed, hitLimit, window, emails);
}

/**
 * 一条操作是否值得进动态。
 *
 * - 提交自己已经有卡，操作记录里的 `commit` 是重复的；
 * - 批次里的 Fetch 绝大多数是自动 Fetch（后台心跳）：成功是噪音，失败也会在
 *   断网时每轮每仓刷一条，所以连失败也不进动态。单仓手动 Fetch 只保留失败那次。
 */
export function isFeedOperationCandidate(record: OperationRecord): boolean {
  if (record.state !== 'success' && record.state !== 'failed') return false;
  if (record.type === 'commit') return false;
  if (record.type === 'fetch' && (record.state !== 'failed' || record.batchId !== null)) return false;
  return true;
}

/** 把操作记录收敛成动态事件；规则集中在 `isFeedOperationCandidate`。 */
export function toOperationEvents(records: OperationRecord[], allowed: Set<string> | null): OperationEventWithBatch[] {
  const events: OperationEventWithBatch[] = [];
  for (const record of records) {
    if (allowed !== null && !allowed.has(record.repositoryId)) continue;
    if (!isFeedOperationCandidate(record)) continue;
    const at = record.finishedAt ?? record.startedAt;
    if (!at || !Number.isFinite(Date.parse(at))) continue;
    events.push({
      kind: 'operation',
      id: record.id,
      at: new Date(at).toISOString(),
      repositoryId: record.repositoryId,
      repositoryName: record.repositoryName,
      type: record.type,
      state: record.state,
      message: record.message,
      durationMs: record.durationMs ?? null,
      details: record.details ?? null,
      batchId: record.batchId ?? null,
    });
  }
  return events;
}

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
function parseOperationChunk(text: string): { records: OperationRecord[]; consumed: number } {
  const lastNewline = text.lastIndexOf('\n');
  if (lastNewline < 0) return { records: [], consumed: 0 };
  const complete = text.slice(0, lastNewline + 1);
  const records: OperationRecord[] = [];
  for (const line of complete.split('\n')) {
    if (!line) continue;
    try {
      const parsed = JSON.parse(line) as OperationRecord;
      if (!isFeedOperationCandidate(parsed)) continue;
      records.push({ ...parsed, batchId: parsed.batchId ?? null });
    } catch {
      // 单行损坏不影响其余记录。
    }
  }
  return { records, consumed: Buffer.byteLength(complete, 'utf8') };
}

/** 按文件增量读取「值得进动态」的操作记录，再按保留期过滤。 */
async function loadFeedOperations(): Promise<OperationRecord[]> {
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
      const parsed = parseOperationChunk(buffer.subarray(cached.offset).toString('utf8'));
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
    const parsed = parseOperationChunk(buffer.toString('utf8'));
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

async function buildBase(options: ActivityQuery, window: ActivityWindow): Promise<ActivityBase> {
  const config = await loadRepositories();
  const scope = options.repositoryScope === null ? null : new Set(options.repositoryScope);
  const repositories = config.repositories.filter(
    (repository) => repository.enabled && (scope === null || scope.has(repository.id)),
  );
  const globalEmail = options.author === 'me'
    ? await runGitText(process.cwd(), ['config', '--global', '--get', 'user.email'], 5_000).catch(() => '')
    : null;
  const scans = await mapWithConcurrency(repositories, scanConcurrency, (repository) =>
    scanRepository(repository, resolveRepositoryPath(config, repository), window, options.author === 'me', globalEmail),
  );

  const unreadableNames: string[] = [];
  const unreadableReasons = new Map<string, number>();
  let truncated = 0;
  const allCommits: ActivityCommitRaw[] = [];
  for (const scan of scans) {
    if (scan.unreadable) {
      unreadableNames.push(repositories.find((repository) => repository.id === scan.repositoryId)?.name ?? scan.repositoryId);
      if (scan.reason) unreadableReasons.set(scan.reason, (unreadableReasons.get(scan.reason) ?? 0) + 1);
      continue;
    }
    if (scan.truncated) truncated += 1;
    allCommits.push(...scan.commits);
  }
  let commits = allCommits;
  if (options.author === 'me') {
    // 「我」= 全局身份 + 各仓库里配置的身份。同一个人常按仓库用不同邮箱
    // （工作/个人、公司/开源），只看全局会把一半提交漏掉；而仓库里配置的身份
    // 就是这台机器在该仓库里实际使用的身份。操作不受作者筛选影响。
    const emails = new Set<string>();
    if (globalEmail) emails.add(globalEmail.trim().toLowerCase());
    for (const scan of scans) for (const email of scan.emails) emails.add(email);
    commits = filterCommitsByAuthor(allCommits, emails);
  }

  const allowedIds = new Set(repositories.map((repository) => repository.id));
  // 缓存按整个保留期读取，这里再按所选窗口起点裁剪；操作极少，过滤成本可忽略。
  const rawOperations = await loadFeedOperations();
  const start = Date.parse(window.startAt);
  const windowOperations = rawOperations.filter((record) => {
    const at = Date.parse(record.finishedAt ?? record.startedAt ?? '');
    return Number.isFinite(at) && at >= start;
  });
  const operations = groupOperationBatches(toOperationEvents(windowOperations, allowedIds));
  const events = buildActivityEvents(commits, operations);
  const summary = summarizeActivity(events, commits);

  let reason: string | null = null;
  let bestCount = 0;
  for (const [text, count] of unreadableReasons) {
    if (count > bestCount) {
      reason = text;
      bestCount = count;
    }
  }
  return {
    events,
    summary,
    sources: {
      commits: {
        scanned: scans.length - unreadableNames.length,
        truncated,
        unreadable: { count: unreadableNames.length, names: unreadableNames.slice(0, 10), reason },
      },
      operations: { retentionDays: operationLogRetentionDaysValue() },
    },
  };
}

/** 动态页的主入口：按范围/仓库/作者取整窗事件，再按游标切一页。 */
export async function loadActivityFeed(options: ActivityQuery): Promise<ActivityFeedData> {
  const window = resolveActivityWindow(options.days);
  const key = cacheKey(options);
  const cached = cache.get(key);
  const fresh = cached !== undefined && Date.now() - cached.createdAt < cacheTtlMs;
  const base = !options.refresh && fresh ? cached.base : await buildBase(options, window);
  // 手动刷新重建出来的结果也要进缓存：否则紧接着的翻页/切回会拿到刷新前的旧窗口。
  if (!fresh) rememberCache(key, base);
  // 搜索在整窗事件上做，再重新汇总：摘要与日期头必须跟筛选结果一致，
  // 否则「搜到 3 条」下面却写着 62 次提交。
  const events = options.query ? filterActivityEvents(base.events, options.query) : base.events;
  const summary = options.query ? summarizeActivityEvents(events) : base.summary;
  const page = paginateActivity(events, decodeActivityCursor(options.cursor), options.limit);
  return {
    events: page.events,
    nextCursor: page.nextCursor,
    range: { days: options.days, label: window.label, start: window.start, end: window.end },
    summary,
    sources: base.sources,
  };
}
