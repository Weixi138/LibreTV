import { decryptApiKey, readServerStore, type PrivateMediaSource } from './server-store';
import { fetchUpstream } from './fetch-utils';
import { checkLiveUrlAllowed } from './ssrf';
import { inferQualityTierFromText, normalizeMediaTitle } from '@libretv/shared/title-normalize';
import type { SearchResultItem, SourceSearchOutcome } from './types';

const VIDEO_EXT_RE = /\.(mp4|mkv|avi|mov|wmv|flv|webm|ts|m4v|m3u8)$/i;

/**
 * 超时判定：fetchUpstream 用 AbortSignal.timeout 限时，触发时 name 为 'TimeoutError'；
 * 调用方 signal 中断或底层 abort 则是 'AbortError'。两者都按超时上报。
 */
function isTimeoutError(err: unknown): boolean {
  return err instanceof Error && (err.name === 'TimeoutError' || err.name === 'AbortError');
}

function extractMediaMetaFromFilename(filename: string): {
  title: string;
  year?: string;
  qualityHint?: string;
  remarks: string;
} {
  const withoutExt = filename.replace(VIDEO_EXT_RE, '').trim();
  const normalized = normalizeMediaTitle(withoutExt);
  const tier = inferQualityTierFromText(withoutExt);
  const hasHdr = /\b(HDR|DV|Dolby)\b/i.test(withoutExt);
  const hasHevc = /\b(HEVC|H\.?265|x265)\b/i.test(withoutExt);

  const badges: string[] = [];
  if (tier === '4k') badges.push('4K');
  else if (tier === '1080p') badges.push('1080P');
  else if (tier === '720p') badges.push('720P');
  if (hasHdr) badges.push('HDR');
  if (hasHevc) badges.push('HEVC');

  const qualityHint = badges.join(' · ') || '原盘直出';
  return {
    title: normalized.cleanTitle || withoutExt,
    year: normalized.year,
    qualityHint,
    remarks: `私人源 · ${qualityHint}`,
  };
}

function buildAlistHeaders(src: PrivateMediaSource): Record<string, string> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Accept: 'application/json',
  };
  const secret = src.secretEncrypted ? decryptApiKey(src.secretEncrypted, readServerStore()) : '';
  if (secret) {
    headers.Authorization = secret;
  }
  return headers;
}

function buildWebdavHeaders(src: PrivateMediaSource): Record<string, string> {
  const headers: Record<string, string> = {
    Depth: '1',
    Accept: 'application/xml, text/xml',
  };
  const secret = src.secretEncrypted ? decryptApiKey(src.secretEncrypted, readServerStore()) : '';
  if (src.username || secret) {
    const token = Buffer.from(`${src.username ?? ''}:${secret}`, 'utf8').toString('base64');
    headers.Authorization = `Basic ${token}`;
  }
  return headers;
}

export async function searchAlistSource(
  src: PrivateMediaSource,
  wd: string
): Promise<SourceSearchOutcome> {
  const start = Date.now();
  const base = src.baseUrl.replace(/\/+$/, '');
  const verdict = await checkLiveUrlAllowed(base);
  if (!verdict.ok) {
    return { sourceKey: src.key, ok: false, list: [], error: verdict.reason, ms: Date.now() - start };
  }

  try {
    const res = await fetchUpstream(`${base}/api/fs/search`, {
      method: 'POST',
      headers: buildAlistHeaders(src),
      timeoutMs: 8_000,
      allowPrivate: true,
      body: JSON.stringify({
        parent: src.rootPath || '/',
        keywords: wd,
        scope: 2, // 仅搜文件
        page: 1,
        per_page: 30,
      }),
    });

    if (!res.ok) {
      return { sourceKey: src.key, ok: false, list: [], error: `HTTP ${res.status}`, ms: Date.now() - start };
    }

    const data = (await res.json()) as {
      code?: number;
      message?: string;
      data?: { content?: Array<{ parent?: string; name?: string; is_dir?: boolean; size?: number; modified?: string }> };
    };

    if (data.code && data.code !== 200) {
      return { sourceKey: src.key, ok: false, list: [], error: data.message || 'Alist 搜索失败', ms: Date.now() - start };
    }

    const entries = data.data?.content ?? [];
    const list: SearchResultItem[] = [];

    for (const item of entries) {
      if (item.is_dir || !item.name || !VIDEO_EXT_RE.test(item.name)) continue;
      const fullPath = `${(item.parent || src.rootPath || '/').replace(/\/+$/, '')}/${item.name}`.replace(/\/+/g, '/');
      const meta = extractMediaMetaFromFilename(item.name);
      const encodedPath = fullPath
        .split('/')
        .map((seg) => encodeURIComponent(seg))
        .join('/');

      list.push({
        sourceKey: src.key,
        sourceName: src.name,
        vodId: fullPath,
        name: meta.title,
        year: meta.year,
        typeName: '私人 NAS',
        remarks: meta.remarks,
        qualityHint: meta.qualityHint,
        updatedAt: item.modified,
        isPrivate: true,
        directPlayUrl: `${base}/d${encodedPath}`,
      });
    }

    return { sourceKey: src.key, ok: true, list, ms: Date.now() - start };
  } catch (err) {
    return {
      sourceKey: src.key,
      ok: false,
      list: [],
      error: isTimeoutError(err) ? '超时' : err instanceof Error ? err.message : '请求失败',
      timedOut: isTimeoutError(err),
      ms: Date.now() - start,
    };
  }
}

