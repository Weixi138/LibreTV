/**
 * 本周更新接口单测：
 * - 全周共享缓存必须固定按 7 天（h=168）拉取，不能被首次 day=today 请求污染成 24 小时数据；
 * - Bangumi 每日放送已彻底移除（不再白等 5.5s 超时），任何请求都不得触发 fetchBangumiCalendar；
 * - 采集站翻页必须覆盖周一～周日 7 个星期桶，而不是只把前 2 页「今天」的数据塞满页面；
 * - 前三页全落在今天时按 pg=5/8/11 自适应跳页；数据本来就跨天时逐页顺序翻；
 * - 本页最旧条目早于 7 天截止线或不足一页时立即早停；
 * - 成人源与成人分类结果必须被剔除；空结果不写入缓存；
 * - 豆瓣中文综艺榜必须归类到 variety 频道。
 * 鉴权、上游拉取、SSRF 与外部数据源一律 mock，不产生网络请求。
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { GET } from './route';
import { beijingDayStart, parseUpdatedAt, weekdayOf } from '@/lib/weekly';

const DAY_MS = 24 * 60 * 60 * 1000;

const state = vi.hoisted(() => ({
  /** 模拟 fetch-utils 内的内存缓存 */
  cache: new Map<string, unknown>(),
  /** 采集站上游请求 URL 记录 */
  cmsFetchUrls: [] as string[],
  /** 采集站默认返回条目（单页时使用） */
  cmsItems: [] as Record<string, unknown>[],
  /** 按页码返回条目：存在时优先于 cmsItems */
  cmsPages: null as null | Record<number, Record<string, unknown>[]>,
  /** 有效播放源 */
  sources: [{ key: 'cms', name: 'cms', url: 'https://cms.example.com/api' }] as Array<{
    key: string;
    name: string;
    url: string;
    isAdult?: boolean;
  }>,
  /** douban_show_chinese 榜单返回条目 */
  hotShow: [] as { title: string; cover: string; rating?: string }[],
  /** Bangumi 放送表调用次数：移除依赖后必须恒为 0 */
  bangumiCalls: 0,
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
    if (state.cmsPages) {
      const pg = Number(/[?&]pg=(\d+)/.exec(url)?.[1] ?? 1);
      return new Response(JSON.stringify({ list: state.cmsPages[pg] ?? [] }), { status: 200 });
    }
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
  fetchBangumiCalendar: vi.fn(async () => {
    state.bangumiCalls += 1;
    return {};
  }),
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

/** 北京时间 "YYYY-MM-DD HH:mm:ss" 文本（parseUpdatedAt 按 UTC+8 解释） */
function beijingStamp(ms: number): string {
  const d = new Date(ms + 8 * 60 * 60 * 1000);
  const pad = (n: number) => String(n).padStart(2, '0');
  return (
    `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())} ` +
    `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}`
  );
}

const LETTERS = 'abcdefghijklmnopqrstuvwxyz';
/** 生成互不相同的片名 token：名字里只留字母数字，避免归一化后撞 canonicalKey */
function token(n: number): string {
  return `${LETTERS[Math.floor(n / 26) % 26]}${LETTERS[n % 26]}`;
}

/** 第 daysAgo 天中午 12:00（北京时间）的更新批次 */
function dayBatch(daysAgo: number, count: number, idBase: number): Record<string, unknown>[] {
  const noon = beijingDayStart() - daysAgo * DAY_MS + 12 * 60 * 60 * 1000;
  return Array.from({ length: count }, (_, i) =>
    cmsItem({
      vod_id: idBase + i,
      vod_name: `测剧${token(daysAgo * 40 + i)}`,
      vod_time: beijingStamp(noon + i * 60 * 1000),
    })
  );
}

function pageNumbers(urls: string[]): string[] {
  return urls.map((url) => /[?&]pg=(\d+)/.exec(url)?.[1] ?? '?');
}

