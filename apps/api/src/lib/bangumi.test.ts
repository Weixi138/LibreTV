import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({
  fetchUpstream: vi.fn(),
}));

vi.mock('./fetch-utils', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./fetch-utils')>();
  return { ...actual, fetchUpstream: state.fetchUpstream };
});

import { fetchBangumiCalendar, groupCalendarByWeekday, normalizeWeekday, subjectToItem } from './bangumi';
import { clearFetchCache } from './fetch-utils';

const CALENDAR_PAYLOAD = [
  {
    weekday: { id: 1, cn: '星期一' },
    items: [
      {
        id: 10,
        name: 'Original',
        name_cn: '中文名',
        air_date: '2026-12-01',
        air_weekday: 1,
        summary: '简介',
        images: { large: 'https://lain.bgm.tv/pic/cover/l/1.jpg' },
        rating: { score: 8.76 },
      },
    ],
  },
];

function okResponse(payload: unknown = CALENDAR_PAYLOAD): Response {
  return new Response(JSON.stringify(payload), { status: 200 });
}

beforeEach(() => {
  clearFetchCache();
  state.fetchUpstream.mockReset();
  delete process.env.BANGUMI_API_BASE;
  delete process.env.FALLBACK_CORS_PROXY;
});

afterEach(() => {
  vi.useRealTimers();
  delete process.env.BANGUMI_API_BASE;
  delete process.env.FALLBACK_CORS_PROXY;
});

describe('normalizeWeekday', () => {
  it('1-7 原样保留，非法值丢弃', () => {
    expect(normalizeWeekday(1)).toBe(1);
    expect(normalizeWeekday(7)).toBe(7);
    expect(normalizeWeekday(0)).toBeUndefined();
    expect(normalizeWeekday(8)).toBeUndefined();
  });
});

describe('subjectToItem', () => {
  it('优先中文名、评分保留一位小数，并保留 Bangumi 扩展字段', () => {
    const item = subjectToItem({
      id: 123,
      name: 'Original Name',
      name_cn: '中文名',
      air_date: '2026-12-01',
      air_weekday: 2,
      summary: '简介',
      images: { large: 'https://lain.bgm.tv/pic/cover/l/1.jpg', common: 'https://lain.bgm.tv/pic/cover/c/1.jpg' },
      rating: { score: 8.76 },
    });
    expect(item).toEqual({
      id: '123',
      title: '中文名',
      cover: 'https://lain.bgm.tv/pic/cover/l/1.jpg',
      rating: '8.8',
      isTv: true,
      air_date: '2026-12-01',
      air_weekday: 2,
      weekday: 2,
      summary: '简介',
      name: 'Original Name',
      name_cn: '中文名',
    });
  });

  it('无中文名时回退原名，0 分不输出 rating', () => {
    const item = subjectToItem({
      id: 456,
      name: 'Fallback',
      images: { medium: 'https://lain.bgm.tv/pic/cover/m/2.jpg' },
      rating: { score: 0 },
    });
    expect(item).toMatchObject({ title: 'Fallback', cover: 'https://lain.bgm.tv/pic/cover/m/2.jpg' });
    expect(item?.rating).toBeUndefined();
  });

  it('缺 id、标题或封面的脏数据返回 undefined', () => {
    expect(subjectToItem({ id: 1, name: 'x', images: {} })).toBeUndefined();
    expect(subjectToItem({ name: 'x', images: { large: 'c' } })).toBeUndefined();
    expect(subjectToItem({ id: 1, images: { large: 'c' } })).toBeUndefined();
  });
});

describe('groupCalendarByWeekday', () => {
  it('按星期分组，跳过非法星期与脏条目，并按日历归桶覆盖 weekday', () => {
    const days = groupCalendarByWeekday([
      {
        weekday: { id: 1, cn: '星期一' },
        items: [
          { id: 10, name: 'a', name_cn: '甲', images: { large: 'c1' }, rating: { score: 7 } },
          { name: 'dirty', images: { large: 'c2' } },
        ],
      },
      { weekday: { id: 9 }, items: [{ id: 99, name: 'x', images: { large: 'c3' } }] },
      { weekday: { id: 7 }, items: [] },
    ]);
    expect(Object.keys(days).sort()).toEqual(['1', '7']);
    expect(days[1]).toEqual([{
      id: '10',
      title: '甲',
      cover: 'c1',
      rating: '7.0',
      isTv: true,
      weekday: 1,
      name: 'a',
      name_cn: '甲',
    }]);
    expect(days[7]).toEqual([]);
  });
});

describe('fetchBangumiCalendar', () => {
  it('并发请求由 singleflight 合并为一次上游调用', async () => {
    state.fetchUpstream.mockResolvedValue(okResponse());

    const [first, second] = await Promise.all([fetchBangumiCalendar(), fetchBangumiCalendar()]);
    expect(first[1]?.[0]?.title).toBe('中文名');
    expect(second[1]?.[0]?.title).toBe('中文名');
    expect(state.fetchUpstream).toHaveBeenCalledTimes(1);
  });

  it('上游偶发失败自动重试 1 次', async () => {
    state.fetchUpstream
      .mockRejectedValueOnce(new Error('timeout'))
      .mockResolvedValueOnce(okResponse());

    const days = await fetchBangumiCalendar();
    expect(state.fetchUpstream).toHaveBeenCalledTimes(2);
    expect(days[1]?.[0]?.title).toBe('中文名');
  });

  it('直连失败后按 FALLBACK_CORS_PROXY 走代理兜底', async () => {
    process.env.FALLBACK_CORS_PROXY = 'https://proxy.example/?url=';
    state.fetchUpstream
      .mockRejectedValueOnce(new Error('timeout'))
      .mockRejectedValueOnce(new Error('timeout'))
      .mockResolvedValueOnce(okResponse());

    const days = await fetchBangumiCalendar();
    expect(state.fetchUpstream).toHaveBeenCalledTimes(3);
    const lastUrl = state.fetchUpstream.mock.calls[2][0] as string;
    expect(lastUrl).toBe(
      'https://proxy.example/?url=' + encodeURIComponent('https://api.bgm.tv/calendar')
    );
    expect(days[1]).toHaveLength(1);
  });

  it('成功缓存 6 小时后、72 小时内返回陈旧缓存并由后台单飞刷新', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-09T00:00:00Z'));
    state.fetchUpstream.mockResolvedValue(okResponse());

    const fresh = await fetchBangumiCalendar();
    expect(fresh[1]?.[0]?.title).toBe('中文名');

    vi.setSystemTime(new Date('2026-12-09T07:00:00Z'));
    state.fetchUpstream.mockRejectedValue(new Error('refresh failed'));
    const stale = await fetchBangumiCalendar();
    expect(stale[1]?.[0]?.title).toBe('中文名');

    await Promise.resolve();
    expect(state.fetchUpstream.mock.calls.length).toBeGreaterThanOrEqual(2);
  });
});
