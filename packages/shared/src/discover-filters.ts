import type { DoubanItem } from './types';

export type DiscoverChannel = 'all' | 'movie' | 'tv' | 'anime' | 'variety' | 'doc' | 'short';
export type DiscoverRegion = 'all' | 'chinese' | 'japan' | 'western' | 'korea';
export type DiscoverGenre = 'all' | 'healing' | 'scifi' | 'suspense' | 'animation' | 'action' | 'comedy' | 'romance';
export type DiscoverSort = 'recommend' | 'latest' | 'rating';

export interface DiscoverFilterState {
  channel: DiscoverChannel;
  region: DiscoverRegion;
  genre: DiscoverGenre;
  sort: DiscoverSort;
  day: number; // 1..7
}

export const CHANNEL_OPTIONS: Array<{ id: DiscoverChannel; label: string }> = [
  { id: 'all', label: '全部' },
  { id: 'movie', label: '电影' },
  { id: 'tv', label: '剧集' },
  { id: 'anime', label: '动漫' },
  { id: 'variety', label: '综艺' },
  { id: 'doc', label: '纪录片' },
  { id: 'short', label: '短剧' },
];

export const REGION_OPTIONS: Array<{ id: DiscoverRegion; label: string }> = [
  { id: 'all', label: '全部' },
  { id: 'chinese', label: '华语' },
  { id: 'japan', label: '日本' },
  { id: 'western', label: '欧美' },
  { id: 'korea', label: '韩国' },
];

export const GENRE_OPTIONS: Array<{ id: DiscoverGenre; label: string }> = [
  { id: 'all', label: '全部' },
  { id: 'healing', label: '治愈' },
  { id: 'scifi', label: '科幻' },
  { id: 'suspense', label: '悬疑' },
  { id: 'animation', label: '动画' },
  { id: 'action', label: '动作' },
  { id: 'comedy', label: '喜剧' },
  { id: 'romance', label: '爱情' },
];

export const SORT_OPTIONS: Array<{ id: DiscoverSort; label: string }> = [
  { id: 'recommend', label: '精准推荐' },
  { id: 'latest', label: '最新更新' },
  { id: 'rating', label: '豆瓣高分' },
];

export const WEEKDAY_LABELS: Array<{ day: number; label: string }> = [
  { day: 1, label: '周一' },
  { day: 2, label: '周二' },
  { day: 3, label: '周三' },
  { day: 4, label: '周四' },
  { day: 5, label: '周五' },
  { day: 6, label: '周六' },
  { day: 7, label: '周日' },
];

export function getTodayWeekday(): number {
  const jsDay = new Date().getDay(); // 0=周日, 1..6=周一..周六
  return jsDay === 0 ? 7 : jsDay;
}

export function parseDiscoverParams(params: URLSearchParams, defaultDay = getTodayWeekday()): DiscoverFilterState {
  const ch = params.get('channel') as DiscoverChannel | null;
  const rg = params.get('region') as DiscoverRegion | null;
  const gn = params.get('genre') as DiscoverGenre | null;
  const st = params.get('sort') as DiscoverSort | null;
  const dy = Number(params.get('day'));

  return {
    channel: CHANNEL_OPTIONS.some((o) => o.id === ch) ? ch! : 'all',
    region: REGION_OPTIONS.some((o) => o.id === rg) ? rg! : 'all',
    genre: GENRE_OPTIONS.some((o) => o.id === gn) ? gn! : 'all',
    sort: SORT_OPTIONS.some((o) => o.id === st) ? st! : 'recommend',
    day: Number.isInteger(dy) && dy >= 1 && dy <= 7 ? dy : defaultDay,
  };
}

export function serializeDiscoverParams(state: DiscoverFilterState): string {
  const sp = new URLSearchParams();
  if (state.channel !== 'all') sp.set('channel', state.channel);
  if (state.region !== 'all') sp.set('region', state.region);
  if (state.genre !== 'all') sp.set('genre', state.genre);
  if (state.sort !== 'recommend') sp.set('sort', state.sort);
  sp.set('day', String(state.day));
  return sp.toString();
}

