import { createHash } from 'node:crypto';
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
import { createSingleFlight, mapWithConcurrency } from '../concurrency.js';
import { loadRepositories, resolveRepositoryPath } from '../config/store.js';
import { runGit, runGitText } from '../git/runner.js';
import { operationLogRetentionDaysValue } from '../operations/service.js';
import { parseBranchDecorations, parseTagDecorations } from '../git/commits.js';
import {
  readCommitScan,
  readFeedOperations,
  rememberWindowTotal,
  repositoryFingerprint,
  resetActivityCaches,
  writeCommitScan,
  type ParsedCommit,
} from './cache.js';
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
/** 取满单仓上限后，统计窗口内真实提交数的时间预算。 */
const windowCountTimeoutMs = 20_000;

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

/** 仓库配置文件的内存形态；缓存键与扫描共用一份读取结果。 */
type RepositoryConfigFile = Awaited<ReturnType<typeof loadRepositories>>;

const cache = new Map<string, CacheEntry>();
/**
 * 同一窗口的 base 同时只建一份：首屏、60 秒轮询、手动刷新和第二个窗口
 * 可能在同一时刻各来一次，没有合并就会把几十个仓库重复扫几遍。
 */
const buildBaseFlight = createSingleFlight<string, ActivityBase>();

/**
 * 缓存键：窗口、范围、作者之外还要带上「哪一天」和仓库配置指纹。
 *
 * - 不带日期：15 秒 TTL 跨过本地午夜时，range 已经翻到新一天，数据仍按旧窗口，
 *   日期头会显示新一天、内容却停在前一天。
 * - 不带配置：启用/停用、增删仓库、改路径或根目录后，最长 15 秒内仍看旧的一份。
 *   指纹取配置里真正影响扫描结果的字段（含 roots 映射），改文案不算。
 */
