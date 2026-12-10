import { NextResponse } from 'next/server';
import type {
  AdminVodSource,
  AnimeItem,
  AnimeResponse,
  AnimeSort,
  AnimeSub,
  SearchResultItem,
  VodSourceCategory,
} from '@libretv/shared';
import { guardRequest } from '@/lib/api-guard';
import {
  ANIME_CACHE_PREFIX,
  ANIME_SORTS,
  ANIME_SUBS,
  cmsItemToAnime,
  isAdultAnimeEntry,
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
/** 综合源回退探测：一次最多抽样几个动漫子类目（再多也只是重复打同一批首屏） */
const MAX_PROBE_CLASSES = 3;
/** 单源近一页的判定阈值：不足该条数说明已到目录末尾 */
const CMS_PAGE_FULL_THRESHOLD = 20;
/** 并发上限：40+ 源同时请求会打满连接池并拖慢 DNS */
const CMS_CONCURRENCY = 6;
/** 整体软死线：到点先返回已拿到的源，不让单个死源拖满整页 */
const CMS_SOFT_DEADLINE_MS = 5_500;
const CMS_REQUEST_TIMEOUT_MS = 5_000;
const MAX_PAGE_SIZE = 60;
const DEFAULT_PAGE_SIZE = 30;

/**
 * 综合源回退探测时，class[].type_name 必须命中的动漫分类关键词。
 * 与 isAnimeCatalogEntry 的口径保持一致，避免分类目录与条目过滤两套标准。
 */
const ANIME_CLASS_RE = /动漫|动画|番剧|国漫|日漫|剧场版/;
/** 分类名里的成人 / 里番 / 擦边关键词：命中即整类跳过，绝不进动漫目录 */
const ADULT_CLASS_RE = /里番|无码|有码|成人|十八禁|18禁|H漫|触手|情色|伦理|福利|擦边|自拍/;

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

/** 苹果 CMS 分类目录条目（只有 ?ac=list 会返回 class 数组） */
interface CmsClassEntry {
  type_id: string | number;
  type_name?: string;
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

/** 解析 ?ac=list 的分类目录；返回非数组时视为该源不提供目录 */
function parseCmsClasses(data: unknown): CmsClassEntry[] {
  if (!data || typeof data !== 'object') return [];
  const raw = (data as { class?: unknown }).class;
  if (!Array.isArray(raw)) return [];
  const out: CmsClassEntry[] = [];
  for (const entry of raw) {
    if (!entry || typeof entry !== 'object') continue;
    const id = (entry as { type_id?: unknown }).type_id;
    if (typeof id !== 'string' && typeof id !== 'number') continue;
    const name = (entry as { type_name?: unknown }).type_name;
    out.push({ type_id: id, type_name: typeof name === 'string' ? name : undefined });
  }
  return out;
}

/**
 * 从分类目录里挑出动漫子类目：
 * 命中 /动漫|动画|番剧|国漫|日漫|剧场版/ 且不含成人 / 里番 / 擦边关键词，
 * 按 type_id 去重后最多取前 MAX_PROBE_CLASSES 个。
 */
export function pickAnimeClasses(classes: CmsClassEntry[]): CmsClassEntry[] {
  const seen = new Set<string>();
  const out: CmsClassEntry[] = [];
  for (const entry of classes) {
    const name = entry.type_name?.trim() ?? '';
    if (!name || !ANIME_CLASS_RE.test(name) || ADULT_CLASS_RE.test(name)) continue;
    const key = String(entry.type_id);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(entry);
    if (out.length >= MAX_PROBE_CLASSES) break;
  }
  return out;
}

/**
 * 拉取单源列表页。
 *
 * 苹果 CMS 的 ?ac=list 多数源站只返回「基础列表」，缺 vod_pic（封面）与 vod_area（地区），
 * 而 ?ac=videolist 才是完整字段口——所以默认走 videolist，只有少数只实现 ac=list 的源
 * 才需要在首屏为空时兜底。t 为分类目录里的 type_id，用于按动漫子类目直取。
 */
async function requestCmsList(
  base: string,
  source: AdminVodSource,
  ac: 'list' | 'videolist',
  page: number,
  signal: AbortSignal,
  typeId?: string | number
): Promise<SearchResultItem[]> {
  const sep = base.includes('?') ? '&' : '?';
  const typeQuery = typeId === undefined ? '' : `&t=${encodeURIComponent(String(typeId))}`;
  const api = `${base}${sep}ac=${ac}${typeQuery}&pg=${page}`;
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

/** 拉取单源的分类目录（?ac=list）；失败或源站不提供时返回空数组 */
async function requestCmsClasses(
  base: string,
  source: AdminVodSource,
  signal: AbortSignal
): Promise<CmsClassEntry[]> {
  const sep = base.includes('?') ? '&' : '?';
  try {
    const res = await fetchUpstream(`${base}${sep}ac=list`, {
      timeoutMs: CMS_REQUEST_TIMEOUT_MS,
      headers: cmsRequestHeaders(),
      signal,
    });
    if (!res.ok) return [];
    return parseCmsClasses(await res.json());
  } catch {
    return [];
  }
}

/** 按 sourceKey + vodId 去重：同一源不同子类目里常出现同一条目 */
function dedupeByVodId(raw: SearchResultItem[]): SearchResultItem[] {
  const seen = new Set<string>();
  const out: SearchResultItem[] = [];
  for (const item of raw) {
    const id = item.vodId || `${item.name ?? ''}`;
    if (!id || seen.has(id)) continue;
    seen.add(id);
    out.push(item);
  }
  return out;
}

/**
 * 条目入库：
 * - catalog 口径（专用源分页 / 综合源回退分页）按 isAnimeCatalogEntry 过滤分类；
 * - class 口径（综合源已按动漫子类目直取）只做成人二次剔除，不再要求 type_name 命中关键词
 *   （部分源在子类目下返回的 type_name 与分类目录名并不完全一致）。
 */
function collectAnimeItems(
  out: AnimeItem[],
  raw: SearchResultItem[],
  sourceCategory: VodSourceCategory | undefined,
  mode: 'class' | 'catalog'
): void {
  for (const item of raw) {
    if (item.isAdult === true) continue;
    if (mode === 'class') {
      if (isAdultAnimeEntry(item)) continue;
    } else if (!isAnimeCatalogEntry(sourceCategory, item)) {
      continue;
    }
    const anime = cmsItemToAnime(item);
    if (anime) out.push(anime);
  }
}

/** 专用动漫源：默认 ?ac=videolist 翻页（带封面与地区），首屏为空时兜底试一次 ac=list */
async function fetchAnimeByVideolist(
  base: string,
  source: AdminVodSource,
  signal: AbortSignal,
  sourceCategory: VodSourceCategory | undefined
): Promise<AnimeItem[]> {
  const out: AnimeItem[] = [];
  for (let page = 1; page <= MAX_CMS_PAGES; page++) {
    if (signal.aborted) break;
    let raw = await requestCmsList(base, source, 'videolist', page, signal);
    // 少数源不实现 ac=videolist，首屏为空时换 ac=list 再试一次
    if (raw.length === 0 && page === 1) {
      raw = await requestCmsList(base, source, 'list', page, signal);
    }
    if (raw.length === 0) break;

    collectAnimeItems(out, raw, sourceCategory, 'catalog');

    // 不足一页说明已到目录末尾
    if (raw.length < CMS_PAGE_FULL_THRESHOLD) break;
  }
  return out;
}

/**
 * 综合源回退探测：
 * 1. 先请求一次 ?ac=list 读 class 分类目录，挑出动漫子类目；
 * 2. 命中时逐个请求 ?ac=videolist&t=type_id&pg=1，合并去重（封面与地区才齐全）；
 * 3. 目录缺失 / 未命中动漫分类 / 分类页仍为空时，回退 ?ac=videolist&pg=1..2 本地按分类过滤。
 */
async function fetchAnimeByProbe(
  base: string,
  source: AdminVodSource,
  signal: AbortSignal
): Promise<AnimeItem[]> {
  const classes = await requestCmsClasses(base, source, signal);
  const targets = pickAnimeClasses(classes);
  if (targets.length > 0) {
    const pages = await Promise.all(
      targets.map((entry) =>
        requestCmsList(base, source, 'videolist', 1, signal, entry.type_id)
      )
    );
    // 同一部番常同时挂在「日本动漫 / 番剧 / 剧场版」等多个子类目下：跨子类目统一去重
    const out: AnimeItem[] = [];
    collectAnimeItems(out, dedupeByVodId(pages.flat()), source.category, 'class');
    if (out.length > 0) return out;
  }

  return fetchAnimeByVideolist(base, source, signal, source.category);
}

/** 拉取单源动漫目录：SSRF 校验 → 按模式分发（专用源 videolist / 综合源分类探测） */
async function fetchAnimeSource(
  source: AdminVodSource,
  mode: AnimeSourcePick['mode'],
  signal: AbortSignal
): Promise<AnimeItem[]> {
  const base = source.url.replace(/\/+$/, '');
  const verdict = await checkUpstreamAllowed(base);
  if (!verdict.ok) return [];

  if (mode === 'dedicated') {
    return fetchAnimeByVideolist(base, source, signal, 'anime');
  }
  return fetchAnimeByProbe(base, source, signal);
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