/**
 * 将多维筛选状态映射为后端 `/api/douban` 的 type、tag（支持逗号多维组合）与 sort 参数。
 * 频道 + 地区 + 题材 + 排序可以真正叠加生效，不再彼此覆盖。
 */
export function resolveDoubanQueryForFilters(state: DiscoverFilterState): {
  type: 'movie' | 'tv';
  tag: string;
  sort?: 'T' | 'U' | 'R' | 'S';
} {
  const isTvChannel =
    state.channel === 'tv' ||
    state.channel === 'anime' ||
    state.channel === 'variety' ||
    state.channel === 'doc' ||
    state.channel === 'short';

  const type: 'movie' | 'tv' = isTvChannel ? 'tv' : 'movie';
  const sort: 'R' | 'S' | undefined =
    state.sort === 'rating' ? 'S' : state.sort === 'latest' ? 'R' : undefined;

  const tags: string[] = [];

  if (state.channel === 'anime') {
    if (state.region === 'all' && state.genre === 'all') {
      return sort ? { type: 'tv', tag: '日本动画', sort } : { type: 'tv', tag: '日本动画' };
    }
    tags.push('动画');
  } else if (state.channel === 'variety') {
    tags.push('综艺');
  } else if (state.channel === 'doc') {
    tags.push('纪录片');
  } else if (state.channel === 'short') {
    tags.push('短剧');
  }

  if (state.region !== 'all') {
    const regionLabel = REGION_OPTIONS.find((r) => r.id === state.region)?.label;
    if (regionLabel) {
      // 纯剧集频道且无其他标签时，沿用豆瓣剧集高频地区标签（国产剧/日剧/美剧/韩剧）
      if (state.channel === 'tv' && state.genre === 'all' && tags.length === 0) {
        const tvRegionMap: Record<DiscoverRegion, string> = {
          all: '热门',
          chinese: '国产剧',
          japan: '日剧',
          western: '美剧',
          korea: '韩剧',
        };
        tags.push(tvRegionMap[state.region]);
      } else {
        tags.push(regionLabel);
      }
    }
  }

  if (state.genre !== 'all') {
    const genreLabel = GENRE_OPTIONS.find((g) => g.id === state.genre)?.label;
    if (genreLabel && !tags.includes(genreLabel)) {
      tags.push(genreLabel);
    }
  }

  const tag =
    tags.length > 0
      ? tags.join(',')
      : state.sort === 'rating'
        ? '豆瓣高分'
        : state.sort === 'latest'
          ? '最新'
          : '热门';

  return sort ? { type, tag, sort } : { type, tag };
}

/**
 * 对推荐列表进行过滤与排序：
 * - 剔除用户标记「不感兴趣」的片名
 * - `rating` 模式按豆瓣评分降序
 * - `recommend` 模式结合历史观影关键词与追更关键词加权提权
 */
export function rankDiscoverItems(
  items: DoubanItem[],
  options: {
    sort: DiscoverSort;
    dislikedTitles: string[];
    preferredKeywords?: string[];
  }
): DoubanItem[] {
  const dislikedSet = new Set(options.dislikedTitles.map((t) => t.trim().toLowerCase()));
  const filtered = items.filter((item) => !dislikedSet.has(item.title.trim().toLowerCase()));

  if (options.sort === 'rating') {
    return [...filtered].sort((a, b) => (parseFloat(b.rating || '0') || 0) - (parseFloat(a.rating || '0') || 0));
  }

  if (options.sort === 'recommend' && options.preferredKeywords && options.preferredKeywords.length > 0) {
    const kws = options.preferredKeywords.map((k) => k.toLowerCase()).filter(Boolean);
    return [...filtered].sort((a, b) => {
      const aHit = kws.some((k) => a.title.toLowerCase().includes(k)) ? 1 : 0;
      const bHit = kws.some((k) => b.title.toLowerCase().includes(k)) ? 1 : 0;
      if (aHit !== bHit) return bHit - aHit;
      return (parseFloat(b.rating || '0') || 0) - (parseFloat(a.rating || '0') || 0);
    });
  }

  return filtered;
}
