import { NextResponse } from 'next/server';
import { guardAdminRequest } from '@/lib/api-guard';
import { checkLiveUrlAllowed, checkUpstreamAllowed, isValidProxyUrl, runWithSSRFProtection } from '@/lib/ssrf';
import { fetchUpstream } from '@/lib/fetch-utils';
import { describeParseStats, parseSubscriptionJson, parseSubscriptionPayload, withSkipped } from '@/lib/tvbox-parser';
import { normalizeSubscriptionUrl } from '@/lib/source-list';
import {
  encryptApiKey,
  getAllAdminLiveSources,
  getAllAdminVodSources,
  getEffectiveSubscriptions,
  maskApiKey,
  readServerStore,
  toPublicPrivateSource,
  updateServerStore,
  type AdminLiveSource,
  type AdminSubscription,
  type AdminVodSource,
  type PrivateMediaSource,
} from '@/lib/server-store';
import { normalizeVodSourceCategory } from '@libretv/shared';
import { probePrivateSource } from '@/lib/alist-source';
import { clearWeeklyCache } from '@/lib/weekly';
import { clearAnimeCache } from '@/lib/anime';

export const runtime = 'nodejs';

const SHORT_SOURCE_RE = /(短剧|微短剧|竖屏|duanju|short)/i;

async function runWithConcurrency<T, R>(items: T[], limit: number, worker: (item: T) => Promise<R>): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let cursor = 0;
  const run = async () => {
    while (cursor < items.length) {
      const idx = cursor++;
      results[idx] = await worker(items[idx]);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, () => run()));
  return results;
}

async function probeVodUrl(url: string): Promise<{ ok: boolean; ms: number; error?: string }> {
  const verdict = await checkUpstreamAllowed(url);
  if (!verdict.ok) return { ok: false, ms: 0, error: verdict.reason };

  const start = Date.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8_000);
  try {
    const sep = url.includes('?') ? '&' : '?';
    const testUrl = `${url}${sep}ac=list&wd=test`;
    const res = await runWithSSRFProtection({}, () =>
      fetch(testUrl, { signal: controller.signal, headers: { Accept: 'application/json' } })
    );
    const ms = Date.now() - start;
    if (!res.ok) return { ok: false, ms, error: `HTTP ${res.status}` };
    return { ok: true, ms };
  } catch (err) {
    return {
      ok: false,
      ms: Date.now() - start,
      error: err instanceof Error ? (err.name === 'AbortError' ? '超时' : err.message) : '失败',
    };
  } finally {
    clearTimeout(timer);
  }
}

async function probeLiveUrl(url: string): Promise<{ ok: boolean; ms: number; error?: string }> {
  const verdict = await checkLiveUrlAllowed(url);
  if (!verdict.ok) return { ok: false, ms: 0, error: verdict.reason };

  const start = Date.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8_000);
  try {
    const res = await runWithSSRFProtection({ allowPrivate: true }, () =>
      fetch(url, { signal: controller.signal })
    );
    const ms = Date.now() - start;
    if (!res.ok) return { ok: false, ms, error: `HTTP ${res.status}` };
    return { ok: true, ms };
  } catch (err) {
    return {
      ok: false,
      ms: Date.now() - start,
      error: err instanceof Error ? (err.name === 'AbortError' ? '超时' : err.message) : '失败',
    };
  } finally {
    clearTimeout(timer);
  }
}

function getAllAdminSubscriptions(): AdminSubscription[] {
  const store = readServerStore();
  if (store.subscriptionsConfigured) return store.subscriptions;
  return getEffectiveSubscriptions().map((s) => ({ ...s, enabled: true }));
}

