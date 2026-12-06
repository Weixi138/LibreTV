import { describe, expect, it } from 'vitest';
import {
  MEDIA_CATEGORIES,
  MEDIA_CATEGORY_LABELS,
  normalizeMediaCategory,
  normalizeVodSourceCategory,
  VOD_SOURCE_CATEGORIES,
} from './media-category';

describe('normalizeVodSourceCategory', () => {
  it('将历史 vod 分类平滑迁移为综合源', () => {
    expect(normalizeVodSourceCategory('vod')).toBe('general');
    expect(normalizeVodSourceCategory(undefined)).toBe('general');
    expect(normalizeVodSourceCategory('unknown')).toBe('general');
  });

  it('保留六种细分分类，movie/tv 旧值归入影视源', () => {
    for (const category of VOD_SOURCE_CATEGORIES) {
      expect(normalizeVodSourceCategory(category)).toBe(category);
    }
    expect(normalizeVodSourceCategory('movie')).toBe('movie_tv');
    expect(normalizeVodSourceCategory('tv')).toBe('movie_tv');
  });
});

describe('normalizeMediaCategory', () => {
  it('精确归类采集站常见 type_name', () => {
    expect(normalizeMediaCategory('国产剧')).toBe('tv');
    expect(normalizeMediaCategory('欧美剧')).toBe('tv');
    expect(normalizeMediaCategory('日韩动漫')).toBe('anime');
    expect(normalizeMediaCategory('动作片')).toBe('movie');
    expect(normalizeMediaCategory('大陆综艺')).toBe('variety');
    expect(normalizeMediaCategory('自然纪录片')).toBe('documentary');
    expect(normalizeMediaCategory('微短剧')).toBe('short');
  });

  it('备注可修正模糊栏目名', () => {
    expect(normalizeMediaCategory('综合', '正在连载的国产剧')).toBe('tv');
    expect(normalizeMediaCategory('影视', '剧场版 咒术回战')).toBe('anime');
    expect(normalizeMediaCategory('其他', '竖屏微短剧')).toBe('short');
  });

  it('播放源分类作为弱提示，不覆盖明确的片名类型关键词', () => {
    expect(normalizeMediaCategory('综艺', undefined, 'anime')).toBe('anime');
    expect(normalizeMediaCategory('纪录片', undefined, 'short')).toBe('short');
    expect(normalizeMediaCategory('', undefined, 'anime')).toBe('anime');
    expect(normalizeMediaCategory('', undefined, 'short')).toBe('short');
    expect(normalizeMediaCategory('', undefined, 'variety_doc')).toBe('variety');
    expect(normalizeMediaCategory('', undefined, 'private')).toBe('movie');
  });

  it('六类标准类目与标签一一对应', () => {
    expect(MEDIA_CATEGORIES).toHaveLength(6);
    for (const category of MEDIA_CATEGORIES) {
      expect(MEDIA_CATEGORY_LABELS[category]).toBeTruthy();
    }
  });
});
