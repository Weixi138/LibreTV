import { describe, expect, it } from 'vitest';
import {
  buildQuickCommands,
  fuzzyMatch,
  looksLikeNaturalLanguageQuery,
  parseAiRecommendations,
} from './command-palette';

describe('command-palette', () => {
  it('matches simplified/traditional queries and subsequences', () => {
    expect(fuzzyMatch('庆余年', '慶餘年 第二季').matched).toBe(true);
    expect(fuzzyMatch('海日', '海街日记').matched).toBe(true);
    expect(fuzzyMatch('沙丘', '沙丘 2').score).toBeGreaterThan(80);
    expect(fuzzyMatch('xyz', '海街日记').matched).toBe(false);
  });

  it('detects natural language movie recommendation prompts', () => {
    expect(looksLikeNaturalLanguageQuery('想看一部像海街日记一样治愈的电影')).toBe(true);
    expect(looksLikeNaturalLanguageQuery('有没有高分科幻电影？')).toBe(true);
    expect(looksLikeNaturalLanguageQuery('沙丘2')).toBe(false);
  });

  it('parses structured AI recommendation lines and markdown fallbacks', () => {
    const sample = [
      '- 《小森林 夏秋篇》 | 评分: 9.0 | 四季农耕与料理的安静治愈',
      '- 《步履不停》 | 评分: 8.8 | 是枝裕和镜头下的夏日午后',
      '3. **菊次郎的夏天**（8.9）- 蓝色海岸与温柔旅途',
    ].join('\n');

    const cards = parseAiRecommendations(sample);
    expect(cards).toHaveLength(3);
    expect(cards[0]).toEqual({
      title: '小森林 夏秋篇',
      rating: '9.0',
      reason: '四季农耕与料理的安静治愈',
    });
    expect(cards[2]).toEqual({
      title: '菊次郎的夏天',
      rating: '8.9',
      reason: '蓝色海岸与温柔旅途',
    });
  });

  it('includes admin command only for admin role', () => {
    const memberCmds = buildQuickCommands(false);
    const adminCmds = buildQuickCommands(true);
    expect(memberCmds.some((c) => c.href === '/admin')).toBe(false);
    expect(adminCmds.some((c) => c.href === '/admin')).toBe(true);
  });
});
