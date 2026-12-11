import type { SearchResultItem } from './types';
import { normalizeMediaTitle, scorePosterUrl } from './title-normalize';

/**
 * 「本周更新」聚合纯逻辑：
 * - 采集站近 7 天更新 + Bangumi 全量放送 + 豆瓣/百度热榜的统一条目结构
 * - 频道归类、星期归桶、跨源同名去重合并与排序
 * 无副作用，供 /api/weekly 与单测共用。
 */

export type WeeklyChannel = 'all' | 'tv' | 'anime' | 'movie' | 'variety' | 'short';
/** hot=综合（时效 + 评分 + 多源热度），latest=纯最新，rating=高分，sources=多源 */
export type WeeklySort = 'hot' | 'latest' | 'rating' | 'sources';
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
  /** 采集站来源信息：点击可直达播放（sourceUrl 不下发前端，播放页按 sourceKey 服务端解析） */
  sourceKey?: string;
  sourceName?: string;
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

/** 北京时间相对 UTC 的固定偏移（中国无夏令时） */
const BEIJING_OFFSET_MS = 8 * 60 * 60 * 1000;

/**
 * 计算北京时间星期：1=周一 … 7=周日。
 * 不依赖服务器本地时区——先把时间点平移到 UTC+8 再用 getUTCDay，
 * 保证 UTC 服务器与国内服务器在凌晨 00:00–07:59 得到同一个「今天」。
 */
export function weekdayOf(date: Date): number {
  const d = new Date(date.getTime() + BEIJING_OFFSET_MS).getUTCDay();
  return d === 0 ? 7 : d;
}

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * 北京时间「今天 00:00」的时间戳（epoch ms）。
 * 采集站翻页早停 / 跳页采样需要精确判断「本页是否还落在今天」，
 * 用星期几相等判断会把 7 天前同星期的老片误算成今天，所以这里按日界线取整。
 */
export function beijingDayStart(at: Date | number = Date.now()): number {
  const t = typeof at === 'number' ? at : at.getTime();
  return Math.floor((t + BEIJING_OFFSET_MS) / DAY_MS) * DAY_MS - BEIJING_OFFSET_MS;
}

/**
 * 解析采集站 vod_time（支持 "2026-12-05 10:00:00" 与 Unix 时间戳）。
 * 无时区的日期时间一律按北京时间（UTC+8）解释，避免 UTC 服务器把
 * 北京时间凌晨算成前一天；带 Z / 时区偏移的 ISO 字符串按原语义解析。
 */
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
  // 无时区的 "YYYY-MM-DD[ T]HH:mm[:ss]" 或纯日期：显式按 UTC+8 解析
  const match = text.match(
    /^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2})(?::(\d{2})(?:\.\d{1,6})?)?)?$/
  );
  if (match) {
    const [, year, month, day, hour = '00', minute = '00', second = '00'] = match;
    const d = new Date(`${year}-${month}-${day}T${hour}:${minute}:${second}+08:00`);
    return Number.isNaN(d.getTime()) ? undefined : d;
  }
  const d = new Date(text);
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
 * - sourceCount 累加；保留评分与最优封面；
 * - updatedAt 更晚的一方同步更新 weekday / remarks / 来源信息（始终指向最新更新的源）；
 * - 任一方为 anime（Bangumi 番剧）时频道锁定 anime，绝不被豆瓣热榜覆写为 tv。
 */
export function mergeWeeklyItems(items: WeeklyItem[]): WeeklyItem[] {
  const map = new Map<string, WeeklyItem>();
  for (const item of items) {
    const existing = map.get(item.key);
    if (!existing) {
      map.set(item.key, { ...item });
      continue;
    }
    const itemIsNewer = isLaterUpdatedAt(item.updatedAt, existing.updatedAt);
    const animeChannel = existing.channel === 'anime' || item.channel === 'anime';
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
      // 更晚的一方决定星期与备注，避免锁死旧分桶
      weekday: itemIsNewer
        ? (item.weekday ?? existing.weekday)
        : (existing.weekday ?? item.weekday),
      remarks: itemIsNewer
        ? (item.remarks ?? existing.remarks)
        : (existing.remarks ?? item.remarks),
      // anime 频道不可被榜单/热榜覆写
      channel: animeChannel ? 'anime' : existing.origin === 'cms' ? existing.channel : item.channel,
      typeName: existing.typeName || item.typeName,
      area: existing.area || item.area,
    };
    // 更新的来源信息优先；采集站条目可直达播放，换源后也应指向最新条目
    if (itemIsNewer) {
      merged.origin = item.origin;
      merged.sourceKey = item.sourceKey ?? existing.sourceKey;
      merged.sourceName = item.sourceName ?? existing.sourceName;
      merged.sourceDetail = item.sourceDetail ?? existing.sourceDetail;
      merged.vodId = item.vodId ?? existing.vodId;
    }
    if (item.origin === 'cms' && (existing.origin !== 'cms' || itemIsNewer)) {
      merged.title = item.title;
      if (!merged.sourceKey) {
        merged.sourceKey = item.sourceKey;
        merged.sourceName = item.sourceName;
        merged.sourceDetail = item.sourceDetail;
        merged.vodId = item.vodId;
      }
    }
    map.set(item.key, merged);
  }
  return [...map.values()];
}

