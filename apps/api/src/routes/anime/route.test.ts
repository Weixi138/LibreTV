/**
 * 动漫中心接口单测：
 * - 鉴权失败直接短路，不触达任何上游；
 * - 专用动漫源默认改走 ?ac=videolist（才有 vod_pic 封面与 vod_area 地区），首屏为空才兜底 ac=list；
 * - 综合源探测先读 ?ac=list 的 class 分类目录，按 type_id 拉 ?ac=videolist&t=... 合并去重；
 * - 没有 class 目录 / 未命中动漫分类时回退 videolist 分页并按 isAnimeCatalogEntry 本地过滤；
 * - 成人分类（里番等）不得进目录，成人源不参与聚合；
 * - 国漫 / 日漫 / 欧美 / 剧场版 / 连载 子分类、最新 / 热门排序与分页；
 * - 同名跨源合并 sourceCount，空目录给出可用于前端空态的 sourceStats。
 * 鉴权、上游拉取、SSRF 与站点源配置全部 mock，不产生网络请求。
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AdminVodSource } from '@libretv/shared';
import { GET, pickAnimeClasses } from './route';

const state = vi.hoisted(() => ({
  /** 模拟 fetch-utils 内的内存缓存 */
  cache: new Map<string, unknown>(),
  /** 上游请求 URL 记录 */
  fetchUrls: [] as string[],
  /** 采集站默认返回条目 */
  cmsItems: [] as Record<string, unknown>[],
  /** 逐 URL 自定义响应：优先于 cmsItems，用于模拟分类目录 / 分页差异 */
  respond: null as null | ((url: string) => unknown),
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
    const payload = state.respond ? state.respond(url) : { list: state.cmsItems };
    return new Response(JSON.stringify(payload), { status: 200 });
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

/** 解析 URL 里的查询参数（测试断言用） */
function paramOf(url: string, name: string): string | undefined {
  return new RegExp(`[?&]${name}=([^&]*)`).exec(url)?.[1];
}

