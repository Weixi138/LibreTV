import { NextResponse } from 'next/server';
import { guardRequest } from '@/lib/api-guard';
import { fetchUpstream, fetchUpstreamJson, getCache, setCache } from '@/lib/fetch-utils';
import { checkUpstreamAllowed, isAllowedInternalDanmakuUrl } from '@/lib/ssrf';
import {
  decryptApiKey,
  getEffectiveDanmakuProviders,
  readServerStore,
  type DanmakuProvider,
  type ServerStoreData,
} from '@/lib/server-store';
import { normalizeTitle } from '@libretv/shared/cms-parser';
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
  type DanmakuMeta,
  type DandanSearchAnimeRaw,
} from '@libretv/shared/danmaku';
import { buildDandanAuthHeaders } from '@/lib/danmaku-sign';
import { computeZxzDanmakuId } from '@/lib/danmaku-zxz';
import {
  fetchPlatformDirectDanmaku,
  matchDandanEpisodeByMediaUrl,
  type DandanMatchCandidate,
} from '@/lib/danmaku-platforms';

const DANMAKU_CACHE_TTL_MS = 15 * 60 * 1000;
/** 空结果只短暂缓存，避免「刚配好源仍返回空」的错觉 */
const DANMAKU_EMPTY_CACHE_TTL_MS = 30 * 1000;

/** sources 展示上限：避免多源聚合后把侧栏撑爆 */
const MAX_SOURCES_DISPLAYED = 12;

/** 对外复用共享包的弹幕元信息定义，避免前后端各写一份而漂移 */
export type { DanmakuMeta } from '@libretv/shared/danmaku';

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

interface ProviderFetchParams {
  title: string;
  episode: number;
  episodeId?: number;
  zxzVideoId: string;
  /** 播放页绑定的外部平台链接（B站/腾讯/爱奇艺/优酷/芒果TV） */
  mediaUrl?: string;
}

interface ProviderFetchOutcome {
  items: DanmakuItem[];
  diagnostic: DanmakuDiagnostic;
  matchedAnimeTitle?: string;
  matchedEpisodeTitle?: string;
  episodeId?: number;
}

/**
 * 该 URL 是否就是 DANMAKU_INTERNAL_URL 精确指向的内部侧车。
 * 仅这种情况下才向 fetchUpstream 传 allowPrivate，其余一律走严格口径。
 */
function isInternalDanmakuTarget(url: string): boolean {
  return isAllowedInternalDanmakuUrl(url);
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
  return fetchUpstreamJson<unknown>(url, {
    timeoutMs: 7000,
    signal,
    headers,
    // 只有精确命中内部侧车 origin 时才放行内网；公网源行为丝毫不变
    allowPrivate: isInternalDanmakuTarget(url),
  });
}

/** dandan-compat 源是否可用（内部侧车按 origin 白名单放行，其余走全局 SSRF 尺子） */
async function checkProviderAllowed(url: string): Promise<{ ok: boolean; reason?: string }> {
  if (isInternalDanmakuTarget(url)) return { ok: true };
  const verdict = await checkUpstreamAllowed(url);
  return verdict.ok ? { ok: true } : { ok: false, reason: verdict.reason };
}

/**
 * 单源拉取：
 * - dandan-compat：search/episodes（或按绑定链接 match）→ comment/{episodeId}
 * - direct-template：{title}/{episode}/{episodeId}/{url} 模板
 * - xml-url：B站标准 XML
 */
