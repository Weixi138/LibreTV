import { describe, expect, it } from 'vitest';
import {
  buildEnergyCurveSvgPath,
  computeDanmakuEnergyCurve,
  dedupeDanmaku,
  DEFAULT_DANMAKU_SETTINGS,
  filterDanmakuBySettings,
  intColorToHex,
  parseCustomDanmakuPayload,
  parseDandanplayComments,
  pickEpisodeByTitle,
} from './danmaku';

describe('pickEpisodeByTitle', () => {
  it('按集数精准匹配常见集标题格式', () => {
    const episodes = [
      { episodeTitle: '第01集' },
      { episodeTitle: 'EP02' },
      { episodeTitle: '03' },
      { episodeTitle: '[04]' },
      { episodeTitle: '第10集' },
    ];

    expect(pickEpisodeByTitle(episodes, 1)?.episodeTitle).toBe('第01集');
    expect(pickEpisodeByTitle(episodes, 2)?.episodeTitle).toBe('EP02');
    expect(pickEpisodeByTitle(episodes, 3)?.episodeTitle).toBe('03');
    expect(pickEpisodeByTitle(episodes, 4)?.episodeTitle).toBe('[04]');
    expect(pickEpisodeByTitle(episodes, 10)?.episodeTitle).toBe('第10集');
  });

  it('第 1 集不会误匹配第 10 集', () => {
    const episodes = [{ episodeTitle: '第10集' }, { episodeTitle: '第01集' }];
    expect(pickEpisodeByTitle(episodes, 1)?.episodeTitle).toBe('第01集');
  });
});

describe('danmaku parsing & deduplication', () => {
  it('converts integer colors to #RRGGBB and falls back to white', () => {
    expect(intColorToHex(16777215)).toBe('#FFFFFF');
    expect(intColorToHex(0xff0000)).toBe('#FF0000');
    expect(intColorToHex(0)).toBe('#FFFFFF');
    expect(intColorToHex('#00ccff')).toBe('#00CCFF');
  });

  it('parses dandanplay comments with platform tags', () => {
    const items = parseDandanplayComments({
      comments: [
        { p: '12.5,1,16777215,[BiliBili]u1', m: '前方高能' },
        { p: '20.0,5,16711680,[Tencent]u2', m: '顶部字幕' },
        { p: '25.0,4,65280,u3', m: '底部弹幕' },
      ],
    });
    expect(items).toHaveLength(3);
    expect(items[0]).toMatchObject({ time: 12.5, mode: 'scroll', color: '#FFFFFF', source: 'BiliBili' });
    expect(items[1]).toMatchObject({ time: 20, mode: 'top', color: '#FF0000', source: 'Tencent' });
    expect(items[2]).toMatchObject({ time: 25, mode: 'bottom', color: '#00FF00' });
  });

  it('parses XML and JSON custom danmaku formats', () => {
    const xml = `<i xmlns="http://www.w3.org/1999/xhtml"><d p="10.2,1,25,16777215,0,0,1,1">经典台词 &amp; 名场面</d></i>`;
    const xmlItems = parseCustomDanmakuPayload(xml, '自定义XML');
    expect(xmlItems).toHaveLength(1);
    expect(xmlItems[0].text).toBe('经典台词 & 名场面');
    expect(xmlItems[0].source).toBe('自定义XML');

    const jsonItems = parseCustomDanmakuPayload({
      danmuku: [[5.5, 1, '#FFCC00', 'user', '测试数组格式']],
    });
    expect(jsonItems).toHaveLength(1);
    expect(jsonItems[0]).toMatchObject({ time: 5.5, mode: 'top', color: '#FFCC00', text: '测试数组格式' });
  });

  it('deduplicates cross-site comments and filters blocked words', () => {
    const deduped = dedupeDanmaku(
      [
        { time: 10.1, text: '哈哈哈哈', color: '#FFFFFF', mode: 'scroll' },
        { time: 10.2, text: '哈哈哈哈', color: '#FFFFFF', mode: 'scroll' },
        { time: 15.0, text: '剧透警告', color: '#FFFFFF', mode: 'scroll' },
        { time: 3.0, text: '片头打卡', color: '#FFFFFF', mode: 'scroll' },
      ],
      ['剧透']
    );
    expect(deduped.map((d) => d.text)).toEqual(['片头打卡', '哈哈哈哈']);
  });

  it('filters comments according to user DanmakuSettings', () => {
    const items = [
      { time: 1, text: '普通滚动', color: '#FFFFFF', mode: 'scroll' as const },
      { time: 2, text: '顶部彩色', color: '#FF0000', mode: 'top' as const },
      { time: 3, text: '底部', color: '#FFFFFF', mode: 'bottom' as const },
    ];
    const filtered = filterDanmakuBySettings(items, {
      ...DEFAULT_DANMAKU_SETTINGS,
      blockTop: true,
      blockColor: true,
    });
    expect(filtered.map((i) => i.text)).toEqual(['普通滚动', '底部']);
  });
});

describe('computeDanmakuEnergyCurve & SVG path', () => {
  it('computes normalized smoothed energy curve and peak timestamp', () => {
    const comments = [
      ...Array.from({ length: 20 }, (_, i) => ({
        time: 120 + i * 0.2,
        text: `高能${i}`,
        color: '#FFFFFF',
        mode: 'scroll' as const,
      })),
      { time: 10, text: '开头', color: '#FFFFFF', mode: 'scroll' as const },
      { time: 230, text: '结尾', color: '#FFFFFF', mode: 'scroll' as const },
    ];
    const curve = computeDanmakuEnergyCurve(comments, 240, 24);
    expect(curve.points).toHaveLength(24);
    expect(curve.peakCount).toBe(20);
    expect(curve.peakTime).toBeGreaterThanOrEqual(115);
    expect(curve.peakTime).toBeLessThanOrEqual(130);
    expect(Math.max(...curve.points)).toBe(1);

    const { linePath, areaPath } = buildEnergyCurveSvgPath(curve.points, 1000, 22);
    expect(linePath).toContain('M 0');
    expect(areaPath).toContain('L 1000 22 L 0 22 Z');
  });

  it('returns empty curve when duration is invalid or comments empty', () => {
    expect(computeDanmakuEnergyCurve([], 100).points).toEqual([]);
    expect(computeDanmakuEnergyCurve([{ time: 1, text: 'a', color: '#FFFFFF', mode: 'scroll' }], 0).points).toEqual([]);
  });
});
