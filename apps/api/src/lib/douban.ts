import type { DoubanItem } from './types';
import { fetchUpstream, withSingleflightAndSWR } from './fetch-utils';
import { fetchHotList, type HotListId } from './douban-weekly';

/**
 * 豆瓣推荐数据获取（服务端直连，带内存缓存与多级降级链）：
 * 1. 主路线：豆瓣移动端 Rexxar 推荐接口（m.douban.com/rexxar/api/v2/{movie|tv}/recommend），
 *    免登录、支持多维标签组合（地区/题材/形式）与排序（T 综合 / U 近期热度 / R 最新 / S 高分）；
 * 2. 降级 1：旧版 PC 接口 movie.douban.com/j/search_subjects（直连 / FALLBACK_CORS_PROXY）；
 * 3. 降级 2：60s 豆瓣周榜兜底（仅首页首屏兜底，确保推荐区不出现整块 502 白屏）。
 */

const REXXAR_BASE = 'https://m.douban.com/rexxar/api/v2';
const DOUBAN_LEGACY_API = 'https://movie.douban.com/j/search_subjects';
const CACHE_TTL = 10 * 60 * 1000;

const MOBILE_UA =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1';
const DESKTOP_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';

export type DoubanSortCode = 'T' | 'U' | 'R' | 'S';

interface RexxarRecommendItem {
  id?: string | number;
  type?: string;
  title?: string;
  rating?: { value?: number };
  pic?: { large?: string; normal?: string };
}

interface RexxarRecommendResponse {
  items?: RexxarRecommendItem[];
}

interface DoubanRawSubject {
  id: string;
  title: string;
  cover: string;
  rate: string;
  url?: string;
}

const REGION_TAGS = new Set(['华语', '欧美', '韩国', '日本', '中国大陆', '中国香港', '中国台湾', '美国', '英国', '法国', '德国', '泰国', '印度']);
const GENRE_TAGS = new Set([
  '喜剧', '爱情', '动作', '科幻', '动画', '悬疑', '犯罪', '惊悚', '冒险', '音乐', '历史', '奇幻', '恐怖', '战争',
  '传记', '歌舞', '武侠', '情色', '灾难', '西部', '剧情', '家庭', '古装', '治愈', '青春', '文艺', '励志', '黑色幽默',
]);

/**
 * 将标签串与排序要求映射为 Rexxar 推荐接口参数。
 * - 支持首页单标签（热门 / 最新 / 经典 / 豆瓣高分 / 冷门佳片 / 日本动画 / 美剧 / 国产剧 …）
 * - 也支持分类页多维组合标签（如「华语,科幻」「日本,动画」「欧美,悬疑」）
 */
export function buildRexxarRecommendParams(
  type: 'movie' | 'tv',
  rawTag: string,
  explicitSort?: DoubanSortCode
): { tags: string; sort: DoubanSortCode; selectedCategories: Record<string, string> } {
  const parts = rawTag
    .split(/[,，]/)
    .map((s) => s.trim())
    .filter(Boolean);

  let sort: DoubanSortCode = explicitSort ?? 'U';
  const tags: string[] = [];
  const selectedCategories: Record<string, string> = {};

  for (const part of parts) {
    if (part === '热门' || part === '全部') {
      if (!explicitSort) sort = 'U';
      continue;
    }
    if (part === '最新') {
      if (!explicitSort) sort = 'R';
      continue;
    }
    if (part === '豆瓣高分') {
      if (!explicitSort) sort = 'S';
      continue;
    }
    if (part === '经典' || part === '冷门佳片') {
      tags.push(part);
      if (!explicitSort) sort = 'S';
      continue;
    }
    if (part === '日本动画') {
      tags.push('动画', '日本');
      selectedCategories['类型'] = '动画';
      selectedCategories['地区'] = '日本';
      continue;
    }
    if (part === '综艺' || part === '纪录片') {
      tags.push(part);
      selectedCategories['形式'] = part;
      continue;
    }
    if (REGION_TAGS.has(part)) {
      tags.push(part);
      selectedCategories['地区'] = part;
      continue;
    }
    if (GENRE_TAGS.has(part)) {
      tags.push(part);
      selectedCategories['类型'] = part;
      continue;
    }
    tags.push(part);
  }

  const dedupedTags = [...new Set(tags)];
  return {
    tags: dedupedTags.join(','),
    sort,
    selectedCategories,
  };
}

function fallbackProxies(): string[] {
  const proxies: string[] = [];
  if (process.env.FALLBACK_CORS_PROXY) proxies.push(process.env.FALLBACK_CORS_PROXY);
  return proxies;
}

