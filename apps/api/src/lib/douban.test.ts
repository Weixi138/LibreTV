import { describe, expect, it } from 'vitest';
import { buildRexxarRecommendParams } from './douban';

describe('buildRexxarRecommendParams', () => {
  it('maps 热门 / 最新 / 豆瓣高分 to empty tags with proper sort codes', () => {
    expect(buildRexxarRecommendParams('movie', '热门')).toEqual({
      tags: '',
      sort: 'U',
      selectedCategories: {},
    });
    expect(buildRexxarRecommendParams('movie', '最新')).toEqual({
      tags: '',
      sort: 'R',
      selectedCategories: {},
    });
    expect(buildRexxarRecommendParams('tv', '豆瓣高分')).toEqual({
      tags: '',
      sort: 'S',
      selectedCategories: {},
    });
  });

  it('maps 日本动画 and multi-dimensional tags cleanly', () => {
    expect(buildRexxarRecommendParams('tv', '日本动画')).toEqual({
      tags: '动画,日本',
      sort: 'U',
      selectedCategories: { 类型: '动画', 地区: '日本' },
    });

    expect(buildRexxarRecommendParams('movie', '华语,科幻', 'S')).toEqual({
      tags: '华语,科幻',
      sort: 'S',
      selectedCategories: { 地区: '华语', 类型: '科幻' },
    });
  });
});
