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
export function createSingleFlight<K, V>(): ((key: K, run: () => Promise<V>) => Promise<V>) & { pending: number } {
  const inFlight = new Map<K, Promise<V>>();
  const flight = (key: K, run: () => Promise<V>): Promise<V> => {
    const existing = inFlight.get(key);
    if (existing) return existing;
    const promise = run().finally(() => {
      // 只清理自己那一条：万一 key 已被新一轮覆盖，不能把新的删掉。
      if (inFlight.get(key) === promise) inFlight.delete(key);
    });
    inFlight.set(key, promise);
    return promise;
  };
  return Object.defineProperty(flight, 'pending', {
    get: () => inFlight.size,
  }) as typeof flight & { pending: number };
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
