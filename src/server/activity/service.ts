import os from 'node:os';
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
import { operationLogRetentionDaysValue, operationLogSignature, readOperationHistorySince } from '../operations/service.js';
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
const commitScanCacheTtlMs = 10 * 60_000;
const commitScanCacheMaxEntries = 80;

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
 * 已按动态口径过滤好的操作记录缓存。日志没变就不重复解析几万行 JSON。
 * 覆盖整段保留期（默认 30 天），各范围请求自己再按窗口起点裁剪。
 */
const operationScanCacheTtlMs = 10 * 60_000;
let operationScanCache: { signature: string; records: OperationRecord[]; savedAt: number } | null = null;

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
  operationScanCache = null;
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

/** refs + HEAD 的当前 sha；没有引用（空仓库）时返回 null，不缓存。 */
async function repositorySignature(cwd: string): Promise<string | null> {
  try {
    return await runGitText(cwd, ['rev-parse', '--branches', '--remotes', '--tags', 'HEAD'], 5_000);
  } catch {
    return null;
  }
}

function rememberCommitScan(cwd: string, entry: CommitScanCacheEntry): void {
  commitScanCache.set(cwd, entry);
  while (commitScanCache.size > commitScanCacheMaxEntries) {
    const oldest = commitScanCache.keys().next().value as string | undefined;
    if (!oldest) break;
    commitScanCache.delete(oldest);
  }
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
  const signature = await repositorySignature(cwd);
  if (signature !== null) {
    const cached = commitScanCache.get(cwd);
    if (cached && cached.signature === signature && Date.now() - cached.savedAt < commitScanCacheTtlMs) {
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

/** 读取并缓存「值得进动态」的操作记录；按日志签名失效。 */
async function loadFeedOperations(): Promise<OperationRecord[]> {
  const signature = await operationLogSignature().catch(() => '');
  if (signature && operationScanCache
    && operationScanCache.signature === signature
    && Date.now() - operationScanCache.savedAt < operationScanCacheTtlMs) {
    return operationScanCache.records;
  }
  const retentionStart = Date.now() - operationLogRetentionDaysValue() * 86_400_000;
  const records = await readOperationHistorySince(retentionStart, { accept: isFeedOperationCandidate })
    .catch(() => [] as OperationRecord[]);
  if (signature) operationScanCache = { signature, records, savedAt: Date.now() };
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
