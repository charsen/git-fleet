import { createHash, randomUUID } from 'node:crypto';
import { appendFile, chmod, mkdir, readFile, readdir, rm, stat } from 'node:fs/promises';
import { chmodSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type {
  BatchOperationType,
  BatchRecord,
  OperationRecord,
  OperationSkipReason,
  OperationsPayload,
  OperationType,
  RepositoryConfig,
} from '../../shared/contracts.js';
import { appRoot } from '../config/store.js';
import { invalidateDashboardScans } from '../dashboard/service.js';
import { AppError, conflictError } from '../errors.js';

/**
 * 每个仓库当前的操作占用者。
 *
 * 区分前台与后台不是为了记账，是为了让「自动 Fetch」不挡人：后台批次只在前台
 * 没有操作时占着仓库，用户一批量 Pull / Push，它就该整批收工；反过来，前台撞上
 * 后台占用的仓库会短暂等它让出（实测单仓 fetch 约 1.1 秒），而不是立刻 409。
 */
const activeRepositories = new Map<string, 'foreground' | 'background'>();
/**
 * 正在运行的逐仓操作 → 它的进度回调用。Fetch/Pull/Push 可把 git 的传输进度写进
 * operation.message，批次抽屉与单仓操作记录就能显示「接收对象 45%」而不是干转圈。
 * 节流 200ms，避免 SSE 每秒几十条。操作结束即移除，不会把进度留在历史里。
 */
const progressReporters = new Map<string, { operation: OperationRecord; lastAt: number; lastMessage: string }>();

export function reportOperationProgress(repositoryId: string, message: string): void {
  const reporter = progressReporters.get(repositoryId);
  if (!reporter || reporter.operation.state !== 'running') return;
  const trimmed = message.trim();
  if (!trimmed || trimmed === reporter.lastMessage) return;
  const now = Date.now();
  if (now - reporter.lastAt < 200) return;
  reporter.lastAt = now;
  reporter.lastMessage = trimmed;
  reporter.operation.message = trimmed;
  publishOperations();
}
/** 正在运行的前台批次数；后台批次每次取下一个仓库前看它，大于 0 就让路。 */
let activeForegroundBatches = 0;
/** 前台等后台让路的上限。单仓 fetch 实测中位 1074 ms、最慢 1206 ms，5 秒覆盖一次在途请求。 */
const backgroundYieldWaitMs = 5_000;
const backgroundYieldPollMs = 50;
const recentOperations: OperationRecord[] = [];
const recentBatches: BatchRecord[] = [];
const activeBatchRequests = new Map<string, BatchRecord>();
const subscribers = new Set<(payload: OperationsPayload) => void>();
const dataDirectory = path.join(appRoot, '.data');
const operationLogDirectory = path.join(dataDirectory, 'operations');
const batchLeaseDirectory = path.join(dataDirectory, 'batch-leases');
const batchLeaseMaxAgeMs = 7 * 24 * 60 * 60 * 1_000;
const legacyOperationLogPath = path.join(dataDirectory, 'operations.jsonl');
const dayMs = 24 * 60 * 60 * 1_000;
const configuredLogMaxBytes = Number(process.env.GIT_FLEET_OPERATION_LOG_MAX_BYTES ?? 5 * 1024 * 1024);
const configuredRetentionDays = Number(process.env.GIT_FLEET_OPERATION_LOG_RETENTION_DAYS ?? 30);
const operationLogMaxBytes = Number.isFinite(configuredLogMaxBytes)
  ? Math.min(100 * 1024 * 1024, Math.max(256, Math.trunc(configuredLogMaxBytes)))
  : 5 * 1024 * 1024;
const operationLogRetentionDays = Number.isFinite(configuredRetentionDays)
  ? Math.min(365, Math.max(1, Math.trunc(configuredRetentionDays)))
  : 30;
let lastCleanupDate: string | null = null;
let operationsInitialized = false;
let persistedLogSignature = '';

export class BatchAlreadyRunningError extends AppError {
  constructor() {
    super('相同仓库集合的 Git 批次已有实例正在执行', 'conflict', 409);
    this.name = 'BatchAlreadyRunningError';
  }
}

interface BatchLeaseRecord {
  pid: number;
  batchId: string;
  createdAt: string;
}

interface OperationOutput<T> {
  result: T;
  message: string;
  /** 逐分支/逐目标线的结果，写进操作记录详情。 */
  details?: string[];
  skipped?: boolean;
  skipReason?: OperationSkipReason;
  /** 成功但需额外提醒的一部分结果（如 Auto Stash 恢复失败），界面据此高亮。 */
  warning?: string | null;
}

function batchLeasePath(requestKey: string): string {
  const digest = createHash('sha256').update(requestKey).digest('hex');
  return path.join(batchLeaseDirectory, `${digest}.json`);
}

function processIsAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

function activeBatchLease(existing: BatchLeaseRecord): boolean {
  if (!processIsAlive(existing.pid)) return false;
  const createdAt = Date.parse(existing.createdAt);
  if (!Number.isFinite(createdAt)) return true;
  return Date.now() - createdAt < batchLeaseMaxAgeMs;
}

function claimBatchLease(requestKey: string, batch: BatchRecord): string {
  mkdirSync(batchLeaseDirectory, { recursive: true, mode: 0o700 });
  const leasePath = batchLeasePath(requestKey);
  const lease: BatchLeaseRecord = { pid: process.pid, batchId: batch.id, createdAt: batch.createdAt };
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      writeFileSync(leasePath, JSON.stringify(lease), { flag: 'wx', mode: 0o600 });
      chmodSync(leasePath, 0o600);
      return leasePath;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
      let existing: BatchLeaseRecord | null = null;
      try {
        existing = JSON.parse(readFileSync(leasePath, 'utf8')) as BatchLeaseRecord;
      } catch {
        // A partially written or damaged lease can be safely reclaimed.
      }
      if (existing && activeBatchLease(existing)) throw new BatchAlreadyRunningError();
      try {
        unlinkSync(leasePath);
      } catch (unlinkError) {
        if ((unlinkError as NodeJS.ErrnoException).code !== 'ENOENT') throw unlinkError;
      }
    }
  }
  throw new BatchAlreadyRunningError();
}

