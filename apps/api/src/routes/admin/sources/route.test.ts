/**
 * /api/admin/sources 基线表征单测：
 * 锁定管理员鉴权、VOD/直播/订阅/私人源的保存与导入、私人源密钥脱敏、
 * 一键测活等现状行为，为后续重构提供回归护栏。
 *
 * 所有会触发外网的分支（订阅拉取、测活、私人源探测）一律 mock 上游：
 * - `@/lib/ssrf` 的 checkUpstreamAllowed / checkLiveUrlAllowed 收敛为恒定放行，
 *   避免用例依赖真实 DNS 解析；
 * - `@/lib/fetch-utils` 的 fetchUpstream 返回受控响应；
 * - `@/lib/alist-source` 的 probePrivateSource 直接返回结果；
 * - 全局 fetch 亦被 stub，杜绝任何真实网络请求。
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/ssrf', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/ssrf')>();
  return {
    ...actual,
    checkUpstreamAllowed: vi.fn(async () => ({ ok: true })),
    checkLiveUrlAllowed: vi.fn(async () => ({ ok: true })),
  };
});

vi.mock('@/lib/fetch-utils', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/fetch-utils')>();
  return {
    ...actual,
    fetchUpstream: vi.fn(async () => new Response('', { status: 200 })),
  };
});

vi.mock('@/lib/alist-source', () => ({
  probePrivateSource: vi.fn(async () => ({ ok: true, ms: 12 })),
}));

import { GET, PATCH, POST, PUT } from './route';
import { SESSION_COOKIE, signSession } from '@/lib/auth';
import { fetchUpstream } from '@/lib/fetch-utils';
import { probePrivateSource } from '@/lib/alist-source';
import { readServerStore, resetServerStoreCache, updateServerStore } from '@/lib/server-store';

const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'libretv-admin-sources-route-'));
const TEST_PASSWORD = 'classify-route-password';

const storePath = () => path.join(tempRoot, 'libretv-store.json');

function request(
  method: string,
  body?: unknown,
  role: 'admin' | 'member' | 'none' = 'admin'
): Request {
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (role !== 'none') {
    const { token } = signSession({ role, uid: `${role}-1`, username: role });
    headers.cookie = `${SESSION_COOKIE}=${token}`;
  }
  return new Request('https://local.test/api/admin/sources', {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

beforeEach(() => {
  process.env.LIBRETV_DATA_DIR = tempRoot;
  process.env.PASSWORD = TEST_PASSWORD;
  resetServerStoreCache();
  if (fs.existsSync(storePath())) fs.unlinkSync(storePath());
  vi.mocked(fetchUpstream).mockReset();
  vi.mocked(fetchUpstream).mockResolvedValue(new Response('', { status: 200 }));
  vi.mocked(probePrivateSource).mockReset();
  vi.mocked(probePrivateSource).mockResolvedValue({ ok: true, ms: 12 });
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response(JSON.stringify({ class: [{ type_name: '电影' }] }), { status: 200 }))
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
});

afterAll(() => {
  delete process.env.LIBRETV_DATA_DIR;
  delete process.env.PASSWORD;
  resetServerStoreCache();
  fs.rmSync(tempRoot, { recursive: true, force: true });
});

describe('/api/admin/sources 鉴权', () => {
  it('非管理员访问 GET/PUT/PATCH/POST 一律 403', async () => {
    expect((await GET(request('GET', undefined, 'member'))).status).toBe(403);
    expect((await PUT(request('PUT', { sources: [] }, 'member'))).status).toBe(403);
    expect((await PATCH(request('PATCH', { rawText: '{}' }, 'member'))).status).toBe(403);
    expect((await POST(request('POST', undefined, 'member'))).status).toBe(403);
  });

  it('未登录访问返回 401', async () => {
    expect((await GET(request('GET', undefined, 'none'))).status).toBe(401);
  });

  it('未配置 PASSWORD 时返回 503', async () => {
    delete process.env.PASSWORD;
    expect((await GET(request('GET'))).status).toBe(503);
  });
});

describe('GET /api/admin/sources', () => {
  it('返回源配置标记与四类源集合', async () => {
    const res = await GET(request('GET'));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toHaveProperty('sourcesConfigured');
    expect(body).toHaveProperty('liveSourcesConfigured');
    expect(body).toHaveProperty('subscriptionsConfigured');
    expect(Array.isArray(body.sources)).toBe(true);
    expect(Array.isArray(body.liveSources)).toBe(true);
    expect(Array.isArray(body.privateSources)).toBe(true);
    expect(Array.isArray(body.subscriptions)).toBe(true);
  });
});

describe('PUT /api/admin/sources', () => {
  it('保存影视源与直播源，过滤非法 URL 并归一化字段', async () => {
    const res = await PUT(
      request('PUT', {
        sources: [
          { key: 's1', name: '有效源', url: 'https://a.example.com/api.php', category: 'general' },
          { name: '坏源', url: 'ftp://bad' },
        ],
        liveSources: [{ key: 'l1', name: '央视', url: 'https://live.example.com/cctv.m3u8' }],
      })
    );
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.success).toBe(true);
    expect(body.sources).toHaveLength(1);
    expect(body.sources[0]).toMatchObject({ key: 's1', name: '有效源' });
    expect(body.liveSources).toHaveLength(1);
    expect(body.liveSources[0].key).toBe('l1');

    const store = readServerStore();
    expect(store.sourcesConfigured).toBe(true);
    expect(store.liveSourcesConfigured).toBe(true);
  });

  it('私人源密钥仅以掩码回显，绝不下发明文或密文', async () => {
    const res = await PUT(
      request('PUT', {
        privateSources: [
          {
            key: 'priv_1',
            name: '我的网盘',
            type: 'alist',
            baseUrl: 'https://nas.example.com',
            username: 'me',
            secret: 'supersecret-token',
          },
        ],
      })
    );
    const body = await res.json();
    const ps = body.privateSources[0];
    expect(ps.key).toBe('priv_1');
    expect(ps.hasSecret).toBe(true);
    expect(String(ps.secretMasked)).not.toContain('supersecret-token');
    expect('secret' in ps).toBe(false);
    expect('secretEncrypted' in ps).toBe(false);

    // 服务端密文落库，明文不落库
    const stored = readServerStore().privateSources[0];
    expect(stored.secretEncrypted).toBeTruthy();
    expect(JSON.stringify(stored)).not.toContain('supersecret-token');
  });

  it('请求体非法 JSON 返回 400', async () => {
    const { token } = signSession({ role: 'admin', uid: 'admin-1', username: 'admin' });
    const req = new Request('https://local.test/api/admin/sources', {
      method: 'PUT',
      headers: { 'content-type': 'application/json', cookie: `${SESSION_COOKIE}=${token}` },
      body: '{bad-json',
    });
    expect((await PUT(req)).status).toBe(400);
  });
});

describe('PATCH /api/admin/sources 导入', () => {
  const sourceListJson = JSON.stringify({
    name: '测试订阅',
    sources: [
      { name: '源A', url: 'https://a.example.com/api.php' },
      { name: '源B', url: 'https://b.example.com/api.php' },
    ],
  });

  it('从 rawText 导入 LibreTV 源列表并写入全局源，二次导入自动去重', async () => {
    const first = await PATCH(request('PATCH', { rawText: sourceListJson, importToGlobal: true }));
    expect(first.status).toBe(200);
    const firstBody = await first.json();
    expect(firstBody.success).toBe(true);
    expect(firstBody.name).toBe('测试订阅');
    expect(firstBody.parsedVod).toBe(2);
    expect(firstBody.addedVod).toBe(2);

    const second = await PATCH(request('PATCH', { rawText: sourceListJson, importToGlobal: true }));
    const secondBody = await second.json();
    expect(secondBody.addedVod).toBe(0);
    expect(readServerStore().sources).toHaveLength(2);
  });

  it('从订阅地址导入时经 fetchUpstream 拉取，不直连外网', async () => {
    vi.mocked(fetchUpstream).mockResolvedValueOnce(
      new Response(sourceListJson, { status: 200, headers: { 'content-type': 'application/json' } })
    );
    const res = await PATCH(
      request('PATCH', { url: 'https://sub.example.com/list.json', saveAsSubscription: true })
    );
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.addedVod).toBe(2);
    expect(fetchUpstream).toHaveBeenCalledTimes(1);

    const store = readServerStore();
    expect(store.subscriptionsConfigured).toBe(true);
    expect(store.subscriptions[0].url).toBe('https://sub.example.com/list.json');
  });

  it('订阅地址返回非 2xx 时返回 502', async () => {
    vi.mocked(fetchUpstream).mockResolvedValueOnce(new Response('nope', { status: 500 }));
    const res = await PATCH(request('PATCH', { url: 'https://sub.example.com/bad.json' }));
    expect(res.status).toBe(502);
  });

  it('既无地址也无内容时返回 400', async () => {
    expect((await PATCH(request('PATCH', {}))).status).toBe(400);
  });

  it('内容无法解析出任何有效源时返回 400', async () => {
    const res = await PATCH(request('PATCH', { rawText: '这是一段无效文本' }));
    expect(res.status).toBe(400);
  });
});

describe('POST /api/admin/sources 一键测活', () => {
  it('并发探测三类源并回写延迟与最近状态', async () => {
    updateServerStore((draft) => {
      draft.sourcesConfigured = true;
      draft.sources = [
        {
          key: 's1',
          name: '源一',
          url: 'https://a.example.com/api.php',
          category: 'general',
          tags: [],
          weight: 50,
          healthScore: 100,
          enabled: true,
        },
      ];
      draft.liveSourcesConfigured = true;
      draft.liveSources = [
        { key: 'l1', name: '直播一', url: 'https://live.example.com/a.m3u8', enabled: true },
      ];
    });

    const res = await POST(request('POST'));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.success).toBe(true);
    expect(body.sources[0]).toMatchObject({ key: 's1', lastOk: true });
    expect(typeof body.sources[0].latencyMs).toBe('number');
    expect(body.liveSources[0]).toMatchObject({ key: 'l1', lastOk: true });
    expect(probePrivateSource).not.toHaveBeenCalled();
  });
});
