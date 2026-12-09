import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  clearFetchCache,
  fetchUpstream,
  getCache,
  setCache,
  withSingleflightAndSWR,
} from './fetch-utils';

/**
 * 安全跳转测试：mock 全局 fetch，验证 302 跳转到内网地址会被拒绝，
 * 跳转到公网地址则正常跟随。使用字面量公网 IP 避免 DNS 依赖。
 */

const PUBLIC_URL = 'https://93.184.216.34/a';

function mockFetch(handlers: Array<(url: string) => Response>) {
  const fn = vi.fn((url: string | URL) => {
    const handler = handlers.shift();
    if (!handler) throw new Error('意外的额外请求: ' + url);
    return Promise.resolve(handler(String(url)));
  });
  vi.stubGlobal('fetch', fn);
  return fn as unknown as ReturnType<typeof vi.fn> & { mock: { calls: unknown[][] } };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  clearFetchCache();
});

beforeEach(() => {
  clearFetchCache();
});

/** 取拒绝原因：直接用 .catch 会和成功值 Response 联成一个联合类型，断言 name/code 时反而报错 */
async function rejection(promise: Promise<unknown>): Promise<Error & { code?: string }> {
  return promise.then(
    () => {
      throw new Error('预期抛错但没有');
    },
    (err: unknown) => err as Error & { code?: string }
  );
}

describe('fetchUpstream 安全跳转', () => {
  it('302 跳转到内网地址时拒绝，且不发起第二跳请求', async () => {
    const spy = mockFetch([
      () => new Response(null, { status: 302, headers: { location: 'http://127.0.0.1:8080/secret' } }),
    ]);
    await expect(fetchUpstream(PUBLIC_URL)).rejects.toThrow(/跳转目标被拒绝/);
    expect(spy.mock.calls.length).toBe(1); // 预检在请求前拦截，内网地址未实际请求
  });

  it('302 跳转到公网地址时正常跟随并返回最终响应', async () => {
    mockFetch([
      () => new Response(null, { status: 302, headers: { location: 'https://93.184.216.34/b' } }),
      () => new Response('ok', { status: 200 }),
    ]);
    const res = await fetchUpstream(PUBLIC_URL);
    expect(res.status).toBe(200);
    expect(await res.text()).toBe('ok');
  });

  it('无跳转时直接返回响应', async () => {
    const spy = mockFetch([() => new Response('direct', { status: 200 })]);
    const res = await fetchUpstream(PUBLIC_URL);
    expect(await res.text()).toBe('direct');
    expect(spy.mock.calls.length).toBe(1);
  });

  it('重定向超过上限时抛错', async () => {
    mockFetch(Array.from({ length: 10 }, () => (url: string) =>
      new Response(null, { status: 302, headers: { location: url } })
    ));
    await expect(fetchUpstream(PUBLIC_URL)).rejects.toThrow(/重定向次数过多/);
  });

  it('底层连接解析到私网 IP 时转换抛出友好错误 (连接目标被拒绝)', async () => {
    const err = Object.assign(new Error('fetch failed'), {
      cause: { code: 'ERR_SSRF_BLOCKED', message: '目标地址解析到私有/保留网络 (127.0.0.1)' },
    });
    vi.stubGlobal('fetch', vi.fn(() => Promise.reject(err)));
    await expect(fetchUpstream(PUBLIC_URL)).rejects.toThrow(/连接目标被拒绝: 目标地址解析到私有\/保留网络/);
  });

  it('safeRedirects 为 false 时，底层连接解析到私网 IP 也会转换抛出友好错误', async () => {
    const err = Object.assign(new Error('fetch failed'), {
      cause: { code: 'ERR_SSRF_BLOCKED', message: '目标地址解析到私有/保留网络 (127.0.0.1)' },
    });
    vi.stubGlobal('fetch', vi.fn(() => Promise.reject(err)));
    await expect(fetchUpstream(PUBLIC_URL, { safeRedirects: false })).rejects.toThrow(
      /连接目标被拒绝: 目标地址解析到私有\/保留网络/
    );
  });

  it('底层是网络错误时，把 cause 的 code 一起透出，不再只剩「fetch failed」', async () => {
    // issue #969 那类反馈的共同形状：只看到 fetch failed，真实原因（域名解析失败 /
    // 证书不受信 / 连接被拒）藏在 err.cause 里，用户和我们都无从判断。
    const err = Object.assign(new TypeError('fetch failed'), {
      cause: Object.assign(new Error('getaddrinfo ENOTFOUND api.example.com'), { code: 'ENOTFOUND' }),
    });
    vi.stubGlobal('fetch', vi.fn(() => Promise.reject(err)));
    await expect(fetchUpstream(PUBLIC_URL)).rejects.toThrow(/上游请求失败: ENOTFOUND getaddrinfo ENOTFOUND/);
  });

  it('cause 上的 code 也挂到抛出对象顶层，便于按码分类', async () => {
    const err = Object.assign(new TypeError('fetch failed'), {
      cause: Object.assign(new Error('unable to verify the first certificate'), {
        code: 'UNABLE_TO_VERIFY_LEAF_SIGNATURE',
      }),
    });
    vi.stubGlobal('fetch', vi.fn(() => Promise.reject(err)));
    const thrown = await rejection(fetchUpstream(PUBLIC_URL));
    expect(thrown.code).toBe('UNABLE_TO_VERIFY_LEAF_SIGNATURE');
    expect(thrown.message).toContain('unable to verify the first certificate');
  });

  it('超时/主动中断保持原对象抛出，不破坏调用方的 TimeoutError 判定', async () => {
    const abort = new DOMException('This operation was aborted', 'AbortError');
    vi.stubGlobal('fetch', vi.fn(() => Promise.reject(abort)));
    const thrown = await rejection(fetchUpstream(PUBLIC_URL));
    expect(thrown).toBe(abort);
    expect(thrown.name).toBe('AbortError');

    const timeout = new DOMException('The operation was aborted due to timeout', 'TimeoutError');
    vi.stubGlobal('fetch', vi.fn(() => Promise.reject(timeout)));
    const thrown2 = await rejection(fetchUpstream(PUBLIC_URL));
    expect(thrown2).toBe(timeout);
    expect(thrown2.name).toBe('TimeoutError');
  });

  it('cause 本身就是超时/中断时也不包装', async () => {
    const err = Object.assign(new TypeError('fetch failed'), {
      cause: Object.assign(new Error('Request timed out'), { code: 'UND_ERR_HEADERS_TIMEOUT', name: 'HeadersTimeoutError' }),
    });
    vi.stubGlobal('fetch', vi.fn(() => Promise.reject(err)));
    const thrown = await rejection(fetchUpstream(PUBLIC_URL));
    expect(thrown).toBe(err);
  });
});