function releaseBatchLease(leasePath: string, batchId: string): void {
  try {
    const existing = JSON.parse(readFileSync(leasePath, 'utf8')) as BatchLeaseRecord;
    if (existing.batchId === batchId) unlinkSync(leasePath);
  } catch {
    // A crashed or externally removed lease needs no further cleanup.
  }
}

/**
 * 占住一个仓库。返回 false 表示这次没拿到，调用方决定是报冲突还是跳过。
 *
 * 后台（自动 Fetch）从不等待：拿不到就说明用户正在这个仓库上做事，让开更划算。
 * 前台只在占用者是后台时才等，且有时限——占用者若是另一个前台操作，等下去就是
 * 排队而不是让路，仍按冲突处理（与既有行为一致）。
 */
async function acquireRepository(repositoryId: string, background: boolean): Promise<boolean> {
  if (background) {
    if (activeRepositories.has(repositoryId)) return false;
    activeRepositories.set(repositoryId, 'background');
    return true;
  }
  const deadline = Date.now() + backgroundYieldWaitMs;
  for (;;) {
    const holder = activeRepositories.get(repositoryId);
    if (!holder) {
      activeRepositories.set(repositoryId, 'foreground');
      return true;
    }
    if (holder === 'foreground' || Date.now() >= deadline) return false;
    await new Promise((resolve) => setTimeout(resolve, backgroundYieldPollMs));
  }
}

export async function withRepositoryLock<T>(repositoryId: string, handler: () => Promise<T>): Promise<T> {
  if (!(await acquireRepository(repositoryId, false))) throw conflictError('该仓库已有 Git 操作正在执行');
  try {
    return await handler();
  } finally {
    invalidateDashboardScans();
    activeRepositories.delete(repositoryId);
  }
}

interface OperationLogFile {
  name: string;
  date: string;
  segment: number;
}

