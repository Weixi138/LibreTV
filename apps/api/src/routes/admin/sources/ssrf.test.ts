/**
 * admin/sources 一键测活（probeVodUrl / probeLiveUrl）的 SSRF 回归单测（#980）。
 *
 * 与同目录的 route.test.ts 刻意分离：后者在模块顶层 mock 了 @/lib/ssrf 与
 * @/lib/fetch-utils（让测活恒定成功），会把本文件要验的真实校验链路整层抹掉。
 * 这里恰好相反——不 mock 这两个模块，只 mock DNS 与全局 fetch，
 * 让「预检放行 → 302 跳内网 → 逐跳复核拒绝」这条路径真实跑一遍。
 *
 * 端到端触发 `./route` 的 POST：probeVodUrl / probeLiveUrl 未导出，只有走 POST
 * 才真正执行 route.ts 的代码。这样如果将来有人把 probe 改回裸 fetch +
 * runWithSSRFProtection，本文件会直接失败——只对着 fetchUpstream 的调用形状
 * 做断言是防不住这类回退的。
 *
 * 每个用例只配置一类源（VOD 或 Live），因此「全局 fetch 调用次数」是精确可断言的：
 * POST 内 vod / live / private 三组是 Promise.all 并发的，同时配两类源时计数会叠加。
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const PUBLIC_IP = '93.184.216.34';
const VOD_URL = 'http://vod-public.invalid:5244/api.php';
const LIVE_URL = 'http://live-public.invalid:8080/a.m3u8';
const PRIVATE_LIVE_URL = 'http://127.0.0.1:8080/live.m3u8';

type LookupCallback = (
  err: NodeJS.ErrnoException | null,
  address?: unknown,
  family?: number
) => void;

/** 连接层（safeLookup）走 callback 签名；测试里 fetch 已 mock，仅需能应答不报错 */
vi.mock('node:dns', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  const lookup = ((_hostname: string, options: unknown, callback?: LookupCallback) => {
    const cb = (typeof options === 'function' ? options : callback) as LookupCallback;
    const wantAll =
      typeof options === 'object' && options !== null && (options as { all?: boolean }).all === true;
    if (wantAll) cb(null, [{ address: PUBLIC_IP, family: 4 }]);
    else cb(null, PUBLIC_IP, 4);
  }) as unknown as typeof import('node:dns').lookup;
  return { ...actual, lookup, default: { ...(actual.default as object), lookup } };
});

/**
 * 预检解析：ssrf.ts 的 isBlockedByDNS 调用 dns.lookup(hostname, { all: true })
 * 后执行 `result.some(...)`，**必须返回数组**。返回单对象会在 .some 处抛
 * TypeError 并被 catch 兜成「解析失败不阻断」，让用例在没有真正校验的情况下
 * 侥幸通过。
 */
vi.mock('node:dns/promises', () => {
  const lookup = vi.fn(async () => [{ address: PUBLIC_IP, family: 4 }]);
  return { default: { lookup }, lookup };
});

import { POST } from './route';
import { SESSION_COOKIE, signSession } from '@/lib/auth';
import { readServerStore, resetServerStoreCache, updateServerStore } from '@/lib/server-store';
import { clearDnsCache } from '@/lib/ssrf';

const TEST_PASSWORD = '{{SECRET_a8x2kq9w}}';
const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'libretv-admin-sources-ssrf-'));

/** 按顺序应答的 fetch mock：内网目标若被真的请求，会因 handler 用尽而抛错 */
function mockFetch(handlers: Array<() => Response>) {
  const fn = vi.fn(() => {
    const handler = handlers.shift();
    if (!handler) throw new Error('意外的额外请求：跳转不应被跟随');
    return Promise.resolve(handler());
  });
  vi.stubGlobal('fetch', fn);
  return fn;
}

function redirectTo(target: string): () => Response {
  return () => new Response(null, { status: 302, headers: { location: target } });
}

function adminPost(): Request {
  const { token } = signSession({ role: 'admin', uid: 'admin-1', username: 'admin' });
  return new Request('https://local.test/api/admin/sources', {
    method: 'POST',
    headers: { 'content-type': 'application/json', cookie: `${SESSION_COOKIE}=${token}` },
  });
}

/** 只配一类源，保证 POST 内只有一条探测链路发请求 */
function seedVodSources(urls: string[]): void {
  updateServerStore((draft) => {
    draft.sourcesConfigured = true;
    draft.sources = urls.map((url, i) => ({
      key: `s${i + 1}`,
      name: `点播源${i + 1}`,
      url,
      category: 'general' as const,
      tags: [],
      weight: 50,
      healthScore: 100,
      enabled: true,
    }));
    draft.liveSourcesConfigured = true;
    draft.liveSources = [];
  });
}

