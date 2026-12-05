import { NextResponse } from 'next/server';
import { guardAdminRequest } from '@/lib/api-guard';
import { checkLiveUrlAllowed, checkUpstreamAllowed, runWithSSRFProtection } from '@/lib/ssrf';
import {
  encryptApiKey,
  getAllAdminLiveSources,
  getAllAdminVodSources,
  maskApiKey,
  readServerStore,
  toPublicPrivateSource,
  updateServerStore,
  type AdminLiveSource,
  type AdminVodSource,
  type PrivateMediaSource,
} from '@/lib/server-store';
import { probePrivateSource } from '@/lib/alist-source';

export const runtime = 'nodejs';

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

/** GET /api/admin/sources */
export async function GET(req: Request) {
  const auth = guardAdminRequest(req);
  if (auth.error) return auth.error;

  const store = readServerStore();
  return NextResponse.json({
    sourcesConfigured: store.sourcesConfigured,
    liveSourcesConfigured: store.liveSourcesConfigured,
    sources: getAllAdminVodSources(),
    liveSources: getAllAdminLiveSources(),
    privateSources: store.privateSources.map(toPublicPrivateSource),
    subscriptions: store.subscriptions,
  });
}

/** PUT /api/admin/sources：保存全局影视/短剧/直播源 */
export async function PUT(req: Request) {
  const auth = guardAdminRequest(req);
  if (auth.error) return auth.error;

  let body: {
    sources?: AdminVodSource[];
    liveSources?: AdminLiveSource[];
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
          category: s.category === 'short' ? 'short' : 'vod',
          enabled: s.enabled !== false,
          latencyMs: s.latencyMs,
          lastCheckedAt: s.lastCheckedAt,
          lastOk: s.lastOk,
          lastError: s.lastError,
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
            secretEncrypted: plainSecret ? encryptApiKey(plainSecret) : prev?.secretEncrypted,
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

  return NextResponse.json({
    success: true,
    sources: getAllAdminVodSources(),
    liveSources: getAllAdminLiveSources(),
    privateSources: readServerStore().privateSources.map(toPublicPrivateSource),
  });
}

/** POST /api/admin/sources：一键全量测活 */
export async function POST(req: Request) {
  const auth = guardAdminRequest(req);
  if (auth.error) return auth.error;

  const vodSources = getAllAdminVodSources();
  const liveSources = getAllAdminLiveSources();
  const privateSources = readServerStore().privateSources;

  const [vodResults, liveResults, privResults] = await Promise.all([
    Promise.all(vodSources.map(async (s) => ({ key: s.key, ...(await probeVodUrl(s.url)) }))),
    Promise.all(liveSources.map(async (s) => ({ key: s.key, ...(await probeLiveUrl(s.url)) }))),
    Promise.all(privateSources.map(async (s) => ({ key: s.key, ...(await probePrivateSource(s)) }))),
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
  });
}
