import { NextResponse } from 'next/server';
import { guardRequest } from '@/lib/api-guard';
import { fetchUpstream, fetchUpstreamJson, getCache, setCache } from '@/lib/fetch-utils';
import { checkUpstreamAllowed } from '@/lib/ssrf';
import { readServerStore } from '@/lib/server-store';
import { normalizeTitle } from '@/lib/cms-parser';
import {
  dedupeDanmaku,
  parseCustomDanmakuPayload,
  parseDandanplayComments,
  type DanmakuItem,
  type DanmakuSearchAnime,
} from '@/lib/danmaku';

export const runtime = 'nodejs';

const DANDANPLAY_BASE = 'https://api.dandanplay.net';
const DANMAKU_CACHE_TTL_MS = 15 * 60 * 1000;

interface DandanSearchResponse {
  animes?: Array<{
    animeId?: number;
    animeTitle?: string;
    typeDescription?: string;
    episodes?: Array<{
      episodeId?: number;
      episodeTitle?: string;
    }>;
  }>;
}

interface DanmakuCommentsResult {
  comments: DanmakuItem[];
  sources: string[];
  matchedAnimeTitle?: string;
  matchedEpisodeTitle?: string;
  episodeId?: number;
  totalRaw: number;
  totalDeduped: number;
}

