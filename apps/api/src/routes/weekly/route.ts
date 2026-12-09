import { NextResponse } from 'next/server';
import { guardRequest } from '@/lib/api-guard';
import { cmsRequestHeaders, filterAdultResults, parseSearchList } from '@/lib/cms-parser';
import { fetchBangumiCalendar } from '@/lib/bangumi';
import { fetchHotList } from '@/lib/douban-weekly';
import { withSingleflightAndSWR, fetchUpstream } from '@/lib/fetch-utils';
import { checkUpstreamAllowed } from '@/lib/ssrf';
import { getEffectiveVodSources } from '@/lib/server-store';
import type { SearchResultItem } from '@/lib/types';
import {
  WEEKLY_CACHE_PREFIX,
  classifyWeeklyChannel,
  cmsItemToWeekly,
  countWeeklyByDay,
  filterWeeklyByDay,
  mergeWeeklyItems,
  metaItemToWeekly,
  parseUpdatedAt,
  sortWeeklyItems,
  weekdayOf,
  type WeeklyChannel,
  type WeeklyItem,
  type WeeklySort,
} from '@/lib/weekly';

export const runtime = 'nodejs';

const CACHE_TTL_MS = 5 * 60 * 1000;
/** 成功数据过期后继续兜底的时长，避免上游集体抖动时本周更新整块白屏 */
const CACHE_STALE_TTL_MS = 30 * 60 * 1000;
/** 单源近 7 天最多拉取页数：h=168 首页通常即含数十条，2 页足够覆盖长尾 */
const MAX_CMS_PAGES = 2;
/** 单源请求并发上限，避免 40+ 源同时打满连接池 */
const CMS_CONCURRENCY = 6;
/** 整体软死线：到点后先返回已拿到的源，不被单个死源拖满 16 秒 */
const CMS_SOFT_DEADLINE_MS = 5_500;
const CMS_REQUEST_TIMEOUT_MS = 5_000;

const VALID_CHANNELS = new Set<WeeklyChannel>(['all', 'tv', 'anime', 'movie', 'variety', 'short']);
const VALID_SORTS = new Set<WeeklySort>(['hot', 'latest', 'rating', 'sources']);

class EmptyWeeklyError extends Error {}

/** 聚合子任务软死线：到点先返回已就绪数据，不让单个上游拖垮整页 */
async function settleOrEmpty<T>(task: Promise<T[]>, ms: number): Promise<T[]> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      task,
      new Promise<T[]>((resolve) => {
        timer = setTimeout(() => resolve([]), ms);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/** 采集站近 7 天更新流（h=168）：过滤成人源/内容、限制并发并校验时间窗口 */
async function fetchCmsWeekly(hours: number): Promise<WeeklyItem[]> {
  const sources = getEffectiveVodSources().filter(
    (s) => s.isAdult !== true && /^https?:\/\//i.test(s.url || '')
  );
  if (sources.length === 0) return [];

  const cutoff = Date.now() - hours * 60 * 60 * 1000;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), CMS_SOFT_DEADLINE_MS);
  const results: WeeklyItem[][] = new Array(sources.length).fill([]);
  let cursor = 0;

  const worker = async () => {
    while (!controller.signal.aborted) {
      const idx = cursor++;
      if (idx >= sources.length) return;
      results[idx] = await fetchCmsSource(sources[idx], hours, cutoff, controller.signal);
    }
  };

  try {
    await Promise.all(
      Array.from({ length: Math.min(CMS_CONCURRENCY, sources.length) }, () => worker())
    );
  } finally {
    clearTimeout(timer);
  }
  return results.flat();
}

