import { describe, expect, it } from 'vitest';
import {
  detectDanmakuPlatform,
  isMainstreamPlatformUrl,
  parseBilibiliMediaRef,
  pickBilibiliPgcCid,
  pickBilibiliViewCid,
  pickDandanMatchCandidate,
} from './danmaku-platforms';

/**
 * 内置主流平台直链解析器的纯逻辑单测：
 * 只覆盖「链接识别 → cid 提取 → 匹配响应归一化」这些无副作用的部分，
 * 真实出网（SSRF 校验 + 超时）由 routes/danmaku/route.test.ts 用 mock 覆盖。
 */

describe('detectDanmakuPlatform', () => {
  it.each([
    ['https://www.bilibili.com/video/BV1xx411c7mD', 'bilibili'],
    ['https://b23.tv/abcd1234', 'bilibili'],
    ['https://v.qq.com/x/cover/abc.html', 'tencent'],
    ['https://m.v.qq.com/play.html?cid=abc', 'tencent'],
    ['https://www.iqiyi.com/v_19rr7ph2js.html', 'iqiyi'],
    ['https://v.youku.com/v_show/id_XNTkw.html', 'youku'],
    ['https://www.mgtv.com/b/345678/9012345.html', 'mgtv'],
    ['https://example.com/movie/1', 'unknown'],
    ['not a url', 'unknown'],
    ['', 'unknown'],
    // 拼装伪造域不能命中
    ['https://evil-mgtv.com/b/1/2.html', 'unknown'],
    ['https://www.bilibili.com.evil.com/video/BV1xx411c7mD', 'unknown'],
    // 非 http(s) 协议不认
    ['ftp://v.qq.com/x/cover/abc.html', 'unknown'],
  ])('%s → %s', (url, expected) => {
    expect(detectDanmakuPlatform(url)).toBe(expected);
  });

  it('isMainstreamPlatformUrl 只对识别出的平台返回 true', () => {
    expect(isMainstreamPlatformUrl('https://v.youku.com/v_show/id_XNTkw.html')).toBe(true);
    expect(isMainstreamPlatformUrl('https://example.com/x')).toBe(false);
  });
});

describe('parseBilibiliMediaRef', () => {
  it('解析普通视频 BV 号', () => {
    expect(parseBilibiliMediaRef('https://www.bilibili.com/video/BV1xx411c7mD')).toEqual({
      bvid: 'BV1xx411c7mD',
      page: 1,
    });
  });

  it('解析分 P 页码', () => {
    expect(parseBilibiliMediaRef('https://www.bilibili.com/video/BV1xx411c7mD?p=3&spm_id_from=333')).toEqual({
      bvid: 'BV1xx411c7mD',
      page: 3,
    });
  });

  it('解析 av 号', () => {
    expect(parseBilibiliMediaRef('https://www.bilibili.com/video/av170001')).toEqual({ aid: 170001, page: 1 });
  });

  it('解析番剧 ep 号', () => {
    expect(parseBilibiliMediaRef('https://www.bilibili.com/bangumi/play/ep301')).toEqual({ epId: 301, page: 1 });
  });

  it('识别 bvid 查询参数写法', () => {
    expect(parseBilibiliMediaRef('https://www.bilibili.com/video/?bvid=BV1yy411c7mE')).toEqual({
      bvid: 'BV1yy411c7mE',
      page: 1,
    });
  });

  it('非 B站链接与不可解析链接返回 null', () => {
    expect(parseBilibiliMediaRef('https://v.qq.com/x/cover/abc.html')).toBeNull();
    expect(parseBilibiliMediaRef('https://www.bilibili.com/bangumi/play/ss1234')).toBeNull();
    expect(parseBilibiliMediaRef('')).toBeNull();
  });
});

describe('pickBilibiliViewCid', () => {
  it('多 P 视频按页码取对应分 P 的 cid', () => {
    const raw = { data: { cid: 999, pages: [{ cid: 111 }, { cid: 222 }, { cid: 333 }] } };
    expect(pickBilibiliViewCid(raw, 1)).toBe(111);
    expect(pickBilibiliViewCid(raw, 2)).toBe(222);
    // 页码越界回落到最后一 P，不抛错
    expect(pickBilibiliViewCid(raw, 9)).toBe(333);
  });

  it('没有 pages 时回落到 data.cid', () => {
    expect(pickBilibiliViewCid({ data: { cid: 888 } })).toBe(888);
  });

  it('响应异常或缺少 cid 返回 null', () => {
    expect(pickBilibiliViewCid({ code: -404 })).toBeNull();
    expect(pickBilibiliViewCid(null)).toBeNull();
    expect(pickBilibiliViewCid({ data: { cid: 0 } })).toBeNull();
  });
});

describe('pickBilibiliPgcCid', () => {
  it('按 ep_id 命中对应分集', () => {
    const raw = {
      result: { episodes: [{ ep_id: 301, cid: 9001 }, { ep_id: 302, cid: 9002 }] },
    };
    expect(pickBilibiliPgcCid(raw, 302)).toBe(9002);
  });

  it('未命中指定 ep 时回落到首集', () => {
    const raw = { result: { episodes: [{ ep_id: 301, cid: 9001 }] } };
    expect(pickBilibiliPgcCid(raw, 999)).toBe(9001);
  });

  it('响应异常返回 null', () => {
    expect(pickBilibiliPgcCid({ code: -400 })).toBeNull();
    expect(pickBilibiliPgcCid({ result: { episodes: [] } })).toBeNull();
  });
});

describe('pickDandanMatchCandidate', () => {
  it('解析弹弹play v2 match 标准响应', () => {
    expect(
      pickDandanMatchCandidate({
        isMatched: true,
        matches: [{ episodeId: 42, animeTitle: '庆余年', episodeTitle: '第1集' }],
      })
    ).toEqual({ episodeId: 42, animeTitle: '庆余年', episodeTitle: '第1集' });
  });

  it('跳过非法 episodeId，取第一条可用记录', () => {
    expect(
      pickDandanMatchCandidate({ matches: [{ episodeId: 0 }, { episodeId: 7, animeTitle: 'A' }] })
    ).toEqual({ episodeId: 7, animeTitle: 'A', episodeTitle: undefined });
  });

  it('兼容直接返回 animes 的 danmu_api 变体', () => {
    expect(
      pickDandanMatchCandidate({
        animes: [{ animeId: 1, animeTitle: '葬送的芙莉莲', episodes: [{ episodeId: 7, episodeTitle: '第1话' }] }],
      })
    ).toEqual({ episodeId: 7, animeTitle: '葬送的芙莉莲', episodeTitle: '第1话' });
  });

  it('未匹配与脏数据返回 null', () => {
    expect(pickDandanMatchCandidate({ isMatched: false, matches: [] })).toBeNull();
    expect(pickDandanMatchCandidate(null)).toBeNull();
    expect(pickDandanMatchCandidate({ animes: 'oops' })).toBeNull();
  });
});