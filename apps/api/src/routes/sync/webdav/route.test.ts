/**
 * /api/sync/webdav 基线表征单测：
 * 锁定登录鉴权、URL 字面量校验、SSRF 内网拒绝、upload/download 主流程与上游失败码。
 * 上游 fetch 统一 mock，杜绝真实网络；内网地址拒绝用例走真实的
 * isValidProxyUrl / checkUpstreamAllowed 校验。
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// 仅桩掉 DNS 解析（返回固定公网 IP），保留真实的 isValidProxyUrl /
// checkUpstreamAllowed 校验逻辑，从而在零真实网络请求的前提下验证 SSRF 判定。
vi.mock('node:dns/promises', () => {
  const lookup = vi.fn(async () => [{ address: '93.184.216.34', family: 4 }]);
  return { default: { lookup }, lookup };
});

import { POST } from './route';
import { SESSION_COOKIE, signSession } from '@/lib/auth';
import { resetServerStoreCache } from '@/lib/server-store';

const TEST_PASSWORD = 'monitor-route-password';
// 隔离数据目录：避免读到仓库真实 store（authMode 可能为 multi）而把
// 伪造 uid 的会话判成已删除账号（C-03）。
const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'libretv-webdav-route-'));

function request(body: unknown, authed = true): Request {
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (authed) {
    const { token } = signSession({ role: 'member', uid: 'single-admin', username: 'member' });
    headers.cookie = `${SESSION_COOKIE}=${token}`;
  }
  return new Request('https://local.test/api/sync/webdav', {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
  });
}

beforeEach(() => {
  process.env.LIBRETV_DATA_DIR = tempRoot;
  process.env.PASSWORD = TEST_PASSWORD;
  resetServerStoreCache();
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

describe('/api/sync/webdav', () => {
  it('未登录返回 401', async () => {
    const res = await POST(request({ action: 'download', url: 'https://dav.example.com/backup' }, false));
    expect(res.status).toBe(401);
  });

  it('非法 URL 返回 400', async () => {
    expect((await POST(request({ action: 'download', url: 'not-a-url' }))).status).toBe(400);
    expect((await POST(request({ action: 'download', url: 'ftp://dav.example.com' }))).status).toBe(400);
  });

  // 现状说明：私网/回环「字面量」地址在 isValidProxyUrl 阶段即被拒（400），
  // 早于 checkUpstreamAllowed 的 DNS 校验（403）。403 分支只在「字面量合法但
  // 域名解析到内网」时触发，需要真实 DNS，不适合单测联网覆盖。
  it('私网字面量地址被 SSRF 前置校验拒绝返回 400', async () => {
    const res = await POST(request({ action: 'download', url: 'http://192.168.1.10/dav' }));
    expect(res.status).toBe(400);
  });

  it('localhost 字面量地址被 SSRF 前置校验拒绝返回 400', async () => {
    const res = await POST(request({ action: 'download', url: 'http://localhost:8080/dav' }));
    expect(res.status).toBe(400);
  });

  it('upload 缺 content 返回 400', async () => {
    const res = await POST(request({ action: 'upload', url: 'https://dav.example.com/backup' }));
    expect(res.status).toBe(400);
  });

  it('upload 正常返回 targetUrl 并带上 Basic Auth', async () => {
    const fetchMock = vi.fn<(input: RequestInfo | URL, init?: RequestInit) => Promise<Response>>(
      async () => new Response('', { status: 201 })
    );
    vi.stubGlobal('fetch', fetchMock);

    const res = await POST(
      request({
        action: 'upload',
        url: 'https://dav.example.com/backup',
        username: 'me',
        password: 'pw',
        content: '{"hello":"world"}',
      })
    );
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.success).toBe(true);
    expect(body.targetUrl).toBe('https://dav.example.com/backup/libretv-backup.json');

    const init = fetchMock.mock.calls[0][1] as { method: string; headers: Record<string, string> };
    expect(init).toBeDefined();
    expect(init.method).toBe('PUT');
    expect(init.headers.Authorization).toBe(`Basic ${Buffer.from('me:pw').toString('base64')}`);
  });

  it('upload 上游非 2xx 返回 502', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('nope', { status: 500 })));
    const res = await POST(
      request({ action: 'upload', url: 'https://dav.example.com/backup.json', content: '{}' })
    );
    expect(res.status).toBe(502);
  });

  it('download 正常返回 content', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{"saved":true}', { status: 200 })));
    const res = await POST(request({ action: 'download', url: 'https://dav.example.com/backup.json' }));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.success).toBe(true);
    expect(body.content).toBe('{"saved":true}');
  });

  it('download 上游非 2xx 返回 502', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('nope', { status: 404 })));
    const res = await POST(request({ action: 'download', url: 'https://dav.example.com/backup.json' }));
    expect(res.status).toBe(502);
  });

  it('不支持的 action 返回 400', async () => {
    const res = await POST(request({ action: 'delete', url: 'https://dav.example.com/backup.json' }));
    expect(res.status).toBe(400);
  });
});
