export function cn(...classes: (string | false | null | undefined)[]): string {
  return classes.filter(Boolean).join(' ');
}

export function formatTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '00:00';
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = Math.floor(seconds % 60);
  const mm = String(m).padStart(2, '0');
  const ss = String(s).padStart(2, '0');
  return h > 0 ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
}

export function formatRelativeTime(timestamp: number): string {
  const diff = Date.now() - timestamp;
  if (diff < 60_000) return '刚刚';
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)}分钟前`;
  if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)}小时前`;
  if (diff < 604_800_000) return `${Math.floor(diff / 86_400_000)}天前`;
  const d = new Date(timestamp);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** 停用时长的可读文案：不足 1 小时按分钟，超过按小时（按剩余时间展示时向上取整） */
export function formatDisableTtl(ms: number): string {
  const minutes = Math.max(1, Math.ceil(ms / 60_000));
  return minutes >= 60 ? `${Math.round(minutes / 60)} 小时` : `${minutes} 分钟`;
}

/**
 * 封面图加载地址：direct 直连 / proxy 内置代理 / custom 自定义模板（{url} 占位符或直接拼接）。
 * 默认 proxy（内置代理），规避豆瓣防盗链与部分采集站图床直连失败。
 * 代理走查询串形式（/api/proxy?url=…）：路径里的 %2F 会被 EdgeOne 等网关
 * 在路由匹配前解码成 /，查询串不受影响，全平台行为一致。
 */
export function buildImageUrl(
  url: string | undefined,
  mode: 'direct' | 'proxy' | 'custom',
  customTemplate: string
): string | undefined {
  if (!url) return undefined;
  if (mode === 'proxy') return `/api/proxy?url=${encodeURIComponent(url)}`;
  if (mode === 'custom' && customTemplate) {
    return customTemplate.includes('{url}')
      ? customTemplate.replace('{url}', encodeURIComponent(url))
      : customTemplate + encodeURIComponent(url);
  }
  return url;
}

/**
 * 封面图降级候选链，各模式首选地址失败后由 SmartImage 按序回退（onError 逐级尝试）：
 * - direct 模式：非豆瓣图直连 → 内置代理。豆瓣图（img*.doubanio.com）直连必回 403/418，
 *   默认直接跳过直连，走公共镜像 → 内置代理，避免白白发出一次失败请求。
 * - proxy 模式：内置代理 → 公共镜像（仅豆瓣图）→ 原站直连。
 *   代理是全站封面的公共依赖，不能单点——代理故障时自动落到直连/镜像。
 * - custom 模式为单一地址：模板错误应显式暴露，不被静默回退掩盖。
 */
export function buildImageCandidates(
  url: string | undefined,
  mode: 'direct' | 'proxy' | 'custom',
  customTemplate: string
): string[] {
  const built = buildImageUrl(url, mode, customTemplate);
  if (!built || !url) return [];
  const isDoubanImage = /img\d*\.doubanio\.com/i.test(url);
  // Bangumi 封面域名在国内 VPS / 弱网下直连常超时，内置代理作为最终兜底
  const isBangumiImage = /(?:lain|api)\.bgm\.tv/i.test(url);
  const proxyCandidate = `/api/proxy?url=${encodeURIComponent(url)}`;
  const mirrors = url.includes('doubanio.com')
    ? [
        url.replace(/img\d+\.doubanio\.com/g, 'img.doubanio.cmliussss.net'),
        url.replace(/img\d+\.doubanio\.com/g, 'img.doubanio.cmliussss.com'),
      ]
    : [];
  if (mode === 'proxy') {
    return [...new Set([built, ...mirrors, url])];
  }
  if (mode !== 'direct') {
    // custom 模式仍为单一地址，但 Bangumi 封面额外保留内置代理兜底
    return isBangumiImage ? [...new Set([built, proxyCandidate])] : [built];
  }
  // 豆瓣图直连默认必失败（防盗链），直接以镜像 / 代理为首选候选
  if (isDoubanImage) {
    return [...new Set([...mirrors, proxyCandidate])];
  }
  if (isBangumiImage) {
    return [...new Set([built, proxyCandidate])];
  }
  return [...new Set([built, ...mirrors, proxyCandidate])];
}

/**
 * 定长并发池：最多 limit 个 worker 同时运行，结果按输入下标保序返回。
 * - 空数组直接返回 []（不创建任何 lane）；
 * - limit 夹取为 >= 1，小于 1 时按 1 处理，避免 lane 数为 0 导致任务永不执行；
 * - worker 抛错原样透传（与 Promise.all 语义一致），由调用方决定是否兜住。
 */
export async function runWithConcurrency<T, R>(
  items: readonly T[],
  limit: number,
  worker: (item: T, index: number) => Promise<R>
): Promise<R[]> {
  if (items.length === 0) return [];
  const safeLimit = Math.max(1, Math.floor(limit) || 1);
  const results = new Array<R>(items.length);
  let cursor = 0;
  const lanes = Array.from({ length: Math.min(safeLimit, items.length) }, async () => {
    while (cursor < items.length) {
      const index = cursor;
      cursor += 1;
      results[index] = await worker(items[index], index);
    }
  });
  await Promise.all(lanes);
  return results;
}

export function validateSourceUrl(url: string): boolean {
  return /^https?:\/\/.+/.test(url);
}

/** 取 hostname 作为名称兜底；地址非法时原样返回 */
export function hostnameOf(url: string): string {
  try {
    return new URL(url).hostname;
  } catch {
    return url;
  }
}

/** 为分享链接等场景构造观看页 URL */
export function buildWatchUrl(params: {
  sourceKey: string;
  vodId?: string;
  index?: number;
  title?: string;
  episodeUrl?: string;
  sourceUrl?: string;
  detail?: string;
}): string {
  const sp = new URLSearchParams();
  sp.set('source', params.sourceKey);
  if (params.vodId) sp.set('id', params.vodId);
  if (typeof params.index === 'number') sp.set('index', String(params.index));
  if (params.title) sp.set('title', params.title);
  if (params.episodeUrl) sp.set('url', params.episodeUrl);
  if (params.sourceUrl) sp.set('sourceUrl', params.sourceUrl);
  if (params.detail) sp.set('detail', params.detail);
  return `/watch?${sp.toString()}`;
}