async function fetchCmsSource(
  source: ReturnType<typeof getEffectiveVodSources>[number],
  hours: number,
  cutoff: number,
  signal: AbortSignal
): Promise<WeeklyItem[]> {
  const base = source.url.replace(/\/+$/, '');
  const verdict = await checkUpstreamAllowed(base);
  if (!verdict.ok) return [];

  const out: WeeklyItem[] = [];
  for (let pg = 1; pg <= MAX_CMS_PAGES; pg++) {
    if (signal.aborted) break;
    try {
      // base 可能自带查询串（如 ?ac=detail），必须判断后再决定 ? / &
      const sep = base.includes('?') ? '&' : '?';
      const api = `${base}${sep}ac=videolist&h=${hours}&pg=${pg}`;
      const res = await fetchUpstream(api, {
        timeoutMs: CMS_REQUEST_TIMEOUT_MS,
        headers: cmsRequestHeaders(),
        signal,
      });
      if (!res.ok) break;
      const rawList: SearchResultItem[] = parseSearchList(await res.json(), source);
      if (rawList.length === 0) break;
      // 双重过滤：源标记 isAdult 的条目一律剔除，再按分类关键词过滤
      const list = filterAdultResults(rawList, true).filter((item) => item.isAdult !== true);
      for (const item of list) {
        const updated = parseUpdatedAt(item.updatedAt);
        // 部分采集站忽略 h=168 返回老片，必须在本地再校验 7 天窗口
        if (!updated || updated.getTime() < cutoff) continue;
        const weekly = cmsItemToWeekly(item);
        if (weekly) out.push(weekly);
      }
      // 源站返回不足一页说明已到末尾
      if (rawList.length < 20) break;
    } catch {
      break;
    }
  }
  return out;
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

/**
 * 豆瓣 / 百度热播周榜融合补全。
 * 热榜没有真实更新星期：weekday 留空，只在「本周全部」展示，
 * 不再全部塞进 today 污染「今天实时更新」与其他 6 天。
 */
async function fetchHotListWeekly(): Promise<WeeklyItem[]> {
  const ids = [
    'douban_tv_chinese',
    'douban_tv_global',
    'douban_movie_weekly',
    'douban_show_chinese',
    'douban_show_global',
    'baidu_teleplay',
  ] as const;
  const results = await Promise.all(
    ids.map(async (id): Promise<WeeklyItem[]> => {
      try {
        const items = await fetchHotList(id);
        return items
          .map((item) => {
            const detected = classifyWeeklyChannel(undefined, item.title);
            const channel =
              detected === 'anime'
                ? 'anime'
                : id === 'douban_movie_weekly'
                  ? 'movie'
                  : id.startsWith('douban_show')
                    ? 'variety'
                    : 'tv';
            return metaItemToWeekly({
              title: item.title,
              cover: item.cover,
              rating: item.rating,
              channel,
              origin: 'douban',
              remarks: '热榜',
            });
          })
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
 * query: day=all|today|1..7 & channel=all|tv|anime|movie|variety|short & sort=hot|latest|rating|sources & page & pageSize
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
    : 'hot';
  const page = Math.max(1, parseInt(searchParams.get('page') || '1', 10) || 1);
  const pageSize = Math.min(60, Math.max(1, parseInt(searchParams.get('pageSize') || '30', 10) || 30));

  // 北京时间星期：星期随时区漂移会直接算错「今天」
  const todayWeekday = weekdayOf(new Date());
  const cacheKey = `${WEEKLY_CACHE_PREFIX}all:${todayWeekday}`;

  let merged: WeeklyItem[];
  try {
    // 共享缓存始终保存 7 天全量：today / 1..7 由内存中的 filterWeeklyByDay 处理。
    // 空结果不写入缓存（loader 抛错），避免上游短时故障把空白锁死 5 分钟。
    merged = await withSingleflightAndSWR(
      cacheKey,
      CACHE_TTL_MS,
      async () => {
        const [cms, bangumi, hot] = await Promise.all([
          fetchCmsWeekly(168),
          settleOrEmpty(fetchBangumiWeekly(), CMS_SOFT_DEADLINE_MS),
          settleOrEmpty(fetchHotListWeekly(), CMS_SOFT_DEADLINE_MS),
        ]);
        const value = mergeWeeklyItems([...cms, ...bangumi, ...hot]);
        if (value.length === 0) throw new EmptyWeeklyError('本周更新暂无数据');
        return value;
      },
      { staleTtlMs: CACHE_STALE_TTL_MS }
    );
  } catch (err) {
    if (err instanceof EmptyWeeklyError) merged = [];
    else throw err;
  }

  // 频道过滤 → 每日计数 → 星期过滤 → 排序 → 分页
  const channelFiltered = channel === 'all' ? merged : merged.filter((item) => item.channel === channel);
  const dayCounts = countWeeklyByDay(channelFiltered, todayWeekday);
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
    dayCounts,
  });
}
