/**
 * 本周更新接口单测：
 * - 全周共享缓存必须固定按 7 天（h=168）拉取，不能被首次 day=today 请求污染成 24 小时数据；
 * - 豆瓣中文综艺榜必须归类到 variety 频道。
 * 鉴权、上游拉取、SSRF 与外部数据源一律 mock，不产生网络请求。
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { GET } from './route';

const state = vi.hoisted(() => ({
  /** 模拟 fetch-utils 内的内存缓存 */
  cache: new Map<string, unknown>(),
  /** 采集站上游请求 URL 记录 */
  cmsFetchUrls: [] as string[],
  /** douban_show_chinese 榜单返回条目 */
  hotShow: [] as { title: string; cover: string; rating?: string }[],
}));

vi.mock('@/lib/api-guard', () => ({
  guardRequest: vi.fn(() => null),
}));

vi.mock('@/lib/server-store', () => ({
  getEffectiveVodSources: vi.fn(() => [{ name: 'cms', url: 'https://cms.example.com/api' }]),
}));

vi.mock('@/lib/ssrf', () => ({
  checkUpstreamAllowed: vi.fn(async () => ({ ok: true })),
}));

vi.mock('@/lib/fetch-utils', () => ({
  fetchUpstream: vi.fn(async (url: string) => {
    state.cmsFetchUrls.push(url);
    return new Response(JSON.stringify({ list: [] }), { status: 200 });
  }),
  getCache: <T,>(key: string): T | undefined => state.cache.get(key) as T | undefined,
  setCache: (key: string, value: unknown) => {
    state.cache.set(key, value);
  },
}));

vi.mock('@/lib/bangumi', () => ({
  fetchBangumiCalendar: vi.fn(async () => ({})),
}));

vi.mock('@/lib/douban-weekly', () => ({
  fetchHotList: vi.fn(async (id: string) =>
    id === 'douban_show_chinese' ? state.hotShow : []
  ),
}));

function get(query: string): Promise<Response> {
  return GET(new Request(`https://local.test/api/weekly?${query}`));
}

beforeEach(() => {
  state.cache.clear();
  state.cmsFetchUrls.length = 0;
  state.hotShow = [];
});

describe('GET /api/weekly', () => {
  it('共享缓存固定按 7 天拉取：先 day=today 再 day=3 只请求一次且 h=168', async () => {
    const first = await get('day=today');
    expect(first.status).toBe(200);
    const second = await get('day=3');
    expect(second.status).toBe(200);

    expect(state.cmsFetchUrls).toHaveLength(1);
    expect(state.cmsFetchUrls[0]).toContain('h=168');
    expect(state.cmsFetchUrls[0]).not.toContain('h=24');
  });

  it('豆瓣中文综艺榜归类为 variety 频道', async () => {
    state.hotShow = [{ title: '某综艺', cover: '', rating: '8.5' }];

    const res = await get('channel=variety&day=all');
    const data = (await res.json()) as {
      items: { title: string; channel: string }[];
    };

    const item = data.items.find((entry) => entry.title === '某综艺');
    expect(item).toBeDefined();
    expect(item?.channel).toBe('variety');
  });
});
