import { describe, expect, it } from 'vitest';
import {
  buildEpisodeSegments,
  filterShortDramaCatalog,
  filterShortsByGenre,
  formatEpisodeNumber,
  isShortDramaSource,
  looksLikeShortDrama,
  parseEpisodeCount,
  stepEpisodeIndex,
} from './shorts';
import type { SearchResultItem } from './types';

const item = (patch: Partial<SearchResultItem>): SearchResultItem => ({
  sourceKey: 'src_a',
  sourceName: 'A',
  vodId: '1',
  name: '示例',
  ...patch,
});

describe('短剧识别', () => {
  it('源名/地址含短剧关键字即视为专用短剧源', () => {
    expect(isShortDramaSource({ name: '短剧大全', url: 'https://a/api' })).toBe(true);
    expect(isShortDramaSource({ name: 'x', url: 'https://duanju.api/vod' })).toBe(true);
    expect(isShortDramaSource({ name: '普通影视', url: 'https://a/api' })).toBe(false);
  });

  it('条目特征来自名称/分类/备注', () => {
    expect(looksLikeShortDrama({ name: '霸总的替身新娘', typeName: '都市' })).toBe(true);
    expect(looksLikeShortDrama({ name: 'Long Movie', typeName: '电影' })).toBe(false);
  });
});

describe('短剧目录兜底', () => {
  const shortSourceKeys = new Set(['short_src']);

  it('专用源条目全保留，普通源只保留短剧特征条目', () => {
    const items = [
      item({ sourceKey: 'short_src', name: '任意剧' }),
      item({ sourceKey: 'normal', name: '逆袭人生', typeName: '短剧' }),
      item({ sourceKey: 'normal', name: '普通电影' }),
    ];
    const result = filterShortDramaCatalog(items, shortSourceKeys);
    expect(result.map((i) => i.name)).toEqual(['任意剧', '逆袭人生']);
  });

  it('严格过滤为空时退回原始列表（平滑降级）', () => {
    const items = [item({ sourceKey: 'normal', name: '普通电影' })];
    expect(filterShortDramaCatalog(items, shortSourceKeys)).toEqual(items);
  });
});

describe('题材筛选', () => {
  const now = Date.parse('2026-12-06T00:00:00Z');
  const items = [
    item({ name: '霸总的心尖宠', typeName: '都市' }),
    item({ name: '古装王妃逆袭', typeName: '古装' }),
    item({ name: '某剧', remarks: '更新至30集', updatedAt: '2026-12-04T00:00:00Z' }),
  ];

  it('all 原样返回', () => {
    expect(filterShortsByGenre(items, 'all', now)).toHaveLength(3);
  });

  it('关键词命中题材', () => {
    expect(filterShortsByGenre(items, 'urban', now).map((i) => i.name)).toEqual(['霸总的心尖宠']);
  });

  it('本周新更认更新时间与更新备注', () => {
    const result = filterShortsByGenre(items, 'new', now);
    expect(result.map((i) => i.name)).toEqual(['某剧']);
  });
});

describe('集数解析与滑集', () => {
  it('解析 更新至 / 全 / 共 集数', () => {
    expect(parseEpisodeCount('更新至30集')).toBe(30);
    expect(parseEpisodeCount('全80集')).toBe(80);
    expect(parseEpisodeCount('共 24 集')).toBe(24);
    expect(parseEpisodeCount('完结')).toBe(0);
    expect(parseEpisodeCount(undefined)).toBe(0);
  });

  it('上下滑夹紧在 [0, count-1]', () => {
    expect(stepEpisodeIndex(0, 5, -1)).toBe(0);
    expect(stepEpisodeIndex(4, 5, 1)).toBe(4);
    expect(stepEpisodeIndex(2, 5, 1)).toBe(3);
    expect(stepEpisodeIndex(0, 0, 1)).toBe(0);
  });

  it('集号补零展示', () => {
    expect(formatEpisodeNumber(0)).toBe('01');
    expect(formatEpisodeNumber(9)).toBe('10');
    expect(formatEpisodeNumber(123)).toBe('124');
  });
});

describe('选集分段', () => {
  it('按 1-50 / 51-100 / 101+ 切段', () => {
    const segments = buildEpisodeSegments(130);
    expect(segments.map((segment) => segment.label)).toEqual(['1-50', '51-100', '101+']);
    expect(segments.map((segment) => [segment.start, segment.end])).toEqual([
      [0, 50],
      [50, 100],
      [100, 130],
    ]);
  });

  it('不足一段时只有一段，且不丢尾集', () => {
    expect(buildEpisodeSegments(30)).toEqual([{ key: '0-30', label: '1-30', start: 0, end: 30 }]);
    expect(buildEpisodeSegments(50)).toEqual([{ key: '0-50', label: '1-50', start: 0, end: 50 }]);
    expect(buildEpisodeSegments(100).map((segment) => segment.label)).toEqual(['1-50', '51-100']);
  });

  it('超过 80 集的短剧不会被硬截断：所有集下标都落在某一段内', () => {
    const count = 150;
    const segments = buildEpisodeSegments(count);
    const covered = new Set<number>();
    for (const segment of segments) {
      for (let index = segment.start; index < segment.end; index += 1) covered.add(index);
    }
    expect(covered.size).toBe(count);
    expect(covered.has(80)).toBe(true);
    expect(covered.has(149)).toBe(true);
  });

  it('非法集数返回空分段', () => {
    expect(buildEpisodeSegments(0)).toEqual([]);
    expect(buildEpisodeSegments(-3)).toEqual([]);
    expect(buildEpisodeSegments(Number.NaN)).toEqual([]);
  });
});