function cleanSearchTitle(title: string): string {
  return title
    .replace(/[【\[（(].*?[】\]）)]/g, ' ')
    .replace(/\b(4K|1080P|720P|HD|BD|DVD|国语|中字|双语|粤语|完结|全集)\b/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

async function searchDandanplayEpisodes(title: string, signal?: AbortSignal): Promise<DanmakuSearchAnime[]> {
  const cleaned = cleanSearchTitle(title) || title.trim();
  if (!cleaned) return [];

  const cacheKey = `dm:search:${cleaned.toLowerCase()}`;
  const cached = getCache<DanmakuSearchAnime[]>(cacheKey);
  if (cached) return cached;

  const url = `${DANDANPLAY_BASE}/api/v2/search/episodes?anime=${encodeURIComponent(cleaned)}`;
  const data = await fetchUpstreamJson<DandanSearchResponse>(url, {
    timeoutMs: 6000,
    signal,
    headers: { Accept: 'application/json', 'User-Agent': 'LibreTV/3.0' },
  });

  const animes: DanmakuSearchAnime[] = (data.animes ?? [])
    .filter((a) => typeof a.animeId === 'number' && typeof a.animeTitle === 'string')
    .map((a) => ({
      animeId: a.animeId!,
      animeTitle: a.animeTitle!,
      typeDescription: a.typeDescription,
      episodes: (a.episodes ?? [])
        .filter((e) => typeof e.episodeId === 'number' && typeof e.episodeTitle === 'string')
        .map((e) => ({ episodeId: e.episodeId!, episodeTitle: e.episodeTitle! })),
    }));

  setCache(cacheKey, animes, DANMAKU_CACHE_TTL_MS);
  return animes;
}

function pickBestEpisode(
  animes: DanmakuSearchAnime[],
  title: string,
  episodeNumber: number
): { anime: DanmakuSearchAnime; episode: { episodeId: number; episodeTitle: string } } | null {
  if (animes.length === 0) return null;
  const targetNorm = normalizeTitle(title);

  // 优先精确匹配片名，其次包含匹配
  const sortedAnimes = [...animes].sort((a, b) => {
    const aNorm = normalizeTitle(a.animeTitle);
    const bNorm = normalizeTitle(b.animeTitle);
    const aExact = aNorm === targetNorm ? 2 : aNorm.includes(targetNorm) || targetNorm.includes(aNorm) ? 1 : 0;
    const bExact = bNorm === targetNorm ? 2 : bNorm.includes(targetNorm) || targetNorm.includes(bNorm) ? 1 : 0;
    return bExact - aExact;
  });

  for (const anime of sortedAnimes) {
    if (anime.episodes.length === 0) continue;
    // 先按集数文本匹配（如 "第04话" / "4"），再按数组下标回退
    const epRegex = new RegExp(`(?:^|\\D)0*${episodeNumber}(?:\\D|$)`);
    const byLabel = anime.episodes.find((ep) => epRegex.test(ep.episodeTitle));
    const byIndex = anime.episodes[episodeNumber - 1];
    const picked = byLabel ?? byIndex ?? anime.episodes[0];
    if (picked) return { anime, episode: picked };
  }
  return null;
}

function buildCustomProviderUrl(
  template: string,
  params: { title: string; episode: number; episodeId?: number }
): string {
  if (template.includes('{title}') || template.includes('{episode}') || template.includes('{episodeId}')) {
    return template
      .replace(/\{title\}/g, encodeURIComponent(params.title))
      .replace(/\{episode\}/g, String(params.episode))
      .replace(/\{episodeId\}/g, params.episodeId ? String(params.episodeId) : '');
  }
  try {
    const u = new URL(template);
    if (params.title && !u.searchParams.has('title')) u.searchParams.set('title', params.title);
    if (!u.searchParams.has('episode')) u.searchParams.set('episode', String(params.episode));
    if (params.episodeId && !u.searchParams.has('episodeId')) {
      u.searchParams.set('episodeId', String(params.episodeId));
    }
    return u.toString();
  } catch {
    return template;
  }
}

/**
 * GET /api/danmaku
 * - action=search&title=...：返回候选弹幕剧集列表（供手动纠偏匹配）
 * - 默认：按 title + episode 或显式 episodeId 聚合弹弹play（含 B站/腾讯/爱奇艺/优酷关联弹幕）+ 后台自定义弹幕源，去重并缓存
 */
export async function GET(req: Request) {
  const guarded = guardRequest(req);
  if (guarded) return guarded;

  const { searchParams } = new URL(req.url);
  const action = searchParams.get('action') || 'comments';
  const title = (searchParams.get('title') || '').trim();
  const episode = Math.max(1, parseInt(searchParams.get('episode') || '1', 10) || 1);
  const explicitEpisodeId = parseInt(searchParams.get('episodeId') || '0', 10) || 0;

  if (action === 'search') {
    if (!title) {
      return NextResponse.json({ animes: [] });
    }
    try {
      const animes = await searchDandanplayEpisodes(title, req.signal);
      return NextResponse.json({ animes });
    } catch (err) {
      return NextResponse.json(
        { error: err instanceof Error ? err.message : '弹幕搜索失败', animes: [] },
        { status: 502 }
      );
    }
  }

  if (!title && !explicitEpisodeId) {
    return NextResponse.json({ error: '缺少 title 或 episodeId 参数' }, { status: 400 });
  }

  const cacheKey = `dm:comments:${explicitEpisodeId || `${normalizeTitle(title)}:${episode}`}`;
  const cached = getCache<DanmakuCommentsResult>(cacheKey);
  if (cached) {
    return NextResponse.json(cached);
  }

  const store = readServerStore();
  const blockedWords = store.danmakuConfig?.blockedWords ?? [];
  const customProviders = (store.danmakuConfig?.providers ?? []).filter((p) => p.enabled && p.url);

  let resolvedEpisodeId = explicitEpisodeId;
  let matchedAnimeTitle: string | undefined;
  let matchedEpisodeTitle: string | undefined;

  if (!resolvedEpisodeId && title) {
    try {
      const animes = await searchDandanplayEpisodes(title, req.signal);
      const match = pickBestEpisode(animes, title, episode);
      if (match) {
        resolvedEpisodeId = match.episode.episodeId;
        matchedAnimeTitle = match.anime.animeTitle;
        matchedEpisodeTitle = match.episode.episodeTitle;
      }
    } catch {
      // 弹弹play 搜索失败时继续尝试自定义源，不阻断
    }
  }

  const rawItems: DanmakuItem[] = [];
  const sources = new Set<string>();

  const tasks: Promise<void>[] = [];

  if (resolvedEpisodeId > 0) {
    tasks.push(
      (async () => {
        try {
          const url = `${DANDANPLAY_BASE}/api/v2/comment/${resolvedEpisodeId}?withRelated=true&chConvert=1`;
          const data = await fetchUpstreamJson<unknown>(url, {
            timeoutMs: 7000,
            signal: req.signal,
            headers: { Accept: 'application/json', 'User-Agent': 'LibreTV/3.0' },
          });
          const parsed = parseDandanplayComments(data, '弹弹play');
          for (const item of parsed) {
            rawItems.push(item);
            if (item.source) sources.add(item.source);
          }
        } catch {
          // 单个弹幕源失败不影响其余源
        }
      })()
    );
  }

  for (const provider of customProviders) {
    // 若仅是占位内置名称且未填 URL 则跳过
    if (!/^https?:\/\//i.test(provider.url)) continue;
    tasks.push(
      (async () => {
        try {
          const url = buildCustomProviderUrl(provider.url, {
            title,
            episode,
            episodeId: resolvedEpisodeId || undefined,
          });
          const verdict = await checkUpstreamAllowed(url);
          if (!verdict.ok) return;
          const res = await fetchUpstream(url, { timeoutMs: 6000, signal: req.signal });
          if (!res.ok) return;
          const text = await res.text();
          const parsed = parseCustomDanmakuPayload(text, provider.name);
          if (parsed.length > 0) {
            sources.add(provider.name);
            rawItems.push(...parsed);
          }
        } catch {
          // 忽略失败的自定义源
        }
      })()
    );
  }

  await Promise.all(tasks);

  const deduped = dedupeDanmaku(rawItems, blockedWords);
  const result: DanmakuCommentsResult = {
    comments: deduped,
    sources: Array.from(sources),
    matchedAnimeTitle,
    matchedEpisodeTitle,
    episodeId: resolvedEpisodeId || undefined,
    totalRaw: rawItems.length,
    totalDeduped: deduped.length,
  };

  setCache(cacheKey, result, DANMAKU_CACHE_TTL_MS);
  return NextResponse.json(result);
}