async function fetchFromProvider(
  provider: DanmakuProvider,
  params: ProviderFetchParams,
  store: ServerStoreData
): Promise<ProviderFetchOutcome> {
  const start = Date.now();
  const baseDiagnostic = { providerName: provider.name, ok: false, count: 0 };
  if (!/^https?:\/\//i.test(provider.url || '')) {
    return { items: [], diagnostic: { ...baseDiagnostic, error: '未配置有效接口地址' } };
  }
  const verdict = await checkProviderAllowed(provider.url);
  if (!verdict.ok) {
    return { items: [], diagnostic: { ...baseDiagnostic, error: verdict.reason } };
  }

  try {
    if (provider.type === 'zxz-danmuku') {
      const base = provider.url.replace(/\/+$/, '');
      const url = `${base}/?mode=artplayer&type=json&id=${encodeURIComponent(params.zxzVideoId)}`;
      const finalVerdict = await checkProviderAllowed(url);
      if (!finalVerdict.ok) {
        return { items: [], diagnostic: { ...baseDiagnostic, error: finalVerdict.reason } };
      }
      const res = await fetchUpstream(url, {
        timeoutMs: 7000,
        allowPrivate: isInternalDanmakuTarget(url),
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
      const url = fillDanmakuTemplate(provider.url, { ...params, url: params.mediaUrl });
      // 模板展开后的最终 URL 可能被参数重定向到内网，必须重新校验
      const finalVerdict = await checkProviderAllowed(url);
      if (!finalVerdict.ok) {
        return { items: [], diagnostic: { ...baseDiagnostic, error: finalVerdict.reason } };
      }
      const res = await fetchUpstream(url, {
        timeoutMs: 7000,
        allowPrivate: isInternalDanmakuTarget(url),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const items = parseCustomDanmakuPayload(await res.text(), provider.name);
      return {
        items,
        diagnostic: { ...baseDiagnostic, ok: true, count: items.length, latencyMs: Date.now() - start },
      };
    }

    if (provider.type === 'direct-template') {
      const url = fillDanmakuTemplate(provider.url, { ...params, url: params.mediaUrl });
      const headers = {
        Accept: 'application/json',
        'User-Agent': 'LibreTV/3.1',
        ...(provider.headers ?? {}),
      };
      // 与 /api/admin/danmaku/test 保持一致：先校验展开后的最终 URL
      const finalVerdict = await checkProviderAllowed(url);
      if (!finalVerdict.ok) {
        return { items: [], diagnostic: { ...baseDiagnostic, error: finalVerdict.reason } };
      }
      const res = await fetchUpstream(url, {
        timeoutMs: 7000,
        headers,
        allowPrivate: isInternalDanmakuTarget(url),
      });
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

    // 绑定了外部平台链接时，先把链接透传给 danmu_api 的匹配能力：
    // 腾讯视频/爱奇艺/优酷/芒果TV 没有可直连的公开弹幕接口，这条路是主要命中来源
    if (!episodeId && params.mediaUrl) {
      // 与 fetchDandanJson 同口径：/api/v2/match 同样受弹弹play v2 签名校验约束，
      // 漏传鉴权头会让配了 appId/AppSecret 的源在这条路径上稳定 401（按片名搜索却正常）。
      const matchUrl = `${base}/api/v2/match`;
      const matchHeaders: Record<string, string> = {
        ...(provider.headers ?? {}),
        ...buildDandanAuthHeaders(
          provider.appId,
          decryptApiKey(provider.appSecretEncrypted ?? '', store),
          matchUrl,
          Date.now()
        ),
      };
      const matched: DandanMatchCandidate | null = await matchDandanEpisodeByMediaUrl({
        baseUrl: base,
        mediaUrl: params.mediaUrl,
        headers: matchHeaders,
        timeoutMs: 7000,
      });
      if (matched) {
        episodeId = matched.episodeId;
        matchedAnimeTitle = matched.animeTitle;
        matchedEpisodeTitle = matched.episodeTitle;
      }
    }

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
 * 汇总上游弹幕自带的平台/来源标识。
 * 弹弹play 把平台写在 `p` 段第 4 位（如 `[BiliBili]` / `[Tencent]` / `[Iqiyi]`），
 * 解析器已经落到 `item.source` 上，这里统一汇入 sources 供前端展示，
 * 让「全网弹幕」到底来自哪几个平台一目了然。
 */
function collectItemSources(items: DanmakuItem[], target: Set<string>): void {
  for (const item of items) {
    const label = (item.source || '').trim();
    if (label) target.add(label);
  }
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
  // 生效源：url 为空的 dandan-compat 自动回落到 DANMAKU_INTERNAL_URL / DEFAULT_DANMAKU_API_URL，
  // Docker 一键启动即可直接命中全网弹幕，无需先在后台手工填地址
  const allProviders = getEffectiveDanmakuProviders(store);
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
          const verdict = await checkProviderAllowed(url);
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

  if (providers.length === 0 && !mediaUrl) {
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

  // 绑定了外部平台链接时，内置直链解析与各弹幕源并行跑，互不阻塞
  const platformPromise = mediaUrl
    ? fetchPlatformDirectDanmaku({ mediaUrl }).catch(() => null)
    : Promise.resolve(null);

  const outcomes = await Promise.all(
    providers.map((provider) =>
      fetchFromProvider(
        provider,
        { title, episode, episodeId: resolvedEpisodeId, zxzVideoId, mediaUrl: mediaUrl || undefined },
        store
      ).then((outcome) => ({ provider, outcome }))
    )
  );

  for (const { provider, outcome } of outcomes) {
    diagnostics.push(outcome.diagnostic);
    if (outcome.items.length > 0) {
      sources.add(provider.name);
      // 保留上游携带的平台标识（弹弹play 的 [BiliBili] / [Tencent] / [Iqiyi] 等）
      collectItemSources(outcome.items, sources);
      rawItems.push(...outcome.items);
    }
    if (!matchedAnimeTitle && outcome.matchedAnimeTitle) matchedAnimeTitle = outcome.matchedAnimeTitle;
    if (!matchedEpisodeTitle && outcome.matchedEpisodeTitle) matchedEpisodeTitle = outcome.matchedEpisodeTitle;
    if (!resolvedEpisodeId && outcome.episodeId) resolvedEpisodeId = outcome.episodeId;
  }

  // 内置 B站直链解析结果合并进同一份原始池，统一走 dedupeDanmaku 去重
  const platformResult = await platformPromise;
  if (platformResult) {
    diagnostics.push(...platformResult.diagnostics);
    if (platformResult.items.length > 0) {
      collectItemSources(platformResult.items, sources);
      rawItems.push(...platformResult.items);
    }
  }

  const deduped = dedupeDanmaku(rawItems, blockedWords);
  const result: DanmakuCommentsResult = {
    comments: deduped,
    sources: Array.from(sources).slice(0, MAX_SOURCES_DISPLAYED),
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
