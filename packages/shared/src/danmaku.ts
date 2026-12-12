/**
 * 跨站聚合弹幕核心库：
 * - 弹幕数据结构、弹弹play / 通用 JSON / XML 解析
 * - 弹弹play 兼容源签名（X-AppId / X-Timestamp / X-Signature）
 * - 三种协议（dandan-compat / direct-template / xml-url）的服务端拉取
 * - 跨站去重与屏蔽词过滤
 * - 进度条「弹幕高能曲线」采样与 SVG 路径生成
 */

import type { DanmakuProviderType } from './types';

export type DanmakuMode = 'scroll' | 'top' | 'bottom';

export type DanmakuStrokeStyle = 'none' | 'thin' | 'shadow';
export type DanmakuDensity = 'low' | 'normal' | 'high';

export interface DanmakuItem {
  time: number;
  text: string;
  color: string;
  mode: DanmakuMode;
  source?: string;
  /** 本地新发弹幕标记：用于播放层展示精致白框高亮预览 */
  isSelf?: boolean;
}

export interface DanmakuSettings {
  enabled: boolean;
  opacity: number; // 0.15 ~ 1.0
  fontSize: number; // 14 ~ 28
  speed: number; // 0.6 ~ 1.8 (multiplier, 1.0 = normal)
  areaRatio: number; // 0.25 | 0.35 | 0.5 | 1.0
  blockTop: boolean;
  blockBottom: boolean;
  blockColor: boolean;
  blockScroll: boolean;
  strokeStyle: DanmakuStrokeStyle;
  fontWeight: 400 | 500 | 700;
  antiOverlap: boolean;
  timeOffsetSec: number; // -10 ~ +10, step 0.5
  maxDensity: DanmakuDensity;
  blockedWords: string[];
  blockedRegexes: string[];
}

export const DEFAULT_DANMAKU_SETTINGS: DanmakuSettings = {
  enabled: true,
  opacity: 0.78,
  fontSize: 18,
  speed: 1.0,
  areaRatio: 0.35,
  blockTop: false,
  blockBottom: false,
  blockColor: false,
  blockScroll: false,
  strokeStyle: 'thin',
  fontWeight: 500,
  antiOverlap: true,
  timeOffsetSec: 0,
  maxDensity: 'normal',
  blockedWords: [],
  blockedRegexes: [],
};

export interface DanmakuSearchEpisode {
  episodeId: number;
  episodeTitle: string;
}

export interface DanmakuSearchAnime {
  animeId: number;
  animeTitle: string;
  typeDescription?: string;
  episodes: DanmakuSearchEpisode[];
}

export interface DanmakuEnergyCurve {
  points: number[];
  peakTime: number;
  peakCount: number;
  total: number;
}

/** 将 24 位整型颜色转为 #RRGGBB；异常或纯黑默认回退纯白 */
export function intColorToHex(colorInt: number | string | undefined): string {
  if (typeof colorInt === 'string') {
    const trimmed = colorInt.trim();
    if (/^#[0-9a-fA-F]{6}$/.test(trimmed)) return trimmed.toUpperCase();
    if (/^#[0-9a-fA-F]{3}$/.test(trimmed)) {
      const r = trimmed[1];
      const g = trimmed[2];
      const b = trimmed[3];
      return `#${r}${r}${g}${g}${b}${b}`.toUpperCase();
    }
    const parsed = Number(trimmed);
    if (!Number.isFinite(parsed)) return '#FFFFFF';
    colorInt = parsed;
  }
  if (typeof colorInt !== 'number' || !Number.isFinite(colorInt) || colorInt <= 0) {
    return '#FFFFFF';
  }
  const hex = (Math.floor(colorInt) & 0xffffff).toString(16).padStart(6, '0').toUpperCase();
  return `#${hex}`;
}

function mapDandanMode(modeCode: number): DanmakuMode {
  if (modeCode === 4) return 'bottom';
  if (modeCode === 5) return 'top';
  return 'scroll';
}

/** 解析弹弹play `/api/v2/comment/{episodeId}` 返回格式 */
export function parseDandanplayComments(payload: unknown, sourceName = '弹弹play'): DanmakuItem[] {
  if (!payload || typeof payload !== 'object') return [];
  const raw = (payload as { comments?: unknown }).comments;
  if (!Array.isArray(raw)) return [];

  const result: DanmakuItem[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const p = typeof (item as { p?: unknown }).p === 'string' ? (item as { p: string }).p : '';
    const m = typeof (item as { m?: unknown }).m === 'string' ? (item as { m: string }).m.trim() : '';
    if (!m) continue;
    const parts = p.split(',');
    const time = parseFloat(parts[0] || '0');
    if (!Number.isFinite(time) || time < 0) continue;
    const mode = mapDandanMode(parseInt(parts[1] || '1', 10));
    const color = intColorToHex(parts[2]);
    // 弹弹play p 第 4 段常含平台标识如 [BiliBili] / [Tencent] / [Iqiyi]
    const uidPart = parts[3] || '';
    const platformMatch = uidPart.match(/\[([^\]]+)\]/);
    const derivedSource = platformMatch ? platformMatch[1] : sourceName;
    result.push({ time, text: m, color, mode, source: derivedSource });
  }
  return result;
}

