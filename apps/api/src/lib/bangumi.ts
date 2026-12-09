import type { DoubanItem } from './types';
import { fetchUpstream, withSingleflightAndSWR } from './fetch-utils';

/**
 * Bangumi 每日放送（新番时间表）数据获取。
 * api.bgm.tv 完全公开免 key；服务端直连 12s 超时 + 重试 1 次，
 * 可用 BANGUMI_API_BASE 指定镜像、FALLBACK_CORS_PROXY 指定代理兜底。
 * 成功缓存 6 小时、陈旧兜底 72 小时，并发请求由 singleflight 合并。
 */

const DEFAULT_BANGUMI_API = 'https://api.bgm.tv/calendar';
const CACHE_KEY = 'bangumi:calendar';
const SUCCESS_TTL = 6 * 60 * 60 * 1000;
const STALE_TTL = 72 * 60 * 60 * 1000;
const REQUEST_TIMEOUT = 12_000;
/** 首次 + 自动重试 1 次 */
const MAX_ATTEMPTS = 2;
// Bangumi 要求自带可识别的 UA，默认 UA（如 axios/undici）会被拒绝
const UA = 'LibreTV (+https://github.com/LibreSpark/LibreTV)';

/** 星期 id：1=周一 … 7=周日；calendar 偶发返回 8 等非法值，直接丢弃 */
export function normalizeWeekday(id: number): number | undefined {
  return id >= 1 && id <= 7 ? id : undefined;
}

interface BangumiSubject {
  id?: number;
  name?: string;
  name_cn?: string;
  summary?: string;
  air_date?: string;
  air_weekday?: number;
  images?: { large?: string; common?: string; medium?: string; small?: string; grid?: string };
  rating?: { score?: number };
}

interface BangumiCalendarDay {
  weekday?: { id?: number; en?: string; cn?: string };
  items?: BangumiSubject[];
}

/** 单条 subject → DoubanItem；缺标题或封面的条目视为脏数据丢弃 */
export function subjectToItem(subject: BangumiSubject): DoubanItem | undefined {
  const title = subject.name_cn || subject.name;
  const rawCover = subject.images?.large || subject.images?.common || subject.images?.medium;
  const cover = rawCover?.replace(/^http:\/\/lain\.bgm\.tv\//i, 'https://lain.bgm.tv/');
  if (!subject.id || !title || !cover) return undefined;
  const score = subject.rating?.score ?? 0;
  const weekday = normalizeWeekday(Number(subject.air_weekday ?? -1));
  return {
    id: String(subject.id),
    title,
    cover,
    rating: score > 0 ? score.toFixed(1) : undefined,
    isTv: true,
    ...(subject.air_date ? { air_date: subject.air_date } : {}),
    ...(weekday ? { air_weekday: weekday, weekday } : {}),
    ...(subject.summary ? { summary: subject.summary } : {}),
    ...(subject.name ? { name: subject.name } : {}),
    ...(subject.name_cn ? { name_cn: subject.name_cn } : {}),
  };
}

export function groupCalendarByWeekday(raw: BangumiCalendarDay[]): Record<number, DoubanItem[]> {
  const days: Record<number, DoubanItem[]> = {};
  for (const day of raw) {
    const weekday = normalizeWeekday(day.weekday?.id ?? -1);
    if (!weekday) continue;
    const items = (day.items ?? [])
      .map(subjectToItem)
      .filter((item): item is DoubanItem => item !== undefined)
      // 以放送表分桶为准，覆盖 subject 上可能缺失/不一致的 air_weekday
      .map((item) => ({ ...item, weekday }));
    days[weekday] = items;
  }
  return days;
}

function normalizeBase(raw: string): string {
  const base = raw.trim().replace(/\/+$/, '');
  if (!base) return DEFAULT_BANGUMI_API;
  return /\/calendar$/i.test(base) ? base : `${base}/calendar`;
}

/** 直连 → 配置的镜像 → CORS 代理；同地址去重 */
function apiCandidates(): string[] {
  const list = [DEFAULT_BANGUMI_API];
  const base = process.env.BANGUMI_API_BASE?.trim();
  if (base) list.push(normalizeBase(base));
  const proxy = process.env.FALLBACK_CORS_PROXY?.trim();
  if (proxy) {
    list.push(
      proxy.includes('{url}')
        ? proxy.replace('{url}', encodeURIComponent(DEFAULT_BANGUMI_API))
        : proxy + encodeURIComponent(DEFAULT_BANGUMI_API)
    );
  }
  return [...new Set(list)];
}

async function fetchCalendarFrom(url: string): Promise<Record<number, DoubanItem[]>> {
  let lastError: unknown;
  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
    try {
      const res = await fetchUpstream(url, {
        timeoutMs: REQUEST_TIMEOUT,
        headers: { 'User-Agent': UA, Accept: 'application/json' },
      });
      if (!res.ok) throw new Error(`Bangumi 接口响应异常 (${res.status})`);
      const raw = (await res.json()) as BangumiCalendarDay[];
      const days = groupCalendarByWeekday(Array.isArray(raw) ? raw : []);
      if (Object.keys(days).length === 0) throw new Error('Bangumi 放送表数据为空');
      return days;
    } catch (err) {
      lastError = err;
    }
  }
  throw lastError instanceof Error ? lastError : new Error('Bangumi 依赖请求失败');
}

export async function fetchBangumiCalendar(): Promise<Record<number, DoubanItem[]>> {
  return withSingleflightAndSWR(
    CACHE_KEY,
    SUCCESS_TTL,
    async () => {
      let lastError: unknown;
      for (const url of apiCandidates()) {
        try {
          return await fetchCalendarFrom(url);
        } catch (err) {
          lastError = err;
        }
      }
      const reason = lastError instanceof Error ? lastError.message : '网络异常';
      throw new Error(`Bangumi 新番放送获取失败：${reason}，请稍后重试或切换豆瓣动漫`);
    },
    { staleTtlMs: STALE_TTL }
  );
}
