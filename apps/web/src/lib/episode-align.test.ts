import { describe, expect, it } from 'vitest';
import {
  alignEpisodeIndex,
  extractMainEpisodeNumber,
  isExtraOrPreviewEpisode,
} from './episode-align';

describe('episode-align (换源防错集智能对齐)', () => {
  it('detects extra/preview episodes accurately', () => {
    expect(isExtraOrPreviewEpisode('先导片')).toBe(true);
    expect(isExtraOrPreviewEpisode('第05集预告')).toBe(true);
    expect(isExtraOrPreviewEpisode('幕后花絮')).toBe(true);
    expect(isExtraOrPreviewEpisode('PV1')).toBe(true);
    expect(isExtraOrPreviewEpisode('第05集')).toBe(false);
    expect(isExtraOrPreviewEpisode('EP12')).toBe(false);
  });

  it('extracts main episode numbers from various label formats', () => {
    expect(extractMainEpisodeNumber('第04集')).toBe(4);
    expect(extractMainEpisodeNumber('第 12 话')).toBe(12);
    expect(extractMainEpisodeNumber('EP08')).toBe(8);
    expect(extractMainEpisodeNumber('03')).toBe(3);
    expect(extractMainEpisodeNumber('第04集预告')).toBeNull();
  });

  it('aligns main episode index when source A has a leading preview and source B does not', () => {
    // 源 A: [先导片, 第1集, 第2集, 第3集] -> 当前在 index=2 (第2集)
    const currentEpisodes = [
      '先导片$https://a.com/pv.m3u8',
      '第1集$https://a.com/1.m3u8',
      '第2集$https://a.com/2.m3u8',
      '第3集$https://a.com/3.m3u8',
    ];
    // 源 B: [第1集, 第2集, 第3集] -> 对齐后应落到 index=1 (第2集)
    const targetEpisodes = [
      '第1集$https://b.com/1.m3u8',
      '第2集$https://b.com/2.m3u8',
      '第3集$https://b.com/3.m3u8',
    ];
    expect(
      alignEpisodeIndex({
        currentEpisodes,
        currentIndex: 2,
        targetEpisodes,
      })
    ).toBe(1);
  });

  it('aligns when target source has extra PV/SP entries before main episodes', () => {
    const currentEpisodes = ['https://a.com/1.m3u8', 'https://a.com/2.m3u8', 'https://a.com/3.m3u8'];
    const targetEpisodes = ['https://b.com/pv.m3u8', 'https://b.com/sp.m3u8', 'https://b.com/1.m3u8', 'https://b.com/2.m3u8'];
    const targetLabels = ['先导片', '特别篇SP', '第01集', '第02集'];
    expect(
      alignEpisodeIndex({
        currentEpisodes,
        currentIndex: 1, // 第 2 集
        targetEpisodes,
        targetLabels,
      })
    ).toBe(3);
  });
});