function seedLiveSources(urls: string[]): void {
  updateServerStore((draft) => {
    draft.sourcesConfigured = true;
    draft.sources = [];
    draft.liveSourcesConfigured = true;
    draft.liveSources = urls.map((url, i) => ({
      key: `l${i + 1}`,
      name: `直播源${i + 1}`,
      url,
      enabled: true,
    }));
  });
}

interface ProbeRow {
  key: string;
  lastOk?: boolean;
  lastError?: string;
}

const savedEnv: Record<string, string | undefined> = {};

beforeEach(() => {
  savedEnv.LIVE_ALLOW_PRIVATE = process.env.LIVE_ALLOW_PRIVATE;
  savedEnv.NO_PROXY = process.env.NO_PROXY;
  savedEnv.HTTP_PROXY = process.env.HTTP_PROXY;
  savedEnv.HTTPS_PROXY = process.env.HTTPS_PROXY;
  delete process.env.LIVE_ALLOW_PRIVATE;
  // 有代理时 fetchUpstream 会改走 ProxyAgent，本例意图会被宿主机代理悄悄改写
  process.env.NO_PROXY = '*';
  delete process.env.HTTP_PROXY;
  delete process.env.HTTPS_PROXY;

  process.env.LIBRETV_DATA_DIR = tempRoot;
  process.env.PASSWORD = TEST_PASSWORD;
  resetServerStoreCache();
  const storePath = path.join(tempRoot, 'libretv-store.json');
  if (fs.existsSync(storePath)) fs.unlinkSync(storePath);
  clearDnsCache();
});

