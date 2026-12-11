import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { probePrivateSource, searchAlistSource, searchWebdavSource } from './alist-source';
import { clearDnsCache } from './ssrf';
import type { PrivateMediaSource } from './server-store';

/**
 * 私人源（Alist / WebDAV）的 SSRF 回归单测（#980）。
 *
 * 修复前的形状：三个入口都写 `runWithSSRFProtection({ allowPrivate: true }, () => fetch(...))`，
 * 这个标志被无条件原样交给连接层，等于把 #941 的连接时 DNS 校验整层关掉；同时裸 fetch
 * 默认 `redirect: 'follow'`，302 跳转不会被逐跳复核。于是「首跳公网、302 指向内网」
 * 这条路径能把内网响应体读回来。
 *
 * 只 mock `node:dns` / `node:dns/promises` 与全局 fetch，不 mock @/lib/ssrf 与
 * @/lib/fetch-utils——要验的正是它们串起来之后的真实口径：
 * - 预检（checkUpstreamAllowed → isBlockedByDNS）解析公网域名到公网 IP，故首跳放行；
 * - 全局 fetch 由 mock 应答，第一跳返回 302 指向内网地址，第二跳由
 *   fetchWithSafeRedirects 重新执行逐跳校验后拒绝。
 * 全程不出网，也不依赖宿主机网络环境。
 */

const PUBLIC_HOST = 'alist-public.invalid';
const PUBLIC_ORIGIN = `http://${PUBLIC_HOST}:5244`;
/** 公网 IP：让预检的 DNS 关卡放行首跳（真实地址不需要可达，fetch 已被 mock） */
const PUBLIC_IP = '93.184.216.34';
const SECRET = 'INTERNAL-ONLY-SECRET';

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

/**
 * 按顺序应答的 fetch mock：每次调用取一个 handler。
 * 因为 fetchUpstream 的逐跳校验在「取到 302 之后、发起下一跳之前」就会拒绝，
 * 内网目标根本不会有第二次调用——这正是要断言的证据。
 */
function mockFetch(handlers: Array<(url: string, init?: RequestInit) => Response>) {
  const fn = vi.fn((input: unknown, init?: RequestInit) => {
    const url = String(input);
    const handler = handlers.shift();
    if (!handler) throw new Error(`意外的额外请求: ${url}`);
    return Promise.resolve(handler(url, init));
  });
  vi.stubGlobal('fetch', fn);
  return fn;
}

function redirectTo(target: string): (url: string) => Response {
  return () => new Response(null, { status: 302, headers: { location: target } });
}

function makeSource(overrides: Partial<PrivateMediaSource> = {}): PrivateMediaSource {
  return {
    key: 'priv_1',
    name: '我的 NAS',
    type: 'alist',
    baseUrl: PUBLIC_ORIGIN,
    rootPath: '/media',
    enabled: true,
    ...overrides,
  };
}

const savedEnv: Record<string, string | undefined> = {};

