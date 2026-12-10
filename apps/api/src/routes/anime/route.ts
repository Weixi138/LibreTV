import { NextResponse } from 'next/server';
import type {
  AdminVodSource,
  AnimeItem,
  AnimeResponse,
  AnimeSort,
  AnimeSub,
  SearchResultItem,
} from '@libretv/shared';
import { guardRequest } from '@/lib/api-guard';
import {
  ANIME_CACHE_PREFIX,
  ANIME_SORTS,
  ANIME_SUBS,
  cmsItemToAnime,
  isAnimeCatalogEntry,
  matchAnimeSub,
  mergeAnimeItems,
  sortAnimeItems,
} from '@/lib/anime';
import { cmsRequestHeaders, parseSearchList } from '@/lib/cms-parser';
import { fetchUpstream, withSingleflightAndSWR } from '@/lib/fetch-utils';
import { checkUpstreamAllowed } from '@/lib/ssrf';
import { getEffectiveVodSources } from '@/lib/server-store';

export const runtime = 'nodejs';

/** 目录缓存 5 分钟：与本周更新同一节奏，避免每次进页都把几十个源打一遍 */
const CACHE_TTL_MS = 5 * 60 * 1000;
/** 过期后继续兜底的时长：上游集体抖动时不至于整页白屏 */
const CACHE_STALE_TTL_MS = 30 * 60 * 1000;
/** 单源最多拉取的列表页数（苹果 CMS 一页通常 20 条，2 页足够铺满首屏） */
const MAX_CMS_PAGES = 2;
/** 单源近一页的判定阈值：不足该条数说明已到目录末尾 */
const CMS_PAGE_FULL_THRESHOLD = 20;
/** 并发上限：40+ 源同时请求会打满连接池并拖慢 DNS */
const CMS_CONCURRENCY = 6;
/** 整体软死线：到点先返回已拿到的源，不让单个死源拖满整页 */
const CMS_SOFT_DEADLINE_MS = 5_500;
const CMS_REQUEST_TIMEOUT_MS = 5_000;
const MAX_PAGE_SIZE = 60;
const DEFAULT_PAGE_SIZE = 30;

/** 空目录不写缓存：避免上游短时故障把「暂无动漫」锁死 5 分钟 */
class EmptyAnimeError extends Error {}

interface AnimeCatalog {
  items: AnimeItem[];
  /** 实际返回过动漫条目的源数量 */
  matched: number;
}

interface AnimeSourcePick {
  /** 已启用且非成人的点播源总数 */
  configured: number;
  /** 其中分类为动漫源的专用源数量 */
  anime: number;
  /** 本次参与聚合的源 */
  sources: AdminVodSource[];
  /** dedicated=有专用动漫源；probe=回退探测综合源的动漫分类 */
  mode: 'dedicated' | 'probe';
}

/**
 * 挑选本次聚合使用的点播源：
 * 优先 category === 'anime' 的专用动漫源；没有专用源时回退到非成人的综合源，
 * 再按 type_name 的动漫分类关键词做目录级筛选。私有库（NAS / Alist）不是苹果 CMS，
 * 不参与本接口。
 */
function pickAnimeSources(): AnimeSourcePick {
  const enabled = getEffectiveVodSources().filter(
    (source) => source.isAdult !== true && /^https?:\/\//i.test(source.url || '')
  );
  const dedicated = enabled.filter((source) => source.category === 'anime');
  if (dedicated.length > 0) {
    return {
      configured: enabled.length,
      anime: dedicated.length,
      sources: dedicated,
      mode: 'dedicated',
    };
  }
  return {
    configured: enabled.length,
    anime: 0,
    sources: enabled.filter((source) => source.category !== 'private'),
    mode: 'probe',
  };
}

/** 拉取单源列表页；ac=list 是苹果 CMS 的标准列表口，个别源只认 ac=videolist */
async function requestCmsList(
  base: string,
  source: AdminVodSource,
  ac: 'list' | 'videolist',
  page: number,
  signal: AbortSignal
): Promise<SearchResultItem[]> {
  const sep = base.includes('?') ? '&' : '?';
  const api = `${base}${sep}ac=${ac}&pg=${page}`;
  try {
    const res = await fetchUpstream(api, {
      timeoutMs: CMS_REQUEST_TIMEOUT_MS,
      headers: cmsRequestHeaders(),
      signal,
    });
    if (!res.ok) return [];
    return parseSearchList(await res.json(), source);
  } catch {
    // 单个源解析失败 / 超时 / 断流都只影响自己，聚合继续
    return [];
  }
}