describe('内存缓存 LRU 淘汰', () => {
  it('缓存满 500 条时淘汰最旧 20%，而不是整体清空', () => {
    for (let i = 0; i < 500; i++) setCache(`k${i}`, i, 60_000);
    // 全部未过期，触发 LRU 路径
    setCache('new', 'v', 60_000);
    // 最新写入的 500 条必须存活：新条 + 未被淘汰的尾部
    expect(getCache<number>('new')).toBe('v');
    expect(getCache<number>('k499')).toBe(499);
    // 最旧的 20%（100 条）应被淘汰
    expect(getCache<number>('k0')).toBeUndefined();
    expect(getCache<number>('k99')).toBeUndefined();
    // 第 100 条起保留（500 满 + 1 新 = 501 → 淘汰 101? 实际按 ceil(size*0.2)=100）
    expect(getCache<number>('k100')).toBe(100);
  });

  it('读取会把条目移到最近使用端，避免被淘汰', () => {
    setCache('hot', 'keep', 60_000);
    for (let i = 0; i < 499; i++) setCache(`f${i}`, i, 60_000);
    getCache('hot');
    setCache('trigger', 'x', 60_000);
    expect(getCache<string>('hot')).toBe('keep');
  });

  it('过期条目在写入前优先回收', () => {
    setCache('old-expired', 1, -1);
    for (let i = 0; i < 499; i++) setCache(`e${i}`, i, 60_000);
    setCache('fresh', 2, 60_000);
    expect(getCache<number>('old-expired')).toBeUndefined();
    expect(getCache<number>('fresh')).toBe(2);
  });
});

describe('withSingleflightAndSWR', () => {
  it('并发未命中只发起一次 loader', async () => {
    let calls = 0;
    const loader = async () => {
      calls += 1;
      return 'value';
    };
    const results = await Promise.all([
      withSingleflightAndSWR('sf:1', 60_000, loader),
      withSingleflightAndSWR('sf:1', 60_000, loader),
      withSingleflightAndSWR('sf:1', 60_000, loader),
    ]);
    expect(calls).toBe(1);
    expect(results).toEqual(['value', 'value', 'value']);
  });

  it('loader 失败时不缓存，后续请求重新拉取', async () => {
    let calls = 0;
    await expect(
      withSingleflightAndSWR('sf:err', 60_000, async () => {
        calls += 1;
        throw new Error('boom');
      })
    ).rejects.toThrow('boom');
    const value = await withSingleflightAndSWR('sf:err', 60_000, async () => {
      calls += 1;
      return 'recovered';
    });
    expect(calls).toBe(2);
    expect(value).toBe('recovered');
  });

  it('TTL 内命中缓存不再调用 loader', async () => {
    let calls = 0;
    await withSingleflightAndSWR('sf:hit', 60_000, async () => {
      calls += 1;
      return 'cached';
    });
    const second = await withSingleflightAndSWR('sf:hit', 60_000, async () => {
      calls += 1;
      return 'should-not-run';
    });
    expect(calls).toBe(1);
    expect(second).toBe('cached');
  });

  it('刚过期（SWR 窗口内）先返回旧值并后台刷新', async () => {
    let clock = Date.now();
    vi.spyOn(Date, 'now').mockImplementation(() => clock);
    let calls = 0;
    await withSingleflightAndSWR('sf:swr', 1, async () => {
      calls += 1;
      return 'old';
    });
    // 推进时间越过 TTL 但仍在 SWR 窗口内
    clock += 1_000;
    const stale = await withSingleflightAndSWR(
      'sf:swr',
      1,
      async () => {
        calls += 1;
        return 'new';
      },
      { staleTtlMs: 60_000 }
    );
    expect(stale).toBe('old');
    // 后台刷新完成后，缓存应更新为新值
    await vi.waitFor(() => {
      expect(getCache<string>('sf:swr')).toBe('new');
    });
    expect(calls).toBe(2);
  });

  it('超过 SWR 窗口后同步等待新值，不返回过期数据', async () => {
    let clock = Date.now();
    vi.spyOn(Date, 'now').mockImplementation(() => clock);
    let calls = 0;
    await withSingleflightAndSWR('sf:hard', 1, async () => {
      calls += 1;
      return 'old';
    });
    clock += 120_000;
    const fresh = await withSingleflightAndSWR(
      'sf:hard',
      1,
      async () => {
        calls += 1;
        return 'fresh';
      },
      { staleTtlMs: 60_000 }
    );
    expect(fresh).toBe('fresh');
    expect(calls).toBe(2);
  });
});