function cacheKey(options: ActivityQuery, window: ActivityWindow, config: RepositoryConfigFile): string {
  const repositories = config.repositories
    .map((repository) => [repository.id, repository.name, repository.path, repository.enabled].join('\u0000'))
    .join('\u0001');
  const roots = Object.entries(config.settings.roots).sort(([left], [right]) => left.localeCompare(right))
    .map(([name, rootPath]) => name + '=' + rootPath)
    .join('\u0001');
  const fingerprint = createHash('sha1').update(repositories + '\u0002' + roots).digest('hex');
  return JSON.stringify([
    options.days,
    options.repositoryScope === null ? null : [...options.repositoryScope].sort(),
    options.author,
    window.start,
    fingerprint,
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

/** 只给测试和「刷新」按钮用：连内存缓存与单仓扫描缓存一起丢掉，下一次请求重新扫。 */
export function clearActivityCache(): void {
  cache.clear();
  resetActivityCaches();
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

/**
 * 判断「取满 2000 条」是否真的截掉了窗口内的提交。
 *
 * 旧判据看 `parsed.at(-1)` 的日期，但 git log 的遍历顺序不是提交时间顺序
 * （父提交可以比子提交新），尾部那条早于窗口并不代表窗口被完整覆盖。现在用
 * `rev-list --count --since` 数窗口内总数：比已解析的多才是真的截断。
 *
 * 统计可能失败（超时/坏引用），也可能因 `--since` 的时钟倒挂提前停止而**少算**；
 * 这两种情况不可信，退回旧判据（宁可沿用保守结果，也不拿不可靠的数字下结论）。
 */
export function decideWindowTruncation(input: {
  hitLimit: boolean;
  totalInWindow: number | null;
  parsedInWindow: number;
  fallbackTruncated: boolean;
}): boolean {
  if (!input.hitLimit) return false;
  if (input.totalInWindow === null || input.totalInWindow < input.parsedInWindow) return input.fallbackTruncated;
  return input.totalInWindow > input.parsedInWindow;
}

/** 窗口内提交总数（与 git log 同口径：--no-merges、branches/remotes/tags/HEAD）。 */
async function countCommitsSince(cwd: string, startAt: string): Promise<number | null> {
  const baseArgs = ['rev-list', '--count', '--no-merges', '--branches', '--remotes', '--tags'];
  const run = async (includeHead: boolean): Promise<number | null> => {
    try {
      const output = await runGitText(
        cwd,
        [...baseArgs, ...(includeHead ? ['HEAD'] : []), '--since=' + startAt],
        windowCountTimeoutMs,
      );
      const total = Number.parseInt(output.trim(), 10);
      return Number.isFinite(total) ? total : null;
    } catch {
      // orphan HEAD / 坏引用时 HEAD 不可解析，下面会去掉 HEAD 再试。
      return null;
    }
  };
  const withHead = await run(true);
  return withHead === null ? run(false) : withHead;
}

/** 取窗口统计，先看单仓缓存里有没有同一起点的答案。 */
async function windowCommitTotal(
  cwd: string,
  startAt: string,
  cached: { windowTotals: Map<string, number | null> } | null,
  fingerprint: string | null,
): Promise<number | null> {
  const memo = cached?.windowTotals.get(startAt);
  if (memo !== undefined) return memo;
  const total = await countCommitsSince(cwd, startAt);
  if (fingerprint && cached) rememberWindowTotal(cwd, fingerprint, startAt, total);
  return total;
}

function finalizeRepositoryScan(
  repository: RepositoryConfig,
  parsed: ParsedCommit[],
  hitLimit: boolean,
  window: ActivityWindow,
  emails: string[],
  totalInWindow: number | null,
): RepositoryScan {
  const start = Date.parse(window.startAt);
  const end = Date.parse(window.endAt);
  // 上界也要裁：时钟偏斜或手工 GIT_COMMITTER_DATE 可能造出「未来提交」，
  // 否则它会顶到时间线第一条，还会在 range.end 之外多出一个日期头。
  const commits = parsed
    .filter((commit) => Date.parse(commit.at) >= start && Date.parse(commit.at) <= end)
    .map((commit) => ({ ...commit, repositoryId: repository.id, repositoryName: repository.name }));
  // 统计拿不到时的兜底判据：取满上限且最老一条仍在窗口内。遍历顺序并不可靠，
  // 所以它只用于「总数不可信」的分支（见 decideWindowTruncation）。
  const oldest = parsed.at(-1);
  const fallbackTruncated = hitLimit && oldest !== undefined && Date.parse(oldest.at) >= start;
  const parsedInWindow = parsed.filter((commit) => Date.parse(commit.at) >= start).length;
  const truncated = decideWindowTruncation({ hitLimit, totalInWindow, parsedInWindow, fallbackTruncated });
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
  const fingerprint = await repositoryFingerprint(cwd);
  if (fingerprint !== null) {
    const cached = await readCommitScan(cwd, fingerprint);
    if (cached) {
      // 取满上限的仓才需要多一次窗口统计；命中缓存时也走同一份 memo。
      const totalInWindow = cached.hitLimit
        ? await windowCommitTotal(cwd, window.startAt, cached, fingerprint)
        : null;
      return finalizeRepositoryScan(repository, cached.commits, cached.hitLimit, window, emails, totalInWindow);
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
    // 目录不存在时 spawn 直接 ENOENT，不会返回 exitCode：按「读不到」报出来。
    return { ...emptyScan(repository), emails, unreadable: true, reason: gitFailureReason(error) };
  }
  if (result.exitCode !== 0) {
    // 显式的 HEAD 参数在「HEAD 还没出生」时会报 128（新建仓库、orphan 分支、
    // 或 HEAD 指向坏 ref），但其它分支 / tag 里的提交仍然应该出现在动态里。
    // 去掉 HEAD 再试一次：成功就只是 HEAD 不可解析（其中空仓库会得到空输出）；
    // 仍失败才是真的读不到，不能悄悄当成空仓库——那会让整个仓库从时间线上消失。
    const withoutHead = await runGit(cwd, args.filter((argument) => argument !== 'HEAD'), logTimeoutMs, undefined, maxLogBytes)
      .catch(() => null);
    if (!withoutHead || withoutHead.exitCode !== 0) {
      return {
        ...emptyScan(repository),
        emails,
        unreadable: true,
        reason: gitFailureReason(withoutHead?.stderr || result.stderr || 'git log 执行失败'),
      };
    }
    result = withoutHead;
  }
  let parsed: ParsedCommit[];
  try {
    parsed = parseActivityCommits(result.stdout.toString('utf8'));
  } catch (error) {
    // 输出形状不对时按「这个仓库读不到」处理：整页失败会连累其它几十个仓库。
    return { ...emptyScan(repository), emails, unreadable: true, reason: gitFailureReason(error) };
  }
  const hitLimit = result.stdoutTruncated || parsed.length >= commitLimitPerRepository;
  const totalInWindow = hitLimit ? await countCommitsSince(cwd, window.startAt) : null;
  if (fingerprint !== null) {
    writeCommitScan(cwd, { fingerprint, commits: parsed, hitLimit });
    if (hitLimit) rememberWindowTotal(cwd, fingerprint, window.startAt, totalInWindow);
  }
  return finalizeRepositoryScan(repository, parsed, hitLimit, window, emails, totalInWindow);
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

async function buildBase(
  options: ActivityQuery,
  window: ActivityWindow,
  config: RepositoryConfigFile,
): Promise<ActivityBase> {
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
  const { records: rawOperations, truncated: operationsTruncated } = await readFeedOperations(isFeedOperationCandidate);
  const start = Date.parse(window.startAt);
  const end = Date.parse(window.endAt);
  const windowOperations = rawOperations.filter((record) => {
    const at = Date.parse(record.finishedAt ?? record.startedAt ?? '');
    return Number.isFinite(at) && at >= start && at <= end;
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
      operations: { retentionDays: operationLogRetentionDaysValue(), truncated: operationsTruncated },
    },
  };
}

/** 动态页的主入口：按范围/仓库/作者取整窗事件，再按游标切一页。 */
export async function loadActivityFeed(options: ActivityQuery): Promise<ActivityFeedData> {
  const window = resolveActivityWindow(options.days);
  // 配置要先读：缓存键包含仓库配置指纹，配置变了不能继续用旧 base。
  const config = await loadRepositories();
  const key = cacheKey(options, window, config);
  const cached = cache.get(key);
  const fresh = cached !== undefined && Date.now() - cached.createdAt < cacheTtlMs;
  // 「这次要重建」与「缓存是否新鲜」是两件事：手动刷新会在缓存仍新鲜时强制重建。
  // 重建结果必须无条件写回，否则紧接着的翻页/切回又会拿到刷新前的旧窗口
  // （只按 !fresh 判断时会把这个新结果丢掉）。
  const rebuild = options.refresh || !fresh;
  const base = rebuild
    ? await buildBaseFlight.run(key, async () => {
        const built = await buildBase(options, window, config);
        // 写缓存放在共享 Promise 内部：并发等待者醒来时缓存已经就绪，
        // 不会在「刚 resolve、还没 remember」的缝隙里再起一轮扫描。
        rememberCache(key, built);
        return built;
      })
    : cached.base;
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
