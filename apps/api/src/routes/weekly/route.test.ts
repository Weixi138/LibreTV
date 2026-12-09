/**
 * 本周更新接口单测：
 * - 全周共享缓存必须固定按 7 天（h=168）拉取，不能被首次 day=today 请求污染成 24 小时数据；
 * - 成人源与成人分类结果必须被剔除；
 * - 空结果不写入缓存；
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
  /** 采集站返回条目 */
  cmsItems: [] as Record<string, unknown>[],
  /** 有效播放源 */
  sources: [{ key: 'cms', name: 'cms', url: 'https://cms.example.com/api' }] as Array<{
    key: string;
    name: string;
    url: string;
    isAdult?: boolean;
  }>,
  /** douban_show_chinese 榜单返回条目 */
  hotShow: [] as { title: string; cover: string; rating?: string }[],
}));

vi.mock('@/lib/api-guard', () => ({
  guardRequest: vi.fn(() => null),
}));

vi.mock('@/lib/server-store', () => ({
  getEffectiveVodSources: vi.fn(() => state.sources),
}));

vi.mock('@/lib/ssrf', () => ({
  checkUpstreamAllowed: vi.fn(async () => ({ ok: true })),
}));

vi.mock('@/lib/fetch-utils', () => ({
  fetchUpstream: vi.fn(async (url: string) => {
    state.cmsFetchUrls.push(url);
    return new Response(JSON.stringify({ list: state.cmsItems }), { status: 200 });
  }),
  withSingleflightAndSWR: async (
    key: string,
    _ttl: number,
    loader: () => Promise<unknown>
  ) => {
    if (state.cache.has(key)) return state.cache.get(key);
    const value = await loader();
    state.cache.set(key, value);
    return value;
  },
  clearCacheByPrefix: (prefix: string) => {
    for (const key of [...state.cache.keys()]) {
      if (key.startsWith(prefix)) state.cache.delete(key);
    }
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

function cmsItem(overrides: Record<string, unknown> = {}) {
  return {
    vod_id: 1,
    vod_name: '正常剧集',
    vod_pic: 'https://img.example.com/a.jpg',
    type_name: '国产剧',
    vod_time: new Date().toISOString(),
    ...overrides,
  };
}

beforeEach(() => {
  state.cache.clear();
  state.cmsFetchUrls.length = 0;
  state.cmsItems = [];
  state.sources = [{ key: 'cms', name: 'cms', url: 'https://cms.example.com/api' }];
  state.hotShow = [];
});

describe('GET /api/weekly', () => {
  it('共享缓存固定按 7 天拉取：先 day=today 再 day=3 只请求一次且 h=168', async () => {
    state.cmsItems = [cmsItem()];

    const first = await get('day=today');
    expect(first.status).toBe(200);
    const second = await get('day=3');
    expect(second.status).toBe(200);

    expect(state.cmsFetchUrls).toHaveLength(1);
    expect(state.cmsFetchUrls[0]).toContain('h=168');
    expect(state.cmsFetchUrls[0]).not.toContain('h=24');
  });

  it('空结果不写入缓存：连续两次请求都会重新抓取', async () => {
    await get('day=all');
    await get('day=all');
    expect(state.cmsFetchUrls).toHaveLength(2);
  });

  it('剔除 isAdult 播放源，不向其发起抓取', async () => {
    state.sources = [
      { key: 'adult', name: '成人源', url: 'https://adult.example.com/api', isAdult: true },
      { key: 'cms', name: 'cms', url: 'https://cms.example.com/api' },
    ];
    state.cmsItems = [cmsItem()];

    await get('day=all');

    expect(state.cmsFetchUrls).toHaveLength(1);
    expect(state.cmsFetchUrls[0]).toContain('cms.example.com');
    expect(state.cmsFetchUrls[0]).not.toContain('adult.example.com');
  });

  it('过滤成人分类结果与超出 7 天窗口的老片', async () => {
    state.cmsItems = [
      cmsItem({ vod_id: 1, vod_name: '正常剧集' }),
      cmsItem({ vod_id: 2, vod_name: '伦理内容', type_name: '伦理片' }),
      cmsItem({ vod_id: 3, vod_name: '上古老片', vod_time: '2020-01-01 10:00:00' }),
    ];

    const res = await get('day=all');
    const data = (await res.json()) as { items: { title: string }[] };
    const titles = data.items.map((item) => item.title);

    expect(titles).toContain('正常剧集');
    expect(titles).not.toContain('伦理内容');
    expect(titles).not.toContain('上古老片');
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

  it('返回 dayCounts 供前端显示每日计数', async () => {
    state.cmsItems = [
      cmsItem({ vod_id: 1, vod_name: '剧集一' }),
      cmsItem({ vod_id: 2, vod_name: '剧集二' }),
    ];

    const res = await get('day=all');
    const data = (await res.json()) as {
      dayCounts?: { all: number; today: number; days: Record<number, number> };
    };

    expect(data.dayCounts?.all).toBe(2);
    expect(data.dayCounts?.today).toBe(2);
    expect(Object.keys(data.dayCounts?.days ?? {})).toHaveLength(7);
  });
});