async function fetchViaRexxar(
  type: 'movie' | 'tv',
  tag: string,
  pageStart: number,
  pageSize: number,
  explicitSort?: DoubanSortCode
): Promise<DoubanItem[] | undefined> {
  const { tags, sort, selectedCategories } = buildRexxarRecommendParams(type, tag, explicitSort);
  // Rexxar 首屏常夹带 1~2 条 type="chart" 榜单卡片，略多拉几条以免裁剪后少于 pageSize
  const requestCount = Math.min(50, pageSize + (pageStart === 0 ? 4 : 0));
  const sp = new URLSearchParams({
    refresh: '0',
    start: String(pageStart),
    count: String(requestCount),
    selected_categories: JSON.stringify(selectedCategories),
    uncollect: 'false',
    tags,
    sort,
  });

  const target = `${REXXAR_BASE}/${type}/recommend?${sp.toString()}`;
  const res = await fetchUpstream(target, {
    timeoutMs: 8000,
    headers: {
      'User-Agent': MOBILE_UA,
      Referer: `https://m.douban.com/${type}/`,
      Accept: 'application/json',
    },
  });
  if (!res.ok) return undefined;

  const data = (await res.json()) as RexxarRecommendResponse;
  if (!Array.isArray(data.items)) return undefined;

  const items: DoubanItem[] = [];
  const seen = new Set<string>();
  for (const raw of data.items) {
    if (raw.type !== 'movie' && raw.type !== 'tv') continue;
    const id = raw.id != null ? String(raw.id) : '';
    const title = raw.title?.trim() || '';
    const cover = raw.pic?.large || raw.pic?.normal || '';
    if (!id || !title || !cover || seen.has(id)) continue;
    seen.add(id);
    const val = raw.rating?.value;
    items.push({
      id,
      title,
      cover,
      rating: typeof val === 'number' && val > 0 ? val.toFixed(1) : undefined,
      isTv: raw.type === 'tv',
    });
    if (items.length >= pageSize) break;
  }

  return items;
}

async function fetchViaLegacy(
  type: 'movie' | 'tv',
  tag: string,
  pageStart: number,
  pageSize: number
): Promise<DoubanItem[] | undefined> {
  const primaryTag = tag.split(/[,，]/)[0]?.trim() || '热门';
  const target = `${DOUBAN_LEGACY_API}?type=${type}&tag=${encodeURIComponent(primaryTag)}&sort=recommend&page_limit=${pageSize}&page_start=${pageStart}`;

  let raw: DoubanRawSubject[] | undefined;

  try {
    const res = await fetchUpstream(target, {
      timeoutMs: 8000,
      headers: { 'User-Agent': DESKTOP_UA, Referer: 'https://movie.douban.com/', Accept: 'application/json' },
    });
    if (res.ok) {
      const data = (await res.json()) as { subjects?: DoubanRawSubject[] };
      raw = data.subjects;
    }
  } catch {
    // 忽略，走降级
  }

  if (!raw) {
    for (const proxy of fallbackProxies()) {
      try {
        const res = await fetchUpstream(proxy + encodeURIComponent(target), {
          timeoutMs: 8000,
          headers: { Accept: 'application/json' },
        });
        if (res.ok) {
          const data = (await res.json()) as { subjects?: DoubanRawSubject[] };
          raw = data.subjects;
          if (raw) break;
        }
      } catch {
        // 继续尝试下一个
      }
    }
  }

  if (!raw) return undefined;
  return raw.map((s) => ({
    id: s.id,
    title: s.title,
    cover: s.cover,
    rating: s.rate && s.rate !== '0' ? s.rate : undefined,
    isTv: type === 'tv',
  }));
}

function pickFallbackHotListId(type: 'movie' | 'tv', tag: string): HotListId {
  if (type === 'movie') return 'douban_movie_weekly';
  if (tag.includes('综艺')) return 'douban_show_chinese';
  if (tag.includes('美剧') || tag.includes('欧美') || tag.includes('韩') || tag.includes('日')) {
    return 'douban_tv_global';
  }
  return 'douban_tv_chinese';
}

export async function fetchDoubanRecommend(
  type: 'movie' | 'tv',
  tag: string,
  pageStart: number,
  pageSize: number,
  sort?: DoubanSortCode
): Promise<DoubanItem[]> {
  const cacheKey = `douban:${type}:${tag}:${sort ?? ''}:${pageStart}:${pageSize}`;
  return withSingleflightAndSWR(cacheKey, CACHE_TTL, async () => {
    let items: DoubanItem[] | undefined;

    // 1) 主路线：豆瓣移动端 Rexxar 接口
    try {
      const rexxarItems = await fetchViaRexxar(type, tag, pageStart, pageSize, sort);
      if (rexxarItems && (rexxarItems.length > 0 || pageStart > 0)) {
        items = rexxarItems;
      }
    } catch {
      // 走降级链
    }

    // 2) 降级 1：旧版 PC 接口 + 可选 CORS 代理
    if (!items) {
      items = await fetchViaLegacy(type, tag, pageStart, pageSize);
    }

    // 3) 降级 2：60s 豆瓣周榜兜底（首屏不白屏）
    if (!items && pageStart === 0) {
      try {
        items = (await fetchHotList(pickFallbackHotListId(type, tag))).slice(0, pageSize);
      } catch {
        // 全部源均失败
      }
    }

    if (!items) throw new Error('豆瓣推荐获取失败');
    return items;
  });
}
