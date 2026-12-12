/**
 * 有界并发映射：保持与输入等长、同序的结果数组。
 *
 * 用途是把「一次对 N 个仓库做事」的并发压到可控范围。这里刻意不做无界
 * `Promise.all`——每个任务通常会起一个 git 子进程，50 个仓库无界并发会瞬间
 * 拉起 50 个进程，既拖慢机器也会污染 `activeGitProcessCount()` 的读数。
 *
 * 并发上限由调用方决定（扫描用 `settings.localScanConcurrency`）。
 */
/**
 * 同一 key 的并发请求合并成一次执行（single-flight）。
 *
 * 动态页的首屏、60 秒轮询、手动刷新和第二个窗口可能在同一时刻各要一份 base；
 * 没有这层合并时，每个请求都会把几十个仓库重新扫一遍。共享的是**正在进行的
 * Promise**：成功/失败都只跑一次，结束后立刻释放，下一次请求照常重新计算。
 */
export interface SingleFlight<K, V> {
  /** 同 key 的并发调用共享第一次执行的 Promise；结束后立刻释放。 */
  run(key: K, task: () => Promise<V>): Promise<V>;
  /** 正在执行的 key 数量（测试与诊断用）。 */
  readonly pending: number;
}

export function createSingleFlight<K, V>(): SingleFlight<K, V> {
  const inFlight = new Map<K, Promise<V>>();
  return {
    run(key, task) {
      const existing = inFlight.get(key);
      if (existing) return existing;
      const promise = task().finally(() => {
        // 只清理自己那一条：万一 key 已被新一轮覆盖，不能把新的删掉。
        if (inFlight.get(key) === promise) inFlight.delete(key);
      });
      inFlight.set(key, promise);
      return promise;
    },
    get pending() {
      return inFlight.size;
    },
  };
}

export interface ConcurrencyLimiter {
  /** 排队执行；超过上限的调用在队列里等空位。 */
  run<T>(task: () => Promise<T>): Promise<T>;
  /** 正在执行的任务数（测试与诊断用）。 */
  readonly active: number;
  /** 排队等待的任务数（测试与诊断用）。 */
  readonly waiting: number;
}

/**
 * 全局并发闸门：适合「任务由不同入口零散触发，但总量必须受控」的场景。
 *
 * `mapWithConcurrency` 只能约束一次批量调用；后台扫描是在每个仓库的 worker 里
 * 单独发起的，批量限流管不到它们，必须有一层跨调用的闸门。
 */
export function createConcurrencyLimiter(limit: number): ConcurrencyLimiter {
  if (!Number.isInteger(limit) || limit < 1) throw new Error('并发上限必须是正整数');
  let active = 0;
  const queue: Array<() => void> = [];

  return {
    async run<T>(task: () => Promise<T>): Promise<T> {
      if (active >= limit) await new Promise<void>((resolve) => queue.push(resolve));
      active += 1;
      try {
        return await task();
      } finally {
        active -= 1;
        // 唤醒一个排队者；它会在自己的 run 里把 active 加回去。
        queue.shift()?.();
      }
    },
    get active() {
      return active;
    },
    get waiting() {
      return queue.length;
    },
  };
}

export async function mapWithConcurrency<T, R>(
  items: T[],
  concurrency: number,
  mapper: (item: T) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let nextIndex = 0;
  const workers = Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (nextIndex < items.length) {
      const index = nextIndex;
      nextIndex += 1;
      const item = items[index];
      if (item !== undefined) results[index] = await mapper(item);
    }
  });
  await Promise.all(workers);
  return results;
}
