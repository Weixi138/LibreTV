/**
 * 动漫中心纯逻辑层：
 * - 判定某条采集站条目是否属于「动漫」（专用动漫源 / 综合源回退探测两种口径）
 * - 子分类（国漫 / 日漫 / 欧美 / 剧场版 / 连载）归类
 * - 跨源同名去重合并与排序
 * 无网络与无副作用，供 /api/anime 与单测共用。
 */

import type { AnimeItem, AnimeSort, AnimeSub, VodSourceCategory } from '@libretv/shared';
import { normalizeMediaCategory } from '@libretv/shared';
import { normalizeMediaTitle, scorePosterUrl } from '@libretv/shared/title-normalize';
import { parseUpdatedAt } from '@libretv/shared/weekly';
import { isAdultContent } from '@libretv/shared/cms-parser';
import { clearCacheByPrefix } from './fetch-utils';

/** 动漫目录缓存的 key 前缀：后台修改播放源后主动失效 */
export const ANIME_CACHE_PREFIX = 'anime:';

/** 后台修改播放源后主动失效动漫目录缓存 */
export function clearAnimeCache(): void {
  clearCacheByPrefix(ANIME_CACHE_PREFIX);
}

export const ANIME_SUBS: readonly AnimeSub[] = ['all', 'cn', 'jp', 'west', 'movie', 'ongoing'];
export const ANIME_SORTS: readonly AnimeSort[] = ['latest', 'hot'];

/** 综合源回退探测时，type_name / 备注必须命中的动漫分类关键词 */
const ANIME_TAG_RE = /动漫|动画|番剧|国漫|日漫|剧场版/;
/** 采集站成人关键词之外再补一层里番 / 成人向分类拦截 */
const EXTRA_ADULT_RE = /里番|无码|有码|成人|十八禁|18禁|H漫|触手|情色|自拍偷拍|福利片/;

const REGION_WEST_RE = /欧美|美国|美漫|英国|法国|德国|加拿大|澳大利亚|西方|西班牙|意大利/;
const REGION_JP_RE = /日漫|日本|日番|日语|日韩/;
const REGION_CN_RE = /国漫|国产|中国大陆|大陆|中国|内地|华语/;
const MOVIE_RE = /剧场版|剧场|动画电影|电影|院线/;
const ONGOING_RE = /更新至|更新到|更新中|连载|未完结|连载中/;
const FINISHED_RE = /完结|已完结|全[0-9０-９一二三四五六七八九十百]+[集话期]/;

/** 连载判定的兜底窗口：无明确「更新至」备注时，近 14 天有更新的非剧场版视为连载 */
const ONGOING_FALLBACK_DAYS = 14;
/** 热门排序的时效衰减窗口 */
const HOT_RECENCY_DAYS = 30;

export type AnimeRegion = 'cn' | 'jp' | 'west' | 'other';

type CatalogLike = {
  name?: string;
  typeName?: string;
  area?: string;
  remarks?: string;
};

/** 成人 / 里番类内容判定：采集站通用关键词 + 动漫场景补充词 */
export function isAdultAnimeEntry(item: CatalogLike): boolean {
  if (isAdultContent(item.typeName)) return true;
  return EXTRA_ADULT_RE.test(`${item.typeName ?? ''} ${item.remarks ?? ''}`);
}

/**
 * 是否为动漫目录条目。
 * - 专用动漫源（category === 'anime'）：按分类归一结果收录，源站整站偏动漫，
 *   只在明显落入短剧 / 综艺等其它类目时剔除；
 * - 综合源回退探测：必须由 type_name 明确命中动漫 / 番剧 / 剧场版关键词。
 */
export function isAnimeCatalogEntry(
  sourceCategory: VodSourceCategory | undefined,
  item: CatalogLike
): boolean {
  if (!item.name) return false;
  if (isAdultAnimeEntry(item)) return false;

  if (sourceCategory === 'anime') {
    return normalizeMediaCategory(item.typeName, item.remarks, 'anime') === 'anime';
  }

  // 部分源把分类写在备注里（type_name 缺失），type_name 优先、缺失时退回备注
  const tagText = item.typeName?.trim() || item.remarks || '';
  if (!ANIME_TAG_RE.test(tagText)) return false;
  return normalizeMediaCategory(item.typeName, item.remarks) === 'anime';
}

/** 地区归类：欧美 → 日漫 → 国漫，均不命中时归入 other（只在「全部」出现） */
export function animeRegion(item: CatalogLike): AnimeRegion {
  const text = `${item.typeName ?? ''} ${item.area ?? ''} ${item.remarks ?? ''}`;
  if (REGION_WEST_RE.test(text)) return 'west';
  if (REGION_JP_RE.test(text)) return 'jp';
  if (REGION_CN_RE.test(text)) return 'cn';
  return 'other';
}

/** 剧场版 / 动画电影 */
export function isAnimeMovie(item: CatalogLike): boolean {
  return MOVIE_RE.test(`${item.typeName ?? ''} ${item.remarks ?? ''} ${item.name ?? ''}`);
}