function operationDate(value = new Date()): string {
  return value.toISOString().slice(0, 10);
}

function parseOperationLogFile(name: string): OperationLogFile | null {
  const match = name.match(/^operations-(\d{4}-\d{2}-\d{2})(?:-(\d+))?\.jsonl$/);
  if (!match?.[1]) return null;
  return { name, date: match[1], segment: Number(match[2] ?? 1) };
}

async function operationLogFiles(): Promise<OperationLogFile[]> {
  try {
    return (await readdir(operationLogDirectory))
      .map(parseOperationLogFile)
      .filter((file): file is OperationLogFile => Boolean(file))
      .sort((a, b) => a.date.localeCompare(b.date) || a.segment - b.segment);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw error;
  }
}

async function cleanupExpiredLogs(now = new Date()): Promise<void> {
  const cutoff = now.getTime() - operationLogRetentionDays * dayMs;
  const files = await operationLogFiles();
  await Promise.all(
    files
      .filter((file) => new Date(`${file.date}T00:00:00.000Z`).getTime() < cutoff)
      .map((file) => rm(path.join(operationLogDirectory, file.name), { force: true })),
  );
}

async function writableOperationLogPath(date: string): Promise<string> {
  for (let segment = 1; segment <= 10_000; segment += 1) {
    const suffix = segment === 1 ? '' : `-${segment}`;
    const filePath = path.join(operationLogDirectory, `operations-${date}${suffix}.jsonl`);
    try {
      if ((await stat(filePath)).size < operationLogMaxBytes) return filePath;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return filePath;
      throw error;
    }
  }
  throw new Error('操作日志分片数量超出限制');
}

export function operationsPayload(): OperationsPayload {
  return {
    batches: recentBatches.map((batch) => ({ ...batch })),
    operations: recentOperations.map((operation) => ({ ...operation })),
  };
}

function publishOperations(): void {
  if (subscribers.size === 0) return;
  const payload = operationsPayload();
  for (const subscriber of subscribers) {
    try {
      subscriber(payload);
    } catch {
      // A disconnected client must never interrupt a Git operation.
    }
  }
}

export function subscribeOperations(subscriber: (payload: OperationsPayload) => void): () => void {
  subscribers.add(subscriber);
  try {
    subscriber(operationsPayload());
  } catch {
    subscribers.delete(subscriber);
  }
  return () => subscribers.delete(subscriber);
}

function isBatchOperationType(type: OperationType): type is BatchOperationType {
  // 与 `BatchOperationType` 保持同步：漏一种类型不会报错，只会让那种批次的记录
  // 在日志重建时凭空消失（接口先返回、几百毫秒后再查就没了）。
  return type === 'fetch'
    || type === 'pull'
    || type === 'pull-branches'
    || type === 'push'
    || type === 'push-branches'
    || type === 'merge-branches';
}

async function persist(record: OperationRecord): Promise<void> {
  await mkdir(operationLogDirectory, { recursive: true, mode: 0o700 });
  await chmod(dataDirectory, 0o700);
  await chmod(operationLogDirectory, 0o700);
  const date = operationDate(new Date(record.finishedAt ?? record.startedAt ?? Date.now()));
  if (lastCleanupDate !== date) {
    await cleanupExpiredLogs();
    lastCleanupDate = date;
  }
  const logPath = await writableOperationLogPath(date);
  await appendFile(logPath, `${JSON.stringify(record)}\n`, { mode: 0o600 });
  await chmod(logPath, 0o600);
}

function rememberOperation(operation: OperationRecord): void {
  recentOperations.unshift(operation);
  if (recentOperations.length > 100) recentOperations.length = 100;
}

function queuedOperation(
  repository: Pick<RepositoryConfig, 'id' | 'name'>,
  type: OperationType,
  batchId: string | null,
): OperationRecord {
  const operation: OperationRecord = {
    id: randomUUID(),
    batchId,
    repositoryId: repository.id,
    repositoryName: repository.name,
    type,
    state: 'queued',
    startedAt: null,
    finishedAt: null,
    durationMs: null,
    message: '等待执行',
    skipReason: null,
    warning: null,
  };
  rememberOperation(operation);
  publishOperations();
  return operation;
}