beforeEach(() => {
  state.cache.clear();
  state.cmsFetchUrls.length = 0;
  state.cmsItems = [];
  state.cmsPages = null;
  state.sources = [{ key: 'cms', name: 'cms', url: 'https://cms.example.com/api' }];
  state.hotShow = [];
  state.bangumiCalls = 0;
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

  it('彻底移除 Bangumi 依赖：任何请求都不触发放送表拉取', async () => {
    state.cmsItems = [cmsItem(), cmsItem({ vod_id: 2, vod_name: '另一部剧' })];
    state.hotShow = [{ title: '某综艺', cover: '' }];

    const res = await get('day=all');
    const data = (await res.json()) as { items: { origin: string; channel: string }[] };

    expect(state.bangumiCalls).toBe(0);
    expect(data.items.some((item) => item.origin === 'bangumi')).toBe(false);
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

  it('过滤成人分类结果与超出 7 天窗口的老片（本页跨线即早停）', async () => {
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
    // 首屏就跨过 7 天截止线：不必再往后翻页
    expect(state.cmsFetchUrls).toHaveLength(1);
  });

  it('跨 7 天数据按周一～周日正确归桶，任意一天都能筛出真实条目', async () => {
    const today = weekdayOf(new Date());
    // 今天起往回 7 个连续自然日，正好覆盖周一～周日各一次
    state.cmsItems = Array.from({ length: 7 }, (_, i) => dayBatch(i, 1, 1)[0]);

    const all = (await (await get('day=all')).json()) as {
      items: Array<{ title: string }>;
      dayCounts: { all: number; today: number; days: Record<number, number> };
    };

    expect(all.items).toHaveLength(7);
    expect(all.dayCounts.all).toBe(7);
    const buckets = Object.values(all.dayCounts.days);
    expect(buckets).toHaveLength(7);
    expect(buckets.every((count) => count === 1)).toBe(true);

    // 每个星期桶都能按 day=1..7 过滤出恰好 1 条，且与今天的相对偏移一致
    for (let weekday = 1; weekday <= 7; weekday += 1) {
      const offset = (today - weekday + 7) % 7;
      const expected = dayBatch(offset, 1, 1)[0].vod_name as string;
      const res = (await (await get(`day=${weekday}`)).json()) as { items: Array<{ title: string }> };
      expect(res.items.map((item) => item.title)).toEqual([expected]);
    }
  });

  it('前三页全落在今天时按 pg=5/8/11 跳页向过去采样', async () => {
    state.cmsPages = {
      1: dayBatch(0, 20, 100),
      2: dayBatch(0, 20, 200),
      3: dayBatch(0, 20, 300),
      5: dayBatch(3, 20, 500),
      8: dayBatch(5, 20, 800),
      11: dayBatch(20, 20, 1100),
    };

    const res = await get('day=all');
    const data = (await res.json()) as {
      items: unknown[];
      dayCounts: { days: Record<number, number> };
    };

    // 1/2/3 是密集首屏，5/8/11 是跳页采样；第 4 页被跳过
    expect(pageNumbers(state.cmsFetchUrls)).toEqual(['1', '2', '3', '5', '8', '11']);
    // 20 天前的第 11 页已经早于截止线：数据全部被 7 天窗口剔除，但跳页序列本身要跑完
    expect(state.cmsFetchUrls.every((url) => url.includes('h=168'))).toBe(true);
    // 3 天前与 5 天前的批次进入结果：至少两个不同星期桶有数据
    const bucketsWithData = Object.values(data.dayCounts.days).filter((count) => count > 0);
    expect(bucketsWithData.length).toBeGreaterThanOrEqual(2);
  });

  it('数据本就跨天时改为逐页顺序翻页（不跳页）', async () => {
    state.cmsPages = {
      1: dayBatch(0, 20, 100),
      2: dayBatch(1, 20, 200),
      3: [...dayBatch(2, 19, 300), ...dayBatch(6, 1, 339)],
      4: dayBatch(3, 20, 400),
      5: dayBatch(4, 5, 500),
    };

    const res = await get('day=all');
    const data = (await res.json()) as { items: unknown[] };

    expect(pageNumbers(state.cmsFetchUrls)).toEqual(['1', '2', '3', '4', '5']);
    expect(data.items.length).toBeGreaterThan(0);
  });

  it('本页最旧条目早于 7 天截止线时立即早停', async () => {
    state.cmsPages = {
      1: [...dayBatch(0, 19, 100), ...dayBatch(10, 1, 199)],
      2: dayBatch(0, 20, 200),
    };

    await get('day=all');

    expect(pageNumbers(state.cmsFetchUrls)).toEqual(['1']);
  });

  it('源站返回不足一页时立即早停', async () => {
    state.cmsPages = {
      1: dayBatch(0, 12, 100),
      2: dayBatch(0, 20, 200),
    };

    await get('day=all');

    expect(pageNumbers(state.cmsFetchUrls)).toEqual(['1']);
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

describe('beijingDayStart', () => {
  it('按北京时间日界线取整，并把 UTC 凌晨归到次日', () => {
    // 2026-12-10 02:00 UTC = 北京时间 10:00，日界应为北京时间 2026-12-10 00:00
    const utcMorning = Date.UTC(2026, 11, 10, 2, 0, 0);
    expect(beijingDayStart(utcMorning)).toBe(Date.UTC(2026, 11, 9, 16, 0, 0));
    // 同一时刻的星期与日界一致：北京时间周四
    expect(weekdayOf(new Date(utcMorning))).toBe(4);
    expect(parseUpdatedAt(beijingStamp(utcMorning))?.getTime()).toBe(utcMorning);
  });
});
