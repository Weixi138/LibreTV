import type { SearchResultItem, SourceConfig } from './types';

/**
 * 短剧专场的纯逻辑：识别短剧源 / 短剧条目、题材筛选、分集索引与集数解析。
 * 全部保持无副作用，供页面与单测共用。
 */

export type ShortsGenre = 'all' | 'urban' | 'mystery' | 'costume' | 'counterattack' | 'comedy' | 'new';

export interface ShortsGenreOption {
  key: ShortsGenre;
  label: string;
  keywords: string[];
}

export const SHORTS_GENRES: ShortsGenreOption[] = [
  { key: 'all', label: '全部', keywords: [] },
  { key: 'urban', label: '都市', keywords: ['都市', '霸总', '豪门', '总裁', '职场', '甜宠', '闪婚'] },
  { key: 'mystery', label: '悬疑', keywords: ['悬疑', '推理', '探案', '惊悚', '复仇', '罪案'] },
  { key: 'costume', label: '古装', keywords: ['古装', '穿越', '宫廷', '仙侠', '王爷', '重生', '王妃'] },
  { key: 'counterattack', label: '逆袭', keywords: ['逆袭', '打脸', '战神', '赘婿', '崛起', '翻身'] },
  { key: 'comedy', label: '轻喜', keywords: ['喜剧', '轻喜', '搞笑', '沙雕', '甜宠', '萌宝'] },
  { key: 'new', label: '本周新更', keywords: [] },
];

const SHORT_SOURCE_RE = /(短剧|微短剧|竖屏|duanju|short)/i;
const SHORT_ITEM_RE =
  /(短剧|微短剧|竖屏|霸总|逆袭|重生|穿越|赘婿|战神|甜宠|闪婚|萌宝|打脸|复仇|王妃|王爷|总裁|豪门)/;

/** 源名称或地址带「短剧 / duanju / short」时视为专用短剧源 */
export function isShortDramaSource(source: Pick<SourceConfig, 'name' | 'url'>): boolean {
  return SHORT_SOURCE_RE.test(source.name || '') || SHORT_SOURCE_RE.test(source.url || '');
}

/** 条目名称 / 分类 / 备注是否具备短剧特征 */
export function looksLikeShortDrama(item: Pick<SearchResultItem, 'name' | 'typeName' | 'remarks'>): boolean {
  return [item.name, item.typeName, item.remarks].some((text) => text && SHORT_ITEM_RE.test(text));
}

/**
 * 短剧目录兜底：
 * - 专用短剧源返回的条目全部可信；
 * - 普通采集源只保留带短剧特征的条目；
 * - 严格过滤后为空时退回原始列表，保证「没有专用源也能看」的平滑降级。
 */
export function filterShortDramaCatalog(
  items: SearchResultItem[],
  shortSourceKeys: Set<string>
): SearchResultItem[] {
  const strict = items.filter(
    (item) => shortSourceKeys.has(item.sourceKey) || looksLikeShortDrama(item)
  );
  return strict.length > 0 ? strict : items;
}

const THIS_WEEK_MS = 7 * 24 * 60 * 60 * 1000;

function updatedWithinWeek(item: SearchResultItem, now: number): boolean {
  if (!item.updatedAt) return false;
  const time = Date.parse(item.updatedAt);
  if (Number.isFinite(time)) return now - time <= THIS_WEEK_MS;
  const numeric = Number(item.updatedAt);
  return Number.isFinite(numeric) && numeric > 0 && now - numeric <= THIS_WEEK_MS;
}

/** 题材筛选；「本周新更」既认更新时间，也认「更新至 / 连载」类备注 */
export function filterShortsByGenre(
  items: SearchResultItem[],
  genre: ShortsGenre,
  now = Date.now()
): SearchResultItem[] {
  if (genre === 'all') return items;
  if (genre === 'new') {
    return items.filter(
      (item) =>
        updatedWithinWeek(item, now) ||
        /(更新|新更|连载|本周)/.test(`${item.remarks || ''}${item.typeName || ''}`)
    );
  }
  const option = SHORTS_GENRES.find((g) => g.key === genre);
  if (!option) return items;
  return items.filter((item) => {
    const text = `${item.name || ''}${item.typeName || ''}${item.remarks || ''}`;
    return option.keywords.some((keyword) => text.includes(keyword));
  });
}

/** 从「更新至 30 集 / 全 80 集 / 共 24 集」解析出总集数，失败返回 0 */
export function parseEpisodeCount(remarks: string | undefined): number {
  if (!remarks) return 0;
  const match = remarks.match(/(?:更新至|全|共|已更新)\s*(\d{1,4})\s*集/);
  return match ? Math.min(9999, parseInt(match[1], 10)) : 0;
}

/** 上下滑动切集：返回夹紧后的新索引；无相邻集时返回原索引 */
export function stepEpisodeIndex(current: number, count: number, delta: 1 | -1): number {
  if (count <= 0) return 0;
  const next = current + delta;
  if (next < 0 || next >= count) return Math.max(0, Math.min(current, count - 1));
  return next;
}

/** 单集编号展示：01、02 … */
export function formatEpisodeNumber(index: number): string {
  return String(Math.max(0, index) + 1).padStart(2, '0');
}

/** 选集分段长度：短剧每 50 集切一段，即 1-50 / 51-100 / 101+ */
export const EPISODE_SEGMENT_SIZE = 50;

export interface EpisodeSegment {
  key: string;
  label: string;
  /** 起始集下标（含，从 0 开始） */
  start: number;
  /** 结束集下标（不含） */
  end: number;
}

/**
 * 选集分段。
 * 短剧动辄 80~150 集，一次铺开会把选集抽屉撑爆，也会让 100 集之后的集数
 * 因为 slice(0, 80) 之类的硬截断彻底不可选；这里按 50 集一段切成
 * `1-50 / 51-100 / 101+`，每段内部集数完整无截断。
 */
export function buildEpisodeSegments(count: number): EpisodeSegment[] {
  const total = Math.max(0, Math.floor(count));
  const segments: EpisodeSegment[] = [];
  for (let start = 0; start < total; start += EPISODE_SEGMENT_SIZE) {
    const end = Math.min(total, start + EPISODE_SEGMENT_SIZE);
    const first = start + 1;
    // 前两段写成 1-50 / 51-100，之后统一用「起止开放」标签（101+）
    const label = start >= EPISODE_SEGMENT_SIZE * 2 ? `${first}+` : `${first}-${end}`;
    segments.push({ key: `${start}-${end}`, label, start, end });
  }
  return segments;
}
