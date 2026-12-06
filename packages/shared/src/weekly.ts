import type { SearchResultItem } from './types';
import { normalizeMediaTitle, scorePosterUrl } from './title-normalize';

/**
 * 「本周更新」聚合纯逻辑：
 * - 采集站近 7 天更新 + Bangumi 全量放送 + 豆瓣/百度热榜的统一条目结构
 * - 频道归类、星期归桶、跨源同名去重合并与排序
 * 无副作用，供 /api/weekly 与单测共用。
 */

export type WeeklyChannel = 'all' | 'tv' | 'anime' | 'movie' | 'variety' | 'short';
export type WeeklySort = 'latest' | 'rating' | 'sources';
export type WeeklyOrigin = 'cms' | 'bangumi' | 'douban';

export interface WeeklyItem {
  key: string;
  title: string;
  cover: string;
  rating?: string;
  /** 具体频道（不含 all） */
  channel: Exclude<WeeklyChannel, 'all'>;
  typeName?: string;
  area?: string;
  remarks?: string;
  /** 原始更新时间文本（采集站 vod_time） */
  updatedAt?: string;
  /** 归入的星期：1=周一 … 7=周日；无时间信息时缺省 */
  weekday?: number;
  sourceCount: number;
  origin: WeeklyOrigin;
  /** 采集站来源信息：点击可直达播放 */
  sourceKey?: string;
  sourceName?: string;
  sourceUrl?: string;
  sourceDetail?: string;
  vodId?: string;
}

export interface WeeklyDayCounts {
  all: number;
  today: number;
  /** 1..7 */
  days: Record<number, number>;
}

const ANIME_RE = /动漫|动画|番剧|国漫|日漫|新番|泡面番/;
const VARIETY_RE = /综艺|纪录|真人秀|脱口秀|访谈|晚会/;
const MOVIE_RE = /电影|剧场版|院线|佳片|([一-鿿]{1,4})片(?![名尾段章集部])/;
const SHORT_RE = /短剧|微短剧|竖屏|小程序剧/;

/** 把采集站 type_name / 片名归类到 5 个频道 */
export function classifyWeeklyChannel(typeName?: string, name?: string): Exclude<WeeklyChannel, 'all'> {
  const text = `${typeName ?? ''} ${name ?? ''}`;
  if (SHORT_RE.test(text)) return 'short';
  if (ANIME_RE.test(text)) return 'anime';
  if (VARIETY_RE.test(text)) return 'variety';
  if (MOVIE_RE.test(text)) return 'movie';
  return 'tv';
}

/** JS 的 0=周日 … 6=周六 → 1=周一 … 7=周日 */
export function weekdayOf(date: Date): number {
  const d = date.getDay();
  return d === 0 ? 7 : d;
}

/** 解析采集站 vod_time（支持 "2026-12-05 10:00:00" 与时间戳） */
export function parseUpdatedAt(raw?: string): Date | undefined {
  if (!raw) return undefined;
  const text = raw.trim();
  if (!text) return undefined;
  if (/^\d{10,13}$/.test(text)) {
    const n = Number(text);
    const ms = text.length === 10 ? n * 1000 : n;
    const d = new Date(ms);
    return Number.isNaN(d.getTime()) ? undefined : d;
  }
  // Safari/部分环境对 "YYYY-MM-DD HH:mm:ss" 解析不一致，统一替换空格为 T
  const normalized = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}/.test(text) ? text.replace(' ', 'T') : text;
  const d = new Date(normalized);
  return Number.isNaN(d.getTime()) ? undefined : d;
}

/** 采集站结果 → 周更条目（带 source 直播信息） */
export function cmsItemToWeekly(item: SearchResultItem): WeeklyItem | undefined {
  if (!item.name || !item.vodId) return undefined;
  const date = parseUpdatedAt(item.updatedAt);
  const norm = normalizeMediaTitle(item.name);
  return {
    key: norm.canonicalKey,
    title: norm.cleanTitle || item.name,
    cover: item.pic || '',
    rating: undefined,
    channel: classifyWeeklyChannel(item.typeName, item.name),
    typeName: item.typeName,
    area: item.area,
    remarks: item.remarks,
    updatedAt: item.updatedAt,
    weekday: date ? weekdayOf(date) : undefined,
    sourceCount: 1,
    origin: 'cms',
    sourceKey: item.sourceKey,
    sourceName: item.sourceName,
    sourceUrl: item.sourceUrl,
    vodId: item.vodId,
  };
}