/** 连载中：优先看备注里的「更新至 / 连载」，其次看近期是否有更新 */
export function isOngoingAnime(item: CatalogLike & { updatedAt?: string }): boolean {
  const text = `${item.remarks ?? ''} ${item.typeName ?? ''}`;
  if (ONGOING_RE.test(text)) return true;
  if (FINISHED_RE.test(text)) return false;
  const updated = parseUpdatedAt(item.updatedAt);
  if (!updated) return false;
  const ageDays = (Date.now() - updated.getTime()) / 86_400_000;
  return ageDays >= 0 && ageDays <= ONGOING_FALLBACK_DAYS;
}

/** 子分类匹配：all 全收，movie / ongoing / 地区 三选一 */
export function matchAnimeSub(item: CatalogLike & { updatedAt?: string }, sub: AnimeSub): boolean {
  if (sub === 'all') return true;
  if (sub === 'movie') return isAnimeMovie(item);
  if (sub === 'ongoing') return !isAnimeMovie(item) && isOngoingAnime(item);
  return animeRegion(item) === sub;
}

function updatedAtMs(item: { updatedAt?: string }): number {
  return parseUpdatedAt(item.updatedAt)?.getTime() ?? -1;
}

/** 归一化到 0~1 的时效分：HOT_RECENCY_DAYS 天内线性衰减 */
function recencyScore(item: AnimeItem): number {
  const t = updatedAtMs(item);
  if (t < 0) return 0;
  const ageDays = Math.max(0, Date.now() - t) / 86_400_000;
  return Math.max(0, 1 - ageDays / HOT_RECENCY_DAYS);
}

/** 热门分：多源覆盖 60% + 更新时效 40% */
function hotScore(item: AnimeItem): number {
  return (Math.min(item.sourceCount, 5) / 5) * 0.6 + recencyScore(item) * 0.4;
}

function compareByTitle(a: AnimeItem, b: AnimeItem): number {
  return a.title.localeCompare(b.title, 'zh-Hans-CN');
}

/** 排序：热门优先多源覆盖与时效，最新纯按更新时间倒序 */
export function sortAnimeItems(items: AnimeItem[], sort: AnimeSort): AnimeItem[] {
  const out = [...items];
  if (sort === 'latest') {
    out.sort(
      (a, b) => updatedAtMs(b) - updatedAtMs(a) || b.sourceCount - a.sourceCount || compareByTitle(a, b)
    );
    return out;
  }
  out.sort(
    (a, b) => hotScore(b) - hotScore(a) || updatedAtMs(b) - updatedAtMs(a) || compareByTitle(a, b)
  );
  return out;
}

/** 更晚的更新时间（无时间信息的一方不覆盖有值的一方） */
function pickLaterUpdatedAt(a?: string, b?: string): string | undefined {
  const da = parseUpdatedAt(a);
  const db = parseUpdatedAt(b);
  if (!da) return b;
  if (!db) return a;
  return db.getTime() > da.getTime() ? b : a;
}

function isLaterThan(candidate?: string, current?: string): boolean {
  const dc = parseUpdatedAt(candidate);
  if (!dc) return false;
  const cur = parseUpdatedAt(current);
  if (!cur) return true;
  return dc.getTime() > cur.getTime();
}

/**
 * 跨源同名合并：
 * - sourceCount 累加，封面取质量更高的一方；
 * - 更新时间取更晚者，其来源信息（sourceKey / vodId）同步指向最新可播条目；
 * - 年份 / 地区 / 分类等缺失字段用另一侧补齐。
 */
export function mergeAnimeItems(items: AnimeItem[]): AnimeItem[] {
  const map = new Map<string, AnimeItem>();
  for (const item of items) {
    const existing = map.get(item.key);
    if (!existing) {
      map.set(item.key, { ...item });
      continue;
    }
    const newer = isLaterThan(item.updatedAt, existing.updatedAt);
    const merged: AnimeItem = {
      ...existing,
      cover: scorePosterUrl(item.cover) > scorePosterUrl(existing.cover) ? item.cover : existing.cover,
      sourceCount: existing.sourceCount + item.sourceCount,
      updatedAt: pickLaterUpdatedAt(existing.updatedAt, item.updatedAt),
      remarks: newer ? (item.remarks ?? existing.remarks) : (existing.remarks ?? item.remarks),
      year: existing.year || item.year,
      area: existing.area || item.area,
      typeName: existing.typeName || item.typeName,
    };
    if (newer) {
      merged.title = item.title;
      merged.sourceKey = item.sourceKey ?? existing.sourceKey;
      merged.sourceName = item.sourceName ?? existing.sourceName;
      merged.vodId = item.vodId ?? existing.vodId;
    }
    map.set(item.key, merged);
  }
  return [...map.values()];
}

/** 采集站条目 → 动漫目录条目（缺片名或 vodId 的脏数据直接丢弃） */
export function cmsItemToAnime(item: {
  name?: string;
  vodId?: string;
  pic?: string;
  typeName?: string;
  year?: string;
  area?: string;
  remarks?: string;
  updatedAt?: string;
  sourceKey?: string;
  sourceName?: string;
}): AnimeItem | undefined {
  if (!item.name || !item.vodId) return undefined;
  const norm = normalizeMediaTitle(item.name);
  return {
    key: norm.canonicalKey,
    title: norm.cleanTitle || item.name,
    cover: item.pic || '',
    remarks: item.remarks,
    year: item.year || norm.year,
    area: item.area,
    typeName: item.typeName,
    updatedAt: item.updatedAt,
    sourceCount: 1,
    sourceKey: item.sourceKey,
    sourceName: item.sourceName,
    vodId: item.vodId,
  };
}