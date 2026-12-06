import { describe, expect, it } from 'vitest';
import {
  parseDiscoverParams,
  rankDiscoverItems,
  resolveDoubanQueryForFilters,
  serializeDiscoverParams,
} from './discover-filters';
import type { DoubanItem } from './types';

describe('discover-filters', () => {
  it('parses and serializes URL search params safely', () => {
    const sp = new URLSearchParams('channel=anime&region=japan&genre=healing&sort=rating&day=5');
    const parsed = parseDiscoverParams(sp, 1);
    expect(parsed).toEqual({
      channel: 'anime',
      region: 'japan',
      genre: 'healing',
      sort: 'rating',
      day: 5,
    });
    expect(serializeDiscoverParams(parsed)).toBe('channel=anime&region=japan&genre=healing&sort=rating&day=5');

    const invalid = new URLSearchParams('channel=unknown&day=99');
    expect(parseDiscoverParams(invalid, 3)).toEqual({
      channel: 'all',
      region: 'all',
      genre: 'all',
      sort: 'recommend',
      day: 3,
    });
  });

  it('maps filter combinations to Douban API params', () => {
    expect(
      resolveDoubanQueryForFilters({ channel: 'anime', region: 'all', genre: 'all', sort: 'recommend', day: 1 })
    ).toEqual({ type: 'tv', tag: '日本动画' });

    expect(
      resolveDoubanQueryForFilters({ channel: 'movie', region: 'japan', genre: 'all', sort: 'recommend', day: 1 })
    ).toEqual({ type: 'movie', tag: '日本' });

    expect(
      resolveDoubanQueryForFilters({ channel: 'movie', region: 'chinese', genre: 'scifi', sort: 'rating', day: 1 })
    ).toEqual({ type: 'movie', tag: '华语,科幻', sort: 'S' });

    expect(
      resolveDoubanQueryForFilters({ channel: 'short', region: 'all', genre: 'all', sort: 'latest', day: 1 })
    ).toEqual({ type: 'tv', tag: '短剧', sort: 'R' });
  });

  it('filters disliked titles and ranks by rating or preferred keywords', () => {
    const items: DoubanItem[] = [
      { id: '1', title: '普通电影', cover: 'a.jpg', rating: '7.1' },
      { id: '2', title: '海街日记', cover: 'b.jpg', rating: '8.8' },
      { id: '3', title: '千与千寻', cover: 'c.jpg', rating: '9.4' },
    ];

    const byRating = rankDiscoverItems(items, {
      sort: 'rating',
      dislikedTitles: ['千与千寻'],
    });
    expect(byRating.map((i) => i.title)).toEqual(['海街日记', '普通电影']);

    const byPref = rankDiscoverItems(items, {
      sort: 'recommend',
      dislikedTitles: [],
      preferredKeywords: ['海街'],
    });
    expect(byPref[0].title).toBe('海街日记');
  });
});