/** 拉取单源动漫目录：翻页 + 动漫分类过滤 + 成人内容双重剔除 */
async function fetchAnimeSource(
  source: AdminVodSource,
  mode: AnimeSourcePick['mode'],
  signal: AbortSignal
): Promise<AnimeItem[]> {
  const base = source.url.replace(/\/+$/, '');
  const verdict = await checkUpstreamAllowed(base);
  if (!verdict.ok) return [];

  const out: AnimeItem[] = [];
  let ac: 'list' | 'videolist' = 'list';
  for (let page = 1; page <= MAX_CMS_PAGES; page++) {
    if (signal.aborted) break;
    let raw = await requestCmsList(base, source, ac, page, signal);
    // 部分源不实现 ac=list，首屏为空时换 ac=videolist 再试一次
    if (raw.length === 0 && page === 1 && ac === 'list') {
      ac = 'videolist';
      raw = await requestCmsList(base, source, ac, page, signal);
    }
    if (raw.length === 0) break;

    for (const item of raw) {
      if (item.isAdult === true) continue;
      const category = mode === 'dedicated' ? 'anime' : source.category;
      if (!isAnimeCatalogEntry(category, item)) continue;
      const anime = cmsItemToAnime(item);
      if (anime) out.push(anime);
    }

    // 不足一页说明已到目录末尾
    if (raw.length < CMS_PAGE_FULL_THRESHOLD) break;
  }
  return out;
}

/** 并发限流 + 软死线：先到的源先入结果，慢源不阻塞整页 */
async function fetchAnimeCatalog(
  sources: AdminVodSource[],
  mode: AnimeSourcePick['mode']
): Promise<{ items: AnimeItem[]; matched: number }> {
  if (sources.length === 0) return { items: [], matched: 0 };

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), CMS_SOFT_DEADLINE_MS);
  const results: AnimeItem[][] = sources.map(() => []);
  let cursor = 0;

  const worker = async () => {
    while (!controller.signal.aborted) {
      const index = cursor++;
      if (index >= sources.length) return;
      results[index] = await fetchAnimeSource(sources[index], mode, controller.signal);
    }
  };

  try {
    await Promise.all(
      Array.from({ length: Math.min(CMS_CONCURRENCY, sources.length) }, () => worker())
    );
  } finally {
    clearTimeout(timer);
  }

  const matched = results.filter((list) => list.length > 0).length;
  return { items: results.flat(), matched };
}

function parseSub(value: string | null): AnimeSub {
  return ANIME_SUBS.includes(value as AnimeSub) ? (value as AnimeSub) : 'all';
}

function parseSort(value: string | null): AnimeSort {
  return ANIME_SORTS.includes(value as AnimeSort) ? (value as AnimeSort) : 'latest';
}

function parsePositiveInt(value: string | null, fallback: number, max?: number): number {
  const parsed = Number.parseInt(value || '', 10);
  if (!Number.isFinite(parsed) || parsed < 1) return fallback;
  return max ? Math.min(max, parsed) : parsed;
}

/**
 * GET /api/anime
 * 后端直连动漫目录：已启用非成人点播源（优先专用动漫源，缺省时回退探测综合源的
 * 动漫分类）→ 跨源同名去重聚合并分页。
 * query: sub=all|cn|jp|west|movie|ongoing & sort=latest|hot & page & pageSize
 */
export async function GET(req: Request) {
  const guarded = guardRequest(req);
  if (guarded) return guarded;

  const { searchParams } = new URL(req.url);
  const sub = parseSub(searchParams.get('sub'));
  const sort = parseSort(searchParams.get('sort'));
  const page = parsePositiveInt(searchParams.get('page'), 1);
  const pageSize = parsePositiveInt(searchParams.get('pageSize'), DEFAULT_PAGE_SIZE, MAX_PAGE_SIZE);

  const picked = pickAnimeSources();
  // 缓存键带上参与聚合的源集合：后台增删源后自然失效，不依赖额外的清缓存调用
  const signature = picked.sources.map((source) => source.key).sort().join(',') || 'none';
  const cacheKey = `${ANIME_CACHE_PREFIX}${picked.mode}:${signature}`;

  let catalog: AnimeCatalog;
  try {
    catalog = await withSingleflightAndSWR(
      cacheKey,
      CACHE_TTL_MS,
      async () => {
        const fetched = await fetchAnimeCatalog(picked.sources, picked.mode);
        const items = mergeAnimeItems(fetched.items);
        if (items.length === 0) throw new EmptyAnimeError('动漫目录暂无数据');
        return { items, matched: fetched.matched } satisfies AnimeCatalog;
      },
      { staleTtlMs: CACHE_STALE_TTL_MS }
    );
  } catch (err) {
    if (err instanceof EmptyAnimeError) catalog = { items: [], matched: 0 };
    else throw err;
  }

  const filtered = sub === 'all' ? catalog.items : catalog.items.filter((item) => matchAnimeSub(item, sub));
  const sorted = sortAnimeItems(filtered, sort);
  const start = (page - 1) * pageSize;
  const items = sorted.slice(start, start + pageSize);

  const body: AnimeResponse = {
    items,
    total: sorted.length,
    page,
    pageSize,
    hasMore: start + pageSize < sorted.length,
    sub,
    sort,
    sourceStats: {
      configured: picked.configured,
      anime: picked.anime,
      matched: catalog.matched,
    },
  };
  return NextResponse.json(body);
}