/** 解析通用自定义弹幕源响应（支持 JSON 数组 / `{comments}` / `{danmuku}` / B站 XML） */
export function parseCustomDanmakuPayload(rawTextOrJson: string | unknown, sourceName = '自定义源'): DanmakuItem[] {
  if (typeof rawTextOrJson === 'string') {
    const trimmed = rawTextOrJson.trim();
    if (!trimmed) return [];
    if (trimmed.startsWith('<')) {
      // Bilibili XML: <d p="time,mode,size,color,ts,pool,uid,rowId">text</d>
      const out: DanmakuItem[] = [];
      const regex = /<d\s+p="([^"]+)"[^>]*>([\s\S]*?)<\/d>/gi;
      let match: RegExpExecArray | null;
      while ((match = regex.exec(trimmed)) !== null) {
        const parts = match[1].split(',');
        const time = parseFloat(parts[0] || '0');
        const text = match[2]
          .replace(/&lt;/g, '<')
          .replace(/&gt;/g, '>')
          .replace(/&amp;/g, '&')
          .replace(/&quot;/g, '"')
          .trim();
        if (!text || !Number.isFinite(time) || time < 0) continue;
        out.push({
          time,
          text,
          mode: mapDandanMode(parseInt(parts[1] || '1', 10)),
          color: intColorToHex(parts[3]),
          source: sourceName,
        });
      }
      return out;
    }
    try {
      rawTextOrJson = JSON.parse(trimmed);
    } catch {
      return [];
    }
  }

  if (!rawTextOrJson || typeof rawTextOrJson !== 'object') return [];
  if ('comments' in rawTextOrJson && Array.isArray((rawTextOrJson as { comments?: unknown }).comments)) {
    const first = (rawTextOrJson as { comments: unknown[] }).comments[0];
    if (first && typeof first === 'object' && 'p' in first && 'm' in first) {
      return parseDandanplayComments(rawTextOrJson, sourceName);
    }
  }

  const list = Array.isArray(rawTextOrJson)
    ? rawTextOrJson
    : ((rawTextOrJson as { danmuku?: unknown[]; data?: unknown[]; comments?: unknown[] }).danmuku ??
        (rawTextOrJson as { data?: unknown[] }).data ??
        (rawTextOrJson as { comments?: unknown[] }).comments);

  if (!Array.isArray(list)) return [];

  const out: DanmakuItem[] = [];
  for (const row of list) {
    if (Array.isArray(row)) {
      // artplayer/dplayer 常见数组格式: [time, mode/type, color, author, text]
      const time = Number(row[0]);
      const text = String(row[4] ?? row[3] ?? '').trim();
      if (!text || !Number.isFinite(time) || time < 0) continue;
      const rawMode = row[1];
      const mode: DanmakuMode =
        rawMode === 1 || rawMode === 5 || rawMode === 'top'
          ? 'top'
          : rawMode === 2 || rawMode === 4 || rawMode === 'bottom'
            ? 'bottom'
            : 'scroll';
      out.push({
        time,
        text,
        mode,
        color: intColorToHex(row[2] as string | number),
        source: sourceName,
      });
    } else if (row && typeof row === 'object') {
      const obj = row as Record<string, unknown>;
      const time = Number(obj.time ?? obj.t ?? 0);
      const text = String(obj.text ?? obj.content ?? obj.msg ?? obj.m ?? '').trim();
      if (!text || !Number.isFinite(time) || time < 0) continue;
      const m = obj.mode ?? obj.type;
      const mode: DanmakuMode =
        m === 'top' || m === 5 || m === 1 ? 'top' : m === 'bottom' || m === 4 || m === 2 ? 'bottom' : 'scroll';
      out.push({
        time,
        text,
        mode,
        color: intColorToHex(obj.color as string | number | undefined),
        source: sourceName,
      });
    }
  }
  return out;
}

