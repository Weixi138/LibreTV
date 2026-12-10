/**
 * /api/auth 路由基线表征单测：
 * 锁定单密码 / 多账号登录、登录限流、登出 Set-Cookie 与会话撤销的现状行为，
 * 为后续 C-03 重构提供回归护栏。全部使用临时 LIBRETV_DATA_DIR 隔离落盘。
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';

import { DELETE, GET, POST } from './route';
import { SESSION_COOKIE } from '@/lib/auth';
import {
  hashUserPassword,
  readServerStore,
  resetServerStoreCache,
  updateServerStore,
} from '@/lib/server-store';

const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'libretv-auth-route-'));
const TEST_PASSWORD = 'test-password-123';

const storePath = () => path.join(tempRoot, 'libretv-store.json');

function loginRequest(body: unknown, headers: Record<string, string> = {}): Request {
  return new Request('https://local.test/api/auth', {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
  });
}

function extractCookie(res: Response, name: string): string | null {
  for (const line of res.headers.getSetCookie ? res.headers.getSetCookie() : []) {
    if (line.startsWith(`${name}=`)) return line;
  }
  const raw = res.headers.get('set-cookie');
  if (!raw) return null;
  return raw
    .split(/,(?=\s*[^;]+=)/)
    .find((c) => c.trim().startsWith(`${name}=`)) ?? null;
}

let ipCounter = 0;
/** 每条用例使用独立 IP，避免登录限流状态在用例间串扰 */
function freshHeaders(): Record<string, string> {
  ipCounter += 1;
  return { 'x-forwarded-for': `10.0.0.${ipCounter}` };
}

beforeEach(() => {
  process.env.LIBRETV_DATA_DIR = tempRoot;
  process.env.PASSWORD = TEST_PASSWORD;
  resetServerStoreCache();
  if (fs.existsSync(storePath())) fs.unlinkSync(storePath());
});

afterAll(() => {
  delete process.env.LIBRETV_DATA_DIR;
  delete process.env.PASSWORD;
  resetServerStoreCache();
  fs.rmSync(tempRoot, { recursive: true, force: true });
});

describe('POST /api/auth 单密码模式', () => {
  it('正确密码登录成功并下发 httpOnly 会话 Cookie', async () => {
    const res = await POST(loginRequest({ password: TEST_PASSWORD }, freshHeaders()));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.success).toBe(true);
    expect(body.user).toMatchObject({ id: 'single-admin', username: 'admin', role: 'admin' });

    const cookie = extractCookie(res, SESSION_COOKIE);
    expect(cookie).toContain('HttpOnly');
    expect(cookie).toContain('SameSite=Lax');
    expect(cookie).toContain('Path=/');
    expect(cookie).toContain('Max-Age=');
  });

  it('错误密码返回 401 且不下发 Cookie', async () => {
    const res = await POST(loginRequest({ password: 'wrong' }, freshHeaders()));
    expect(res.status).toBe(401);
    expect(extractCookie(res, SESSION_COOKIE)).toBeNull();
  });

  it('remember=false 时不设置 Max-Age', async () => {
    const res = await POST(loginRequest({ password: TEST_PASSWORD, remember: false }, freshHeaders()));
    expect(res.status).toBe(200);
    const cookie = extractCookie(res, SESSION_COOKIE);
    expect(cookie).toContain(SESSION_COOKIE);
    expect(cookie).not.toContain('Max-Age=');
  });

  it('未配置 PASSWORD 时返回 503', async () => {
    delete process.env.PASSWORD;
    const res = await POST(loginRequest({ password: 'x' }, freshHeaders()));
    expect(res.status).toBe(503);
  });

  it('请求体非法 JSON 返回 400', async () => {
    const req = new Request('https://local.test/api/auth', {
      method: 'POST',
      headers: freshHeaders(),
      body: '{not-json',
    });
    const res = await POST(req);
    expect(res.status).toBe(400);
  });

  it('同一 IP 连续失败超过 10 次触发 429 限流', async () => {
    const headers = { 'x-forwarded-for': '203.0.113.77' };
    let lastStatus = 0;
    for (let i = 0; i < 11; i += 1) {
      const res = await POST(loginRequest({ password: 'wrong' }, headers));
      lastStatus = res.status;
    }
    expect(lastStatus).toBe(429);
  });
});

