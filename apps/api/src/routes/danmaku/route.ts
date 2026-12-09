import { NextResponse } from 'next/server';
import { guardRequest } from '@/lib/api-guard';
import { fetchUpstream, fetchUpstreamJson, getCache, setCache } from '@/lib/fetch-utils';
import { checkUpstreamAllowed } from '@/lib/ssrf';
import { decryptApiKey, readServerStore, type DanmakuProvider, type ServerStoreData } from '@/lib/server-store';
import { normalizeTitle } from '@/lib/cms-parser';
import {
  cleanDanmakuSearchTitle,
  danmakuCacheKey,
  dedupeDanmaku,
  fillDanmakuTemplate,
  normalizeDandanSearchResponse,
  parseCustomDanmakuPayload,
  parseDandanplayComments,
  pickEpisodeByTitle,
  type DanmakuDiagnostic,
  type DanmakuItem,
  type DandanSearchAnimeRaw,
} from '@/lib/danmaku';
import { buildDandanAuthHeaders } from '@/lib/danmaku-sign';
import { computeZxzDanmakuId } from '@/lib/danmaku-zxz';

export const runtime = 'nodejs';

const DANMAKU_CACHE_TTL_MS = 15 * 60 * 1000;
/** 空结果只短暂缓存，避免「刚配好源仍返回空」的错觉 */
const DANMAKU_EMPTY_CACHE_TTL_MS = 30 * 1000;

export interface DanmakuMeta {
  /** 后台已保存的弹幕源总数（含未启用/未配置地址） */
  configuredProviders: number;
  /** 本次实际参与请求的已启用源数量 */
  enabledProviders: number;
  /** 是否存在可检索剧集目录的弹弹play 兼容源 */
  hasPublicCatalogProvider: boolean;
  /** 当前请求是否因缺少外部平台链接而只能落到私有哈希 */
  needBindMediaUrl: boolean;
  hint?: 'ok' | 'no_results' | 'no_catalog_provider' | 'bind_media_url';
}

export interface DanmakuCommentsResult {
  comments: DanmakuItem[];
  sources: string[];
  matchedAnimeTitle?: string;
  matchedEpisodeTitle?: string;
  episodeId?: number;
  zxzVideoId?: string;
  totalRaw: number;
  totalDeduped: number;
  diagnostics: DanmakuDiagnostic[];
  meta: DanmakuMeta;
}

async function fetchDandanJson(
  url: string,
  provider: DanmakuProvider,
  store: ServerStoreData,
  signal?: AbortSignal
): Promise<unknown> {
  const headers: Record<string, string> = {
    Accept: 'application/json',
    'User-Agent': 'LibreTV/3.1',
    ...(provider.headers ?? {}),
    ...buildDandanAuthHeaders(provider.appId, decryptApiKey(provider.appSecretEncrypted ?? '', store), url, Date.now()),
  };
  return fetchUpstreamJson<unknown>(url, { timeoutMs: 7000, signal, headers });
}

/**
 * 单源拉取：
 * - dandan-compat：search/episodes → comment/{episodeId}
 * - direct-template：{title}/{episode}/{episodeId}/{url} 模板
 * - xml-url：B站标准 XML
 */