async function executeOperation<T>(
  operation: OperationRecord,
  handler: () => Promise<OperationOutput<T>>,
  background = false,
): Promise<{ operation: OperationRecord; result: T }> {
  if (!(await acquireRepository(operation.repositoryId, background))) {
    const now = new Date().toISOString();
    operation.startedAt = now;
    operation.finishedAt = now;
    operation.durationMs = 0;
    if (background) {
      // 后台批次撞上用户操作：记「已让路」而不是失败，否则「需处理」会被自动 Fetch 撑满。
      operation.state = 'skipped';
      operation.message = '用户正在这个仓库上操作，本轮自动 Fetch 已让路';
      operation.skipReason = 'interrupted';
      publishOperations();
      await persist(operation).catch(() => undefined);
      return { operation, result: undefined as unknown as T };
    }
    operation.state = 'failed';
    operation.message = '该仓库已有 Git 操作正在执行';
    operation.skipReason = null;
    publishOperations();
    await persist(operation).catch(() => undefined);
    throw conflictError(operation.message);
  }
  const startedAt = Date.now();
  operation.state = 'running';
  operation.startedAt = new Date(startedAt).toISOString();
  operation.message = '执行中';
  progressReporters.set(operation.repositoryId, { operation, lastAt: 0, lastMessage: '' });
  publishOperations();

  try {
    const output = await handler();
    operation.state = output.skipped ? 'skipped' : 'success';
    operation.message = output.message;
    operation.details = output.details ?? null;
    operation.skipReason = output.skipped ? output.skipReason ?? 'blocked' : null;
    operation.warning = output.warning ?? null;
    return { operation, result: output.result };
  } catch (error) {
    operation.state = 'failed';
    operation.message = error instanceof Error ? error.message : 'Git 操作失败';
    operation.skipReason = null;
    throw error;
  } finally {
    operation.finishedAt = new Date().toISOString();
    operation.durationMs = Date.now() - startedAt;
    invalidateDashboardScans();
    activeRepositories.delete(operation.repositoryId);
    const reporter = progressReporters.get(operation.repositoryId);
    if (reporter?.operation === operation) progressReporters.delete(operation.repositoryId);
    publishOperations();
    await persist(operation).catch(() => undefined);
  }
}

async function operationLogPaths(): Promise<string[]> {
  const files = await operationLogFiles();
  return [legacyOperationLogPath, ...files.map((file) => path.join(operationLogDirectory, file.name))];
}

async function readPersistedOperations(): Promise<{ records: OperationRecord[]; signature: string }> {
  const logPaths = await operationLogPaths();
  const signatures = await Promise.all(
    logPaths.map(async (logPath) => {
      try {
        const info = await stat(logPath);
        return `${logPath}:${info.size}:${info.mtimeMs}`;
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return `${logPath}:missing`;
        throw error;
      }
    }),
  );
  const signature = signatures.join('|');
  if (signature === persistedLogSignature) return { records: [], signature };

  const records: OperationRecord[] = [];
  for (const logPath of logPaths) {
    let contents: string;
    try {
      contents = await readFile(logPath, 'utf8');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') continue;
      throw error;
    }
    for (const line of contents.split('\n').filter(Boolean)) {
      try {
        const parsed = JSON.parse(line) as OperationRecord;
        records.push({ ...parsed, batchId: parsed.batchId ?? null });
      } catch {
        // Ignore one damaged JSONL line instead of preventing local startup.
      }
    }
  }
  return { records, signature };
}

function operationSortTimestamp(operation: OperationRecord): string {
  return operation.finishedAt ?? operation.startedAt ?? '';
}