function parsePlainLines(rawText: string): {
  sources: Array<{ name: string; url: string; isAdult?: boolean }>;
  liveSources: Array<{ name: string; url: string }>;
} {
  const sources: Array<{ name: string; url: string; isAdult?: boolean }> = [];
  const liveSources: Array<{ name: string; url: string }> = [];
  const lines = rawText.split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !l.startsWith('#'));

  for (const line of lines) {
    const urlMatch = line.match(/https?:\/\/[^\s,，|]+/);
    if (!urlMatch) continue;
    const url = urlMatch[0].trim();
    const before = line.slice(0, urlMatch.index).replace(/[,，|\t:\-]+$/, '').trim();
    let name = before;
    if (!name) {
      try {
        name = new URL(url).hostname;
      } catch {
        name = '未命名源';
      }
    }
    if (/\.m3u8?(\?|$)/i.test(url) || /iptv|live/i.test(url) && !/provide\/vod/i.test(url)) {
      liveSources.push({ name, url });
    } else {
      sources.push({ name, url });
    }
  }
  return { sources, liveSources };
}

/** GET /api/admin/sources */
export async function GET(req: Request) {
  const auth = guardAdminRequest(req);
  if (auth.error) return auth.error;

  const store = readServerStore();
  return NextResponse.json({
    sourcesConfigured: store.sourcesConfigured,
    liveSourcesConfigured: store.liveSourcesConfigured,
    subscriptionsConfigured: store.subscriptionsConfigured,
    sources: getAllAdminVodSources(),
    liveSources: getAllAdminLiveSources(),
    privateSources: store.privateSources.map(toPublicPrivateSource),
    subscriptions: getAllAdminSubscriptions(),
  });
}