async function fetchFromProvider(
  provider: DanmakuProvider,
  params: { title: string; episode: number; episodeId?: number; zxzVideoId: string },
  store: ServerStoreData
): Promise<{ items: DanmakuItem[]; diagnostic: DanmakuDiagnostic; matchedAnimeTitle?: string; matchedEpisodeTitle?: string; episodeId?: number }> {
  const start = Date.now();
  const baseDiagnostic = { providerName: provider.name, ok: false, count: 0 };
  if (!/^https?:\/\//i.test(provider.url || '')) {
    return { items: [], diagnostic: { ...baseDiagnostic, error: '未配置有效接口地址' } };
  }
  const verdict = await checkUpstreamAllowed(provider.url);
  if (!verdict.ok) {
    return { items: [], diagnostic: { ...baseDiagnostic, error: verdict.reason } };
  }

  try {
    if (provider.type === 'zxz-danmuku') {
      const base = provider.url.replace(/\/+$/, '');
      const url = `${base}/?mode=artplayer&type=json&id=${encodeURIComponent(params.zxzVideoId)}`;
      const finalVerdict = await checkUpstreamAllowed(url);
      if (!finalVerdict.ok) {
        return { items: [], diagnostic: { ...baseDiagnostic, error: finalVerdict.reason } };
      }
      const res = await fetchUpstream(url, {
        timeoutMs: 7000,
        headers: {
          Accept: 'application/json, text/plain, */*',
          'User-Agent': 'LibreTV/4.0',
          ...(provider.headers ?? {}),
        },
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const items = parseCustomDanmakuPayload(await res.text(), provider.name);
      return {
        items,
        diagnostic: { ...baseDiagnostic, ok: true, count: items.length, latencyMs: Date.now() - start },
      };
    }

    if (provider.type === 'xml-url') {
      const url = fillDanmakuTemplate(provider.url, params);
      // 模板展开后的最终 URL 可能被参数重定向到内网，必须重新校验
      const finalVerdict = await checkUpstreamAllowed(url);
      if (!finalVerdict.ok) {
        return { items: [], diagnostic: { ...baseDiagnostic, error: finalVerdict.reason } };
      }
      const res = await fetchUpstream(url, { timeoutMs: 7000 });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const items = parseCustomDanmakuPayload(await res.text(), provider.name);
      return {
        items,
        diagnostic: { ...baseDiagnostic, ok: true, count: items.length, latencyMs: Date.now() - start },
      };
    }

    if (provider.type === 'direct-template') {
      const url = fillDanmakuTemplate(provider.url, params);
      const headers = {
        Accept: 'application/json',
        'User-Agent': 'LibreTV/3.1',
        ...(provider.headers ?? {}),
      };
      // 与 /api/admin/danmaku/test 保持一致：先校验展开后的最终 URL
      const finalVerdict = await checkUpstreamAllowed(url);
      if (!finalVerdict.ok) {
        return { items: [], diagnostic: { ...baseDiagnostic, error: finalVerdict.reason } };
      }
      const res = await fetchUpstream(url, { timeoutMs: 7000, headers });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      // 兼容 JSON 与 B站 XML：统一按文本解析
      const items = parseCustomDanmakuPayload(await res.text(), provider.name);
      return {
        items,
        diagnostic: { ...baseDiagnostic, ok: true, count: items.length, latencyMs: Date.now() - start },
      };
    }

    // dandan-compat
    const base = provider.url.replace(/\/+$/, '');
    const searchTitle = cleanDanmakuSearchTitle(params.title) || params.title.trim();
    let episodeId = params.episodeId;
    let matchedAnimeTitle: string | undefined;
    let matchedEpisodeTitle: string | undefined;

    if (!episodeId) {
      const searchUrl = `${base}/api/v2/search/episodes?anime=${encodeURIComponent(searchTitle)}`;
      const raw = await fetchDandanJson(searchUrl, provider, store);
      const animes: DandanSearchAnimeRaw[] = normalizeDandanSearchResponse(raw);
      const norm = normalizeTitle(params.title);
      const sorted = [...animes].sort((a, b) => {
        const aScore = similarity(normalizeTitle(a.animeTitle ?? ''), norm);
        const bScore = similarity(normalizeTitle(b.animeTitle ?? ''), norm);
        return bScore - aScore;
      });
      for (const anime of sorted) {
        if (!anime.episodes || anime.episodes.length === 0) continue;
        const ep = pickEpisodeByTitle(
          anime.episodes.map((e) => ({ episodeTitle: e.episodeTitle ?? '', episodeId: e.episodeId })),
          params.episode
        );
        if (ep?.episodeId) {
          episodeId = ep.episodeId;
          matchedAnimeTitle = anime.animeTitle;
          matchedEpisodeTitle = ep.episodeTitle;
          break;
        }
      }
    }

    if (!episodeId) {
      return {
        items: [],
        diagnostic: { ...baseDiagnostic, error: '未匹配到该剧集' },
      };
    }

    const commentUrl = `${base}/api/v2/comment/${episodeId}?withRelated=true&chConvert=1`;
    const commentRaw = await fetchDandanJson(commentUrl, provider, store);
    const items = parseDandanplayComments(commentRaw, provider.name);
    return {
      items,
      diagnostic: { ...baseDiagnostic, ok: true, count: items.length, latencyMs: Date.now() - start },
      matchedAnimeTitle,
      matchedEpisodeTitle,
      episodeId,
    };
  } catch (err) {
    return {
      items: [],
      diagnostic: {
        ...baseDiagnostic,
        error: err instanceof Error ? err.message : '请求失败',
        latencyMs: Date.now() - start,
      },
    };
  }
}

function similarity(text: string, target: string): number {
  if (!text || !target) return 0;
  if (text === target) return 3;
  if (text.includes(target) || target.includes(text)) return 2;
  return 0;
}

/**
 * GET /api/danmaku
 * - action=search&title=...：返回候选弹幕剧集列表（遍历所有已启用的 dandan-compat 源）
 * - 默认：按 title + episode 或显式 episodeId 聚合所有已启用弹幕源，去重并缓存
 */
export async function GET(req: Request) {
  const guarded = guardRequest(req);
  if (guarded) return guarded;

  const { searchParams } = new URL(req.url);
  const action = searchParams.get('action') || 'comments';
  const title = (searchParams.get('title') || '').trim();
  const episode = Math.max(1, parseInt(searchParams.get('episode') || '1', 10) || 1);
  const explicitEpisodeId = parseInt(searchParams.get('episodeId') || '0', 10) || 0;
  const danmakuId = (searchParams.get('danmakuId') || '').trim();
  const mediaUrl = (searchParams.get('mediaUrl') || '').trim();

  const store = readServerStore();
  const allProviders = store.danmakuConfig?.providers ?? [];
  const providers = allProviders
    .filter((p) => p.enabled && /^https?:\/\//i.test(p.url || ''))
    .sort((a, b) => a.priority - b.priority);
  const hasPublicCatalogProvider = providers.some((p) => p.type === 'dandan-compat');
  const needBindMediaUrl = !mediaUrl && !danmakuId && !explicitEpisodeId && !hasPublicCatalogProvider;
  const baseMeta: DanmakuMeta = {
    configuredProviders: allProviders.length,
    enabledProviders: providers.length,
    hasPublicCatalogProvider,
    needBindMediaUrl,
  };

  if (action === 'search') {
    if (!title) return NextResponse.json({ animes: [], meta: baseMeta });
    const compat = providers.filter((p) => p.type === 'dandan-compat');
    if (compat.length === 0) {
      return NextResponse.json({
        animes: [],
        hint: 'no_catalog_provider',
        meta: { ...baseMeta, hint: 'no_catalog_provider' as const },
      });
    }
    const results = await Promise.all(
      compat.map(async (provider) => {
        try {
          const base = provider.url.replace(/\/+$/, '');
          const url = `${base}/api/v2/search/episodes?anime=${encodeURIComponent(cleanDanmakuSearchTitle(title) || title)}`;
          const verdict = await checkUpstreamAllowed(url);
          if (!verdict.ok) return [];
          const raw = await fetchDandanJson(url, provider, store, req.signal);
          return normalizeDandanSearchResponse(raw).map((a) => ({
            ...a,
            providerId: provider.id,
            providerName: provider.name,
          }));
        } catch {
          return [];
        }
      })
    );
    const animes = results.flat();
    return NextResponse.json({
      animes,
      hint: animes.length > 0 ? 'ok' : 'no_results',
      meta: { ...baseMeta, hint: animes.length > 0 ? ('ok' as const) : ('no_results' as const) },
    });
  }

  if (!title && !explicitEpisodeId && !danmakuId && !mediaUrl) {
    return NextResponse.json({ error: '缺少 title 或 episodeId 参数' }, { status: 400 });
  }

  const zxzVideoId = computeZxzDanmakuId({ title, episode, danmakuId, mediaUrl });
  const customSuffix = danmakuId || mediaUrl ? `:${danmakuId || mediaUrl}` : '';
  const cacheKey = danmakuCacheKey(
    `comments:${explicitEpisodeId || `${normalizeTitle(title)}:${episode}`}${customSuffix}`
  );
  const cached = getCache<DanmakuCommentsResult>(cacheKey);
  if (cached) return NextResponse.json(cached);

  const blockedWords = store.danmakuConfig?.blockedWords ?? [];

  if (providers.length === 0) {
    const result: DanmakuCommentsResult = {
      comments: [],
      sources: [],
      totalRaw: 0,
      totalDeduped: 0,
      diagnostics: [{ providerName: '未配置', ok: false, count: 0, error: '未配置可用弹幕源，请在后台添加' }],
      meta: { ...baseMeta, hint: hasPublicCatalogProvider ? 'no_results' : 'no_catalog_provider' },
    };
    return NextResponse.json(result);
  }

  const rawItems: DanmakuItem[] = [];
  const sources = new Set<string>();
  const diagnostics: DanmakuDiagnostic[] = [];
  let matchedAnimeTitle: string | undefined;
  let matchedEpisodeTitle: string | undefined;
  let resolvedEpisodeId: number | undefined = explicitEpisodeId || undefined;

  const outcomes = await Promise.all(
    providers.map((provider) =>
      fetchFromProvider(provider, { title, episode, episodeId: resolvedEpisodeId, zxzVideoId }, store).then((outcome) => ({
        provider,
        outcome,
      }))
    )
  );

  for (const { provider, outcome } of outcomes) {
    diagnostics.push(outcome.diagnostic);
    if (outcome.items.length > 0) {
      sources.add(provider.name);
      rawItems.push(...outcome.items);
    }
    if (!matchedAnimeTitle && outcome.matchedAnimeTitle) matchedAnimeTitle = outcome.matchedAnimeTitle;
    if (!matchedEpisodeTitle && outcome.matchedEpisodeTitle) matchedEpisodeTitle = outcome.matchedEpisodeTitle;
    if (!resolvedEpisodeId && outcome.episodeId) resolvedEpisodeId = outcome.episodeId;
  }

  const deduped = dedupeDanmaku(rawItems, blockedWords);
  const result: DanmakuCommentsResult = {
    comments: deduped,
    sources: Array.from(sources),
    matchedAnimeTitle,
    matchedEpisodeTitle,
    episodeId: resolvedEpisodeId,
    zxzVideoId,
    totalRaw: rawItems.length,
    totalDeduped: deduped.length,
    diagnostics,
    meta: {
      ...baseMeta,
      hint:
        deduped.length > 0
          ? 'ok'
          : needBindMediaUrl
            ? 'bind_media_url'
            : hasPublicCatalogProvider
              ? 'no_results'
              : 'no_catalog_provider',
    },
  };

  // 只有真正拿到弹幕才长缓存；空结果短缓存，保证后台改完配置很快生效
  setCache(
    cacheKey,
    result,
    deduped.length > 0 ? DANMAKU_CACHE_TTL_MS : DANMAKU_EMPTY_CACHE_TTL_MS
  );
  return NextResponse.json(result);
}

