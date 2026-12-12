import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  DEFAULT_DANMAKU_SETTINGS,
  filterDanmakuBySettings,
  parseCustomDanmakuPayload,
} from '@libretv/shared/danmaku';
import {
  checkDanmakuSendRateLimit,
  computeZxzDanmakuId,
  resetDanmakuSendRateLimit,
  validateDanmakuSendInput,
} from './danmaku-zxz';
import { normalizeTitle } from '@libretv/shared/cms-parser';
import { resetServerStoreCache, updateServerStore } from './server-store';
import { SESSION_COOKIE, signSession } from './auth';
import * as fetchUtils from './fetch-utils';
import * as ssrf from './ssrf';
import { POST as sendDanmakuPOST } from '@/routes/danmaku/send/route';

describe('danmu.zxz.ee integration', () => {
  it('parses zxz.ee artplayer json array, { code, danmuku }, { data }, and XML formats', () => {
    const artArray = parseCustomDanmakuPayload(
      [
        { text: '前方高能', time: 12.5, color: '#fff', mode: 0 },
        { text: '顶部弹幕', time: 20, color: '#F59E0B', mode: 1 },
        { text: '底部弹幕', time: 30, color: '#10B981', mode: 2 },
      ],
      '公共弹幕库 (danmu.zxz.ee)'
    );
    expect(artArray).toHaveLength(3);
    expect(artArray[0]).toMatchObject({ text: '前方高能', color: '#FFFFFF', mode: 'scroll' });
    expect(artArray[1]).toMatchObject({ text: '顶部弹幕', color: '#F59E0B', mode: 'top' });
    expect(artArray[2]).toMatchObject({ text: '底部弹幕', color: '#10B981', mode: 'bottom' });

    const danmukuObj = parseCustomDanmakuPayload(
      { code: 23, danmuku: [[5.2, 'right', '#38BDF8', 'user1', '不错哦']] },
      'danmu.zxz.ee'
    );
    expect(danmukuObj).toHaveLength(1);
    expect(danmukuObj[0]).toMatchObject({ time: 5.2, mode: 'scroll', color: '#38BDF8', text: '不错哦' });

    const dataObj = parseCustomDanmakuPayload(
      { data: [[8, 4, 16777215, 'u', '底栏测试']] },
      'danmu.zxz.ee'
    );
    expect(dataObj).toHaveLength(1);
    expect(dataObj[0].mode).toBe('bottom');

    const xml = parseCustomDanmakuPayload(
      '<i><d p="3.5,5,25,16711680,0,0,0,0">XML 弹幕</d></i>',
      'danmu.zxz.ee'
    );
    expect(xml).toHaveLength(1);
    expect(xml[0]).toMatchObject({ time: 3.5, mode: 'top', color: '#FF0000', text: 'XML 弹幕' });
  });

  it('generates stable 32-char MD5 and prioritizes explicit danmakuId / mediaUrl', () => {
    const title = '葬送的芙莉莲 [4K]';
    const ep = 3;
    const expected = crypto
      .createHash('md5')
      .update(`libretv:${normalizeTitle(title)}:${ep}`)
      .digest('hex');

    const id1 = computeZxzDanmakuId({ title, episode: ep });
    const id2 = computeZxzDanmakuId({ title: '葬送的芙莉莲（4K）', episode: ep });
    expect(id1).toMatch(/^[a-f0-9]{32}$/);
    expect(id1).toBe(expected);
    expect(id1).toBe(id2);

    expect(
      computeZxzDanmakuId({
        title,
        episode: ep,
        mediaUrl: 'https://www.bilibili.com/bangumi/play/ep12345',
      })
    ).toBe('https://www.bilibili.com/bangumi/play/ep12345');

    expect(
      computeZxzDanmakuId({
        title,
        episode: ep,
        danmakuId: 'custom-id-99',
        mediaUrl: 'https://www.bilibili.com/bangumi/play/ep12345',
      })
    ).toBe('custom-id-99');
  });

  it('filters danmaku by blockScroll and blockedRegexes', () => {
    const items = [
      { time: 1, text: '打卡第一天', color: '#FFFFFF', mode: 'scroll' as const },
      { time: 2, text: '剧透警告：主角赢了', color: '#FFFFFF', mode: 'top' as const },
      { time: 3, text: '画面真美', color: '#FFFFFF', mode: 'top' as const },
    ];
    const filtered = filterDanmakuBySettings(items, {
      ...DEFAULT_DANMAKU_SETTINGS,
      blockScroll: true,
      blockedRegexes: ['^剧透'],
    });
    expect(filtered).toHaveLength(1);
    expect(filtered[0].text).toBe('画面真美');
  });

  it('validates send input length and blockedWords', () => {
    expect(validateDanmakuSendInput({ text: '   ' }).ok).toBe(false);
    expect(validateDanmakuSendInput({ text: 'a'.repeat(81) }).ok).toBe(false);
    expect(validateDanmakuSendInput({ text: '这里有剧透内容' }, ['剧透']).ok).toBe(false);

    const ok = validateDanmakuSendInput({
      text: '太好看了',
      color: '#f59e0b',
      time: 42.123,
      type: 'top',
    });
    expect(ok).toEqual({
      ok: true,
      data: {
        text: '太好看了',
        color: '#F59E0B',
        time: 42.12,
        mode: 'top',
        zxzType: 'top',
      },
    });
  });

  it('enforces 3-second per-actor rate limit', () => {
    resetDanmakuSendRateLimit();
    expect(checkDanmakuSendRateLimit('user1:1.1.1.1', 10_000).allowed).toBe(true);
    expect(checkDanmakuSendRateLimit('user1:1.1.1.1', 11_500).allowed).toBe(false);
    expect(checkDanmakuSendRateLimit('user2:1.1.1.1', 11_500).allowed).toBe(true);
    expect(checkDanmakuSendRateLimit('user1:1.1.1.1', 13_000).allowed).toBe(true);
  });
});

