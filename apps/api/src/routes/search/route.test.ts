import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { AdminVodSource } from '@libretv/shared';
import { POST } from './route';
import { SESSION_COOKIE, signSession } from '@/lib/auth';
import { resetServerStoreCache, updateServerStore } from '@/lib/server-store';

const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'libretv-search-test-'));
import type { SearchResponse, SearchStreamEvent, SourceConfig } from '@/lib/types';

/**
 * 聚合搜索接口单测：跨源聚合、同源去重、精确命中置顶、成人内容过滤、
 * 失败源不影响整体、SSRF 字面量拒绝、短剧专场优先专用源并合并短剧子类目。
 * 上游一律 mock fetch，无真实网络。
 */

function cmsList(items: Array<Record<string, unknown>>, pagecount = 1): string {
  return JSON.stringify({ code: 1, pagecount, list: items });
}

/** 模拟后台已注册的播放源（短剧专场按 category 判定专用短剧源） */
function setStoreSources(items: Array<Pick<AdminVodSource, 'key' | 'name' | 'url' | 'category'>>): void {
  updateServerStore((draft) => {
    draft.sourcesConfigured = items.length > 0;
    draft.sources = items.map(
      (item) =>
        ({
          ...item,
          tags: [],
          weight: 50,
          healthScore: 100,
          enabled: true,
          isAdult: false,
        }) satisfies AdminVodSource
    );
  });
}

/** 按 URL 分发的上游 mock：cms-a 正常、cms-b 500、cms-c 与 a 有重叠条目 */
function mockUpstream(): void {
  const fn = vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.includes('cms-a.example')) {
      return new Response(
        cmsList([
          { vod_id: 1, vod_name: '测试剧', type_name: '国产剧' },
          { vod_id: 2, vod_name: '测试剧外传', type_name: '国产剧' },
          { vod_id: 3, vod_name: '福利速递', type_name: '福利视频' },
          // 同源同 vod_id 的重复条目：聚合时须按 sourceKey_vodId 去重
          { vod_id: 1, vod_name: '测试剧', type_name: '国产剧' },
        ]),
        { status: 200, headers: { 'content-type': 'application/json' } }
      );
    }
    if (url.includes('cms-b.example')) {
      return new Response('server error', { status: 500 });
    }
    return new Response('not found', { status: 404 });
  });
  vi.stubGlobal('fetch', fn);
}