describe('POST /api/auth 多账号模式', () => {
  beforeEach(() => {
    updateServerStore((draft) => {
      draft.authMode = 'multi';
      draft.users = [
        {
          id: 'usr_member',
          username: 'alice',
          displayName: '爱丽丝',
          role: 'member',
          passwordHash: hashUserPassword('alice-pass'),
          teenMode: true,
          disabled: false,
          createdAt: Date.now(),
        },
        {
          id: 'usr_disabled',
          username: 'bob',
          displayName: '鲍勃',
          role: 'member',
          passwordHash: hashUserPassword('bob-pass'),
          teenMode: false,
          disabled: true,
          createdAt: Date.now(),
        },
      ];
    });
  });

  it('多账号正确凭据登录并回显对应角色', async () => {
    const res = await POST(loginRequest({ username: 'alice', password: 'alice-pass' }, freshHeaders()));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.user).toMatchObject({ id: 'usr_member', username: 'alice', role: 'member', teenMode: true });
  });

  it('多账号错误凭据返回 401', async () => {
    const res = await POST(loginRequest({ username: 'alice', password: 'nope' }, freshHeaders()));
    expect(res.status).toBe(401);
  });

  it('已停用账号返回 403', async () => {
    const res = await POST(loginRequest({ username: 'bob', password: 'bob-pass' }, freshHeaders()));
    expect(res.status).toBe(403);
  });

  it('多账号模式仍允许内置 admin 用 .env PASSWORD 兜底登录', async () => {
    const res = await POST(loginRequest({ username: 'admin', password: TEST_PASSWORD }, freshHeaders()));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.user).toMatchObject({ id: 'single-admin', username: 'admin', role: 'admin' });
  });
});

describe('GET /api/auth 会话查询', () => {
  it('无 Cookie 时返回未登录', async () => {
    const res = await GET(new Request('https://local.test/api/auth'));
    const body = await res.json();
    expect(body.verified).toBe(false);
    expect(body.user).toBeNull();
  });

  it('登录后携带 Cookie 查询返回已登录用户', async () => {
    const loginRes = await POST(loginRequest({ password: TEST_PASSWORD }, freshHeaders()));
    const setCookie = extractCookie(loginRes, SESSION_COOKIE);
    const token = setCookie?.slice(`${SESSION_COOKIE}=`.length).split(';')[0] ?? '';
    const res = await GET(
      new Request('https://local.test/api/auth', { headers: { cookie: `${SESSION_COOKIE}=${token}` } })
    );
    const body = await res.json();
    expect(body.verified).toBe(true);
    expect(body.user).toMatchObject({ id: 'single-admin', username: 'admin' });
  });
});

describe('DELETE /api/auth 登出', () => {
  it('登出清除 Cookie 并撤销服务端会话', async () => {
    const loginRes = await POST(loginRequest({ password: TEST_PASSWORD }, freshHeaders()));
    const setCookie = extractCookie(loginRes, SESSION_COOKIE) ?? '';
    const token = setCookie.slice(`${SESSION_COOKIE}=`.length).split(';')[0];
    const before = readServerStore().sessions.filter((s) => !s.revoked);
    expect(before.length).toBeGreaterThan(0);

    const res = await DELETE(
      new Request('https://local.test/api/auth', {
        method: 'DELETE',
        headers: { cookie: `${SESSION_COOKIE}=${token}` },
      })
    );
    expect(res.status).toBe(200);
    const cleared = extractCookie(res, SESSION_COOKIE) ?? '';
    expect(cleared).toContain('Max-Age=0');

    const after = readServerStore().sessions;
    expect(after.some((s) => s.revoked)).toBe(true);
  });
});