beforeEach(() => {
  savedEnv.LIVE_ALLOW_PRIVATE = process.env.LIVE_ALLOW_PRIVATE;
  savedEnv.NO_PROXY = process.env.NO_PROXY;
  savedEnv.HTTP_PROXY = process.env.HTTP_PROXY;
  savedEnv.HTTPS_PROXY = process.env.HTTPS_PROXY;
  delete process.env.LIVE_ALLOW_PRIVATE;
  // 有代理时 fetchUpstream 会改走 ProxyAgent，连接层校验整层不生效，
  // 用例意图会被宿主机的代理设置悄悄改写，这里强制直连。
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

describe('私人源 302 跳转到内网 (#980)', () => {
  it('未设 LIVE_ALLOW_PRIVATE 时，Alist 搜索的 302 指向回环地址被拦截，内网端点零访问', async () => {
    // 只给第一跳的应答：若跳转被跟随，会出现第二次调用并抛「意外的额外请求」
    const fetchMock = mockFetch([redirectTo('http://127.0.0.1:8080/secret')]);

    const outcome = await searchAlistSource(makeSource(), '沙丘');

    expect(outcome.ok).toBe(false);
    expect(outcome.list).toEqual([]);
    expect(String(outcome.error)).toContain('跳转目标被拒绝');
    // 关键证据：内网目标一次都没被请求，机密也没出现在任何返回字段里
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(outcome)).not.toContain(SECRET);
  });

  it('未设 LIVE_ALLOW_PRIVATE 时，WebDAV 搜索的 302 指向云元数据地址被拦截', async () => {
    const fetchMock = mockFetch([redirectTo('http://169.254.169.254/latest/meta-data/')]);

    const outcome = await searchWebdavSource(makeSource({ type: 'webdav', rootPath: '/' }), '沙丘');

    expect(outcome.ok).toBe(false);
    expect(outcome.list).toEqual([]);
    expect(String(outcome.error)).toContain('跳转目标被拒绝');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('未设 LIVE_ALLOW_PRIVATE 时，私人源测活的 302 跳内网同样被拦截', async () => {
    const fetchMock = mockFetch([redirectTo('http://127.0.0.1:8080/secret')]);

    const result = await probePrivateSource(makeSource());

    expect(result.ok).toBe(false);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(result)).not.toContain(SECRET);
  });

  it('直播开关只放行内网，不影响私人源跳转到「另一台内网主机」也要重校验的口径', async () => {
    // LIVE_ALLOW_PRIVATE=1 时内网本就是允许的，跳转跟随也应是允许的；
    // 这里确认开关打开后不会再被误拦（避免把功能一起修没）
    process.env.LIVE_ALLOW_PRIVATE = '1';
    const fetchMock = mockFetch([
      redirectTo('http://127.0.0.1:8080/secret'),
      () => new Response(SECRET, { status: 200 }),
    ]);

    const result = await probePrivateSource(makeSource());

    expect(result.ok).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});

describe('LIVE_ALLOW_PRIVATE=1 时内网私人源正常放行', () => {
  beforeEach(() => {
    process.env.LIVE_ALLOW_PRIVATE = '1';
  });

  it('内网 Alist 测活与搜索正常返回', async () => {
    const src = makeSource({ baseUrl: 'http://127.0.0.1:5244' });

    mockFetch([
      () => new Response(JSON.stringify({ code: 200, data: { title: 'Alist' } }), { status: 200 }),
      () =>
        new Response(
          JSON.stringify({
            code: 200,
            data: {
              content: [
                { parent: '/media', name: '沙丘.mkv', is_dir: false, size: 1024 },
                { parent: '/media', name: '不是视频.txt', is_dir: false },
              ],
            },
          }),
          { status: 200 }
        ),
    ]);

    const probe = await probePrivateSource(src);
    expect(probe.ok).toBe(true);

    const found = await searchAlistSource(src, '沙丘');
    expect(found.ok).toBe(true);
    expect(found.list).toHaveLength(1);
    expect(found.list[0].name).toBe('沙丘');
    expect(found.list[0].isPrivate).toBe(true);
  });

  it('内网 WebDAV 测活与搜索正常返回（207 视为成功）', async () => {
    const xml = `<?xml version="1.0"?>
<d:multistatus xmlns:d="DAV:">
  <d:response><d:href>/dav/%E6%B2%99%E4%B8%98.mkv</d:href></d:response>
  <d:response><d:href>/dav/readme.txt</d:href></d:response>
</d:multistatus>`;

    const src = makeSource({ type: 'webdav', baseUrl: 'http://127.0.0.1:5005', rootPath: '/' });
    mockFetch([
      () => new Response(xml, { status: 207 }),
      () => new Response(xml, { status: 207 }),
    ]);

    const probe = await probePrivateSource(src);
    expect(probe.ok).toBe(true);

    const found = await searchWebdavSource(src, '沙丘');
    expect(found.ok).toBe(true);
    expect(found.list).toHaveLength(1);
    expect(found.list[0].name).toBe('沙丘');
  });
});

describe('正常路径与返回结构不变', () => {
  it('Alist 搜索 200 JSON 正常解析出条目，且保留 4K 画质提示', async () => {
    mockFetch([
      () =>
        new Response(
          JSON.stringify({
            code: 200,
            data: { content: [{ parent: '/media', name: '沙丘 2160p HDR.mkv', is_dir: false }] },
          }),
          { status: 200 }
        ),
    ]);

    const found = await searchAlistSource(makeSource(), '沙丘');
    expect(found.ok).toBe(true);
    expect(found.list).toHaveLength(1);
    expect(found.list[0].qualityHint).toContain('4K');
    expect(found.list[0].remarks).toContain('私人源');
  });

  it('Alist 业务码非 200 时返回其 message，不当作成功', async () => {
    mockFetch([
      () => new Response(JSON.stringify({ code: 401, message: '未授权' }), { status: 200 }),
    ]);

    const found = await searchAlistSource(makeSource(), '沙丘');
    expect(found.ok).toBe(false);
    expect(found.error).toBe('未授权');
  });

  it('WebDAV 搜索 207 XML 正常解析出条目', async () => {
    const xml = `<d:multistatus xmlns:d="DAV:"><d:response><d:href>/dav/%E6%B2%99%E4%B8%98.mkv</d:href></d:response></d:multistatus>`;
    mockFetch([() => new Response(xml, { status: 207 })]);

    const found = await searchWebdavSource(makeSource({ type: 'webdav', rootPath: '/' }), '沙丘');
    expect(found.ok).toBe(true);
    expect(found.list).toHaveLength(1);
  });

  it('WebDAV 测活把 405 视为成功（服务器不支持 PROPFIND 但仍连通）', async () => {
    mockFetch([() => new Response(null, { status: 405 })]);

    const probe = await probePrivateSource(makeSource({ type: 'webdav' }));
    expect(probe.ok).toBe(true);
  });

  it('HTTP 非 2xx/207 时按 HTTP 状态码上报，结构不变', async () => {
    mockFetch([
      () => new Response(null, { status: 500 }),
      () => new Response(null, { status: 500 }),
    ]);

    const probe = await probePrivateSource(makeSource());
    expect(probe.ok).toBe(false);
    expect(probe.error).toBe('HTTP 500');

    const found = await searchAlistSource(makeSource(), '沙丘');
    expect(found.ok).toBe(false);
    expect(found.error).toBe('HTTP 500');
    expect(found.list).toEqual([]);
  });
});

describe('超时识别 TimeoutError 与 AbortError', () => {
  it('TimeoutError 归一为「超时」且 timedOut 为 true', async () => {
    // fetchUpstream 用 AbortSignal.timeout 限时，触发时 name 是 'TimeoutError'。
    // 修复前只认 'AbortError'，超时会被当成普通错误透给后台用户。
    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.reject(new DOMException('The operation was aborted due to timeout', 'TimeoutError')))
    );

    const found = await searchAlistSource(makeSource(), '沙丘');
    expect(found.ok).toBe(false);
    expect(found.error).toBe('超时');
    expect(found.timedOut).toBe(true);
  });

  it('AbortError 同样归一为「超时」', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.reject(new DOMException('This operation was aborted', 'AbortError')))
    );

    const found = await searchWebdavSource(makeSource({ type: 'webdav', rootPath: '/' }), '沙丘');
    expect(found.ok).toBe(false);
    expect(found.error).toBe('超时');
    expect(found.timedOut).toBe(true);
  });

  it('测活路径的 TimeoutError 也归一为「超时」', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.reject(new DOMException('timeout', 'TimeoutError')))
    );

    const probe = await probePrivateSource(makeSource());
    expect(probe.ok).toBe(false);
    expect(probe.error).toBe('超时');
  });
});
