import { describe, expect, it } from 'vitest';
import {
  cleanDanmakuSearchTitle,
  danmakuCacheKey,
  bumpDanmakuCacheEpoch,
  fillDanmakuTemplate,
  normalizeDandanSearchResponse,
  parseCustomDanmakuPayload,
  parseDandanplayComments,
  pickEpisodeByTitle,
} from '@libretv/shared/danmaku';
import { buildDandanAuthHeaders } from './danmaku-sign';

describe('danmaku engine', () => {
  it('builds dandanplay v2 auth headers with and without secret', () => {
    const plain = buildDandanAuthHeaders('app', undefined, 'https://x.test/a/b?c=1', 1_700_000_000_000);
    expect(plain['X-AppId']).toBe('app');
    expect(plain['X-Timestamp']).toBe('1700000000');
    expect(plain['X-Signature']).toBeUndefined();

    const signed = buildDandanAuthHeaders('app', 'secret', 'https://x.test/a/b?c=1', 1_700_000_000_000);
    expect(signed['X-Signature']).toBeTruthy();
    // 同样的输入必须得到同样的签名
    expect(buildDandanAuthHeaders('app', 'secret', 'https://x.test/a/b?c=1', 1_700_000_000_000)['X-Signature']).toBe(
      signed['X-Signature']
    );
  });

  it('fills direct-template placeholders and appends query when absent', () => {
    expect(fillDanmakuTemplate('https://x.test/dm?t={title}&e={episode}', { title: '芙莉莲', episode: 3 })).toBe(
      'https://x.test/dm?t=%E8%8A%99%E8%8E%89%E8%8E%B2&e=3'
    );
    const appended = fillDanmakuTemplate('https://x.test/dm', { title: '芙莉莲', episode: 2 });
    expect(appended).toContain('title=');
    expect(appended).toContain('episode=2');
  });

  it('cleans search titles and matches episode by number first', () => {
    expect(cleanDanmakuSearchTitle('葬送的芙莉莲 [4K] 第01集')).toBe('葬送的芙莉莲 第01集');
    const episodes = [
      { episodeTitle: '第10话', episodeId: 10 },
      { episodeTitle: '第2话', episodeId: 2 },
    ];
    expect(pickEpisodeByTitle(episodes, 2)?.episodeId).toBe(2);
    expect(pickEpisodeByTitle(episodes, 99)?.episodeId).toBe(10);
  });

  it('normalizes dandan search response and drops dirty rows', () => {
    const animes = normalizeDandanSearchResponse({
      animes: [
        { animeId: 1, animeTitle: 'A', episodes: [{ episodeId: 11, episodeTitle: '第1话' }, { episodeTitle: 'bad' }] },
        { animeId: 'bad', animeTitle: 'B' },
      ],
    });
    expect(animes).toHaveLength(1);
    expect(animes[0].episodes).toHaveLength(1);
  });

  it('parses dandanplay and generic payloads', () => {
    const dandan = parseDandanplayComments({
      comments: [{ p: '1.5,1,16777215,[BiliBili]abc', m: '前方高能' }],
    });
    expect(dandan).toHaveLength(1);
    expect(dandan[0].source).toBe('BiliBili');

    const xml = parseCustomDanmakuPayload('<i><d p="2.0,5,25,16711680,0,0,0,0">测试</d></i>', 'XML源');
    expect(xml).toHaveLength(1);
    expect(xml[0].mode).toBe('top');

    const template = parseCustomDanmakuPayload({ data: [[3, 1, '#FFFFFF', 'u', '数组格式']] }, '模板源');
    expect(template[0].text).toBe('数组格式');
  });

  it('changes cache key after bumping epoch', () => {
    const before = danmakuCacheKey('comments:a');
    bumpDanmakuCacheEpoch();
    expect(danmakuCacheKey('comments:a')).not.toBe(before);
  });
});