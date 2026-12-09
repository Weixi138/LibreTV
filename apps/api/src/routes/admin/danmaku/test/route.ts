import { NextResponse } from 'next/server';
import { guardAdminRequest } from '@/lib/api-guard';
import { fetchUpstream, fetchUpstreamJson } from '@/lib/fetch-utils';
import { checkUpstreamAllowed } from '@/lib/ssrf';
import {
  decryptApiKey,
  readServerStore,
  updateServerStore,
  type DanmakuProvider,
  type ServerStoreData,
} from '@/lib/server-store';
import {
  cleanDanmakuSearchTitle,
  fillDanmakuTemplate,
  normalizeDandanSearchResponse,
  parseCustomDanmakuPayload,
  parseDandanplayComments,
  pickEpisodeByTitle,
} from '@/lib/danmaku';
import { buildDandanAuthHeaders } from '@/lib/danmaku-sign';
import { computeZxzDanmakuId } from '@/lib/danmaku-zxz';

export const runtime = 'nodejs';

interface TestBody {
  providerId?: string;
  /** 允许前端直接传入尚未保存的表单配置进行预检 */
  provider?: Partial<DanmakuProvider> & { appSecret?: string };
  title?: string;
  episode?: number;
}

/** 拉取弹幕计数（dandan-compat / direct-template / xml-url 共用） */
async function probeProvider(
  provider: DanmakuProvider & { appSecret?: string },
  title: string,
  episode: number,
  store: ServerStoreData
): Promise<{ count: number; latencyMs: number; error?: string }> {
  const start = Date.now();
  const verdict = await checkUpstreamAllowed(provider.url);
  if (!verdict.ok) return { count: 0, latencyMs: 0, error: verdict.reason };

  const headers = {
    Accept: 'application/json',
    'User-Agent': 'LibreTV/3.1',
    ...(provider.headers ?? {}),
  };

  try {
    if (provider.type === 'zxz-danmuku') {
      const base = provider.url.replace(/\/+$/, '');
      const zxzId = computeZxzDanmakuId({ title, episode });
      const url = `${base}/?mode=artplayer&type=json&id=${encodeURIComponent(zxzId)}`;
      const finalVerdict = await checkUpstreamAllowed(url);
      if (!finalVerdict.ok) return { count: 0, latencyMs: 0, error: finalVerdict.reason };
      const res = await fetchUpstream(url, { timeoutMs: 8000, headers });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const items = parseCustomDanmakuPayload(await res.text(), provider.name);
      return { count: items.length, latencyMs: Date.now() - start };
    }

    if (provider.type === 'xml-url' || provider.type === 'direct-template') {
      const url = fillDanmakuTemplate(provider.url, { title, episode });
      const res = await fetchUpstream(url, { timeoutMs: 8000, headers });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const items = parseCustomDanmakuPayload(await res.text(), provider.name);
      return { count: items.length, latencyMs: Date.now() - start };
    }

    // dandan-compat
    const base = provider.url.replace(/\/+$/, '');
    const secret = provider.appSecret || decryptApiKey(provider.appSecretEncrypted ?? '', store);
    const searchUrl = `${base}/api/v2/search/episodes?anime=${encodeURIComponent(
      cleanDanmakuSearchTitle(title) || title
    )}`;
    const searchRaw = await fetchUpstreamJson<unknown>(searchUrl, {
      timeoutMs: 8000,
      headers: { ...headers, ...buildDandanAuthHeaders(provider.appId, secret, searchUrl, Date.now()) },
    });
    const animes = normalizeDandanSearchResponse(searchRaw);
    const first = animes.find((a) => (a.episodes ?? []).length > 0);
    const ep = first ? pickEpisodeByTitle(
      (first.episodes ?? []).map((e) => ({ episodeTitle: e.episodeTitle ?? '', episodeId: e.episodeId })),
      episode
    ) : undefined;
    if (!ep?.episodeId) {
      return { count: 0, latencyMs: Date.now() - start, error: '未匹配到该剧集' };
    }
    const commentUrl = `${base}/api/v2/comment/${ep.episodeId}?withRelated=true&chConvert=1`;
    const commentRaw = await fetchUpstreamJson<unknown>(commentUrl, {
      timeoutMs: 8000,
      headers: { ...headers, ...buildDandanAuthHeaders(provider.appId, secret, commentUrl, Date.now()) },
    });
    const items = parseDandanplayComments(commentRaw, provider.name);
    return { count: items.length, latencyMs: Date.now() - start };
  } catch (err) {
    return {
      count: 0,
      latencyMs: Date.now() - start,
      error: err instanceof Error ? err.message : '请求失败',
    };
  }
}

/** POST /api/admin/danmaku/test：对单个弹幕源真实测活并回写健康状态 */
export async function POST(req: Request) {
  const auth = guardAdminRequest(req);
  if (auth.error) return auth.error;

  let body: TestBody;
  try {
    body = (await req.json()) as TestBody;
  } catch {
    return NextResponse.json({ error: '请求格式错误' }, { status: 400 });
  }

  const title = (body.title || '葬送的芙莉莲').trim().slice(0, 60);
  const episode = Math.max(1, Math.min(9999, Number(body.episode) || 1));

  const store = readServerStore();
  const stored = body.providerId
    ? store.danmakuConfig.providers.find((p) => p.id === body.providerId)
    : undefined;
  const candidate: (DanmakuProvider & { appSecret?: string }) | undefined = stored
    ? { ...stored }
    : body.provider && body.provider.url && /^https?:\/\//i.test(body.provider.url)
      ? {
          id: body.provider.id || 'preview',
          name: body.provider.name || '待保存弹幕源',
          type: body.provider.type || 'dandan-compat',
          url: body.provider.url,
          appId: body.provider.appId,
          headers: body.provider.headers,
          appSecret: body.provider.appSecret,
          priority: body.provider.priority ?? 10,
          enabled: body.provider.enabled !== false,
        }
      : undefined;

  if (!candidate) {
    return NextResponse.json({ ok: false, count: 0, error: '弹幕源不存在或接口地址无效' }, { status: 400 });
  }

  const result = await probeProvider(candidate, title, episode, store);

  // 仅对已保存源回写健康状态
  if (stored) {
    updateServerStore((draft) => {
      const target = draft.danmakuConfig.providers.find((p) => p.id === stored.id);
      if (!target) return;
      target.lastCheckedAt = Date.now();
      target.lastOk = !result.error;
      target.lastCount = result.count;
      target.latencyMs = result.latencyMs;
      target.lastError = result.error;
    });
  }

  return NextResponse.json({
    ok: !result.error,
    count: result.count,
    latencyMs: result.latencyMs,
    error: result.error,
    title,
    episode,
  });
}