export async function searchWebdavSource(
  src: PrivateMediaSource,
  wd: string
): Promise<SourceSearchOutcome> {
  const start = Date.now();
  const base = src.baseUrl.replace(/\/+$/, '');
  const root = (src.rootPath || '/').replace(/^\/+/, '');
  const targetUrl = root ? `${base}/${root}` : base;

  const verdict = await checkLiveUrlAllowed(targetUrl);
  if (!verdict.ok) {
    return { sourceKey: src.key, ok: false, list: [], error: verdict.reason, ms: Date.now() - start };
  }

  try {
    const res = await fetchUpstream(targetUrl, {
      method: 'PROPFIND',
      headers: buildWebdavHeaders(src),
      timeoutMs: 8_000,
      allowPrivate: true,
    });
    if (!res.ok && res.status !== 207) {
      return { sourceKey: src.key, ok: false, list: [], error: `HTTP ${res.status}`, ms: Date.now() - start };
    }
    const xml = await res.text();
    const hrefMatches = [...xml.matchAll(/<[^:>]*:?href[^>]*>([^<]+)<\/[^:>]*:?href>/gi)].map((m) => m[1]);
    const lowerWd = normalizeMediaTitle(wd).canonicalKey;
    const list: SearchResultItem[] = [];

    for (const rawHref of hrefMatches) {
      let decoded = rawHref;
      try {
        decoded = decodeURIComponent(rawHref);
      } catch {
        // 文件名含未转义 % 时保留原串，避免单条异常中断整个目录扫描
      }
      const filename = decoded.split('/').filter(Boolean).pop() ?? '';
      if (!filename || !VIDEO_EXT_RE.test(filename)) continue;
      const meta = extractMediaMetaFromFilename(filename);
      const normKey = normalizeMediaTitle(meta.title).canonicalKey;
      if (!lowerWd || !normKey || (!normKey.includes(lowerWd) && !lowerWd.includes(normKey))) continue;

      const playUrl = rawHref.startsWith('http')
        ? rawHref
        : `${new URL(base).origin}${rawHref.startsWith('/') ? rawHref : `/${rawHref}`}`;

      list.push({
        sourceKey: src.key,
        sourceName: src.name,
        vodId: decoded,
        name: meta.title,
        year: meta.year,
        typeName: '私人 WebDAV',
        remarks: meta.remarks,
        qualityHint: meta.qualityHint,
        isPrivate: true,
        directPlayUrl: playUrl,
      });
    }

    return { sourceKey: src.key, ok: true, list, ms: Date.now() - start };
  } catch (err) {
    return {
      sourceKey: src.key,
      ok: false,
      list: [],
      error: isTimeoutError(err) ? '超时' : err instanceof Error ? err.message : '请求失败',
      timedOut: isTimeoutError(err),
      ms: Date.now() - start,
    };
  }
}

export async function searchPrivateSource(
  src: PrivateMediaSource,
  wd: string
): Promise<SourceSearchOutcome> {
  return src.type === 'webdav' ? searchWebdavSource(src, wd) : searchAlistSource(src, wd);
}

export async function probePrivateSource(
  src: PrivateMediaSource
): Promise<{ ok: boolean; ms: number; error?: string }> {
  const start = Date.now();
  const base = src.baseUrl.replace(/\/+$/, '');
  const verdict = await checkLiveUrlAllowed(base);
  if (!verdict.ok) return { ok: false, ms: 0, error: verdict.reason };

  try {
    if (src.type === 'alist') {
      const res = await fetchUpstream(`${base}/api/public/settings`, {
        headers: buildAlistHeaders(src),
        timeoutMs: 8_000,
        allowPrivate: true,
      });
      const ms = Date.now() - start;
      if (!res.ok) return { ok: false, ms, error: `HTTP ${res.status}` };
      return { ok: true, ms };
    } else {
      const res = await fetchUpstream(base, {
        method: 'PROPFIND',
        headers: buildWebdavHeaders(src),
        timeoutMs: 8_000,
        allowPrivate: true,
      });
      const ms = Date.now() - start;
      if (!res.ok && res.status !== 207 && res.status !== 405) {
        return { ok: false, ms, error: `HTTP ${res.status}` };
      }
      return { ok: true, ms };
    }
  } catch (err) {
    return {
      ok: false,
      ms: Date.now() - start,
      error: isTimeoutError(err) ? '超时' : err instanceof Error ? err.message : '连接失败',
    };
  }
}