function makeRequest(body: unknown, stream = false): Request {
  const { token } = signSession();
  return new Request(`https://local.test/api/search${stream ? '?stream=1' : ''}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      cookie: `${SESSION_COOKIE}=${token}`,
    },
    body: JSON.stringify(body),
  });
}

const SOURCES = [
  { key: 'a', name: '源A', url: 'https://cms-a.example.com/api.php' },
  { key: 'b', name: '源B', url: 'https://cms-b.example.com/api.php' },
];

beforeAll(() => {
  process.env.PASSWORD = 'test-password-123';
  process.env.LIBRETV_DATA_DIR = tempRoot;
  resetServerStoreCache();
  // 兼容旧测试：显式打开后台 legacy 开关，使用例中的客户端源 URL 可被解析
  updateServerStore((draft) => {
    draft.legacyAllowClientSources = true;
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
  // 恢复「后台未注册源」状态：其余用例继续走 legacy 客户端源路径
  setStoreSources([]);
});

afterAll(() => {
  delete process.env.LIBRETV_DATA_DIR;
  delete process.env.PASSWORD;
  resetServerStoreCache();
  fs.rmSync(tempRoot, { recursive: true, force: true });
});

describe('POST /api/search', () => {
  it('聚合多源结果：同源去重、成人内容过滤、失败源进 failures', async () => {
    mockUpstream();
    const res = await POST(makeRequest({ wd: '测试剧', sources: SOURCES, filterAdult: true }));
    expect(res.status).toBe(200);
    const data = (await res.json()) as {
      list: Array<{ sourceKey: string; vodId: string; name: string }>;
      failures: Array<{ sourceKey: string; error: string }>;
    };

    // 源A 的 4 条 → 去重后 2 条有效 + 成人条目被过滤
    const aItems = data.list.filter((i) => i.sourceKey === 'a');
    expect(aItems).toHaveLength(2);
    expect(aItems.map((i) => i.vodId).sort()).toEqual(['1', '2']);

    // 源B 500 → 记入 failures，不影响源A 的结果
    expect(data.failures).toHaveLength(1);
    expect(data.failures[0].sourceKey).toBe('b');
    expect(data.failures[0].error).toContain('500');
  });

  it('精确命中（忽略标点差异）排在最前', async () => {
    mockUpstream();
    const res = await POST(makeRequest({ wd: '测试剧', sources: [SOURCES[0]], filterAdult: true }));
    const data = (await res.json()) as { list: Array<{ name: string }> };
    expect(data.list[0]?.name).toBe('测试剧');
  });

  it('内网字面量地址在发起请求前被 SSRF 校验拒绝', async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    const res = await POST(
      makeRequest({
        wd: 'x',
        sources: [{ key: 'evil', name: '内网', url: 'http://192.168.1.100/api.php' }],
        filterAdult: false,
      })
    );
    const data = (await res.json()) as { failures: Array<{ sourceKey: string; error: string }> };
    expect(data.failures[0]?.sourceKey).toBe('evil');
    // 上游一次请求都不应发生
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('stream=1 以 NDJSON 逐源推送并以 done 事件收尾', async () => {
    mockUpstream();
    // 用不同源地址避开同键短缓存，保留有实际匹配结果的关键词。
    const sourcesForStream = SOURCES.map((source) => ({ ...source, url: source.url + '/stream' }));
    const res = await POST(makeRequest({ wd: '测试剧', sources: sourcesForStream, filterAdult: true }, true));
    expect(res.status).toBe(200);
    const text = await res.text();
    const lines = text
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean)
      .map((l) => JSON.parse(l) as { type: string; sourceKey?: string });
    const sources = lines.filter((l) => l.type === 'source');
    const done = lines.filter((l) => l.type === 'done');
    // 每个源恰好一条 source 事件（含失败的源B），最后一条是 done
    expect(sources.map((l) => l.sourceKey).sort()).toEqual(['a', 'b']);
    expect(done).toHaveLength(1);
    expect(lines[lines.length - 1].type).toBe('done');
  });

  it.each([true, false])('逐源、最终与缓存结果使用相同过滤规则（成人过滤：%s）', async (filterAdult) => {
    const sources: SourceConfig[] = [
      { key: 'good', name: '有效源', url: `https://cms.example.com/consistent-${filterAdult}` },
      { key: 'bad', name: '失败源', url: `https://cms.example.com/failed-${filterAdult}` },
    ];
    const fetchSpy = vi.fn(async (input: RequestInfo | URL) => {
      if (String(input).includes('/failed-')) return new Response('unavailable', { status: 500 });
      return new Response(cmsList([
        { vod_id: 1, vod_name: '赛博朋克：边缘行者第二季', type_name: '动漫' },
        { vod_id: 1, vod_name: '赛博朋克：边缘行者第二季', type_name: '动漫' },
        { vod_id: 2, vod_name: '10月17日德甲联赛', type_name: '足球' },
        { vod_id: 3, vod_name: '', type_name: '动漫' },
        { vod_id: 4, vod_name: '赛博朋克：边缘行者第二季', type_name: '福利视频' },
      ]), { headers: { 'content-type': 'application/json' } });
    });
    vi.stubGlobal('fetch', fetchSpy);
    const body = { wd: '赛博朋克：边缘行者 2', sources, filterAdult };
    const stream = await POST(makeRequest(body, true));
    const events = (await stream.text()).trim().split('\n').map((line) => JSON.parse(line) as SearchStreamEvent);
    const good = events.find((event) => event.type === 'source' && event.sourceKey === 'good');
    const failed = events.find((event) => event.type === 'source' && event.sourceKey === 'bad');
    const done = events.find((event) => event.type === 'done');
    const ids = filterAdult ? ['1'] : ['1', '4'];
    expect(good?.list.map((item) => item.vodId)).toEqual(ids);
    expect(good).toMatchObject({ type: 'source', sourceKey: 'good', ok: true, ms: expect.any(Number) });
    expect(failed).toMatchObject({ type: 'source', sourceKey: 'bad', ok: false, list: [], error: 'HTTP 500' });
    expect(done).toMatchObject({ type: 'done', list: good?.list, failures: [{ sourceKey: 'bad', error: 'HTTP 500' }] });

    // 同一缓存同时服务 JSON 和流式客户端，不能重新引入原始杂项。
    const calls = fetchSpy.mock.calls.length;
    const json = await POST(makeRequest(body));
    const cached = await json.json() as SearchResponse;
    expect(cached.list).toEqual(good?.list);
    expect(cached.failures).toEqual(done?.type === 'done' ? done.failures : undefined);
    const cachedStream = await POST(makeRequest(body, true));
    expect((await cachedStream.text()).trim().split('\n').map((line) => JSON.parse(line))).toEqual([done]);
    expect(fetchSpy).toHaveBeenCalledTimes(calls);

    // 新地址走非缓存 JSON 分支，仍须得到相同的筛选结果。
    const fresh = await POST(makeRequest({ ...body, sources: sources.map((source) => ({ ...source, url: source.url + '/fresh' })) }));
    const freshData = await fresh.json() as SearchResponse;
    expect(freshData.list.map((item) => item.vodId)).toEqual(ids);
    expect(freshData.failures).toEqual(cached.failures);
  });

  it('没有相关结果时，各响应模式均保留空列表', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(cmsList([
      { vod_id: 1, vod_name: '10月17日德甲联赛', type_name: '足球' },
      { vod_id: 2, vod_name: '', type_name: '动漫' },
    ]))));
    const body = {
      wd: '赛博朋克：边缘行者 2',
      sources: [{ key: 'empty', name: '不相关源', url: 'https://cms.example.com/no-relevant-results' }],
    };
    const res = await POST(makeRequest(body, true));
    const events = (await res.text()).trim().split('\n').map((line) => JSON.parse(line) as SearchStreamEvent);
    expect(events).toHaveLength(2);
    for (const event of events) expect(event.list).toEqual([]);
    expect(events[0]).toMatchObject({ type: 'source', ok: true });
    expect(events[1]).toMatchObject({ type: 'done', failures: [] });
    const cached = await POST(makeRequest(body));
    expect(await cached.json()).toEqual({ list: [], failures: [] });
    const cachedStream = await POST(makeRequest(body, true));
    expect(JSON.parse((await cachedStream.text()).trim())).toEqual({ type: 'done', list: [], failures: [] });
    const fresh = await POST(makeRequest({ ...body, sources: [{ ...body.sources[0], url: body.sources[0].url + '/fresh' }] }));
    expect(await fresh.json()).toEqual({ list: [], failures: [] });
  });

  it('未登录返回 401，未配置密码返回 503', async () => {
    vi.stubGlobal('fetch', vi.fn());
    const saved = process.env.PASSWORD;
    delete process.env.PASSWORD;
    try {
      const noPassword = await POST(makeRequest({ wd: 'x', sources: SOURCES }));
      expect(noPassword.status).toBe(503);
    } finally {
      process.env.PASSWORD = saved;
    }
    const noCookie = new Request('https://local.test/api/search', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ wd: 'x', sources: SOURCES }),
    });
    const unauthorized = await POST(noCookie);
    expect(unauthorized.status).toBe(401);
  });
});

