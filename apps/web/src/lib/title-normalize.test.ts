import { describe, expect, it } from 'vitest';
import {
  extractLatestEpisodeScore,
  inferQualityTierFromText,
  matchesQualityTier,
  normalizeMediaTitle,
  pickBestPoster,
  scorePosterUrl,
  toSimplifiedChinese,
} from './title-normalize';
import type { SearchResultItem } from './types';

describe('title-normalize', () => {
  it('converts common traditional Chinese film titles to simplified', () => {
    expect(toSimplifiedChinese('慶餘年 第二季')).toBe('庆余年 第二季');
    expect(toSimplifiedChinese('葬送的芙莉蓮')).toBe('葬送的芙莉莲');
    expect(toSimplifiedChinese('沙丘2 (2024)')).toBe('沙丘2 (2024)');
  });

  it('normalizes season suffixes, year brackets, and quality noise into the same canonicalKey', () => {
    const a = normalizeMediaTitle('慶餘年 第二季 [4K]');
    const b = normalizeMediaTitle('庆余年 第2季 (2024)');
    const c = normalizeMediaTitle('庆余年2 BD高清');
    expect(a.canonicalKey).toBe(b.canonicalKey);
    expect(b.canonicalKey).toBe(c.canonicalKey);
    expect(b.year).toBe('2024');
    expect(a.season).toBe(2);
  });

  it('picks higher quality posters over low-res or placeholder URLs', () => {
    const items: Pick<SearchResultItem, 'pic'>[] = [
      { pic: 'http://cdn.example.com/nopic.jpg' },
      { pic: 'http://img.example.com/thumb/poster_s.jpg' },
      { pic: 'https://img9.doubanio.com/view/photo/l_ratio_poster/public/p123456.jpg' },
    ];
    expect(scorePosterUrl(items[0].pic)).toBeLessThan(0);
    expect(pickBestPoster(items)).toBe('https://img9.doubanio.com/view/photo/l_ratio_poster/public/p123456.jpg');
  });

  it('infers quality tiers and filters items by quality', () => {
    expect(inferQualityTierFromText('4K HDR 蓝光')).toBe('4k');
    expect(inferQualityTierFromText('1080P 超清')).toBe('1080p');
    expect(inferQualityTierFromText('720P 高清')).toBe('720p');

    const item4k: SearchResultItem = {
      sourceKey: 'nas',
      sourceName: 'NAS',
      vodId: '1',
      name: '沙丘2',
      qualityHint: '4K · HDR',
    };
    const item720: SearchResultItem = {
      sourceKey: 'pub',
      sourceName: 'Public',
      vodId: '2',
      name: '沙丘2',
      remarks: 'HD720P',
    };

    expect(matchesQualityTier([item4k, item720], '4k', {})).toBe(true);
    expect(matchesQualityTier([item720], '4k', {})).toBe(false);
    expect(matchesQualityTier([item720], '720p', {})).toBe(true);
  });

  it('extracts episode numbers for latest sorting', () => {
    expect(extractLatestEpisodeScore('更新至第 24 集')).toBe(24);
    expect(extractLatestEpisodeScore('完结')).toBe(0);
  });
});