type AnimeBody = {
  items: Array<{
    title: string;
    cover: string;
    area?: string;
    sourceCount: number;
    sourceKey?: string;
    vodId?: string;
  }>;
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
  state.respond = null;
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

  it('专用动漫源默认走 ac=videolist，能拿到 vod_pic 封面与 vod_area 地区', async () => {
    state.cmsItems = [cmsItem()];

    const res = await get();
    const data = (await res.json()) as AnimeBody;

    expect(data.items).toHaveLength(1);
    // ac=list 多数源站不返回封面与地区，专用源必须默认走 videolist
    expect(state.fetchUrls[0]).toContain('ac=videolist');
    expect(paramOf(state.fetchUrls[0], 'pg')).toBe('1');
    expect(state.fetchUrls.some((url) => url.includes('ac=list'))).toBe(false);
    expect(data.items[0].cover).toBe('https://img.example.com/a.jpg');
    expect(data.items[0].area).toBe('日本');
  });

  it('只保留动漫条目（剔除里番与短剧）', async () => {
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
  });

  it('专用源首屏 videolist 为空时兜底试一次 ac=list', async () => {
    state.respond = (url) => (url.includes('ac=list') ? { list: [cmsItem()] } : { list: [] });

    const res = await get();
    const data = (await res.json()) as AnimeBody;

    expect(data.items.map((item) => item.title)).toEqual(['进击的巨人']);
    expect(state.fetchUrls.some((url) => url.includes('ac=videolist'))).toBe(true);
    expect(state.fetchUrls.some((url) => url.includes('ac=list'))).toBe(true);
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

  it('综合源探测：读 class 目录后按 type_id 拉 ac=videolist&t=... 合并去重', async () => {
    state.sources = [source({ key: 'general-cms', category: 'general' })];
    state.respond = (url) => {
      if (url.includes('ac=list')) {
        return {
          class: [
            { type_id: 5, type_name: '日本动漫' },
            { type_id: 6, type_name: '国产动漫' },
            { type_id: 7, type_name: '里番动漫' },
            { type_id: 8, type_name: '动作片' },
          ],
          list: [],
        };
      }
      const typeId = paramOf(url, 't');
      if (typeId === '5') {
        return {
          list: [
            cmsItem({ vod_id: 11, vod_name: '海贼王', type_name: '日本动漫' }),
            cmsItem({ vod_id: 12, vod_name: '火影忍者', type_name: '日本动漫' }),
          ],
        };
      }
      if (typeId === '6') {
        return {
          list: [
            // 与 type_id=5 重复的同一条目：跨子类目必须去重
            cmsItem({ vod_id: 11, vod_name: '海贼王', type_name: '日本动漫' }),
            cmsItem({ vod_id: 13, vod_name: '凡人修仙传', type_name: '国产动漫' }),
          ],
        };
      }
      return { list: [] };
    };

    const res = await get();
    const data = (await res.json()) as AnimeBody;
    const titles = data.items.map((item) => item.title).sort();

    expect(titles).toEqual(['凡人修仙传', '海贼王', '火影忍者'].sort());
    const typeUrls = state.fetchUrls.filter((url) => paramOf(url, 't') !== undefined);
    expect(typeUrls.map((url) => paramOf(url, 't')).sort()).toEqual(['5', '6']);
    expect(typeUrls.every((url) => url.includes('ac=videolist'))).toBe(true);
    // 成人分类（里番动漫）与非动漫分类（动作片）都不得被拉取
    expect(state.fetchUrls.some((url) => paramOf(url, 't') === '7')).toBe(false);
    expect(state.fetchUrls.some((url) => paramOf(url, 't') === '8')).toBe(false);
    // 命中分类目录后不再回退通用分页
    expect(
      state.fetchUrls.some((url) => url.includes('ac=videolist') && paramOf(url, 't') === undefined)
    ).toBe(false);
  });

  it('综合源没有 class 目录时回退 videolist 分页，并按分类本地过滤', async () => {
    state.sources = [source({ key: 'general-cms', category: 'general' })];
    state.respond = (url) => {
      if (url.includes('ac=list')) return { list: [] };
      const pg = Number(paramOf(url, 'pg') ?? '1');
      if (pg === 1) {
        return {
          list: Array.from({ length: 20 }, (_, i) =>
            cmsItem({
              vod_id: 100 + i,
              vod_name: `番剧${i}`,
              type_name: '国产动漫',
              vod_time: '2026-12-01 10:00:00',
            })
          ),
        };
      }
      return {
        list: [
          cmsItem({ vod_id: 900, vod_name: '第二页番剧', type_name: '国产动漫' }),
          cmsItem({ vod_id: 901, vod_name: '第二页动作片', type_name: '动作片' }),
          cmsItem({ vod_id: 902, vod_name: '伦理内容', type_name: '伦理片' }),
        ],
      };
    };

    const res = await get('pageSize=60');
    const data = (await res.json()) as AnimeBody;

    expect(data.total).toBe(21);
    expect(data.items.map((item) => item.title)).toContain('第二页番剧');
    expect(data.items.map((item) => item.title)).not.toContain('第二页动作片');
    expect(data.items.map((item) => item.title)).not.toContain('伦理内容');
    const pages = state.fetchUrls
      .filter((url) => url.includes('ac=videolist'))
      .map((url) => paramOf(url, 'pg'));
    expect(pages).toEqual(['1', '2']);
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
    // 空结果不缓存：两次请求都会重新抓取（每次含 videolist 首屏 + 兜底 ac=list 两次尝试）
    expect(state.fetchUrls.filter((url) => url.includes('ac=videolist'))).toHaveLength(2);
    expect(state.fetchUrls.filter((url) => url.includes('ac=list'))).toHaveLength(2);
  });

  it('有数据时二次请求命中缓存，不重复打上游', async () => {
    state.cmsItems = [cmsItem()];

    await get();
    await get('sub=jp');

    expect(state.fetchUrls).toHaveLength(1);
  });
});

describe('pickAnimeClasses', () => {
  it('只保留动漫分类，剔除成人 / 里番 / 擦边分类并去重，最多取 3 个', () => {
    const picked = pickAnimeClasses([
      { type_id: 1, type_name: '电影' },
      { type_id: 2, type_name: '日本动漫' },
      { type_id: 2, type_name: '日本动漫（重复）' },
      { type_id: 3, type_name: '里番动漫' },
      { type_id: 4, type_name: '国产动漫' },
      { type_id: 5, type_name: '欧美动画' },
      { type_id: 6, type_name: '剧场版' },
      { type_id: 7, type_name: '擦边动画' },
    ]);

    expect(picked.map((entry) => entry.type_id)).toEqual([2, 4, 5]);
    expect(picked.map((entry) => entry.type_name)).toEqual(['日本动漫', '国产动漫', '欧美动画']);
  });

  it('没有 type_name 的条目被忽略', () => {
    expect(pickAnimeClasses([{ type_id: 9 }, { type_id: 10, type_name: '番剧' }])).toEqual([
      { type_id: 10, type_name: '番剧' },
    ]);
  });
});