describe('POST /api/search（短剧专场 mode=short）', () => {
  it('存在 category=short 的专用源时只打专用源，普通源一根请求都不发', async () => {
    setStoreSources([
      { key: 'short-a', name: '短剧专用源', url: 'https://short.example.com/api.php', category: 'short' },
      { key: 'general-b', name: '综合源', url: 'https://general.example.com/api.php', category: 'general' },
    ]);
    const fetchSpy = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('short.example.com')) {
        if (url.includes('ac=list')) {
          return new Response(JSON.stringify({ code: 1, class: [{ type_id: 9, type_name: '都市短剧' }], list: [] }));
        }
        return new Response(cmsList([{ vod_id: 1, vod_name: '霸总的午夜列车', type_name: '都市短剧' }]));
      }
      // 普通源若被误采用会返回干扰条目
      return new Response(cmsList([{ vod_id: 2, vod_name: '综合源热门剧', type_name: '国产剧' }]));
    });
    vi.stubGlobal('fetch', fetchSpy);

    const res = await POST(
      makeRequest({ wd: '短剧', sourceKeys: ['short-a', 'general-b'], mode: 'short', filterAdult: true })
    );
    const data = (await res.json()) as SearchResponse;

    expect(data.list.map((item) => item.vodId)).toEqual(['1']);
    expect(data.list.every((item) => item.sourceKey === 'short-a')).toBe(true);
    expect(fetchSpy.mock.calls.length).toBeGreaterThan(0);
    expect(fetchSpy.mock.calls.every(([input]) => String(input).includes('short.example.com'))).toBe(true);
  });

  it('没有专用短剧源时回退探测普通源的短剧子类目', async () => {
    setStoreSources([
      {
        key: 'general-b',
        name: '综合源',
        url: 'https://general.example.com/api.php/short-probe',
        category: 'general',
      },
    ]);
    const fetchSpy = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('ac=list')) {
        return new Response(JSON.stringify({ code: 1, class: [{ type_id: 3, type_name: '微短剧' }], list: [] }));
      }
      return new Response(cmsList([{ vod_id: 7, vod_name: '闪婚老公是首富', type_name: '微短剧' }]));
    });
    vi.stubGlobal('fetch', fetchSpy);

    const res = await POST(
      makeRequest({ wd: '短剧', sourceKeys: ['general-b'], mode: 'short', filterAdult: true })
    );
    const data = (await res.json()) as SearchResponse;

    expect(data.list.map((item) => item.vodId)).toEqual(['7']);
    expect(fetchSpy.mock.calls.some(([input]) => String(input).includes('t=3'))).toBe(true);
  });

  it('合并全部短剧子类目（最多 3 个）并去重，跳过擦边类目', async () => {
    setStoreSources([
      {
        key: 'general-b',
        name: '综合源',
        url: 'https://general.example.com/api.php/short-merge',
        category: 'general',
      },
    ]);
    const requested: string[] = [];
    const fetchSpy = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      requested.push(url);
      if (url.includes('ac=list')) {
        return new Response(
          JSON.stringify({
            code: 1,
            class: [
              { type_id: 1, type_name: '都市短剧' },
              { type_id: 2, type_name: '古装短剧' },
              { type_id: 3, type_name: '竖屏微短剧' },
              { type_id: 4, type_name: '擦边短剧' },
              { type_id: 5, type_name: '动作片' },
            ],
            list: [],
          })
        );
      }
      const typeId = /[?&]t=(\d+)/.exec(url)?.[1];
      if (typeId === '1') {
        return new Response(cmsList([
          { vod_id: 11, vod_name: '霸道总裁的替身新娘', type_name: '都市短剧' },
          { vod_id: 12, vod_name: '闪婚之后', type_name: '都市短剧' },
        ]));
      }
      if (typeId === '2') {
        return new Response(cmsList([
          // 与 type_id=1 重复的同一条目：跨子类目必须去重
          { vod_id: 12, vod_name: '闪婚之后', type_name: '都市短剧' },
          { vod_id: 13, vod_name: '王妃驾到', type_name: '古装短剧' },
        ]));
      }
      if (typeId === '3') {
        return new Response(cmsList([{ vod_id: 14, vod_name: '重生之逆袭人生', type_name: '竖屏微短剧' }]));
      }
      return new Response(cmsList([{ vod_id: 99, vod_name: '不应出现的擦边内容', type_name: '擦边短剧' }]));
    });
    vi.stubGlobal('fetch', fetchSpy);

    const res = await POST(
      makeRequest({ wd: '短剧', sourceKeys: ['general-b'], mode: 'short', filterAdult: true })
    );
    const data = (await res.json()) as SearchResponse;

    expect(data.list.map((item) => item.vodId)).toEqual(['11', '12', '13', '14']);
    const classIds = requested
      .map((url) => /[?&]t=(\d+)/.exec(url)?.[1])
      .filter((id): id is string => Boolean(id))
      .sort();
    // 只拉前 3 个非成人短剧子类目（擦边短剧 / 动作片 不碰）
    expect(classIds).toEqual(['1', '2', '3']);
    expect(requested.every((url) => !url.includes('t=4') && !url.includes('t=5'))).toBe(true);
    // 分类目录命中后不再回落关键词搜索
    expect(requested.some((url) => url.includes('wd='))).toBe(false);
  });
});