/** PUT /api/admin/sources：保存全局影视/短剧/直播/私人源与全局订阅 */
export async function PUT(req: Request) {
  const auth = guardAdminRequest(req);
  if (auth.error) return auth.error;

  let body: {
    sources?: AdminVodSource[];
    liveSources?: AdminLiveSource[];
    subscriptions?: AdminSubscription[];
    privateSources?: Array<{
      key?: string;
      name: string;
      type: 'alist' | 'webdav';
      baseUrl: string;
      rootPath?: string;
      username?: string;
      secret?: string;
      enabled?: boolean;
    }>;
  };
  try {
    body = (await req.json()) as typeof body;
  } catch {
    return NextResponse.json({ error: '请求格式错误' }, { status: 400 });
  }

  updateServerStore((draft) => {
    if (Array.isArray(body.sources)) {
      draft.sourcesConfigured = true;
      draft.sources = body.sources
        .filter((s) => s && typeof s.name === 'string' && typeof s.url === 'string' && /^https?:\/\//.test(s.url.trim()))
        .map((s, idx) => ({
          key: s.key?.trim() || `adm_${idx}`,
          name: s.name.trim(),
          url: s.url.trim().replace(/\/+$/, ''),
          detail: s.detail?.trim() || undefined,
          isAdult: Boolean(s.isAdult),
          category: normalizeVodSourceCategory(s.category),
          tags: Array.isArray(s.tags) ? s.tags.filter((t): t is string => typeof t === 'string') : [],
          weight: Number.isFinite(s.weight) ? Math.min(100, Math.max(1, Number(s.weight))) : 50,
          healthScore: Number.isFinite(s.healthScore) ? Math.min(100, Math.max(0, Number(s.healthScore))) : 100,
          enabled: s.enabled !== false,
          autoDisabled: s.autoDisabled === true,
          autoDisabledReason: s.autoDisabledReason,
          autoDisabledPreviousWeight: s.autoDisabledPreviousWeight,
          aiClassified: s.aiClassified === true,
          aiConfidence: Number.isFinite(s.aiConfidence)
            ? Math.min(100, Math.max(0, Number(s.aiConfidence)))
            : undefined,
          aiSummary: s.aiSummary,
          latencyMs: s.latencyMs,
          lastCheckedAt: s.lastCheckedAt,
          lastOk: s.lastOk,
          failStreak: s.failStreak,
          lastError: s.lastError,
          samplePlayable: s.samplePlayable,
        }));
    }
    if (Array.isArray(body.liveSources)) {
      draft.liveSourcesConfigured = true;
      draft.liveSources = body.liveSources
        .filter((s) => s && typeof s.name === 'string' && typeof s.url === 'string' && /^https?:\/\//.test(s.url.trim()))
        .map((s, idx) => ({
          key: s.key?.trim() || `live_${idx}`,
          name: s.name.trim(),
          url: s.url.trim(),
          epg: s.epg?.trim() || undefined,
          enabled: s.enabled !== false,
          latencyMs: s.latencyMs,
          lastCheckedAt: s.lastCheckedAt,
          lastOk: s.lastOk,
          lastError: s.lastError,
        }));
    }
    if (Array.isArray(body.subscriptions)) {
      draft.subscriptionsConfigured = true;
      const seen = new Set<string>();
      draft.subscriptions = body.subscriptions
        .filter((s) => s && typeof s.url === 'string' && /^https?:\/\//.test(s.url.trim()))
        .map((s) => ({
          url: normalizeSubscriptionUrl(s.url),
          name: s.name?.trim() || undefined,
          refreshDays: typeof s.refreshDays === 'number' && s.refreshDays > 0 ? Math.min(90, Math.round(s.refreshDays)) : undefined,
          enabled: s.enabled !== false,
        }))
        .filter((s) => {
          if (seen.has(s.url)) return false;
          seen.add(s.url);
          return true;
        });
    }
    if (Array.isArray(body.privateSources)) {
      const prevMap = new Map(draft.privateSources.map((p) => [p.key, p]));
      draft.privateSources = body.privateSources
        .filter((p) => p && typeof p.name === 'string' && typeof p.baseUrl === 'string' && /^https?:\/\//.test(p.baseUrl.trim()))
        .map((p, idx): PrivateMediaSource => {
          const key = p.key?.trim() || `priv_${idx}_${Date.now()}`;
          const prev = prevMap.get(key);
          const plainSecret = typeof p.secret === 'string' && p.secret.trim() ? p.secret.trim() : '';
          return {
            key,
            name: p.name.trim(),
            type: p.type === 'webdav' ? 'webdav' : 'alist',
            baseUrl: p.baseUrl.trim().replace(/\/+$/, ''),
            rootPath: (p.rootPath || '/').trim() || '/',
            username: p.username?.trim() || undefined,
            secretEncrypted: plainSecret ? encryptApiKey(plainSecret, draft) : prev?.secretEncrypted,
            secretMasked: plainSecret ? maskApiKey(plainSecret) : prev?.secretMasked,
            enabled: p.enabled !== false,
            latencyMs: prev?.latencyMs,
            lastCheckedAt: prev?.lastCheckedAt,
            lastOk: prev?.lastOk,
            lastError: prev?.lastError,
          };
        });
    }
  });

  // 播放源集合变化后立即失效本周更新缓存，避免后台改源后仍展示旧聚合结果
  clearWeeklyCache();
  clearAnimeCache();

  return NextResponse.json({
    success: true,
    sources: getAllAdminVodSources(),
    liveSources: getAllAdminLiveSources(),
    privateSources: readServerStore().privateSources.map(toPublicPrivateSource),
    subscriptions: getAllAdminSubscriptions(),
  });
}

/** PATCH /api/admin/sources：从订阅链接或 JSON/文本批量导入全局数据源 */
export async function PATCH(req: Request) {
  const auth = guardAdminRequest(req);
  if (auth.error) return auth.error;

  let body: {
    url?: string;
    rawText?: string;
    saveAsSubscription?: boolean;
    importToGlobal?: boolean;
    refreshDays?: number;
  };
  try {
    body = (await req.json()) as typeof body;
  } catch {
    return NextResponse.json({ error: '请求格式错误' }, { status: 400 });
  }

  const subUrl = body.url?.trim() ? normalizeSubscriptionUrl(body.url) : '';
  const rawText = body.rawText?.trim() || '';
  if (!subUrl && !rawText) {
    return NextResponse.json({ error: '请提供订阅地址或待导入的 JSON / 文本内容' }, { status: 400 });
  }

  let text = rawText;
  if (subUrl) {
    if (!/^https?:\/\//.test(subUrl)) {
      return NextResponse.json({ error: '订阅地址需以 http:// 或 https:// 开头' }, { status: 400 });
    }
    const verdict = await checkUpstreamAllowed(subUrl);
    if (!verdict.ok) {
      return NextResponse.json({ error: verdict.reason }, { status: 403 });
    }
    try {
      const res = await fetchUpstream(subUrl, { timeoutMs: 10_000, headers: { Accept: 'application/json, text/plain, */*' } });
      if (!res.ok) {
        return NextResponse.json({ error: `订阅地址返回 HTTP ${res.status}` }, { status: 502 });
      }
      text = await res.text();
    } catch (err) {
      return NextResponse.json(
        { error: `订阅拉取失败：${err instanceof Error ? err.message : '网络异常'}` },
        { status: 502 }
      );
    }
  }

  let parsedName: string | undefined;
  let candidateVod: Array<{ name: string; url: string; detail?: string; isAdult?: boolean }> = [];
  let candidateLive: Array<{ name: string; url: string; epg?: string }> = [];
  let statsSummary: string | undefined;

  try {
    const parsed = parseSubscriptionPayload(parseSubscriptionJson(text));
    parsedName = parsed.name;
    candidateVod = parsed.sources;
    candidateLive = parsed.liveSources;
    const validVod = candidateVod.filter((s) => isValidProxyUrl(s.url));
    const checkedLive = await Promise.all(
      candidateLive.map(async (s) => {
        if (!(await checkLiveUrlAllowed(s.url)).ok) return null;
        if (s.epg && !(await checkLiveUrlAllowed(s.epg)).ok) return { ...s, epg: undefined };
        return s;
      })
    );
    const validLive = checkedLive.filter((s): s is NonNullable<typeof s> => s !== null);
    const dropped = candidateVod.length - validVod.length + (candidateLive.length - validLive.length);
    const finalStats = withSkipped(parsed.stats, 'invalidUrl', dropped);
    statsSummary = describeParseStats(finalStats, { includeSamples: false }) || undefined;
    candidateVod = validVod;
    candidateLive = validLive;
  } catch (jsonErr) {
    // 非 JSON 时尝试按行解析（名称,URL 或纯 URL 列表）
    if (subUrl) {
      return NextResponse.json(
        { error: jsonErr instanceof Error ? jsonErr.message : '订阅内容格式不正确' },
        { status: 400 }
      );
    }
    const plain = parsePlainLines(text);
    candidateVod = plain.sources.filter((s) => isValidProxyUrl(s.url));
    const checkedLive = await Promise.all(
      plain.liveSources.map(async (s) => ((await checkLiveUrlAllowed(s.url)).ok ? s : null))
    );
    candidateLive = checkedLive.filter((s): s is NonNullable<typeof s> => s !== null);
  }

  if (candidateVod.length === 0 && candidateLive.length === 0) {
    return NextResponse.json(
      { error: statsSummary ? `未解析出可用源：${statsSummary}` : '未解析出任何有效的影视源或直播源' },
      { status: 400 }
    );
  }

  const importToGlobal = body.importToGlobal !== false;
  const saveAsSubscription = Boolean(body.saveAsSubscription && subUrl);
  let addedVod = 0;
  let addedLive = 0;

  updateServerStore((draft) => {
    if (saveAsSubscription && subUrl) {
      const baseSubs = draft.subscriptionsConfigured ? draft.subscriptions : getAllAdminSubscriptions();
      draft.subscriptionsConfigured = true;
      const existingIdx = baseSubs.findIndex((s) => normalizeSubscriptionUrl(s.url) === subUrl);
      const nextSub: AdminSubscription = {
        url: subUrl,
        name: parsedName || baseSubs[existingIdx]?.name,
        refreshDays: body.refreshDays ?? baseSubs[existingIdx]?.refreshDays ?? 1,
        enabled: true,
      };
      if (existingIdx >= 0) {
        baseSubs[existingIdx] = nextSub;
      } else {
        baseSubs.push(nextSub);
      }
      draft.subscriptions = baseSubs;
    }

    if (importToGlobal) {
      if (candidateVod.length > 0) {
        const baseVod = draft.sourcesConfigured ? draft.sources : getAllAdminVodSources();
        draft.sourcesConfigured = true;
        const existingUrls = new Set(baseVod.map((s) => s.url.replace(/\/+$/, '')));
        const now = Date.now();
        candidateVod.forEach((item, idx) => {
          const cleanUrl = item.url.trim().replace(/\/+$/, '');
          if (existingUrls.has(cleanUrl)) return;
          existingUrls.add(cleanUrl);
          addedVod += 1;
          baseVod.push({
            key: `adm_imp_${now}_${idx}`,
            name: item.name.trim(),
            url: cleanUrl,
            detail: item.detail?.trim() || undefined,
            isAdult: Boolean(item.isAdult),
            category: SHORT_SOURCE_RE.test(`${item.name}${cleanUrl}`) ? 'short' : 'general',
            tags: [],
            weight: 50,
            healthScore: 100,
            enabled: true,
          });
        });
        draft.sources = baseVod;
      }

      if (candidateLive.length > 0) {
        const baseLive = draft.liveSourcesConfigured ? draft.liveSources : getAllAdminLiveSources();
        draft.liveSourcesConfigured = true;
        const existingUrls = new Set(baseLive.map((s) => s.url.trim()));
        const now = Date.now();
        candidateLive.forEach((item, idx) => {
          const cleanUrl = item.url.trim();
          if (existingUrls.has(cleanUrl)) return;
          existingUrls.add(cleanUrl);
          addedLive += 1;
          baseLive.push({
            key: `live_imp_${now}_${idx}`,
            name: item.name.trim(),
            url: cleanUrl,
            epg: item.epg?.trim() || undefined,
            enabled: true,
          });
        });
        draft.liveSources = baseLive;
      }
    }
  });

  if (importToGlobal) {
    clearWeeklyCache();
    clearAnimeCache();
  }

  return NextResponse.json({
    success: true,
    name: parsedName,
    parsedVod: candidateVod.length,
    parsedLive: candidateLive.length,
    addedVod,
    addedLive,
    statsSummary,
    sources: getAllAdminVodSources(),
    liveSources: getAllAdminLiveSources(),
    privateSources: readServerStore().privateSources.map(toPublicPrivateSource),
    subscriptions: getAllAdminSubscriptions(),
  });
}

/** POST /api/admin/sources：一键全量测活（限并发，避免 40+ 源打满连接） */
export async function POST(req: Request) {
  const auth = guardAdminRequest(req);
  if (auth.error) return auth.error;

  const vodSources = getAllAdminVodSources();
  const liveSources = getAllAdminLiveSources();
  const privateSources = readServerStore().privateSources;

  const [vodResults, liveResults, privResults] = await Promise.all([
    runWithConcurrency(vodSources, 8, async (s) => ({ key: s.key, ...(await probeVodUrl(s.url)) })),
    runWithConcurrency(liveSources, 4, async (s) => ({ key: s.key, ...(await probeLiveUrl(s.url)) })),
    runWithConcurrency(privateSources, 4, async (s) => ({ key: s.key, ...(await probePrivateSource(s)) })),
  ]);

  const now = Date.now();
  const vodMap = new Map(vodResults.map((r) => [r.key, r]));
  const liveMap = new Map(liveResults.map((r) => [r.key, r]));
  const privMap = new Map(privResults.map((r) => [r.key, r]));

  updateServerStore((draft) => {
    const baseVod = draft.sourcesConfigured ? draft.sources : vodSources;
    draft.sourcesConfigured = true;
    draft.sources = baseVod.map((s) => {
      const r = vodMap.get(s.key);
      if (!r) return s;
      return { ...s, latencyMs: r.ms, lastCheckedAt: now, lastOk: r.ok, lastError: r.error };
    });

    const baseLive = draft.liveSourcesConfigured ? draft.liveSources : liveSources;
    draft.liveSourcesConfigured = true;
    draft.liveSources = baseLive.map((s) => {
      const r = liveMap.get(s.key);
      if (!r) return s;
      return { ...s, latencyMs: r.ms, lastCheckedAt: now, lastOk: r.ok, lastError: r.error };
    });

    draft.privateSources = draft.privateSources.map((s) => {
      const r = privMap.get(s.key);
      if (!r) return s;
      return { ...s, latencyMs: r.ms, lastCheckedAt: now, lastOk: r.ok, lastError: r.error };
    });
  });

  return NextResponse.json({
    success: true,
    sources: getAllAdminVodSources(),
    liveSources: getAllAdminLiveSources(),
    privateSources: readServerStore().privateSources.map(toPublicPrivateSource),
    subscriptions: getAllAdminSubscriptions(),
  });
}
