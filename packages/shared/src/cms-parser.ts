import type { SearchResultItem, VideoDetail } from './types';
import { toSimplifiedChinese } from './title-normalize';

/**
 * Apple CMS（苹果CMS）资源站响应解析
 * 与旧版 js/api.js 逻辑对齐，迁移为纯函数以便单元测试。
 */

const M3U8_PATTERN = /\$https?:\/\/[^"'\s]+?\.m3u8/g;

/**
 * 常见 HTML 命名实体 → 字符。
 * 只收录影片简介里真实出现的排版符号（不区分大小写匹配，&Dagger; 除外）。
 */
const NAMED_HTML_ENTITIES: Record<string, string> = {
  nbsp: ' ',
  ensp: ' ',
  emsp: ' ',
  thinsp: ' ',
  shy: '',
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  ldquo: '“',
  rdquo: '”',
  lsquo: '‘',
  rsquo: '’',
  laquo: '«',
  raquo: '»',
  hellip: '…',
  mdash: '—',
  ndash: '–',
  middot: '·',
  bull: '•',
  sec: '§',
  sect: '§',
  para: '¶',
  deg: '°',
  plusmn: '±',
  times: '×',
  divide: '÷',
  frac14: '¼',
  frac12: '½',
  frac34: '¾',
  sup2: '²',
  sup3: '³',
  copy: '\u00A9',
  reg: '\u00AE',
  trade: '\u2122',
  euro: '€',
  pound: '£',
  yen: '¥',
  cent: '¢',
  dagger: '†',
  Dagger: '‡',
  permil: '‰',
};

/** 实体的单次匹配：数字实体（十进制 / 十六进制）与命名实体 */
const HTML_ENTITY_PATTERN = /&(#(?:[xX][0-9a-fA-F]+|\d{1,7})|[a-zA-Z][a-zA-Z0-9]{1,31});/g;

/** 数字实体 → 字符；非法码点（越界、代理区、零）返回 undefined，由调用方保留原文 */
function decodeEntityCodePoint(code: number): string | undefined {
  if (!Number.isFinite(code) || code <= 0 || code > 0x10ffff) return undefined;
  // 代理区码点单发出来是非法 UTF-16，浏览器渲染为替换符
  if (code >= 0xd800 && code <= 0xdfff) return undefined;
  try {
    return String.fromCodePoint(code);
  } catch {
    return undefined;
  }
}

/** 解码命名实体与数字实体；无法识别的实体原样保留 */
function decodeHtmlEntities(text: string): string {
  return text.replace(HTML_ENTITY_PATTERN, (match: string, body: string) => {
    if (body.startsWith('#')) {
      const hex = body[1] === 'x' || body[1] === 'X';
      const code = Number.parseInt(body.slice(hex ? 2 : 1), hex ? 16 : 10);
      return decodeEntityCodePoint(code) ?? match;
    }
    return NAMED_HTML_ENTITIES[body] ?? NAMED_HTML_ENTITIES[body.toLowerCase()] ?? match;
  });
}

/**
 * 把段落类标签换成换行、其余标签换成空格。
 * 换行留着是为了保住「一段一行」的段落感，而不是把所有段落粘成一行。
 */
function stripHtmlTags(text: string): string {
  return text
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(?:p|div|li)\s*>/gi, '\n')
    .replace(/<[^>]+>/g, ' ');
}

/**
 * 清洗资源站简介类字段（vod_content / vod_remarks / vod_director / vod_actor）。
 *
 * 苹果 CMS 系源站普遍把简介当富文本塞回来：`<p>&nbsp;简介<br/>第二行</p>`、
 * HTML 实体（`&ldquo;`、`&#39;`、`&hellip;`）乃至二次转义的 `&amp;nbsp;`。
 * 直接渲染会看见一堆尖括号与 `&nbsp;` 字面量，因此统一在这里收敛成纯文本：
 *
 * 1. `<br>` 与 `</p>` `</div>` `</li>` → 换行，其余标签 → 空格；
 * 2. 解码命名实体与数字实体（十进制 / 十六进制），做两轮以兼容二次转义；
 * 3. 折叠连续空白与空行，逐行 trim；清洗后为空返回 undefined。
 *
 * 纯函数、无副作用，前端可用于兜底本地已缓存的旧脏数据。
 */
export function sanitizeVodText(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  if (!raw.trim()) return undefined;

  let text = raw.replace(/\r\n?/g, '\n');
  // 两轮「剥标签 + 解码」：第一轮处理正常富文本，第二轮兜住 &amp;lt; 这类二次转义
  for (let pass = 0; pass < 2; pass += 1) {
    text = decodeHtmlEntities(stripHtmlTags(text));
  }
  // 二次转义解出来的标签残影（&amp;lt;b&amp;gt; → <b>）不留在简介里
  text = text.replace(/<[a-zA-Z/!][^>]*>/g, ' ');

  const lines = text
    .split('\n')
    .map((line) => line.replace(/\s+/g, ' ').trim())
    .filter(Boolean);
  return lines.length > 0 ? lines.join('\n') : undefined;
}

const UA_HEADERS = {
  'User-Agent':
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36',
  Accept: 'application/json',
};

export function cmsRequestHeaders(): Record<string, string> {
  return { ...UA_HEADERS };
}

/** 搜索响应 → 统一结果列表 */
export function parseSearchList(
  data: unknown,
  source: { key: string; name: string; url: string; isAdult?: boolean }
): SearchResultItem[] {
  if (!data || typeof data !== 'object') throw new Error('API返回的数据格式无效');
  const list = (data as { list?: unknown }).list;
  // 部分源站无结果时返回 list: null（而非 []），视为空结果而非格式错误
  if (list !== null && list !== undefined && !Array.isArray(list)) {
    throw new Error('API返回的数据格式无效');
  }
  return (Array.isArray(list) ? list : []).map((item) => {
    const vod = item as Record<string, unknown>;
    return {
      sourceKey: source.key,
      sourceName: source.name,
      vodId: String(vod.vod_id ?? ''),
      name: String(vod.vod_name ?? ''),
      pic: typeof vod.vod_pic === 'string' ? vod.vod_pic : undefined,
      typeName: typeof vod.type_name === 'string' ? vod.type_name : undefined,
      year: typeof vod.vod_year === 'string' ? vod.vod_year : undefined,
      area: typeof vod.vod_area === 'string' ? vod.vod_area : undefined,
      remarks: typeof vod.vod_remarks === 'string' ? vod.vod_remarks : undefined,
      updatedAt: typeof vod.vod_time === 'string' ? vod.vod_time : undefined,
      sourceUrl: source.url,
      isAdult: source.isAdult,
    };
  });
}

/** 苹果 CMS 分类目录条目（只有 ?ac=list 会返回 class 数组） */
export interface CmsClassEntry {
  type_id: string | number;
  type_name?: string;
}

/**
 * 解析 ?ac=list 的分类目录；返回非数组时视为该源不提供目录。
 * 动漫中心与短剧专场共用：type_id 为字符串或数字都认，type_name 非字符串时留空。
 */
export function parseCmsClasses(data: unknown): CmsClassEntry[] {
  if (!data || typeof data !== 'object') return [];
  const raw = (data as { class?: unknown }).class;
  if (!Array.isArray(raw)) return [];
  const out: CmsClassEntry[] = [];
  for (const entry of raw) {
    if (!entry || typeof entry !== 'object') continue;
    const id = (entry as { type_id?: unknown }).type_id;
    if (typeof id !== 'string' && typeof id !== 'number') continue;
    const name = (entry as { type_name?: unknown }).type_name;
    out.push({ type_id: id, type_name: typeof name === 'string' ? name : undefined });
  }
  return out;
}

/**
 * 从 vod_play_url 中提取分集地址：格式 源1$$$源2，集1$URL1#集2$URL2。
 * 部分源（如量子 lziapi、非凡 ffzy）第一条线路是网页中转页（…/share/xxx，不可播），
 * 真实 m3u8 在后面的线路里，因此优先取包含 m3u8 直链的线路；均无 m3u8 时回退第一条。
 */
export function extractEpisodesFromPlayUrl(playUrl: string): string[] {
  if (!playUrl) return [];
  const groups = playUrl
    .split('$$$')
    .map((group) =>
      group
        .split('#')
        .map((ep) => {
          const parts = ep.split('$');
          return parts.length > 1 ? parts[1] : '';
        })
        .filter((url) => url.startsWith('http://') || url.startsWith('https://'))
    )
    .filter((eps) => eps.length > 0);
  if (groups.length === 0) return [];
  return groups.find((eps) => eps.some((url) => url.includes('.m3u8'))) ?? groups[0];
}

/** 解析单条线路的分集地址与原始集名（集名在 $ 前） */
export function parsePlayGroup(group: string): { episodes: string[]; labels: string[] } {
  const episodes: string[] = [];
  const labels: string[] = [];
  for (const ep of group.split('#')) {
    const parts = ep.split('$');
    const url = parts.length > 1 ? parts[1] : '';
    if (!url.startsWith('http://') && !url.startsWith('https://')) continue;
    episodes.push(url);
    labels.push((parts[0] || '').trim());
  }
  return { episodes, labels };
}

/**
 * 解析全部可播线路：vod_play_from 与 vod_play_url 的 $$$ 分段一一对应。
 * 不再丢弃同源站内的第 2/3 条备用 m3u8 线路。
 */
export function parsePlayRoutes(
  playFrom: string | undefined,
  playUrl: string | undefined
): Array<{ name: string; episodes: string[]; episodeLabels?: string[] }> | undefined {
  if (!playUrl) return undefined;
  const names = (playFrom || '').split('$$$').map((s) => s.trim());
  const groups = playUrl.split('$$$');
  const routes: Array<{ name: string; episodes: string[]; episodeLabels?: string[] }> = [];
  groups.forEach((group, i) => {
    const { episodes, labels } = parsePlayGroup(group);
    if (episodes.length === 0) return;
    const hasLabels = labels.some(Boolean);
    routes.push({
      name: names[i] || `线路 ${i + 1}`,
      episodes,
      ...(hasLabels ? { episodeLabels: labels } : {}),
    });
  });
  return routes.length > 0 ? routes : undefined;
}

/** 从简介文本中兜底提取 m3u8 链接 */
export function extractM3u8FromText(text: string): string[] {
  if (!text) return [];
  const matches = text.match(M3U8_PATTERN) || [];
  return matches.map((link) => link.replace(/^\$/, ''));
}

/** 详情 JSON 响应 → 统一详情 */
export function parseDetail(
  data: unknown,
  source: { key: string; name: string; url: string }
): VideoDetail {
  const d = data as { list?: Record<string, unknown>[] };
  if (!d || !Array.isArray(d.list) || d.list.length === 0) {
    throw new Error('获取到的详情内容无效');
  }
  const vod = d.list[0];
  let episodes = extractEpisodesFromPlayUrl(String(vod.vod_play_url ?? ''));
  if (episodes.length === 0) {
    episodes = extractM3u8FromText(String(vod.vod_content ?? ''));
  }
  const playRoutes = parsePlayRoutes(
    typeof vod.vod_play_from === 'string' ? vod.vod_play_from : undefined,
    typeof vod.vod_play_url === 'string' ? vod.vod_play_url : undefined
  );
  // 集名与 episodes 使用同一条线路（优先含 m3u8 的那组）
  const primaryRoute = playRoutes?.find((r) => r.episodes.join('|') === episodes.join('|')) ?? playRoutes?.[0];
  const episodeLabels =
    primaryRoute?.episodeLabels && primaryRoute.episodeLabels.length === episodes.length
      ? primaryRoute.episodeLabels
      : playRoutes?.[0]?.episodeLabels;
  return {
    episodes,
    ...(episodeLabels ? { episodeLabels } : {}),
    ...(playRoutes ? { playRoutes } : {}),
    videoInfo: {
      title: str(vod.vod_name),
      cover: str(vod.vod_pic),
      // 简介 / 备注 / 导演 / 主演在源站常带原始标签与实体，这里统一清洗
      desc: sanitizeVodText(vod.vod_content),
      typeName: str(vod.type_name),
      year: str(vod.vod_year),
      area: str(vod.vod_area),
      director: sanitizeVodText(vod.vod_director),
      actor: sanitizeVodText(vod.vod_actor),
      remarks: sanitizeVodText(vod.vod_remarks),
      sourceKey: source.key,
      sourceName: source.name,
      sourceUrl: source.url,
    },
  };
}

function str(v: unknown): string | undefined {
  const s = typeof v === 'string' ? v.trim() : '';
  return s || undefined;
}

/**
 * 部分源的列表接口不返回播放地址，需要爬详情页 HTML 提取 m3u8。
 * 与旧版 handleSpecialSourceDetail 对齐。
 */
export function parseDetailPageHtml(
  html: string,
  source: { key: string; name: string; url: string }
): VideoDetail {
  // 先尝试通用模式，再尝试非凡影视的日期哈希特征路径
  let matches = html.match(/\$(https?:\/\/[^"'\s]+?\.m3u8)/g) || [];
  if (matches.length === 0) {
    matches = html.match(/\$(https?:\/\/[^"'\s]+?\/\d{8}\/\d+_[a-f0-9]+\/index\.m3u8)/g) || [];
  }
  // 去重并清理尾缀
  const episodes = [...new Set(matches)].map((link) => {
    let u = link.substring(1);
    const parenIndex = u.indexOf('(');
    if (parenIndex > 0) u = u.substring(0, parenIndex);
    return u;
  });

  const titleMatch = html.match(/<h1[^>]*>([^<]+)<\/h1>/);
  const descMatch = html.match(/<div[^>]*class=["']sketch["'][^>]*>([\s\S]*?)<\/div>/);

  return {
    episodes,
    videoInfo: {
      title: titleMatch ? titleMatch[1].trim() : undefined,
      // 详情页的 .sketch 区块本身就是富文本，交给统一的清洗函数（含实体解码）
      desc: descMatch ? sanitizeVodText(descMatch[1]) : undefined,
      sourceKey: source.key,
      sourceName: source.name,
      sourceUrl: source.url,
    },
  };
}

/** 敏感分类过滤（成人内容过滤，关键词与旧版保持一致） */
const ADULT_KEYWORDS = [
  '伦理片', '福利', '倫理片', '福利片', '日本伦理', '日本福利', '日本福利片', '日本伦理片', '擦边短剧', '擦边', '韩国伦理','里番动漫', '门事件', '萝莉少女', '制服诱惑', '国产传媒',
  'cosplay', '黑丝诱惑', '无码', '日本无码', '有码', '日本有码', 'SWAG',
  '网红主播', '色情片', '同性片', '福利视频', '无码高清', '有码高清', '91视频', '自拍偷拍', 'mini传媒', '福利片',
];

export function isAdultContent(typeName: string | undefined): boolean {
  if (!typeName) return false;
  return ADULT_KEYWORDS.some((k) => typeName.includes(k));
}

export function filterAdultResults<T extends { typeName?: string }>(items: T[], enabled: boolean): T[] {
  if (!enabled) return items;
  return items.filter((item) => !isAdultContent(item.typeName));
}

/**
 * 归一化标题/关键词：去空白、标点与符号，转小写。
 * 用于跨标点差异匹配（源站存「摔跤吧!爸爸」而用户搜「摔跤吧！爸爸」）。
 */
export function normalizeTitle(s: string): string {
  return toSimplifiedChinese(s).toLowerCase().replace(/[\s\p{P}\p{S}]+/gu, '');
}

/**
 * 仅将独立数字或明确的「第 N 季」后缀作为季数别名。
 *
 * `bareNeedsSpace` 区分两侧：
 * - 查询侧传 false：用户习惯直接输入「庆余年2」，数字前没有空格也得认成季数
 * - 标题侧保持 true：必须有空格，避免把片名自带的数字（「电影2」）误判成第二季
 */
function parseSeasonSuffix(
  title: string,
  allowAnnotations = false,
  bareNeedsSpace = true
): { base: string; season: number; explicit: boolean } | undefined {
  // 标题侧允许「第二季」后跟任意附注：粤语、预告片、【影视解说】、无分隔符的「第二季粤语」都算
  const explicitPattern = allowAnnotations
    ? /^(.*?)\s*第\s*([1-9]\d?|[一二两三四五六七八九十]{1,3})\s*季.*$/u
    : /^(.*?)\s*第\s*([1-9]\d?|[一二两三四五六七八九十]{1,3})\s*季$/u;
  const explicit = title.trim().match(explicitPattern);
  const bare = title.trim().match(bareNeedsSpace ? /^(.*?)\s+([1-9]\d?)$/u : /^(.*?)\s*([1-9]\d?)$/u);
  const match = explicit ?? bare;
  if (!match || !normalizeTitle(match[1])) return undefined;
  const value = match[2];
  const digits = '零一二三四五六七八九';
  let season = Number(value);
  if (!Number.isFinite(season)) {
    const chinese = value.replace('两', '二');
    if (/^[一二三四五六七八九]$/u.test(chinese)) {
      season = digits.indexOf(chinese);
    } else if (/^[一二三四五六七八九]?十[一二三四五六七八九]?$/u.test(chinese)) {
      const [tens, units] = chinese.split('十');
      season = (tens ? digits.indexOf(tens) : 1) * 10 + (units ? digits.indexOf(units) : 0);
    }
  }
  if (!Number.isFinite(season)) return undefined;
  return { base: match[1], season, explicit: Boolean(explicit) };
}

/** 数字必须完整命中，避免第 2 季误匹配 12 或 20。 */
function includesKeyword(title: string, keyword: string): boolean {
  if (!title || !keyword) return false;
  let index = title.indexOf(keyword);
  while (index >= 0) {
    const before = title[index - 1] ?? '';
    const after = title[index + keyword.length] ?? '';
    if ((!/^\d/u.test(keyword) || !/\d/u.test(before)) &&
        (!/\d$/u.test(keyword) || !/\d/u.test(after))) return true;
    index = title.indexOf(keyword, index + 1);
  }
  return false;
}

/**
 * 关键词只解析一次。
 * filterRelevantResults 会对同一个查询过滤几百上千条结果，
 * 关键词的归一化、季数解析、分词结果对每条都相同，没必要重复算。
 */
interface PreparedQuery {
  normalized: string;
  season?: { base: string; season: number; explicit: boolean };
  tokens: string[];
}

function prepareQuery(wd: string): PreparedQuery | undefined {
  const normalized = normalizeTitle(wd);
  if (!normalized) return undefined;
  return {
    normalized,
    // 查询侧允许「庆余年2」这种无空格写法
    season: parseSeasonSuffix(wd, false, false),
    tokens: wd.trim().split(/\s+/).map(normalizeTitle).filter(Boolean),
  };
}

function matchesPrepared(nName: string, query: PreparedQuery): boolean {
  if (includesKeyword(nName, query.normalized)) return true;
  return query.tokens.length > 1 && query.tokens.every((token) => includesKeyword(nName, token));
}

function isRelevantPrepared(name: string, query: PreparedQuery): boolean {
  const nName = normalizeTitle(name);
  if (!nName) return false;
  const titleSeason = parseSeasonSuffix(name, true);
  if (query.season && titleSeason) {
    if (query.season.season !== titleSeason.season) return false;
    if (query.season.explicit || titleSeason.explicit) {
      const baseQuery = prepareQuery(query.season.base);
      if (baseQuery) return matchesPrepared(normalizeTitle(titleSeason.base), baseQuery);
    }
  }
  return matchesPrepared(nName, query);
}

/**
 * 忽略标点和大小写，多词查询要求每个词都命中。
 * 独立的末尾数字也可匹配明确的中文季数后缀；
 * 标题内部的数字与四位年份不作为季数别名。
 */
export function isRelevant(name: string, wd: string): boolean {
  const query = prepareQuery(wd);
  if (!query) return true;
  return isRelevantPrepared(name, query);
}

/** 丢弃无关结果；即使全部不相关，也不能返回源站的原始目录。 */
export function filterRelevantResults<T extends { name?: string }>(items: T[], wd: string): T[] {
  const query = prepareQuery(wd);
  if (!query) return items;
  return items.filter((item) => isRelevantPrepared(item.name || '', query));
}
