import { fetchUpstream, fetchUpstreamJson } from './fetch-utils';
import { checkUpstreamAllowed, isAllowedInternalDanmakuUrl } from './ssrf';
import {
  normalizeDandanSearchResponse,
  parseCustomDanmakuPayload,
  type DanmakuDiagnostic,
  type DanmakuItem,
} from '@libretv/shared/danmaku';

/**
 * 内置轻量主流平台直链弹幕解析器（无外部侧车时的兜底能力）。
 *
 * 分工刻意做得清楚：
 * - **B站**：链接里能直接拿到 `bvid` / `ep_id`，服务端自己解析 `cid` 后拉
 *   `comment.bilibili.com/{cid}.xml`，复用全站唯一的 B站 XML 解析器，不依赖任何第三方；
 * - **腾讯视频 / 爱奇艺 / 优酷 / 芒果TV**：官方没有稳定的公开只读弹幕接口，
 *   硬爬代价高且极易失效，因此这里不假装能直连，只在有 `dandan-compat` 源
 *   （自建 danmu_api）时把绑定的 `mediaUrl` 透传给它的匹配能力
 *   （`POST /api/v2/match`，官方弹弹play v2 协议里的「按文件名/URL 匹配」入口）。
 *
 * 安全不变量：本模块所有出网请求一律先过 `checkUpstreamAllowed`，
 * 统一走 `fetchUpstream` 的超时与逐跳安全跳转；绝不自行拼装放行开关。
 */

export type DanmakuPlatform = 'bilibili' | 'tencent' | 'iqiyi' | 'youku' | 'mgtv' | 'unknown';

export const DANMAKU_PLATFORM_LABEL: Record<DanmakuPlatform, string> = {
  bilibili: 'B站',
  tencent: '腾讯视频',
  iqiyi: '爱奇艺',
  youku: '优酷',
  mgtv: '芒果TV',
  unknown: '未知平台',
};

/** 各平台可命中的域名后缀（含裸域；evil-mgtv.com 这类拼装不会命中） */
const PLATFORM_HOST_SUFFIXES: Array<{ platform: Exclude<DanmakuPlatform, 'unknown'>; suffixes: string[] }> = [
  { platform: 'bilibili', suffixes: ['bilibili.com', 'b23.tv', 'acgvideo.com'] },
  { platform: 'tencent', suffixes: ['v.qq.com'] },
  { platform: 'iqiyi', suffixes: ['iqiyi.com'] },
  { platform: 'youku', suffixes: ['youku.com'] },
  { platform: 'mgtv', suffixes: ['mgtv.com'] },
];

const BILIBILI_HEADERS: Record<string, string> = {
  'User-Agent':
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36',
  Referer: 'https://www.bilibili.com/',
  Accept: 'application/json, text/plain, */*',
};

function hostMatches(hostname: string, suffix: string): boolean {
  const host = hostname.toLowerCase();
  return host === suffix || host.endsWith(`.${suffix}`);
}