describe('POST /api/danmaku/send', () => {
  let tmpDir: string;
  let origDataDir: string | undefined;
  let origPassword: string | undefined;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'libretv-zxz-test-'));
    origDataDir = process.env.LIBRETV_DATA_DIR;
    origPassword = process.env.PASSWORD;
    process.env.LIBRETV_DATA_DIR = tmpDir;
    process.env.PASSWORD = 'test-pass-123';
    resetServerStoreCache();
    resetDanmakuSendRateLimit();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    resetServerStoreCache();
    if (origDataDir === undefined) delete process.env.LIBRETV_DATA_DIR;
    else process.env.LIBRETV_DATA_DIR = origDataDir;
    if (origPassword === undefined) delete process.env.PASSWORD;
    else process.env.PASSWORD = origPassword;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('rejects unauthenticated requests with 401', async () => {
    const req = new Request('http://localhost/api/danmaku/send', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: '测试', episode: 1, text: 'hello' }),
    });
    const res = await sendDanmakuPOST(req);
    expect(res.status).toBe(401);
  });

  it('validates blockedWords, enforces rate limit, and posts form-urlencoded to zxz.ee', async () => {
    updateServerStore((draft) => {
      draft.danmakuConfig.blockedWords = ['违禁词'];
    });
    const { token } = signSession({ role: 'member', username: 'alice' });
    const cookie = `${SESSION_COOKIE}=${token}`;

    // 1. 命中屏蔽词 -> 400
    const blockedRes = await sendDanmakuPOST(
      new Request('http://localhost/api/danmaku/send', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookie },
        body: JSON.stringify({ title: '测试', episode: 1, text: '包含违禁词的弹幕' }),
      })
    );
    expect(blockedRes.status).toBe(400);

    // 2. 正常发送 -> 200 + SSRF 校验 + form-urlencoded
    vi.spyOn(ssrf, 'checkUpstreamAllowed').mockResolvedValue({ ok: true });
    const fetchSpy = vi
      .spyOn(fetchUtils, 'fetchUpstream')
      .mockResolvedValue(new Response(JSON.stringify({ code: 23 }), { status: 200 }));

    const okRes = await sendDanmakuPOST(
      new Request('http://localhost/api/danmaku/send', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookie },
        body: JSON.stringify({
          title: '葬送的芙莉莲',
          episode: 1,
          text: '神作打卡',
          color: '#F59E0B',
          time: 15.5,
          type: 'scroll',
        }),
      })
    );
    expect(okRes.status).toBe(200);
    const okJson = (await okRes.json()) as { ok: boolean; player: string };
    expect(okJson.ok).toBe(true);
    expect(okJson.player).toMatch(/^[a-f0-9]{32}$/);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    const [calledUrl, calledInit] = fetchSpy.mock.calls[0];
    expect(calledUrl).toBe('https://danmu.zxz.ee/');
    expect(calledInit?.method).toBe('POST');
    expect(String(calledInit?.body)).toContain('text=%E7%A5%9E%E4%BD%9C%E6%89%93%E5%8D%A1');

    // 3. 3 秒内连续发送 -> 429 限流
    const rateRes = await sendDanmakuPOST(
      new Request('http://localhost/api/danmaku/send', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookie },
        body: JSON.stringify({ title: '葬送的芙莉莲', episode: 1, text: '第二条' }),
      })
    );
    expect(rateRes.status).toBe(429);
  });
});
