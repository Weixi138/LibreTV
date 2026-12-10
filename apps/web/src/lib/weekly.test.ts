import { describe, expect, it } from 'vitest';
import {
  beijingDayStart,
  classifyWeeklyChannel,
  cmsItemToWeekly,
  countWeeklyByDay,
  filterWeeklyByDay,
  mergeWeeklyItems,
  metaItemToWeekly,
  parseUpdatedAt,
  sortWeeklyItems,
  weekdayOf,
  type WeeklyItem,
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
    expect(weekdayOf(new Date('2026-12-07T12:00:00+08:00'))).toBe(1);
    expect(weekdayOf(new Date('2026-12-06T12:00:00+08:00'))).toBe(7);
  });

  it('uses UTC+8 for naive CMS times and timestamps around midnight', () => {
    // 北京时间周一 00:30 = UTC 周日 16:30，UTC 服务器不能算成周日
    const naive = parseUpdatedAt('2026-12-07 00:30:00');
    expect(naive?.toISOString()).toBe('2026-12-06T16:30:00.000Z');
    expect(weekdayOf(naive!)).toBe(1);

    const epochSeconds = String(Date.parse('2026-12-06T16:30:00Z') / 1000);
    const fromEpoch = parseUpdatedAt(epochSeconds);
    expect(weekdayOf(fromEpoch!)).toBe(1);

    // 周日晚 23:59 北京时间仍是周日
    expect(weekdayOf(parseUpdatedAt('2026-12-06 23:59:59')!)).toBe(7);
  });

  it('beijingDayStart 按北京时间日界线取整（翻页早停 / 跳页采样用）', () => {
    // 北京时间 2026-12-10 10:00 → 今天 00:00 = UTC 2026-12-09T16:00Z
    expect(beijingDayStart(Date.UTC(2026, 11, 10, 2, 0, 0))).toBe(Date.UTC(2026, 11, 9, 16, 0, 0));
    // 北京时间 2026-12-09 23:59 仍属于 12-09 这一天
    expect(beijingDayStart(Date.UTC(2026, 11, 9, 15, 59, 0))).toBe(Date.UTC(2026, 11, 8, 16, 0, 0));
    // 北京时间 2026-12-10 00:01 起进入新的一天
    expect(beijingDayStart(Date.UTC(2026, 11, 9, 16, 1, 0))).toBe(Date.UTC(2026, 11, 9, 16, 0, 0));
    expect(beijingDayStart(new Date(Date.UTC(2026, 11, 10, 2, 0, 0)))).toBe(
      Date.UTC(2026, 11, 9, 16, 0, 0)
    );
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
    // 安全不变量：周更条目不再向前端下发 sourceUrl
    expect(cms).not.toHaveProperty('sourceUrl');
    const merged = mergeWeeklyItems([cms!, bangumi!]);
    expect(merged).toHaveLength(1);
    expect(merged[0].sourceCount).toBe(2);
    expect(merged[0].sourceKey).toBe('a');
    expect(merged[0].rating).toBe('8.2');
    expect(merged[0].origin).toBe('cms');
  });

  it('refreshes weekday/source info from the newer item but never overwrites anime', () => {
    const older = cmsItemToWeekly({
      sourceKey: 'old',
      sourceName: '旧源',
      vodId: '1',
      name: '某番剧',
      pic: 'https://img.example/a.jpg',
      typeName: '动漫',
      updatedAt: '2026-12-01 10:00:00',
    })!;
    const newer = cmsItemToWeekly({
      sourceKey: 'new',
      sourceName: '新源',
      vodId: '2',
      name: '某番剧',
      pic: 'https://img.example/b.jpg',
      typeName: '国产剧',
      updatedAt: '2026-12-03 10:00:00',
      remarks: '更新至第 8 集',
    })!;
    const merged = mergeWeeklyItems([older, newer])[0];
    expect(merged.weekday).toBe(weekdayOf(parseUpdatedAt('2026-12-03 10:00:00')!));
    expect(merged.sourceKey).toBe('new');
    expect(merged.vodId).toBe('2');
    expect(merged.remarks).toBe('更新至第 8 集');
    // 任一方是 anime 时频道锁定，避免被 tv 覆写
    expect(merged.channel).toBe('anime');

    const bangumi = metaItemToWeekly({
      title: '榜单同名番',
      cover: 'https://lain.bgm.tv/pic/cover/l/y.jpg',
      channel: 'anime',
      origin: 'bangumi',
      weekday: 2,
    })!;
    const hot: WeeklyItem = {
      ...bangumi,
      origin: 'douban',
      channel: 'tv',
      updatedAt: '2026-12-08 10:00:00',
    };
    expect(mergeWeeklyItems([bangumi, hot])[0].channel).toBe('anime');
  });

  it('sorts by hot/latest/rating and keeps undated meta items afloat', () => {
    const dated: WeeklyItem = {
      ...metaItemToWeekly({
        title: 'A',
        cover: 'x',
        rating: '7.0',
        channel: 'tv',
        origin: 'douban',
      })!,
      sourceCount: 1,
      updatedAt: '2026-12-01 00:00:00',
    };
    const fresh: WeeklyItem = {
      ...metaItemToWeekly({
        title: 'B',
        cover: 'x',
        rating: '9.0',
        channel: 'tv',
        origin: 'douban',
      })!,
      sourceCount: 3,
      updatedAt: new Date().toISOString(),
    };
    const undated: WeeklyItem = {
      ...metaItemToWeekly({
        title: 'C',
        cover: 'x',
        rating: '9.5',
        channel: 'anime',
        origin: 'bangumi',
      })!,
      sourceCount: 1,
    };
    expect(sortWeeklyItems([dated, fresh], 'latest')[0].title).toBe('B');
    expect(sortWeeklyItems([dated, fresh], 'rating')[0].title).toBe('B');
    // 综合排序里无 updatedAt 的高分番剧不应被很久以前的低分条目压到后面
    expect(sortWeeklyItems([dated, undated], 'hot')[0].title).toBe('C');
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
