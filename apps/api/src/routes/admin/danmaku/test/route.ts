import { NextResponse } from 'next/server';
import { guardAdminRequest } from '@/lib/api-guard';
import { fetchUpstream, fetchUpstreamJson } from '@/lib/fetch-utils';
import { checkUpstreamAllowed, isAllowedInternalDanmakuUrl } from '@/lib/ssrf';
import {
  decryptApiKey,
  getEffectiveDanmakuProviders,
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
  // 内部侧车（DANMAKU_INTERNAL_URL 精确 origin）按白名单放行，其余一律严格校验
  const internalSidecar = isAllowedInternalDanmakuUrl(provider.url);
  if (!internalSidecar) {
    const verdict = await checkUpstreamAllowed(provider.url);
    if (!verdict.ok) return { count: 0, latencyMs: 0, error: verdict.reason };
  }

  const headers = {
    Accept: 'application/json',
    'User-Agent': 'LibreTV/3.1',
    ...(provider.headers ?? {}),
  };

  /** 逐跳校验之外，把内网放行严格限定在精确匹配的内部侧车 origin 上 */
  const allowPrivateFor = (url: string) => isAllowedInternalDanmakuUrl(url);

  try {
    if (provider.type === 'zxz-danmuku') {
      const base = provider.url.replace(/\/+$/, '');
      const zxzId = computeZxzDanmakuId({ title, episode });
      const url = `${base}/?mode=artplayer&type=json&id=${encodeURIComponent(zxzId)}`;
      if (!allowPrivateFor(url)) {
        const finalVerdict = await checkUpstreamAllowed(url);
        if (!finalVerdict.ok) return { count: 0, latencyMs: 0, error: finalVerdict.reason };
      }
      const res = await fetchUpstream(url, {
        timeoutMs: 8000,
        headers,
        allowPrivate: allowPrivateFor(url),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const items = parseCustomDanmakuPayload(await res.text(), provider.name);
      return { count: items.length, latencyMs: Date.now() - start };
    }

    if (provider.type === 'xml-url' || provider.type === 'direct-template') {
      const url = fillDanmakuTemplate(provider.url, { title, episode });
      if (!allowPrivateFor(url)) {
        const verdict = await checkUpstreamAllowed(url);
        if (!verdict.ok) return { count: 0, latencyMs: 0, error: verdict.reason };
      }
      const res = await fetchUpstream(url, {
        timeoutMs: 8000,
        headers,
        allowPrivate: allowPrivateFor(url),
      });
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
    const allowPrivate = allowPrivateFor(searchUrl);
    if (!allowPrivate) {
      const verdict = await checkUpstreamAllowed(searchUrl);
      if (!verdict.ok) return { count: 0, latencyMs: 0, error: verdict.reason };
    }
    const searchRaw = await fetchUpstreamJson<unknown>(searchUrl, {
      timeoutMs: 8000,
      allowPrivate,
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
      allowPrivate: allowPrivateFor(commentUrl),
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
  // 与 /api/danmaku 同一口径：url 为空的自建 dandan-compat 源回落到
  // DANMAKU_INTERNAL_URL / DEFAULT_DANMAKU_API_URL，后台测活结果才代表真实运行态
  const stored = body.providerId
    ? getEffectiveDanmakuProviders(store).find((p) => p.id === body.providerId)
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