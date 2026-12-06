import { describe, expect, it } from 'vitest';
import {
  classifyWeeklyChannel,
  cmsItemToWeekly,
  countWeeklyByDay,
  filterWeeklyByDay,
  mergeWeeklyItems,
  metaItemToWeekly,
  parseUpdatedAt,
  sortWeeklyItems,
  weekdayOf,
} from './weekly';

describe('weekly helpers', () => {
  it('classifies type_name into channels with short/anime priority', () => {
    expect(classifyWeeklyChannel('短剧')).toBe('short');
    expect(classifyWeeklyChannel('国产动漫')).toBe('anime');
    expect(classifyWeeklyChannel('综艺')).toBe('variety');
    expect(classifyWeeklyChannel('动作片')).toBe('movie');
    expect(classifyWeeklyChannel('国产剧')).toBe('tv');
    expect(classifyWeeklyChannel(undefined, '某某微短剧')).toBe('short');
  });

  it('parses vod_time variants and derives weekday', () => {
    const date = parseUpdatedAt('2026-12-05 10:00:00');
    expect(date?.getFullYear()).toBe(2026);
    const epoch = parseUpdatedAt('1765000000');
    expect(epoch).toBeInstanceOf(Date);
    expect(weekdayOf(new Date('2026-12-07T12:00:00'))).toBe(1);
    expect(weekdayOf(new Date('2026-12-06T12:00:00'))).toBe(7);
  });

  it('merges same-title items across sources and keeps direct play info', () => {
    const cms = cmsItemToWeekly({
      sourceKey: 'a',
      sourceName: '源A',
      vodId: '1',
      name: '庆余年 第二季',
      pic: 'https://img.example/a.jpg',
      typeName: '国产剧',
      updatedAt: '2026-12-05 10:00:00',
      sourceUrl: 'https://a.example/api.php/provide/vod',
    });
    const bangumi = metaItemToWeekly({
      title: '庆余年2',
      cover: 'https://lain.bgm.tv/pic/cover/l/x.jpg',
      rating: '8.2',
      channel: 'tv',
      origin: 'bangumi',
    });
    expect(cms && bangumi).toBeTruthy();
    const merged = mergeWeeklyItems([cms!, bangumi!]);
    expect(merged).toHaveLength(1);
    expect(merged[0].sourceCount).toBe(2);
    expect(merged[0].sourceKey).toBe('a');
    expect(merged[0].rating).toBe('8.2');
    expect(merged[0].origin).toBe('cms');
  });

  it('sorts by latest / rating / sources', () => {
    const items = [
      { ...metaItemToWeekly({ title: 'A', cover: 'x', rating: '7.0', channel: 'tv', origin: 'douban' })!, sourceCount: 1, updatedAt: '2026-12-01 00:00:00' },
      { ...metaItemToWeekly({ title: 'B', cover: 'x', rating: '9.0', channel: 'tv', origin: 'douban' })!, sourceCount: 3, updatedAt: '2026-12-05 00:00:00' },
    ];
    expect(sortWeeklyItems(items, 'latest')[0].title).toBe('B');
    expect(sortWeeklyItems(items, 'rating')[0].title).toBe('B');
    expect(sortWeeklyItems(items, 'sources')[0].title).toBe('B');
  });

  it('filters by day and counts weekday buckets', () => {
    const items = [
      { ...metaItemToWeekly({ title: 'Mon', cover: 'x', channel: 'tv', origin: 'bangumi', weekday: 1 })!, sourceCount: 1 },
      { ...metaItemToWeekly({ title: 'Tue', cover: 'x', channel: 'tv', origin: 'bangumi', weekday: 2 })!, sourceCount: 1 },
    ];
    const counts = countWeeklyByDay(items, 1);
    expect(counts.all).toBe(2);
    expect(counts.today).toBe(1);
    expect(counts.days[2]).toBe(1);
    expect(filterWeeklyByDay(items, 'today', 1).map((i) => i.title)).toEqual(['Mon']);
    expect(filterWeeklyByDay(items, 2, 1).map((i) => i.title)).toEqual(['Tue']);
  });
});