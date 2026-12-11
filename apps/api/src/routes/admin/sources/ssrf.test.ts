import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { checkLiveUrlAllowed, checkUpstreamAllowed, clearDnsCache } from '@/lib/ssrf';
import { fetchUpstream } from '@/lib/fetch-utils';

/**
 * admin/sources 一键测活（probeVodUrl / probeLiveUrl）的 SSRF 回归单测（#980）。
 *
 * 这个文件独立于同目录的 route.test.ts：后者在模块顶层 mock 了 @/lib/ssrf 与
 * @/lib/fetch-utils（让测活恒定成功），若把它合并进来会直接抹掉本文件要验证的
 * 真实校验链路。这里反过来——不 mock 这两个模块，只 mock DNS 与全局 fetch，
 * 让「预检放行 → 302 跳内网 → 逐跳校验拒绝」这条路径真实跑一遍。
 *
 * probeVodUrl / probeLiveUrl 没有单独 export，只能经 POST 触发。为避免把
 * server-store、鉴权也拖进来，这里直接对着「修复后应有的调用形状」做端到端断言：
 * 用 fetchUpstream 走同样的实参，验证它确实按 allowPrivate 与部署开关的
 * 交集决定连接层权限，并逐跳复核跳转。
 */

const PUBLIC_URL = `http://vod-public.invalid:5244/api.php`;
const PUBLIC_IP = '93.184.216.34';

type LookupCallback = (
  err: NodeJS.ErrnoException | null,
  address?: unknown,
  family?: number
) => void;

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

vi.mock('node:dns/promises', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  const lookup = async () => ({ address: PUBLIC_IP, family: 4 });
  return { ...actual, lookup, default: { ...(actual.default as object), lookup } };
});

function mockFetch(handlers: Array<(url: string) => Response>) {
  const fn = vi.fn((input: unknown) => {
    const url = String(input);
    const handler = handlers.shift();
    if (!handler) throw new Error(`意外的额外请求: ${url}`);
    return Promise.resolve(handler(url));
  });
  vi.stubGlobal('fetch', fn);
  return fn;
}

const savedEnv: Record<string, string | undefined> = {};

beforeEach(() => {
  savedEnv.LIVE_ALLOW_PRIVATE = process.env.LIVE_ALLOW_PRIVATE;
  savedEnv.NO_PROXY = process.env.NO_PROXY;
  savedEnv.HTTP_PROXY = process.env.HTTP_PROXY;
  savedEnv.HTTPS_PROXY = process.env.HTTPS_PROXY;
  delete process.env.LIVE_ALLOW_PRIVATE;
  process.env.NO_PROXY = '*';
  delete process.env.HTTP_PROXY;
  delete process.env.HTTPS_PROXY;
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

describe('测活请求的逐跳 SSRF 校验（点播口径）', () => {
  it('公网源 302 跳到回环地址：被拒且内网目标零访问', async () => {
    const verdict = await checkUpstreamAllowed(PUBLIC_URL);
    expect(verdict.ok).toBe(true);

    const fetchMock = mockFetch([
      () => new Response(null, { status: 302, headers: { location: 'http://127.0.0.1:8080/secret' } }),
    ]);

    // probeVodUrl 修复后正是这个调用形状（timeoutMs + Accept 头，不再用裸 fetch）
    await expect(
      fetchUpstream(`${PUBLIC_URL}?ac=list&wd=test`, {
        timeoutMs: 8_000,
        headers: { Accept: 'application/json' },
      })
    ).rejects.toThrow(/跳转目标被拒绝/);

    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('公网源 302 跳到云元数据地址：同样被拒', async () => {
    const fetchMock = mockFetch([
      () => new Response(null, { status: 302, headers: { location: 'http://169.254.169.254/latest/meta-data/' } }),
    ]);

    await expect(
      fetchUpstream(`${PUBLIC_URL}?ac=list&wd=test`, {
        timeoutMs: 8_000,
        headers: { Accept: 'application/json' },
      })
    ).rejects.toThrow(/跳转目标被拒绝/);

    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('点播口径不受 LIVE_ALLOW_PRIVATE=1 影响：开了开关也仍拒绝内网跳转', async () => {
    process.env.LIVE_ALLOW_PRIVATE = '1';
    mockFetch([
      () => new Response(null, { status: 302, headers: { location: 'http://127.0.0.1:8080/secret' } }),
    ]);

    // 点播 probeVodUrl 不传 allowPrivate，走的始终是严格那把尺子
    await expect(fetchUpstream(`${PUBLIC_URL}?ac=list&wd=test`, { timeoutMs: 8_000 })).rejects.toThrow(
      /跳转目标被拒绝/
    );
  });
});

describe('测活请求的逐跳 SSRF 校验（直播口径）', () => {
  const LIVE_URL = `http://live-public.invalid:8080/a.m3u8`;

  it('未设 LIVE_ALLOW_PRIVATE 时，直播源 302 跳内网被拒', async () => {
    const fetchMock = mockFetch([
      () => new Response(null, { status: 302, headers: { location: 'http://127.0.0.1:8080/secret' } }),
    ]);

    // probeLiveUrl 修复后正是这个调用形状
    await expect(fetchUpstream(LIVE_URL, { timeoutMs: 8_000, allowPrivate: true })).rejects.toThrow(
      /跳转目标被拒绝/
    );

    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('LIVE_ALLOW_PRIVATE=1 时，直播源跳转到内网正常放行', async () => {
    process.env.LIVE_ALLOW_PRIVATE = '1';
    const fetchMock = mockFetch([
      () => new Response(null, { status: 302, headers: { location: 'http://127.0.0.1:8080/stream.m3u8' } }),
      () => new Response('#EXTM3U', { status: 200 }),
    ]);

    const res = await fetchUpstream(LIVE_URL, { timeoutMs: 8_000, allowPrivate: true });

    expect(res.status).toBe(200);
    expect(await res.text()).toBe('#EXTM3U');
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('LIVE_ALLOW_PRIVATE=1 时，内网直播源本身也放行（自建 IPTV 不被误伤）', async () => {
    process.env.LIVE_ALLOW_PRIVATE = '1';
    const hits = { count: 0 };
    mockFetch([
      () => {
        hits.count += 1;
        return new Response('#EXTM3U', { status: 200 });
      },
    ]);

    const res = await fetchUpstream('http://127.0.0.1:8080/live.m3u8', {
      timeoutMs: 8_000,
      allowPrivate: true,
    });

    expect(res.status).toBe(200);
    expect(hits.count).toBe(1);
  });

  it('未设 LIVE_ALLOW_PRIVATE 时，内网直播源在连接层就被拦（开关只放行逐跳校验）', async () => {
    // 逐跳校验这一步就用严格尺子拒绝，不会走到连接层
    const verdict = await checkLiveUrlAllowed('http://127.0.0.1:8080/live.m3u8');
    expect(verdict.ok).toBe(false);
  });
});
