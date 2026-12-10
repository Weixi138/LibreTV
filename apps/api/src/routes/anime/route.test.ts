/**
 * 动漫中心接口单测：
 * - 鉴权失败直接短路，不触达任何上游；
 * - 优先使用 category === 'anime' 的专用源，缺省时回退综合源的动漫分类目录；
 * - 成人 / 里番类内容与成人源必须剔除；
 * - 国漫 / 日漫 / 欧美 / 剧场版 / 连载 子分类、最新 / 热门排序与分页；
 * - 同名跨源合并 sourceCount，空目录给出可用于前端空态的 sourceStats。
 * 鉴权、上游拉取、SSRF 与站点源配置全部 mock，不产生网络请求。
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AdminVodSource } from '@libretv/shared';
import { GET } from './route';

const state = vi.hoisted(() => ({
  /** 模拟 fetch-utils 内的内存缓存 */
  cache: new Map<string, unknown>(),
  /** 上游请求 URL 记录 */
  fetchUrls: [] as string[],
  /** 采集站返回条目 */
  cmsItems: [] as Record<string, unknown>[],
  /** 仅 ac=videolist 才返回数据的源（模拟不实现 ac=list 的采集站） */
  videolistOnly: false,
  /** 已启用点播源 */
  sources: [] as Array<{
    key: string;
    name: string;
    url: string;
    category: string;
    isAdult?: boolean;
  }>,
  /** guardRequest 的返回（null 表示鉴权通过） */
  guardResult: null as Response | null,
}));

vi.mock('@/lib/api-guard', () => ({
  guardRequest: vi.fn(() => state.guardResult),
}));

vi.mock('@/lib/server-store', () => ({
  getEffectiveVodSources: vi.fn(() => state.sources),
}));

vi.mock('@/lib/ssrf', () => ({
  checkUpstreamAllowed: vi.fn(async () => ({ ok: true })),
}));

