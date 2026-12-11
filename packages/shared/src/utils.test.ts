import { describe, expect, it } from 'vitest';
import { runWithConcurrency } from './utils';

const tick = (ms = 5) => new Promise<void>((resolve) => setTimeout(resolve, ms));

describe('runWithConcurrency', () => {
  it('空数组直接返回空数组，且不调用 worker', async () => {
    let calls = 0;
    const result = await runWithConcurrency([], 4, async () => {
      calls += 1;
      return 1;
    });
    expect(result).toEqual([]);
    expect(calls).toBe(0);
  });

  it('并发数不超过 limit', async () => {
    let active = 0;
    let maxActive = 0;
    await runWithConcurrency([1, 2, 3, 4, 5, 6], 2, async () => {
      active += 1;
      maxActive = Math.max(maxActive, active);
      await tick();
      active -= 1;
    });
    expect(maxActive).toBe(2);
  });

  it('结果按输入下标保序，与完成先后无关', async () => {
    // 下标越大故意越快完成：先完成的是后面的任务，结果仍按输入顺序返回
    const result = await runWithConcurrency([30, 20, 10, 0], 4, async (ms, index) => {
      await tick(ms);
      return `item-${index}`;
    });
    expect(result).toEqual(['item-0', 'item-1', 'item-2', 'item-3']);
  });

  it('worker 抛错原样透传', async () => {
    const boom = new Error('boom');
    await expect(
      runWithConcurrency([1, 2, 3], 2, async (item) => {
        if (item === 2) throw boom;
        return item;
      })
    ).rejects.toBe(boom);
  });

  it('limit 小于 1 时按 1 处理，全部条目仍会被执行', async () => {
    for (const limit of [0, -3]) {
      const seen: number[] = [];
      const result = await runWithConcurrency([1, 2, 3], limit, async (item) => {
        seen.push(item);
        return item * 2;
      });
      expect(result).toEqual([2, 4, 6]);
      expect(seen).toHaveLength(3);
    }
  });

  it('limit 大于条目数时按条目数开 lane', async () => {
    const result = await runWithConcurrency(['a', 'b'], 10, async (item) => item.toUpperCase());
    expect(result).toEqual(['A', 'B']);
  });
});