/** 榜单 / 番表条目 → 周更条目（无直达播放信息，点击走聚合搜索） */
export function metaItemToWeekly(input: {
  title: string;
  cover: string;
  rating?: string;
  channel: Exclude<WeeklyChannel, 'all'>;
  origin: WeeklyOrigin;
  weekday?: number;
  remarks?: string;
}): WeeklyItem | undefined {
  if (!input.title) return undefined;
  const norm = normalizeMediaTitle(input.title);
  return {
    key: norm.canonicalKey,
    title: norm.cleanTitle || input.title,
    cover: input.cover,
    rating: input.rating,
    channel: input.channel,
    remarks: input.remarks,
    weekday: input.weekday,
    sourceCount: 1,
    origin: input.origin,
  };
}

function ratingValue(rating?: string): number {
  const n = parseFloat(rating || '');
  return Number.isFinite(n) ? n : 0;
}

/**
 * 同名跨源合并：
 * - sourceCount 累加；保留评分、最新的 updatedAt、最优封面
 * - 采集站条目优先（可直达播放），保留其 source 信息
 */
export function mergeWeeklyItems(items: WeeklyItem[]): WeeklyItem[] {
  const map = new Map<string, WeeklyItem>();
  for (const item of items) {
    const existing = map.get(item.key);
    if (!existing) {
      map.set(item.key, { ...item });
      continue;
    }
    const merged: WeeklyItem = {
      ...existing,
      // 评分取有值的一方
      rating: existing.rating || item.rating,
      // 封面取质量更高的一方
      cover:
        scorePosterUrl(item.cover) > scorePosterUrl(existing.cover) ? item.cover : existing.cover,
      sourceCount: existing.sourceCount + item.sourceCount,
      // 更新时间取更新的一方
      updatedAt: pickLaterUpdatedAt(existing.updatedAt, item.updatedAt),
      weekday: existing.weekday ?? item.weekday,
      channel: existing.origin === 'cms' ? existing.channel : item.channel,
      typeName: existing.typeName || item.typeName,
      area: existing.area || item.area,
      remarks: existing.remarks || item.remarks,
    };
    // 采集站条目可直达播放，优先保留其 source 信息
    if (item.origin === 'cms' && existing.origin !== 'cms') {
      merged.origin = 'cms';
      merged.sourceKey = item.sourceKey;
      merged.sourceName = item.sourceName;
      merged.sourceUrl = item.sourceUrl;
      merged.vodId = item.vodId;
      merged.title = item.title;
      merged.channel = item.channel;
    }
    if (item.origin === 'cms' && existing.origin === 'cms' && !merged.sourceKey) {
      merged.sourceKey = item.sourceKey;
      merged.sourceName = item.sourceName;
      merged.sourceUrl = item.sourceUrl;
      merged.vodId = item.vodId;
    }
    map.set(item.key, merged);
  }
  return [...map.values()];
}

function pickLaterUpdatedAt(a?: string, b?: string): string | undefined {
  const da = parseUpdatedAt(a);
  const db = parseUpdatedAt(b);
  if (!da) return b;
  if (!db) return a;
  return db.getTime() > da.getTime() ? b : a;
}

export function sortWeeklyItems(items: WeeklyItem[], sort: WeeklySort): WeeklyItem[] {
  const out = [...items];
  if (sort === 'rating') {
    out.sort((a, b) => ratingValue(b.rating) - ratingValue(a.rating));
  } else if (sort === 'sources') {
    out.sort((a, b) => b.sourceCount - a.sourceCount || ratingValue(b.rating) - ratingValue(a.rating));
  } else {
    out.sort((a, b) => {
      const ta = parseUpdatedAt(a.updatedAt)?.getTime() ?? 0;
      const tb = parseUpdatedAt(b.updatedAt)?.getTime() ?? 0;
      return tb - ta;
    });
  }
  return out;
}

/** 按星期（或 today / all）过滤 */
export function filterWeeklyByDay(
  items: WeeklyItem[],
  day: 'all' | 'today' | number,
  todayWeekday: number
): WeeklyItem[] {
  if (day === 'all') return items;
  const target = day === 'today' ? todayWeekday : day;
  return items.filter((item) => item.weekday === target);
}

/** 统计各星期条数（在频道过滤之后、星期过滤之前计算） */
export function countWeeklyByDay(items: WeeklyItem[], todayWeekday: number): WeeklyDayCounts {
  const days: Record<number, number> = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0, 6: 0, 7: 0 };
  for (const item of items) {
    if (item.weekday && days[item.weekday] !== undefined) days[item.weekday] += 1;
  }
  return { all: items.length, today: days[todayWeekday] ?? 0, days };
}