function rebuildBatchRecords(): void {
  const existingRunning = new Map(recentBatches.filter((batch) => batch.state === 'running').map((batch) => [batch.id, batch]));
  // 已经记在内存里的批次：日志只有逐仓操作，批次级标记（后台 / 让路）只能从这里续上。
  const known = new Map(recentBatches.map((batch) => [batch.id, batch]));
  const locallyActiveBatchIds = new Set([...activeBatchRequests.values()].map((batch) => batch.id));
  const grouped = new Map<string, OperationRecord[]>();
  for (const operation of recentOperations) {
    if (!operation.batchId || !isBatchOperationType(operation.type)) continue;
    const operations = grouped.get(operation.batchId) ?? [];
    operations.push(operation);
    grouped.set(operation.batchId, operations);
  }
  const batches = new Map<string, BatchRecord>(existingRunning);
  for (const [id, operations] of grouped) {
    const first = operations[0];
    if (!first || !isBatchOperationType(first.type)) continue;
    const previous = known.get(id);
    if (previous && locallyActiveBatchIds.has(id)) continue;
    /*
     * 已知且已完成的批次：计数以我们自己的记录为准，不按操作窗口重算。
     *
     * `recentOperations` 只留最近 100 条，紧接着再跑一批就足以把上一批的操作挤出窗口——
     * 实测 66 仓的自动 Fetch 真跑完了 66 个（日志里有 66 行），界面上却显示成 34/66。
     * 重算只在「这个批次不是本进程记录的」（别的进程写的日志）时才需要。
     */
    if (previous?.state === 'completed') {
      batches.set(id, previous);
      continue;
    }
    const createdAt = operations
      .map((operation) => operation.startedAt ?? operation.finishedAt)
      .filter((value): value is string => Boolean(value))
      .sort()[0] ?? new Date().toISOString();
    const finishedAt = operations
      .map((operation) => operation.finishedAt)
      .filter((value): value is string => Boolean(value))
      .sort()
      .at(-1) ?? null;
    const completed = operations.filter((operation) => ['success', 'skipped', 'failed'].includes(operation.state)).length;
    // 日志里只有逐仓操作，没有批次级标记：`background` 只能沿用内存里那份记录，
    // `interrupted` 还能从逐仓的 skipReason 反推（进程重启后依然认得出来）。
    const interrupted = previous?.interrupted === true
      || operations.some((operation) => operation.skipReason === 'interrupted');
    batches.set(id, {
      id,
      type: first.type,
      state: completed === operations.length ? 'completed' : 'running',
      createdAt: previous?.createdAt ?? createdAt,
      finishedAt: completed === operations.length ? finishedAt : null,
      total: previous?.total ?? operations.length,
      completed,
      success: operations.filter((operation) => operation.state === 'success').length,
      skipped: operations.filter((operation) => operation.state === 'skipped').length,
      failed: operations.filter((operation) => operation.state === 'failed').length,
      ...(previous?.background ? { background: true } : {}),
      ...(interrupted ? { interrupted: true } : {}),
    });
  }
  recentBatches.splice(
    0,
    recentBatches.length,
    ...[...batches.values()].sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, 20),
  );
}

export async function synchronizeOperations(): Promise<boolean> {
  const { records, signature } = await readPersistedOperations();
  if (signature === persistedLogSignature) return false;
  const operationsById = new Map(recentOperations.map((operation) => [operation.id, operation]));
  for (const record of records) operationsById.set(record.id, record);
  recentOperations.splice(
    0,
    recentOperations.length,
    ...[...operationsById.values()].sort((a, b) => operationSortTimestamp(b).localeCompare(operationSortTimestamp(a))).slice(0, 100),
  );
  rebuildBatchRecords();
  persistedLogSignature = signature;
  return true;
}

export async function initializeOperations(): Promise<void> {
  if (!operationsInitialized) {
    await cleanupExpiredLogs();
    operationsInitialized = true;
  }
  await synchronizeOperations();
}

export async function runOperation<T>(
  repository: { id: string; name: string },
  type: OperationType,
  handler: () => Promise<OperationOutput<T>>,
): Promise<{ operation: OperationRecord; result: T }> {
  const outcome = await runOperationSettled(repository, type, handler);
  if (!outcome.ok) throw outcome.error;
  return { operation: outcome.operation, result: outcome.result };
}

