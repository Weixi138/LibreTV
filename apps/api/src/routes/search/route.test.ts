import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { AdminVodSource } from '@libretv/shared';
import { POST } from './route';
import { SESSION_COOKIE, signSession } from '@/lib/auth';
import { resetServerStoreCache, updateServerStore } from '@/lib/server-store';

const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'libretv-search-test-'));
import type { SearchResponse, SearchResultItem, SearchStreamEvent, SourceConfig } from '@/lib/types';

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

function makeRequest(body: unknown, stream = false, signal?: AbortSignal): Request {
  const { token } = signSession();
  return new Request(`https://local.test/api/search${stream ? '?stream=1' : ''}`, {
    method: 'POST',
    signal,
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

describe('POST /api/search（AI 多别名限流与客户端断开）', () => {
  /**
   * 生成一组公网源；suffix 用于拼出不同的源 URL，
   * 以便同一用例组里的多个请求落到不同的搜索缓存槽位。
   */
  function aiSources(suffix: string, hosts = ['ai-a', 'ai-b', 'ai-c', 'ai-d']): SourceConfig[] {
    return hosts.map((host) => ({
      key: host,
      name: `源${host}`,
      url: `https://${host}.example.com/api.php/${suffix}`,
    }));
  }

  const AI_ALIASES = ['别名一', '别名二', '别名三', '别名四', '别名五', '别名六'];

  /** 每个 (源, 检索词) 组合返回一条以检索词命名的条目，并统计在途上游请求峰值 */
  function mockConcurrencyProbe(delayMs = 5): { fetchSpy: ReturnType<typeof vi.fn>; peak: () => number } {
    let inFlight = 0;
    let peak = 0;
    const fetchSpy = vi.fn(async (input: RequestInfo | URL) => {
      inFlight += 1;
      peak = Math.max(peak, inFlight);
      try {
        await new Promise((resolve) => setTimeout(resolve, delayMs));
        const url = new URL(String(input));
        const wd = url.searchParams.get('wd') ?? '';
        return new Response(
          cmsList([{ vod_id: `${url.hostname}-${wd}`, vod_name: wd, type_name: '国产剧' }])
        );
      } finally {
        inFlight -= 1;
      }
    });
    vi.stubGlobal('fetch', fetchSpy);
    return { fetchSpy, peak: () => peak };
  }

  /** 上游请求一律挂起，直到被中止（用于观察断连行为） */
  function mockHangingUpstream(): {
    started: string[];
    aborted: boolean[];
  } {
    const started: string[] = [];
    const aborted: boolean[] = [];
    const fetchSpy = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const index = started.length;
      started.push(String(input));
      aborted.push(false);
      return new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => {
          aborted[index] = true;
          reject(new DOMException('aborted', 'AbortError'));
        });
      });
    });
    vi.stubGlobal('fetch', fetchSpy);
    return { started, aborted };
  }

  it('AI 多别名模式的在途上游请求不超过并发上限，且结果按别名排名聚合', async () => {
    const { fetchSpy, peak } = mockConcurrencyProbe();
    const res = await POST(
      makeRequest({
        wd: '主名剧',
        aliases: AI_ALIASES,
        sources: aiSources('ai-limit'),
        mode: 'ai',
        filterAdult: true,
      })
    );
    const data = (await res.json()) as SearchResponse;

    // 7 个检索词（主名 + 6 别名）× 4 个源 = 28 个任务，全部都要发出去
    expect(fetchSpy).toHaveBeenCalledTimes(28);
    expect(data.failures).toHaveLength(0);

    // 惰性任务 + 限流：同时在途的上游请求不超过 AI_SEARCH_CONCURRENCY（12），但确实是并行的
    expect(peak()).toBeGreaterThan(1);
    expect(peak()).toBeLessThanOrEqual(12);

    // 聚合顺序按别名排名：主名（rank 0）的 4 条在前，随后 rank 1..6 各 4 条
    const ranks = data.list.map((item) => item.matchRank ?? -1);
    expect(ranks).toEqual([...ranks].sort((a, b) => (a ?? 0) - (b ?? 0)));
    for (let rank = 0; rank <= AI_ALIASES.length; rank++) {
      expect(ranks.filter((value) => value === rank)).toHaveLength(4);
    }
  });

  it('AI 模式的流式输出与非流式结果一致：逐源 source 事件 + 末尾单个 done', async () => {
    const jsonBody = {
      wd: '主名剧',
      aliases: ['别名一', '别名二'],
      sources: aiSources('ai-json', ['ai-a', 'ai-b']),
      mode: 'ai',
      filterAdult: true,
    };
    // 换一段源 URL，避免命中刚刚写入的搜索缓存
    const streamBody = {
      ...jsonBody,
      sources: aiSources('ai-stream', ['ai-a', 'ai-b']),
    };

    mockConcurrencyProbe(1);
    const json = (await (await POST(makeRequest(jsonBody))).json()) as SearchResponse;
    const res = await POST(makeRequest(streamBody, true));
    const events = (await res.text())
      .split('\n')
      .filter(Boolean)
      .map((line) => JSON.parse(line) as SearchStreamEvent);

    // 3 个检索词 × 2 个源 = 6 条 source 事件，最后恰好一条 done
    expect(events.filter((event) => event.type === 'source')).toHaveLength(6);
    expect(events.filter((event) => event.type === 'done')).toHaveLength(1);
    expect(events.at(-1)?.type).toBe('done');

    const done = events.at(-1);
    if (done?.type !== 'done') throw new Error('缺少 done 事件');
    // sourceUrl 只是回显入参源地址（两轮用了不同源 URL），与结果聚合无关，比较时剔除
    const stripSourceUrl = (list: SearchResultItem[]) =>
      list.map((item) => {
        const copy = { ...item };
        delete copy.sourceUrl;
        return copy;
      });
    expect(stripSourceUrl(done.list)).toEqual(stripSourceUrl(json.list));
    expect(done.failures).toEqual(json.failures);
  });

  it('客户端断开（req.signal 中止）时中止在途请求、不再发起排队任务、不写缓存', async () => {
    const controller = new AbortController();
    const { started, aborted } = mockHangingUpstream();
    const body = {
      wd: '主名剧',
      aliases: AI_ALIASES,
      sources: aiSources('ai-abort', ['ai-a', 'ai-b']),
      mode: 'ai',
      filterAdult: true,
    };

    const res = await POST(makeRequest(body, true, controller.signal));
    // 7 个检索词 × 2 个源 = 14 个任务，限流后第一波只应发起 12 个
    await vi.waitFor(() => expect(started.length).toBe(12), { timeout: 5000 });
    controller.abort();
    const text = await res.text();
    const events = text
      .split('\n')
      .filter(Boolean)
      .map((line) => JSON.parse(line) as SearchStreamEvent);

    // 在途请求都收到 abort，剩余 2 个排队任务一根请求都不发
    expect(aborted).toHaveLength(12);
    expect(aborted.every(Boolean)).toBe(true);
    expect(started).toHaveLength(12);
    // 断连不冒充超时，也不推 done
    expect(events.every((event) => event.type === 'source')).toBe(true);
    expect(events.every((event) => event.type === 'source' && event.error === '客户端已断开')).toBe(true);
    expect(events.some((event) => event.type === 'done')).toBe(false);

    // 半途结果绝不能进缓存：同参数再请求必须重新发起上游请求
    const { fetchSpy: retrySpy } = mockConcurrencyProbe(1);
    const retry = (await (await POST(makeRequest(body))).json()) as SearchResponse;
    expect(retrySpy).toHaveBeenCalledTimes(14);
    expect(retry.list).toHaveLength(14);
  });

  it('取消 stream（消费方 cancel）时同样中止在途请求且不写缓存', async () => {
    const { started, aborted } = mockHangingUpstream();
    const body = {
      wd: '测试剧',
      sources: aiSources('ai-cancel', ['ai-a', 'ai-b']),
      filterAdult: true,
    };

    const res = await POST(makeRequest(body, true));
    const reader = res.body?.getReader();
    if (!reader) throw new Error('缺少可读流');
    await vi.waitFor(() => expect(started).toHaveLength(2), { timeout: 5000 });
    await reader.cancel();
    // cancel 之后 start() 仍会跑完收尾（含缓存写入路径），
    // 必须等它落定再验证缓存，否则断言只是抢在中止链完成前读了一次空缓存
    await new Promise((resolve) => setTimeout(resolve, 50));

    expect(aborted.every(Boolean)).toBe(true);
    expect(started).toHaveLength(2);

    const { fetchSpy: retrySpy } = mockConcurrencyProbe(1);
    const retry = (await (await POST(makeRequest(body))).json()) as SearchResponse;
    expect(retrySpy).toHaveBeenCalledTimes(2);
    expect(retry.list).toHaveLength(2);
  });
});