function isLaterUpdatedAt(candidate?: string, current?: string): boolean {
  const dc = parseUpdatedAt(candidate);
  if (!dc) return false;
  const cur = parseUpdatedAt(current);
  if (!cur) return true;
  return dc.getTime() > cur.getTime();
}

/** 更晚的更新时间（无时间信息的一方不覆盖有值的一方）——本周更新与动漫合并共用 */
export function pickLaterUpdatedAt(a?: string, b?: string): string | undefined {
  const da = parseUpdatedAt(a);
  const db = parseUpdatedAt(b);
  if (!da) return b;
  if (!db) return a;
  return db.getTime() > da.getTime() ? b : a;
}

/** 「本周更新」综合排序的时效窗口：7 天 */
const RECENCY_WINDOW_DAYS = 7;

/**
 * 归一化到 0~1 的时效分：windowDays 内线性衰减，超出记 0。
 * 窗口长度由调用方指定——本周更新用 7 天，动漫热门排序用 30 天，
 * 共用同一套算法但各自保留原有排序权重。
 */
export function recencyScoreForWindow(updatedAt: string | undefined, windowDays: number): number {
  const t = parseUpdatedAt(updatedAt)?.getTime();
  if (!t) return 0;
  const ageMs = Math.max(0, Date.now() - t);
  return Math.max(0, 1 - ageMs / (windowDays * 24 * 60 * 60 * 1000));
}

/** 归一化到 0~1 的时效分：7 天内线性衰减，超出记 0，供综合排序与次级排序使用 */
function recencyScore(item: WeeklyItem): number {
  return recencyScoreForWindow(item.updatedAt, RECENCY_WINDOW_DAYS);
}

/**
 * 综合分：时效 50% + 评分 30% + 多源热度 20%。
 * 没有 updatedAt 的 Bangumi/豆瓣条目仍能凭评分与多源计数获得合理权重，
 * 不再在默认排序里全部沉底。
 */
function compositeScore(item: WeeklyItem): number {
  return recencyScore(item) * 0.5
    + (ratingValue(item.rating) / 10) * 0.3
    + (Math.min(item.sourceCount, 5) / 5) * 0.2;
}

/** 同分时按评分 → 多源 → 标题稳定排序，避免不同上游返回顺序造成抖动 */
function compareByQuality(a: WeeklyItem, b: WeeklyItem): number {
  return ratingValue(b.rating) - ratingValue(a.rating)
    || b.sourceCount - a.sourceCount
    || a.title.localeCompare(b.title, 'zh-Hans-CN');
}

export function sortWeeklyItems(items: WeeklyItem[], sort: WeeklySort): WeeklyItem[] {
  const out = [...items];
  if (sort === 'rating') {
    out.sort((a, b) => ratingValue(b.rating) - ratingValue(a.rating)
      || recencyScore(b) - recencyScore(a)
      || compareByQuality(a, b));
  } else if (sort === 'sources') {
    out.sort((a, b) => b.sourceCount - a.sourceCount || compareByQuality(a, b));
  } else if (sort === 'latest') {
    out.sort((a, b) => {
      const ta = parseUpdatedAt(a.updatedAt)?.getTime() ?? -1;
      const tb = parseUpdatedAt(b.updatedAt)?.getTime() ?? -1;
      return tb - ta || compareByQuality(a, b);
    });
  } else {
    out.sort((a, b) => compositeScore(b) - compositeScore(a) || compareByQuality(a, b));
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