afterEach(() => {
  for (const key of ['LIVE_ALLOW_PRIVATE', 'NO_PROXY', 'HTTP_PROXY', 'HTTPS_PROXY']) {
    if (savedEnv[key] === undefined) delete process.env[key];
    else process.env[key] = savedEnv[key];
  }
  clearDnsCache();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

afterAll(() => {
  delete process.env.LIBRETV_DATA_DIR;
  delete process.env.PASSWORD;
  resetServerStoreCache();
  fs.rmSync(tempRoot, { recursive: true, force: true });
});

describe('POST /api/admin/sources 的 VOD 测活（点播口径）', () => {
  it('未设 LIVE_ALLOW_PRIVATE：302 跳回环地址 → lastOk=false 且 fetch 仅 1 次', async () => {
    seedVodSources([VOD_URL]);
    const fetchMock = mockFetch([redirectTo('http://127.0.0.1:8080/secret')]);

    const res = await POST(adminPost());
    expect(res.status).toBe(200);

    const body = (await res.json()) as { sources: ProbeRow[] };
    expect(body.sources).toHaveLength(1);
    expect(body.sources[0].lastOk).toBe(false);
    expect(String(body.sources[0].lastError)).toContain('跳转目标被拒绝');
    // 内网目标零访问：跳转未被跟随，第二次请求从未发生
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('未设 LIVE_ALLOW_PRIVATE：302 跳云元数据地址 → lastOk=false 且 fetch 仅 1 次', async () => {
    seedVodSources([VOD_URL]);
    const fetchMock = mockFetch([redirectTo('http://169.254.169.254/latest/meta-data/')]);

    const res = await POST(adminPost());
    const body = (await res.json()) as { sources: ProbeRow[] };

    expect(body.sources[0].lastOk).toBe(false);
    expect(String(body.sources[0].lastError)).toContain('跳转目标被拒绝');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('LIVE_ALLOW_PRIVATE=1 时点播口径不放宽：302 跳内网仍 lastOk=false', async () => {
    process.env.LIVE_ALLOW_PRIVATE = '1';
    seedVodSources([VOD_URL]);
    const fetchMock = mockFetch([redirectTo('http://127.0.0.1:8080/secret')]);

    const res = await POST(adminPost());
    const body = (await res.json()) as { sources: ProbeRow[] };

    expect(body.sources[0].lastOk).toBe(false);
    expect(String(body.sources[0].lastError)).toContain('跳转目标被拒绝');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

describe('POST /api/admin/sources 的 Live 测活（直播口径）', () => {
  it('未设 LIVE_ALLOW_PRIVATE：302 跳回环地址 → lastOk=false 且 fetch 仅 1 次', async () => {
    seedLiveSources([LIVE_URL]);
    const fetchMock = mockFetch([redirectTo('http://127.0.0.1:8080/secret')]);

    const res = await POST(adminPost());
    const body = (await res.json()) as { liveSources: ProbeRow[] };

    expect(body.liveSources).toHaveLength(1);
    expect(body.liveSources[0].lastOk).toBe(false);
    expect(String(body.liveSources[0].lastError)).toContain('跳转目标被拒绝');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('未设 LIVE_ALLOW_PRIVATE：302 跳云元数据地址 → lastOk=false 且 fetch 仅 1 次', async () => {
    seedLiveSources([LIVE_URL]);
    const fetchMock = mockFetch([redirectTo('http://169.254.169.254/latest/meta-data/')]);

    const res = await POST(adminPost());
    const body = (await res.json()) as { liveSources: ProbeRow[] };

    expect(body.liveSources[0].lastOk).toBe(false);
    expect(String(body.liveSources[0].lastError)).toContain('跳转目标被拒绝');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('LIVE_ALLOW_PRIVATE=1：公网直播源 302 跳内网正常放行（lastOk=true，fetch 2 次）', async () => {
    process.env.LIVE_ALLOW_PRIVATE = '1';
    seedLiveSources([LIVE_URL]);
    const fetchMock = mockFetch([
      redirectTo('http://127.0.0.1:8080/stream.m3u8'),
      () => new Response('#EXTM3U', { status: 200 }),
    ]);

    const res = await POST(adminPost());
    const body = (await res.json()) as { liveSources: ProbeRow[] };

    expect(body.liveSources[0].lastOk).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('LIVE_ALLOW_PRIVATE=1：内网直播源直连也放行（自建 IPTV 不被误伤）', async () => {
    process.env.LIVE_ALLOW_PRIVATE = '1';
    seedLiveSources([PRIVATE_LIVE_URL]);
    const fetchMock = mockFetch([() => new Response('#EXTM3U', { status: 200 })]);

    const res = await POST(adminPost());
    const body = (await res.json()) as { liveSources: ProbeRow[] };

    expect(body.liveSources[0].lastOk).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('未设 LIVE_ALLOW_PRIVATE：内网直播源在预检阶段即被拒，不发任何请求', async () => {
    seedLiveSources([PRIVATE_LIVE_URL]);
    const fetchMock = mockFetch([]);

    const res = await POST(adminPost());
    const body = (await res.json()) as { liveSources: ProbeRow[] };

    expect(body.liveSources[0].lastOk).toBe(false);
    expect(String(body.liveSources[0].lastError)).toMatch(/目标地址不在允许范围内|私有\/保留网络/);
    expect(fetchMock).toHaveBeenCalledTimes(0);
  });
});

describe('正常路径不受影响', () => {
  it('公网 VOD 源返回 200 时 lastOk=true', async () => {
    seedVodSources([VOD_URL]);
    const fetchMock = mockFetch([() => new Response('{"class":[]}', { status: 200 })]);

    const res = await POST(adminPost());
    const body = (await res.json()) as { sources: ProbeRow[] };

    expect(body.sources[0].lastOk).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    // 测活走的是 ac=list&wd=test 的探测地址
    expect(String(fetchMock.mock.calls[0])).toContain('ac=list');
  });

  it('公网 Live 源返回 200 时 lastOk=true', async () => {
    seedLiveSources([LIVE_URL]);
    mockFetch([() => new Response('#EXTM3U', { status: 200 })]);

    const res = await POST(adminPost());
    const body = (await res.json()) as { liveSources: ProbeRow[] };

    expect(body.liveSources[0].lastOk).toBe(true);
  });

  it('上游返回 500 时 lastOk=false 且 lastError 为 HTTP 状态', async () => {
    seedVodSources([VOD_URL]);
    mockFetch([() => new Response(null, { status: 500 })]);

    const res = await POST(adminPost());
    const body = (await res.json()) as { sources: ProbeRow[] };

    expect(body.sources[0].lastOk).toBe(false);
    expect(body.sources[0].lastError).toBe('HTTP 500');
  });

  it('测活结果确实回写进 server-store', async () => {
    seedVodSources([VOD_URL]);
    mockFetch([() => new Response('{}', { status: 200 })]);

    await POST(adminPost());

    const stored = readServerStore().sources.find((s) => s.key === 's1');
    expect(stored?.lastOk).toBe(true);
    expect(typeof stored?.latencyMs).toBe('number');
    expect(stored?.lastCheckedAt).toBeGreaterThan(0);
  });
});