export async function runOperationSettled<T>(
  repository: { id: string; name: string },
  type: OperationType,
  handler: () => Promise<OperationOutput<T>>,
): Promise<
  | { ok: true; operation: OperationRecord; result: T }
  | { ok: false; operation: OperationRecord; error: Error }
> {
  const operation = queuedOperation(repository, type, null);
  try {
    const output = await executeOperation(operation, handler);
    return { ok: true, ...output };
  } catch (error) {
    return {
      ok: false,
      operation,
      error: error instanceof Error ? error : new Error('Git 操作失败'),
    };
  }
}

export function listOperations(): OperationRecord[] {
  return recentOperations;
}

export interface OperationHistoryPage {
  operations: OperationRecord[];
  hasMore: boolean;
  /** 下一页的 before 游标（最后一条的完成时间）；null 表示没有更多。 */
  nextBefore: string | null;
}

/**
 * 分页读取 30 天操作日志（JSONL），按时间倒序。
 *
 * `recentOperations` 只保留最近 100 条供 SSE/实时列表用；更早的记录仍在按天分片的
 * JSONL 里。这里从最新分片往前读，用完成时间做游标，避免一次性把整月日志读进内存。
 */
export async function readOperationHistory(options: { before?: string; limit?: number } = {}): Promise<OperationHistoryPage> {
  const limit = Math.min(200, Math.max(1, Math.trunc(options.limit ?? 50)));
  const before = options.before ? Date.parse(options.before) : Number.POSITIVE_INFINITY;
  const cutoff = Number.isFinite(before) ? before : Number.POSITIVE_INFINITY;
  const files = await operationLogFiles();
  const collected: OperationRecord[] = [];
  for (let fileIndex = files.length - 1; fileIndex >= 0 && collected.length <= limit; fileIndex -= 1) {
    const logPath = path.join(operationLogDirectory, files[fileIndex]!.name);
    let contents: string;
    try {
      contents = await readFile(logPath, 'utf8');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') continue;
      throw error;
    }
    const lines = contents.split('\n').filter(Boolean);
    for (let lineIndex = lines.length - 1; lineIndex >= 0 && collected.length <= limit; lineIndex -= 1) {
      try {
        const parsed = JSON.parse(lines[lineIndex]!) as OperationRecord;
        const timestamp = Date.parse(parsed.finishedAt ?? parsed.startedAt ?? '');
        if (!Number.isFinite(timestamp) || timestamp >= cutoff) continue;
        collected.push({ ...parsed, batchId: parsed.batchId ?? null });
      } catch {
        // 单行损坏不影响其余历史。
      }
    }
  }
  const operations = collected.slice(0, limit);
  return {
    operations,
    hasMore: collected.length > limit,
    nextBefore: operations.at(-1)?.finishedAt ?? operations.at(-1)?.startedAt ?? null,
  };
}

/**
 * 读某个时刻之后的全部已完成操作，给「动态」页用。
 *
 * 与 `readOperationHistory` 的区别：那里按条数翻页、从最新往前读；动态页要的是
 * 一个时间窗口里的**全部**动作，条数只是安全上限。日志按天分片、片内按完成顺序
 * 追加，所以从最新分片倒着读、一旦遇到早于 `from` 的记录就收工即可。
 */
/** 操作日志实际保留天数（受 GIT_FLEET_OPERATION_LOG_RETENTION_DAYS 影响），动态页用它说明来源。 */
export function operationLogRetentionDaysValue(): number {
  return operationLogRetentionDays;
}

export interface OperationLogSnapshot {
  name: string;
  path: string;
  size: number;
  mtimeMs: number;
  /** 文件替换检测；部分平台为 0 时退化为 size/mtime 判断 */
  ino: number;
}

/** 当前操作日志分片的路径、大小与修改时间；动态页据此做增量读取。 */
export async function operationLogSnapshots(): Promise<OperationLogSnapshot[]> {
  const files = await operationLogFiles();
  const snapshots = await Promise.all(files.map(async (file) => {
    try {
      const filePath = path.join(operationLogDirectory, file.name);
      const info = await stat(filePath);
      return { name: file.name, path: filePath, size: info.size, mtimeMs: info.mtimeMs, ino: info.ino };
    } catch {
      return null;
    }
  }));
  return snapshots.filter((snapshot): snapshot is OperationLogSnapshot => snapshot !== null);
}