/** 跨站弹幕合并去重 + 屏蔽词过滤 + 按时间升序排列 */
export function dedupeDanmaku(items: DanmakuItem[], blockedWords: string[] = []): DanmakuItem[] {
  const loweredBlocked = blockedWords.map((w) => w.trim().toLowerCase()).filter(Boolean);
  const seen = new Set<string>();
  const out: DanmakuItem[] = [];

  for (const item of items) {
    const text = item.text.trim();
    if (!text || !Number.isFinite(item.time) || item.time < 0) continue;
    const lowered = text.toLowerCase();
    if (loweredBlocked.some((w) => lowered.includes(w))) continue;
    // 0.5s 时间桶 + 归一化文本去重，防止多站同条弹幕刷屏
    const bucket = Math.round(item.time * 2);
    const key = `${bucket}:${lowered}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({
      ...item,
      text,
      color: item.color || '#FFFFFF',
    });
  }

  out.sort((a, b) => a.time - b.time);
  return out;
}

/** 按播放器当前弹幕设置过滤单条弹幕 */
export function filterDanmakuBySettings(items: DanmakuItem[], settings: DanmakuSettings): DanmakuItem[] {
  if (!settings.enabled) return [];
  const blocked = (settings.blockedWords ?? []).map((w) => w.trim().toLowerCase()).filter(Boolean);
  const compiledRegexes: RegExp[] = [];
  for (const pattern of settings.blockedRegexes ?? []) {
    const trimmed = pattern.trim();
    if (!trimmed) continue;
    try {
      compiledRegexes.push(new RegExp(trimmed, 'i'));
    } catch {
      // 忽略无效正则表达式，避免影响正常播放
    }
  }
  return items.filter((item) => {
    if (settings.blockScroll && item.mode === 'scroll') return false;
    if (settings.blockTop && item.mode === 'top') return false;
    if (settings.blockBottom && item.mode === 'bottom') return false;
    if (settings.blockColor && item.color.toUpperCase() !== '#FFFFFF') return false;
    if (blocked.length > 0) {
      const lowered = item.text.toLowerCase();
      if (blocked.some((w) => lowered.includes(w))) return false;
    }
    if (compiledRegexes.length > 0 && compiledRegexes.some((re) => re.test(item.text))) {
      return false;
    }
    return true;
  });
}

/**
 * 基于弹幕时间分布采样「弹幕高能曲线」：
 * - 将 [0, duration] 均分为 buckets 桶，统计各桶弹幕密度
 * - 使用 [0.25, 0.5, 0.25] 核做轻度平滑，避免锯齿尖刺
 * - 归一化至 [0, 1]，并记录高能峰值时间点
 */
export function computeDanmakuEnergyCurve(
  items: DanmakuItem[],
  duration: number,
  buckets = 96
): DanmakuEnergyCurve {
  if (!Number.isFinite(duration) || duration <= 0 || items.length === 0 || buckets <= 1) {
    return { points: [], peakTime: 0, peakCount: 0, total: items.length };
  }

  const counts = new Array<number>(buckets).fill(0);
  for (const item of items) {
    if (!Number.isFinite(item.time) || item.time < 0 || item.time > duration) continue;
    const idx = Math.min(buckets - 1, Math.floor((item.time / duration) * buckets));
    counts[idx] += 1;
  }

  let peakIdx = 0;
  let peakCount = 0;
  for (let i = 0; i < buckets; i++) {
    if (counts[i] > peakCount) {
      peakCount = counts[i];
      peakIdx = i;
    }
  }

  if (peakCount === 0) {
    return { points: new Array<number>(buckets).fill(0), peakTime: 0, peakCount: 0, total: items.length };
  }

  const smoothed = counts.map((v, i) => {
    const prev = i > 0 ? counts[i - 1] : v;
    const next = i < buckets - 1 ? counts[i + 1] : v;
    return prev * 0.25 + v * 0.5 + next * 0.25;
  });

  const maxSmoothed = Math.max(...smoothed, 0.0001);
  const points = smoothed.map((v) => Math.round((v / maxSmoothed) * 1000) / 1000);
  const peakTime = Math.round(((peakIdx + 0.5) / buckets) * duration);

  return { points, peakTime, peakCount, total: items.length };
}

/** 生成平滑 SVG 面积/折线路径，用于进度条上方绘制高能曲线 */
export function buildEnergyCurveSvgPath(
  points: number[],
  width = 1000,
  height = 24
): { linePath: string; areaPath: string } {
  if (points.length < 2) return { linePath: '', areaPath: '' };
  const stepX = width / (points.length - 1);
  const coords = points.map((v, i) => ({
    x: Math.round(i * stepX * 10) / 10,
    y: Math.round((height - Math.max(0.05, v) * (height - 3)) * 10) / 10,
  }));

  let linePath = `M ${coords[0].x} ${coords[0].y}`;
  for (let i = 1; i < coords.length; i++) {
    const prev = coords[i - 1];
    const curr = coords[i];
    const midX = Math.round(((prev.x + curr.x) / 2) * 10) / 10;
    linePath += ` Q ${prev.x} ${prev.y}, ${midX} ${Math.round(((prev.y + curr.y) / 2) * 10) / 10}`;
  }
  const last = coords[coords.length - 1];
  linePath += ` L ${last.x} ${last.y}`;
  const areaPath = `${linePath} L ${width} ${height} L 0 ${height} Z`;
  return { linePath, areaPath };
}

// —— 弹弹play v2 兼容协议（自建 danmu_api） ——

export interface DandanSearchEpisodeRaw {
  episodeId?: number;
  episodeTitle?: string;
}

export interface DandanSearchAnimeRaw {
  animeId?: number;
  animeTitle?: string;
  typeDescription?: string;
  episodes?: DandanSearchEpisodeRaw[];
}

export interface DandanSearchResponseRaw {
  animes?: DandanSearchAnimeRaw[];
}

export interface DanmakuDiagnostic {
  providerName: string;
  ok: boolean;
  count: number;
  error?: string;
  latencyMs?: number;
}

// —— 弹幕聚合诊断元信息（/api/danmaku 下发，前后端共用同一份定义） ——

export type DanmakuMetaHint = 'ok' | 'no_results' | 'no_catalog_provider' | 'bind_media_url';

export interface DanmakuMeta {
  /** 后台已保存的弹幕源总数（含未启用/未配置地址） */
  configuredProviders: number;
  /** 本次实际参与请求的已启用源数量 */
  enabledProviders: number;
  /** 是否存在可检索剧集目录的弹弹play 兼容源（danmu_api 等全网聚合源） */
  hasPublicCatalogProvider: boolean;
  /** 当前请求是否因缺少外部平台链接而只能落到私有哈希 */
  needBindMediaUrl: boolean;
  hint?: DanmakuMetaHint;
}

/**
 * 未接入全网弹幕聚合源时的统一说明文案。
 * 前台播放页与手动匹配弹幕框共用同一句，避免两处各说一套；
 * 文案里给出两条可执行的出路：绑定官方播放链接，或管理员接入 danmu_api。
 */
export const DANMAKU_NO_CATALOG_PROVIDER_HINT =
  '当前未接入全网弹幕聚合源（腾讯/爱奇艺/优酷/芒果/B站），仅启用了站内公共弹幕库；可点击绑定官方播放链接，或由管理员在 /admin?tab=danmaku 接入 danmu_api';

/**
 * 把弹幕元信息翻译成一句人话解释；没有解释必要时返回 undefined。
 *
 * 触发条件刻意与需求对齐：只有「弹幕数为 0」且 hint 明确指向
 * `no_catalog_provider` / `bind_media_url` 时才提示，避免正常拿到弹幕时噪声刷屏。
 */
export function explainDanmakuMeta(
  meta: DanmakuMeta | null | undefined,
  loadedCount = 0
): string | undefined {
  if (!meta || loadedCount > 0) return undefined;
  if (meta.hint === 'no_catalog_provider' || meta.hint === 'bind_media_url') {
    return DANMAKU_NO_CATALOG_PROVIDER_HINT;
  }
  return undefined;
}

/** 填充 direct-template 占位符；无占位符时把 title/episode 追加为 query 参数 */
export function fillDanmakuTemplate(
  template: string,
  params: { title: string; episode: number; episodeId?: number; url?: string }
): string {
  const encoded = encodeURIComponent(params.title);
  if (/\{(title|episode|episodeId|url)\}/.test(template)) {
    return template
      .replace(/\{title\}/g, encoded)
      .replace(/\{episode\}/g, String(params.episode))
      .replace(/\{episodeId\}/g, params.episodeId ? String(params.episodeId) : '')
      .replace(/\{url\}/g, encodeURIComponent(params.url || ''));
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

/** 清洗搜索标题：去括号注记与画质标签，避免污染弹幕库检索 */
export function cleanDanmakuSearchTitle(title: string): string {
  return title
    .replace(/[【\[（(].*?[】\]）)]/g, ' ')
    .replace(/\b(4K|1080P|720P|HD|BD|DVD|国语|中字|双语|粤语|完结|全集)\b/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * 按集数在候选剧集里挑最佳匹配：
 * 精确片名 > 包含片名 > 首项；集数先按标题数字匹配，再按下标回退。
 * 返回空数组表示没有可用剧集。
 */
export function pickEpisodeByTitle<T extends { episodeTitle: string }>(
  episodes: T[],
  episodeNumber: number
): T | undefined {
  if (episodes.length === 0) return undefined;
  const epRegex = new RegExp(`(?:^|\\D)0*${episodeNumber}(?:\\D|$)`);
  return episodes.find((ep) => epRegex.test(ep.episodeTitle)) ?? episodes[episodeNumber - 1] ?? episodes[0];
}

/** 归一化弹弹play 搜索响应（过滤脏数据） */
export function normalizeDandanSearchResponse(raw: unknown): DandanSearchAnimeRaw[] {
  if (!raw || typeof raw !== 'object') return [];
  const animes = (raw as DandanSearchResponseRaw).animes;
  if (!Array.isArray(animes)) return [];
  return animes
    .filter((a) => typeof a.animeId === 'number' && typeof a.animeTitle === 'string')
    .map((a) => ({
      ...a,
      episodes: (a.episodes ?? []).filter(
        (e) => typeof e.episodeId === 'number' && typeof e.episodeTitle === 'string'
      ),
    }));
}

/** 弹幕源按其协议生成显示标签 */
export function danmakuProviderTypeLabel(type: DanmakuProviderType): string {
  if (type === 'zxz-danmuku') return 'zxz 公共弹幕库';
  if (type === 'direct-template') return 'URL 模板';
  if (type === 'xml-url') return 'B站 XML';
  return '弹弹play 兼容';
}

// —— 弹幕缓存版本：后台配置变更即刻整体失效 ——

let danmakuCacheEpoch = 0;

/** 后台保存/增删弹幕源后调用，旧缓存键自动失效 */
export function bumpDanmakuCacheEpoch(): void {
  danmakuCacheEpoch += 1;
}

/** 生成带版本的弹幕缓存键 */
export function danmakuCacheKey(base: string): string {
  return `dm:e${danmakuCacheEpoch}:${base}`;
}
