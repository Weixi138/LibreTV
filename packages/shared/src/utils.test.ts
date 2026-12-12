import { describe, expect, it } from 'vitest';
import { buildImageCandidates, buildImageUrl, runWithConcurrency } from './utils';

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

describe('buildImageUrl', () => {
  it('proxy 模式走查询串形式（路径形式会被 EdgeOne 等网关归一化破坏）', () => {
    expect(buildImageUrl('https://img3.doubanio.com/a.jpg', 'proxy', '')).toBe(
      '/api/proxy?url=' + encodeURIComponent('https://img3.doubanio.com/a.jpg')
    );
  });

  it('direct 与 custom 模式', () => {
    expect(buildImageUrl('https://x.com/a.jpg', 'direct', '')).toBe('https://x.com/a.jpg');
    expect(buildImageUrl('https://x.com/a.jpg', 'custom', 'https://p.example.com/?u=')).toBe(
      'https://p.example.com/?u=' + encodeURIComponent('https://x.com/a.jpg')
    );
    expect(buildImageUrl(undefined, 'proxy', '')).toBeUndefined();
  });
});

describe('buildImageCandidates', () => {
  const DOUBAN = 'https://img3.doubanio.com/view/photo/m/poster.jpg';

  it('direct 模式豆瓣图：跳过必失败的直连，镜像 → 内置代理', () => {
    expect(buildImageCandidates(DOUBAN, 'direct', '')).toEqual([
      'https://img.doubanio.cmliussss.net/view/photo/m/poster.jpg',
      'https://img.doubanio.cmliussss.com/view/photo/m/poster.jpg',
      '/api/proxy?url=' + encodeURIComponent(DOUBAN),
    ]);
  });

  it('direct 模式非豆瓣图：直连 → 内置代理（无镜像候选）', () => {
    expect(buildImageCandidates('https://bdstatic.com/x.jpg', 'direct', '')).toEqual([
      'https://bdstatic.com/x.jpg',
      '/api/proxy?url=' + encodeURIComponent('https://bdstatic.com/x.jpg'),
    ]);
  });

  it('镜像改写不命中 img\\d+ 子域时去重，不产生重复候选', () => {
    const cands = buildImageCandidates('https://doubanio.com/a.jpg', 'direct', '');
    expect(new Set(cands).size).toBe(cands.length);
    // 无 img 子域的 doubanio 地址同样不允许直连，回退候选以代理收尾
    expect(cands[cands.length - 1]).toBe(
      '/api/proxy?url=' + encodeURIComponent('https://doubanio.com/a.jpg')
    );
  });

  it('proxy 模式豆瓣图：内置代理 → 双镜像 → 直连（代理故障可回退）', () => {
    expect(buildImageCandidates(DOUBAN, 'proxy', '')).toEqual([
      '/api/proxy?url=' + encodeURIComponent(DOUBAN),
      'https://img.doubanio.cmliussss.net/view/photo/m/poster.jpg',
      'https://img.doubanio.cmliussss.com/view/photo/m/poster.jpg',
      DOUBAN,
    ]);
  });

  it('proxy 模式非豆瓣图：内置代理 → 直连', () => {
    expect(buildImageCandidates('https://bdstatic.com/x.jpg', 'proxy', '')).toEqual([
      '/api/proxy?url=' + encodeURIComponent('https://bdstatic.com/x.jpg'),
      'https://bdstatic.com/x.jpg',
    ]);
  });

  it('custom 模式为单一候选（模板错误显式暴露，不静默回退）', () => {
    expect(buildImageCandidates(DOUBAN, 'custom', 'https://p.example.com/?u=')).toHaveLength(1);
    expect(buildImageCandidates(undefined, 'direct', '')).toEqual([]);
  });

  it('Bangumi lain.bgm.tv 封面始终保留内置代理兜底', () => {
    const BANGUMI = 'https://lain.bgm.tv/pic/cover/l/bangumi.jpg';
    const proxy = '/api/proxy?url=' + encodeURIComponent(BANGUMI);
    expect(buildImageCandidates(BANGUMI, 'direct', '')).toContain(proxy);
    expect(buildImageCandidates(BANGUMI, 'custom', 'https://p.example.com/?u=')).toContain(proxy);
  });
});