export interface OperationHistoryRangeOptions {
  /** 最多返回多少条；默认 5000 */
  limit?: number;
  /**
   * 只保留调用方真正要看的记录，**在计入上限之前过滤**。
   *
   * 自动 Fetch 每十几分钟一轮、每仓一条，一天的日志里绝大多数是它。若先按条数
   * 截断再过滤，30 天的窗口会被最近一两天的 Fetch 挤满，更早的推送/合并整段消失。
   */
  accept?: (record: OperationRecord) => boolean;
}

export async function readOperationHistorySince(from: number, options: OperationHistoryRangeOptions = {}): Promise<OperationRecord[]> {
  const limit = Math.max(1, Math.trunc(options.limit ?? 5_000));
  const accept = options.accept;
  const files = await operationLogFiles();
  const collected: OperationRecord[] = [];
  const seen = new Set<string>();
  for (let fileIndex = files.length - 1; fileIndex >= 0 && collected.length < limit; fileIndex -= 1) {
    const logPath = path.join(operationLogDirectory, files[fileIndex]!.name);
    let contents: string;
    try {
      contents = await readFile(logPath, 'utf8');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') continue;
      throw error;
    }
    const lines = contents.split('\n').filter(Boolean);
    for (let lineIndex = lines.length - 1; lineIndex >= 0 && collected.length < limit; lineIndex -= 1) {
      try {
        const parsed = JSON.parse(lines[lineIndex]!) as OperationRecord;
        const timestamp = Date.parse(parsed.finishedAt ?? parsed.startedAt ?? '');
        if (!Number.isFinite(timestamp)) continue;
        if (timestamp < from) return collected;
        if (seen.has(parsed.id)) continue;
        if (accept && !accept(parsed)) continue;
        seen.add(parsed.id);
        collected.push({ ...parsed, batchId: parsed.batchId ?? null });
      } catch {
        // 单行损坏不影响其余历史。
      }
    }
  }
  return collected;
}

export function listBatches(): BatchRecord[] {
  return recentBatches;
}

/**
 * 请求停止一个正在运行的批次。
 *
 * 只能停「还在 running」的批次，返回是否真的发出了停止信号。停止是协作式的：
 * 只把标志置上，正在执行的那一项仍会跑完（单仓 Git 操作难安全中断），
 * 之后调度器不再取新仓库，剩余 queued 项在收尾时记为 cancelled。
 */
export function cancelBatch(batchId: string): { found: boolean; running: boolean } {
  const batch = recentBatches.find((item) => item.id === batchId);
  if (!batch) return { found: false, running: false };
  if (batch.state !== 'running') return { found: true, running: false };
  batch.cancelRequested = true;
  publishOperations();
  return { found: true, running: true };
}