/** 识别绑定链接所属平台；无法识别返回 unknown */
export function detectDanmakuPlatform(mediaUrl: string): DanmakuPlatform {
  let parsed: URL;
  try {
    parsed = new URL((mediaUrl || '').trim());
  } catch {
    return 'unknown';
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return 'unknown';
  for (const entry of PLATFORM_HOST_SUFFIXES) {
    if (entry.suffixes.some((suffix) => hostMatches(parsed.hostname, suffix))) return entry.platform;
  }
  return 'unknown';
}

/** 是否为需要透传给 danmu_api 匹配能力的主流平台链接 */
export function isMainstreamPlatformUrl(mediaUrl: string): boolean {
  return detectDanmakuPlatform(mediaUrl) !== 'unknown';
}

export interface BilibiliMediaRef {
  bvid?: string;
  aid?: number;
  epId?: number;
  /** 多 P 视频页码，从 1 开始 */
  page: number;
}

/**
 * 从 B站播放页链接里解析可用的标识：
 * - `bilibili.com/video/BV...`（含 `?p=N` 分 P、`bvid=` 查询参数、`av<数字>`）
 * - `bilibili.com/bangumi/play/ep...`
 * `ss`（整季）链接需要先查 season 再逐集匹配，成本与失配风险都高，这里不做。
 */
export function parseBilibiliMediaRef(mediaUrl: string): BilibiliMediaRef | null {
  let parsed: URL;
  try {
    parsed = new URL((mediaUrl || '').trim());
  } catch {
    return null;
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
  if (!hostMatches(parsed.hostname, 'bilibili.com') && !hostMatches(parsed.hostname, 'b23.tv')) {
    return null;
  }

  const rawPage = Number(parsed.searchParams.get('p') ?? '');
  const page = Number.isFinite(rawPage) && rawPage >= 1 ? Math.floor(rawPage) : 1;

  const epMatch = /\/bangumi\/play\/ep(\d+)/i.exec(parsed.pathname);
  if (epMatch) return { epId: Number(epMatch[1]), page };

  const bvMatch = /\/video\/(BV[0-9A-Za-z]+)/i.exec(parsed.pathname);
  if (bvMatch) return { bvid: bvMatch[1], page };

  const avMatch = /\/video\/av(\d+)/i.exec(parsed.pathname);
  if (avMatch) return { aid: Number(avMatch[1]), page };

  const bvParam = (parsed.searchParams.get('bvid') || '').trim();
  if (/^BV[0-9A-Za-z]+$/i.test(bvParam)) return { bvid: bvParam, page };

  const aidParam = Number(parsed.searchParams.get('aid') ?? '');
  if (Number.isFinite(aidParam) && aidParam > 0) return { aid: Math.floor(aidParam), page };

  return null;
}

/** 从 `/x/web-interface/view` 响应里取 cid（多 P 按页码取对应分 P） */
export function pickBilibiliViewCid(raw: unknown, page = 1): number | null {
  const data = (raw as { data?: unknown } | undefined)?.data;
  if (!data || typeof data !== 'object') return null;
  const pages = (data as { pages?: unknown }).pages;
  if (Array.isArray(pages) && pages.length > 0) {
    const index = Math.min(Math.max(1, Math.floor(page)), pages.length) - 1;
    const cid = Number((pages[index] as { cid?: unknown } | undefined)?.cid);
    if (Number.isFinite(cid) && cid > 0) return cid;
  }
  const cid = Number((data as { cid?: unknown }).cid);
  return Number.isFinite(cid) && cid > 0 ? cid : null;
}

/** 从 `/pgc/view/web/season` 响应里取指定 ep 的 cid */
export function pickBilibiliPgcCid(raw: unknown, epId?: number): number | null {
  const result = (raw as { result?: unknown } | undefined)?.result;
  if (!result || typeof result !== 'object') return null;
  const episodes = (result as { episodes?: unknown }).episodes;
  if (!Array.isArray(episodes) || episodes.length === 0) return null;
  const target = epId
    ? episodes.find((ep) => {
        if (!ep || typeof ep !== 'object') return false;
        const id = Number((ep as { ep_id?: unknown; epId?: unknown }).ep_id ?? (ep as { epId?: unknown }).epId);
        return Number.isFinite(id) && id === epId;
      })
    : undefined;
  const picked = target ?? episodes[0];
  const cid = Number((picked as { cid?: unknown } | undefined)?.cid);
  return Number.isFinite(cid) && cid > 0 ? cid : null;
}

const BILIBILI_CID_CACHE_TTL_MS = 10 * 60 * 1000;
const BILIBILI_CID_CACHE_MAX = 200;
const bilibiliCidCache = new Map<string, { cid: number; expiresAt: number }>();

/** 清空 B站 cid 短缓存（单测隔离用） */
export function clearBilibiliCidCache(): void {
  bilibiliCidCache.clear();
}

function readCidCache(key: string): number | null {
  const entry = bilibiliCidCache.get(key);
  if (!entry) return null;
  if (Date.now() > entry.expiresAt) {
    bilibiliCidCache.delete(key);
    return null;
  }
  return entry.cid;
}

function writeCidCache(key: string, cid: number): void {
  if (bilibiliCidCache.size >= BILIBILI_CID_CACHE_MAX) {
    const oldest = bilibiliCidCache.keys().next().value;
    if (oldest !== undefined) bilibiliCidCache.delete(oldest);
  }
  bilibiliCidCache.set(key, { cid, expiresAt: Date.now() + BILIBILI_CID_CACHE_TTL_MS });
}

/** 带 SSRF 校验的 B站公开 JSON 接口读取 */
async function fetchBilibiliJson(url: string, timeoutMs: number): Promise<unknown> {
  const verdict = await checkUpstreamAllowed(url);
  if (!verdict.ok) throw new Error(verdict.reason);
  return fetchUpstreamJson<unknown>(url, { timeoutMs, headers: BILIBILI_HEADERS });
}

/**
 * 解析 B站视频/番剧的 cid（拉取弹幕 XML 的必要前置）：
 * - 普通视频：`/x/web-interface/view?bvid=...` 或 `?aid=...`；
 * - 番剧：`/pgc/view/web/season?ep_id=...`。
 * 解析失败返回 null（调用方只把它当「该渠道不可用」写进 diagnostics）。
 */
export async function resolveBilibiliCid(
  ref: BilibiliMediaRef,
  options: { timeoutMs?: number } = {}
): Promise<number | null> {
  const timeoutMs = options.timeoutMs ?? 7000;
  const cacheKey = JSON.stringify(ref);
  const cached = readCidCache(cacheKey);
  if (cached !== null) return cached;

  try {
    let cid: number | null = null;
    if (ref.epId) {
      const raw = await fetchBilibiliJson(
        `https://api.bilibili.com/pgc/view/web/season?ep_id=${ref.epId}`,
        timeoutMs
      );
      cid = pickBilibiliPgcCid(raw, ref.epId);
    } else if (ref.bvid || ref.aid) {
      const query = ref.bvid
        ? `bvid=${encodeURIComponent(ref.bvid)}`
        : `aid=${Math.floor(Number(ref.aid))}`;
      const raw = await fetchBilibiliJson(`https://api.bilibili.com/x/web-interface/view?${query}`, timeoutMs);
      cid = pickBilibiliViewCid(raw, ref.page);
    }
    if (cid !== null) writeCidCache(cacheKey, cid);
    return cid;
  } catch {
    return null;
  }
}

/** 拉取并解析 `comment.bilibili.com/{cid}.xml`，复用现有 B站 XML 解析器 */
export async function fetchBilibiliDanmakuXml(
  cid: number,
  options: { timeoutMs?: number } = {}
): Promise<DanmakuItem[]> {
  const url = `https://comment.bilibili.com/${Math.floor(cid)}.xml`;
  const verdict = await checkUpstreamAllowed(url);
  if (!verdict.ok) throw new Error(verdict.reason);
  const res = await fetchUpstream(url, {
    timeoutMs: options.timeoutMs ?? 8000,
    headers: { ...BILIBILI_HEADERS, Accept: 'text/xml, text/plain, */*' },
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return parseCustomDanmakuPayload(await res.text(), DANMAKU_PLATFORM_LABEL.bilibili);
}

export interface PlatformDanmakuResult {
  platform: DanmakuPlatform;
  items: DanmakuItem[];
  diagnostics: DanmakuDiagnostic[];
}

/**
 * 按绑定的外部平台链接拉取直链弹幕。
 *
 * 只对 B站做真实解析；其余主流平台明确返回空（由 danmu_api 兼容源承担），
 * 不生成假的诊断条目，避免前端把「未接入」误读成「源故障」。
 */
export async function fetchPlatformDirectDanmaku(params: {
  mediaUrl: string;
  timeoutMs?: number;
}): Promise<PlatformDanmakuResult> {
  const mediaUrl = (params.mediaUrl || '').trim();
  const platform = detectDanmakuPlatform(mediaUrl);
  const base: PlatformDanmakuResult = { platform, items: [], diagnostics: [] };
  if (platform !== 'bilibili') return base;

  const diagnosticName = `${DANMAKU_PLATFORM_LABEL.bilibili}直链 XML`;
  const start = Date.now();
  const ref = parseBilibiliMediaRef(mediaUrl);
  if (!ref) {
    return {
      ...base,
      diagnostics: [
        {
          providerName: diagnosticName,
          ok: false,
          count: 0,
          error: '未能识别 B站视频号（仅支持 /video/BV... 与 /bangumi/play/ep...）',
          latencyMs: Date.now() - start,
        },
      ],
    };
  }

  const cid = await resolveBilibiliCid(ref, { timeoutMs: params.timeoutMs });
  if (cid === null) {
    return {
      ...base,
      diagnostics: [
        {
          providerName: diagnosticName,
          ok: false,
          count: 0,
          error: '未能解析 B站 cid（视频可能已下架、设为私密或需要登录）',
          latencyMs: Date.now() - start,
        },
      ],
    };
  }

  try {
    const items = await fetchBilibiliDanmakuXml(cid, { timeoutMs: params.timeoutMs });
    return {
      ...base,
      items,
      diagnostics: [
        {
          providerName: diagnosticName,
          ok: true,
          count: items.length,
          latencyMs: Date.now() - start,
        },
      ],
    };
  } catch (err) {
    return {
      ...base,
      diagnostics: [
        {
          providerName: diagnosticName,
          ok: false,
          count: 0,
          error: err instanceof Error ? err.message : 'B站弹幕 XML 拉取失败',
          latencyMs: Date.now() - start,
        },
      ],
    };
  }
}

export interface DandanMatchCandidate {
  episodeId: number;
  animeTitle?: string;
  episodeTitle?: string;
}

/**
 * 归一化弹弹play v2 `/api/v2/match` 的响应：
 * 标准形如 `{ isMatched: true, matches: [{ episodeId, animeTitle, episodeTitle }] }`；
 * 部分 danmu_api 版本直接返回 `{ animes: [...] }`，两种都认。
 */
export function pickDandanMatchCandidate(raw: unknown): DandanMatchCandidate | null {
  if (!raw || typeof raw !== 'object') return null;

  const matches = (raw as { matches?: unknown }).matches;
  if (Array.isArray(matches)) {
    for (const item of matches) {
      if (!item || typeof item !== 'object') continue;
      const episodeId = Number((item as { episodeId?: unknown }).episodeId);
      if (!Number.isFinite(episodeId) || episodeId <= 0) continue;
      const animeTitle = (item as { animeTitle?: unknown }).animeTitle;
      const episodeTitle = (item as { episodeTitle?: unknown }).episodeTitle;
      return {
        episodeId: Math.floor(episodeId),
        animeTitle: typeof animeTitle === 'string' ? animeTitle : undefined,
        episodeTitle: typeof episodeTitle === 'string' ? episodeTitle : undefined,
      };
    }
  }

  for (const anime of normalizeDandanSearchResponse(raw)) {
    for (const ep of anime.episodes ?? []) {
      const episodeId = Number(ep.episodeId);
      if (!Number.isFinite(episodeId) || episodeId <= 0) continue;
      return { episodeId: Math.floor(episodeId), animeTitle: anime.animeTitle, episodeTitle: ep.episodeTitle };
    }
  }
  return null;
}

/**
 * 把绑定的外部平台链接透传给 dandan-compat 源的匹配能力，提升腾讯视频 /
 * 爱奇艺 / 优酷 / 芒果TV 这类「没有公开只读弹幕接口」的链接命中率。
 *
 * 走官方弹弹play v2 协议的 `POST /api/v2/match`（danmu_api 同时接受
 * `fileName` 与 `url` 两个字段），任何异常都当作「没匹配到」返回 null，
 * 绝不影响主链路的按片名检索。
 */
export async function matchDandanEpisodeByMediaUrl(params: {
  baseUrl: string;
  mediaUrl: string;
  headers?: Record<string, string>;
  timeoutMs?: number;
}): Promise<DandanMatchCandidate | null> {
  const base = (params.baseUrl || '').replace(/\/+$/, '');
  const mediaUrl = (params.mediaUrl || '').trim();
  if (!/^https?:\/\//i.test(base) || !/^https?:\/\//i.test(mediaUrl)) return null;

  const url = `${base}/api/v2/match`;
  const internalSidecar = isAllowedInternalDanmakuUrl(url);
  if (!internalSidecar) {
    const verdict = await checkUpstreamAllowed(url);
    if (!verdict.ok) return null;
  }

  try {
    const res = await fetchUpstream(url, {
      method: 'POST',
      timeoutMs: params.timeoutMs ?? 7000,
      allowPrivate: internalSidecar,
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        'User-Agent': 'LibreTV/4.0',
        ...(params.headers ?? {}),
      },
      body: JSON.stringify({ fileName: mediaUrl, url: mediaUrl }),
    });
    if (!res.ok) return null;
    return pickDandanMatchCandidate(await res.json());
  } catch {
    return null;
  }
}
