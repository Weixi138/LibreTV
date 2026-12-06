import { NextResponse } from 'next/server';
import { guardRequest } from '@/lib/api-guard';
import { cmsRequestHeaders, parseSearchList } from '@/lib/cms-parser';
import { fetchBangumiCalendar } from '@/lib/bangumi';
import { fetchHotList } from '@/lib/douban-weekly';
import { fetchUpstream, getCache, setCache } from '@/lib/fetch-utils';
import { checkUpstreamAllowed } from '@/lib/ssrf';
import { getEffectiveVodSources } from '@/lib/server-store';
import type { SearchResultItem } from '@/lib/types';
import {
  cmsItemToWeekly,
  filterWeeklyByDay,
  mergeWeeklyItems,
  metaItemToWeekly,
  sortWeeklyItems,
  weekdayOf,
  type WeeklyChannel,
  type WeeklyItem,
  type WeeklySort,
} from '@/lib/weekly';

export const runtime = 'nodejs';

const CACHE_TTL_MS = 5 * 60 * 1000;
/** 单源近 7 天最多拉取页数：h=168 首页通常即含数十条，2 页足够覆盖长尾 */
const MAX_CMS_PAGES = 2;

const VALID_CHANNELS = new Set<WeeklyChannel>(['all', 'tv', 'anime', 'movie', 'variety', 'short']);
const VALID_SORTS = new Set<WeeklySort>(['latest', 'rating', 'sources']);

/** 采集站近 7 天更新流（h=168） */
async function fetchCmsWeekly(hours: number): Promise<WeeklyItem[]> {
  const sources = getEffectiveVodSources().filter((s) => /^https?:\/\//i.test(s.url || ''));
  if (sources.length === 0) return [];

  const perSource = await Promise.all(
    sources.map(async (source): Promise<WeeklyItem[]> => {
      const base = source.url.replace(/\/+$/, '');
      const verdict = await checkUpstreamAllowed(base);
      if (!verdict.ok) return [];
      const out: WeeklyItem[] = [];
      for (let pg = 1; pg <= MAX_CMS_PAGES; pg++) {
        try {
          const api = `${base}?ac=videolist&h=${hours}&pg=${pg}`;
          const res = await fetchUpstream(api, { timeoutMs: 8000, headers: cmsRequestHeaders() });
          if (!res.ok) break;
          const list: SearchResultItem[] = parseSearchList(await res.json(), source);
          if (list.length === 0) break;
          for (const item of list) {
            const weekly = cmsItemToWeekly(item);
            if (weekly) out.push(weekly);
          }
          // 源站返回不足一页说明已到末尾
          if (list.length < 20) break;
        } catch {
          break;
        }
      }
      return out;
    })
  );
  return perSource.flat();
}

/** Bangumi 全量每日放送（不截断），按放送日归桶 */
async function fetchBangumiWeekly(): Promise<WeeklyItem[]> {
  try {
    const days = await fetchBangumiCalendar();
    const out: WeeklyItem[] = [];
    for (const [weekday, items] of Object.entries(days)) {
      for (const item of items) {
        const weekly = metaItemToWeekly({
          title: item.title,
          cover: item.cover,
          rating: item.rating,
          channel: 'anime',
          origin: 'bangumi',
          weekday: Number(weekday),
          remarks: '每日放送',
        });
        if (weekly) out.push(weekly);
      }
    }
    return out;
  } catch {
    return [];
  }
}

/** 豆瓣 / 百度热播周榜融合补全 */
async function fetchHotListWeekly(): Promise<WeeklyItem[]> {
  const ids = ['douban_tv_chinese', 'douban_tv_global', 'douban_movie_weekly', 'douban_show_chinese', 'baidu_teleplay'] as const;
  const results = await Promise.all(
    ids.map(async (id): Promise<WeeklyItem[]> => {
      try {
        const items = await fetchHotList(id);
        return items
          .map((item) =>
            metaItemToWeekly({
              title: item.title,
              cover: item.cover,
              rating: item.rating,
              channel: id === 'douban_movie_weekly' ? 'movie' : id === 'douban_show_chinese' ? 'variety' : 'tv',
              origin: 'douban',
              weekday: weekdayOf(new Date()),
            })
          )
          .filter((item): item is WeeklyItem => Boolean(item));
      } catch {
        return [];
      }
    })
  );
  return results.flat();
}

/**
 * GET /api/weekly
 * 三路真实数据源融合：采集站近 7 天实时更新 + Bangumi 全量放送 + 豆瓣/百度热榜，
 * 跨源同名去重合并后按星期 / 频道 / 排序筛选并分页。
 * query: day=all|today|1..7 & channel=all|tv|anime|movie|variety|short & sort=latest|rating|sources & page & pageSize
 */
export async function GET(req: Request) {
  const guarded = guardRequest(req);
  if (guarded) return guarded;

  const { searchParams } = new URL(req.url);
  const dayParam = searchParams.get('day') || 'all';
  const day: 'all' | 'today' | number =
    dayParam === 'all' || dayParam === 'today'
      ? dayParam
      : Number.isInteger(Number(dayParam)) && Number(dayParam) >= 1 && Number(dayParam) <= 7
        ? Number(dayParam)
        : 'all';
  const channel = VALID_CHANNELS.has(searchParams.get('channel') as WeeklyChannel)
    ? (searchParams.get('channel') as WeeklyChannel)
    : 'all';
  const sort = VALID_SORTS.has(searchParams.get('sort') as WeeklySort)
    ? (searchParams.get('sort') as WeeklySort)
    : 'latest';
  const page = Math.max(1, parseInt(searchParams.get('page') || '1', 10) || 1);
  const pageSize = Math.min(60, Math.max(1, parseInt(searchParams.get('pageSize') || '30', 10) || 30));

  const todayWeekday = weekdayOf(new Date());

  // 全量聚合结果短缓存：不同筛选参数复用同一次上游拉取
  const cacheKey = `weekly:all:${todayWeekday}`;
  let merged = getCache<WeeklyItem[]>(cacheKey);
  if (!merged) {
    // 共享缓存始终保存 7 天全量：today / 1..7 由内存中的 filterWeeklyByDay 处理。
    // 若按 day=today 拉 24 小时写入该缓存，后续 day=3 等请求会命中这份 24 小时数据，
    // 导致当天之外的结果全部丢失（缓存污染）。
    const [cms, bangumi, hot] = await Promise.all([
      fetchCmsWeekly(168),
      fetchBangumiWeekly(),
      fetchHotListWeekly(),
    ]);
    merged = mergeWeeklyItems([...cms, ...bangumi, ...hot]);
    setCache(cacheKey, merged, CACHE_TTL_MS);
  }

  // 频道过滤 → 星期过滤 → 排序 → 分页
  const channelFiltered = channel === 'all' ? merged : merged.filter((item) => item.channel === channel);
  const dayFiltered = filterWeeklyByDay(channelFiltered, day, todayWeekday);
  const sorted = sortWeeklyItems(dayFiltered, sort);

  const start = (page - 1) * pageSize;
  const items = sorted.slice(start, start + pageSize);

  return NextResponse.json({
    items,
    total: sorted.length,
    page,
    pageSize,
    hasMore: start + pageSize < sorted.length,
  });
}