export function startBatch<T>(
  repositories: Array<Pick<RepositoryConfig, 'id' | 'name'>>,
  type: BatchOperationType,
  concurrency: number,
  handler: (repository: Pick<RepositoryConfig, 'id' | 'name'>) => Promise<OperationOutput<T>>,
  options: { background?: boolean; requestIdentity?: string } = {},
): BatchRecord {
  const background = options.background === true;
  // 仓库集合相同不代表请求相同：merge/push 的 targets、sources 等选择不同，
  // 合并成一个批次会让第二次选择静默不执行。把选择内容摘要进幂等键。
  const identity = options.requestIdentity
    ? `:${createHash('sha256').update(options.requestIdentity).digest('hex').slice(0, 16)}`
    : '';
  const requestKey = repositories.length > 0
    ? `${type}:${repositories.map((repository) => repository.id).sort().join(',')}${identity}`
    : null;
  if (requestKey) {
    const existing = activeBatchRequests.get(requestKey);
    if (existing?.state === 'running') return existing;
  }
  const batch: BatchRecord = {
    id: randomUUID(),
    type,
    state: repositories.length === 0 ? 'completed' : 'running',
    createdAt: new Date().toISOString(),
    finishedAt: repositories.length === 0 ? new Date().toISOString() : null,
    total: repositories.length,
    completed: 0,
    success: 0,
    skipped: 0,
    failed: 0,
    ...(background ? { background: true } : {}),
  };
  const leasePath = requestKey ? claimBatchLease(requestKey, batch) : null;
  recentBatches.unshift(batch);
  if (recentBatches.length > 20) recentBatches.length = 20;
  if (requestKey) activeBatchRequests.set(requestKey, batch);
  // 前台批次一创建就登记：后台批次下一次取仓库时就能看见它并让路，
  // 不必等它的第一条操作真正开始跑。
  if (!background) activeForegroundBatches += 1;
  publishOperations();
  const queue = repositories.map((repository) => ({
    repository,
    operation: queuedOperation(repository, type, batch.id),
  }));

  void (async () => {
    let nextIndex = 0;
    let yielded = false;
    let cancelled = false;
    const workers = Array.from({ length: Math.min(Math.max(1, concurrency), queue.length) }, async () => {
      while (nextIndex < queue.length) {
        // 用户主动停止：不再取新仓库，剩余 queued 项在收尾时统一记 cancelled。
        if (batch.cancelRequested) {
          cancelled = true;
          break;
        }
        // 后台批次每取一个仓库前看一眼：用户已经开始自己的批次就让路。
        // 不这么做的话，66 仓的自动 Fetch（实测 23 秒）会把批量 Pull / Push 压成
        // 逐仓等锁，用户看到的就是「fetch 的时候什么都干不了」。
        if (background && activeForegroundBatches > 0) {
          yielded = true;
          break;
        }
        const item = queue[nextIndex];
        nextIndex += 1;
        if (!item) continue;
        try {
          await executeOperation(item.operation, () => handler(item.repository), background);
        } catch {
          // The operation already contains the actionable error and the batch continues.
        }
        batch.completed += 1;
        batch[item.operation.state === 'success' ? 'success' : item.operation.state === 'skipped' ? 'skipped' : 'failed'] += 1;
        publishOperations();
      }
    });
    try {
      await Promise.all(workers);
      if (cancelled) await settleStoppedItems(queue, batch, 'cancelled');
      else if (yielded) await settleStoppedItems(queue, batch, 'interrupted');
    } finally {
      if (!background) activeForegroundBatches = Math.max(0, activeForegroundBatches - 1);
      batch.state = 'completed';
      batch.finishedAt = new Date().toISOString();
      if (requestKey && activeBatchRequests.get(requestKey) === batch) activeBatchRequests.delete(requestKey);
      if (leasePath) releaseBatchLease(leasePath, batch.id);
      publishOperations();
    }
  })();

  return batch;
}

/**
 * 把没来得及执行的仓库一次性收尾（让路或被用户停止）。
 *
 * 两种原因都记为 skipped 而不是 failed：`interrupted`（被前台操作让路）与
 * `cancelled`（用户主动停止）都不是「需要修的错」，不该让「需处理」变红，
 * 也不该出现在重试清单里。
 */
async function settleStoppedItems(
  queue: Array<{ operation: OperationRecord }>,
  batch: BatchRecord,
  reason: 'interrupted' | 'cancelled',
): Promise<void> {
  const now = new Date().toISOString();
  const pending = queue.filter((item) => item.operation.state === 'queued');
  const message = reason === 'cancelled'
    ? '批次已被停止，这一项未执行'
    : '用户发起了其他操作，本轮自动 Fetch 已让路';
  for (const item of pending) {
    item.operation.state = 'skipped';
    item.operation.startedAt = now;
    item.operation.finishedAt = now;
    item.operation.durationMs = 0;
    item.operation.message = message;
    item.operation.skipReason = reason;
    batch.completed += 1;
    batch.skipped += 1;
  }
  if (pending.length > 0) {
    if (reason === 'cancelled') batch.cancelled = true;
    else batch.interrupted = true;
  }
  publishOperations();
  await Promise.all(pending.map((item) => persist(item.operation).catch(() => undefined)));
}