vi.mock('@/lib/fetch-utils', () => ({
  fetchUpstream: vi.fn(async (url: string) => {
    state.fetchUrls.push(url);
    const list = state.videolistOnly && url.includes('ac=list') ? [] : state.cmsItems;
    return new Response(JSON.stringify({ list }), { status: 200 });
  }),
  withSingleflightAndSWR: async (key: string, _ttl: number, loader: () => Promise<unknown>) => {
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

function get(query = ''): Promise<Response> {
  const suffix = query ? `?${query}` : '';
  return GET(new Request(`https://local.test/api/anime${suffix}`));
}

function cmsItem(overrides: Record<string, unknown> = {}) {
  return {
    vod_id: 1,
    vod_name: '进击的巨人',
    vod_pic: 'https://img.example.com/a.jpg',
    type_name: '日本动漫',
    vod_area: '日本',
    vod_year: '2013',
    vod_remarks: '更新至第12集',
    vod_time: '2026-12-05 10:00:00',
    ...overrides,
  };
}

function source(overrides: Partial<AdminVodSource> = {}): AdminVodSource {
  return {
    key: 'anime-cms',
    name: '动漫采集站',
    url: 'https://anime.example.com/api.php/provide/vod',
    category: 'anime',
    tags: [],
    weight: 50,
    enabled: true,
    healthScore: 100,
    isAdult: false,
    ...overrides,
  } as AdminVodSource;
}

type AnimeBody = {
  items: Array<{ title: string; sourceCount: number; sourceKey?: string; vodId?: string }>;
  total: number;
  page: number;
  pageSize: number;
  hasMore: boolean;
  sourceStats: { configured: number; anime: number; matched: number };
};

beforeEach(() => {
  state.cache.clear();
  state.fetchUrls.length = 0;
  state.cmsItems = [];
  state.videolistOnly = false;
  state.sources = [source()];
  state.guardResult = null;
});

describe('GET /api/anime', () => {
  it('鉴权失败时直接返回守卫响应，不请求任何上游', async () => {
    state.guardResult = new Response(JSON.stringify({ error: '需要登录' }), { status: 401 });

    const res = await get();

    expect(res.status).toBe(401);
    expect(state.fetchUrls).toHaveLength(0);
  });

  it('优先使用动漫源，并且只保留动漫条目（剔除里番与短剧）', async () => {
    state.cmsItems = [
      cmsItem({ vod_id: 1, vod_name: '进击的巨人' }),
      cmsItem({ vod_id: 2, vod_name: '某某里番', type_name: '里番动漫' }),
      cmsItem({ vod_id: 3, vod_name: '某短剧', type_name: '短剧' }),
    ];

    const res = await get();
    const data = (await res.json()) as AnimeBody;

    expect(data.items.map((item) => item.title)).toEqual(['进击的巨人']);
    expect(data.sourceStats).toMatchObject({ configured: 1, anime: 1, matched: 1 });
    expect(state.fetchUrls).toHaveLength(1);
    expect(state.fetchUrls[0]).toContain('ac=list');
    expect(state.fetchUrls[0]).toContain('anime.example.com');
  });

  it('成人源不参与聚合', async () => {
    state.sources = [
      source({ key: 'adult-cms', url: 'https://adult.example.com/api', isAdult: true }),
      source({ key: 'anime-cms' }),
    ];
    state.cmsItems = [cmsItem()];

    const res = await get();
    const data = (await res.json()) as AnimeBody;

    expect(data.sourceStats.configured).toBe(1);
    expect(state.fetchUrls.every((url) => !url.includes('adult.example.com'))).toBe(true);
  });

  it('没有专用动漫源时回退综合源，仅收录 type_name 命中动漫分类的条目', async () => {
    state.sources = [source({ key: 'general-cms', category: 'general' })];
    state.cmsItems = [
      cmsItem({ vod_id: 1, vod_name: '凡人修仙传', type_name: '国产动漫' }),
      cmsItem({ vod_id: 2, vod_name: '某动作片', type_name: '动作片', vod_remarks: '剧场版' }),
      cmsItem({ vod_id: 3, vod_name: '伦理内容', type_name: '伦理片' }),
    ];

    const res = await get();
    const data = (await res.json()) as AnimeBody;

    expect(data.items.map((item) => item.title)).toEqual(['凡人修仙传']);
    expect(data.sourceStats).toMatchObject({ configured: 1, anime: 0, matched: 1 });
  });

  it('sub 子分类按国漫 / 日漫 / 欧美 / 剧场版 / 连载归类', async () => {
    state.cmsItems = [
      cmsItem({ vod_id: 1, vod_name: '海贼王', type_name: '日本动漫', vod_remarks: '更新至第1100集' }),
      cmsItem({ vod_id: 2, vod_name: '进击的巨人 最终季', type_name: '日本动漫', vod_remarks: '全28集' }),
      cmsItem({ vod_id: 3, vod_name: '凡人修仙传', type_name: '国产动漫', vod_area: '中国', vod_remarks: '更新至第130集' }),
      cmsItem({ vod_id: 4, vod_name: '瑞克和莫蒂', type_name: '欧美动漫', vod_area: '美国', vod_remarks: '更新至第7季' }),
      cmsItem({ vod_id: 5, vod_name: '你的名字', type_name: '剧场版', vod_area: '', vod_remarks: '正片' }),
    ];

    const titles = async (sub: string) => {
      const res = await get(`sub=${sub}`);
      return ((await res.json()) as AnimeBody).items.map((item) => item.title);
    };

    expect(await titles('cn')).toEqual(['凡人修仙传']);
    expect(await titles('jp')).toEqual(expect.arrayContaining(['海贼王', '进击的巨人 最终季']));
    expect(await titles('jp')).not.toContain('你的名字');
    expect(await titles('west')).toEqual(['瑞克和莫蒂']);
    expect(await titles('movie')).toEqual(['你的名字']);
    expect(await titles('ongoing')).toEqual(expect.arrayContaining(['海贼王', '凡人修仙传', '瑞克和莫蒂']));
    expect(await titles('ongoing')).not.toContain('进击的巨人 最终季');
  });

  it('sort=latest 按更新时间倒序，page/pageSize 正确分页', async () => {
    state.cmsItems = [
      cmsItem({ vod_id: 1, vod_name: '旧番', vod_time: '2026-11-01 10:00:00' }),
      cmsItem({ vod_id: 2, vod_name: '新番', vod_time: '2026-12-08 10:00:00' }),
      cmsItem({ vod_id: 3, vod_name: '中间番', vod_time: '2026-12-01 10:00:00' }),
    ];

    const first = (await (await get('sort=latest&page=1&pageSize=2')).json()) as AnimeBody;
    expect(first.items.map((item) => item.title)).toEqual(['新番', '中间番']);
    expect(first.total).toBe(3);
    expect(first.hasMore).toBe(true);

    const second = (await (await get('sort=latest&page=2&pageSize=2')).json()) as AnimeBody;
    expect(second.items.map((item) => item.title)).toEqual(['旧番']);
    expect(second.hasMore).toBe(false);
  });

  it('同名跨源条目合并为一条并累加 sourceCount', async () => {
    state.sources = [source({ key: 'a', url: 'https://a.example.com/api' }), source({ key: 'b', url: 'https://b.example.com/api' })];
    state.cmsItems = [cmsItem({ vod_id: 7 })];

    const res = await get();
    const data = (await res.json()) as AnimeBody;

    expect(data.items).toHaveLength(1);
    expect(data.items[0].sourceCount).toBe(2);
    expect(data.sourceStats.matched).toBe(2);
  });

  it('空目录不写缓存，并返回可用于空态的 sourceStats', async () => {
    state.cmsItems = [];

    const first = (await (await get()).json()) as AnimeBody;
    const second = (await (await get()).json()) as AnimeBody;

    expect(first.items).toEqual([]);
    expect(first.sourceStats).toMatchObject({ configured: 1, anime: 1, matched: 0 });
    expect(second.items).toEqual([]);
    // 空结果不缓存：两次请求都会重新抓取（首屏为空时每次请求含 list + videolist 两次尝试）
    expect(state.fetchUrls.filter((url) => url.includes('ac=list'))).toHaveLength(2);
  });

  it('源只实现 ac=videolist 时，首屏为空会自动补试一次', async () => {
    state.videolistOnly = true;
    state.cmsItems = [cmsItem()];

    const res = await get();
    const data = (await res.json()) as AnimeBody;

    expect(data.items.map((item) => item.title)).toEqual(['进击的巨人']);
    expect(state.fetchUrls.some((url) => url.includes('ac=list'))).toBe(true);
    expect(state.fetchUrls.some((url) => url.includes('ac=videolist'))).toBe(true);
  });

  it('有数据时二次请求命中缓存，不重复打上游', async () => {
    state.cmsItems = [cmsItem()];

    await get();
    await get('sub=jp');

    expect(state.fetchUrls).toHaveLength(1);
  });
});