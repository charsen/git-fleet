import { describe, expect, it } from 'vitest';
import { createConcurrencyLimiter, createSingleFlight, mapWithConcurrency } from './concurrency.js';

describe('mapWithConcurrency', () => {
  it('保持与输入等长且同序', async () => {
    const items = [5, 1, 4, 2, 3];
    const results = await mapWithConcurrency(items, 2, async (item) => item * 10);
    expect(results).toEqual([50, 10, 40, 20, 30]);
  });

  it('并发度不超过上限', async () => {
    let inFlight = 0;
    let peak = 0;
    const results = await mapWithConcurrency(Array.from({ length: 12 }, (_, i) => i), 3, async (item) => {
      inFlight += 1;
      peak = Math.max(peak, inFlight);
      await new Promise((resolve) => setTimeout(resolve, 2));
      inFlight -= 1;
      return item;
    });
    expect(results).toHaveLength(12);
    expect(peak).toBeLessThanOrEqual(3);
    // 上限要真的被用满，否则「有界」退化成串行、白等一轮
    expect(peak).toBe(3);
  });

  it('并发上限大于条目数时不会多开 worker', async () => {
    let peak = 0;
    let inFlight = 0;
    await mapWithConcurrency([1, 2], 10, async (item) => {
      inFlight += 1;
      peak = Math.max(peak, inFlight);
      await new Promise((resolve) => setTimeout(resolve, 2));
      inFlight -= 1;
      return item;
    });
    expect(peak).toBe(2);
  });

  it('空输入直接返回空数组', async () => {
    expect(await mapWithConcurrency([], 4, async () => 1)).toEqual([]);
  });

  it('mapper 抛错会向上传播，不被吞掉', async () => {
    await expect(
      mapWithConcurrency([1, 2, 3], 2, async (item) => {
        if (item === 2) throw new Error('boom');
        return item;
      }),
    ).rejects.toThrow('boom');
  });
});

describe('createSingleFlight', () => {
  it('同 key 的并发调用共享一次执行', async () => {
    const flight = createSingleFlight<string, number>();
    let runs = 0;
    let release: (value: number) => void = () => {};
    const first = flight.run('base', () => {
      runs += 1;
      return new Promise<number>((resolve) => { release = resolve; });
    });
    const second = flight.run('base', async () => {
      runs += 1;
      return 2;
    });
    expect(flight.pending).toBe(1);
    release(1);
    await expect(first).resolves.toBe(1);
    await expect(second).resolves.toBe(1);
    expect(runs).toBe(1);
    expect(flight.pending).toBe(0);
  });

  it('结束后新的调用会重新执行', async () => {
    const flight = createSingleFlight<string, number>();
    let runs = 0;
    const run = async () => {
      runs += 1;
      return runs;
    };
    expect(await flight.run('base', run)).toBe(1);
    expect(await flight.run('base', run)).toBe(2);
    expect(runs).toBe(2);
  });

  it('失败共享给并发调用，且不会卡住下一次', async () => {
    const flight = createSingleFlight<string, number>();
    const failing = flight.run('base', async () => { throw new Error('boom'); });
    const joined = flight.run('base', async () => 1);
    await expect(failing).rejects.toThrow('boom');
    await expect(joined).rejects.toThrow('boom');
    expect(flight.pending).toBe(0);
    await expect(flight.run('base', async () => 7)).resolves.toBe(7);
  });

  it('不同 key 各自执行', async () => {
    const flight = createSingleFlight<string, number>();
    let runs = 0;
    const run = async (value: number) => {
      runs += 1;
      return value;
    };
    const [left, right] = await Promise.all([flight.run('a', () => run(1)), flight.run('b', () => run(2))]);
    expect([left, right]).toEqual([1, 2]);
    expect(runs).toBe(2);
  });
});

describe('createConcurrencyLimiter', () => {
  it('同时执行数不超过上限，结果保持调用顺序', async () => {
    const limiter = createConcurrencyLimiter(2);
    let active = 0;
    let peak = 0;
    const results = await Promise.all(
      Array.from({ length: 5 }, (_, index) => limiter.run(async () => {
        active += 1;
        peak = Math.max(peak, active);
        await new Promise((resolve) => setTimeout(resolve, 10));
        active -= 1;
        return index;
      })),
    );
    expect(peak).toBe(2);
    expect(results).toEqual([0, 1, 2, 3, 4]);
    expect(limiter.active).toBe(0);
    expect(limiter.waiting).toBe(0);
  });

  it('任务失败也释放空位', async () => {
    const limiter = createConcurrencyLimiter(1);
    await expect(limiter.run(async () => { throw new Error('boom'); })).rejects.toThrow('boom');
    await expect(limiter.run(async () => 7)).resolves.toBe(7);
  });
});