/**
 * /api/admin/users 基线表征单测：
 * 锁定管理员鉴权、成员账号增改删、认证模式切换、停用/删除时撤销会话等现状行为。
 * 全程只读写临时 LIBRETV_DATA_DIR，不触发任何外网请求。
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { DELETE, GET, PATCH, POST } from './route';
import { SESSION_COOKIE, signSession } from '@/lib/auth';
import {
  hashUserPassword,
  readServerStore,
  recordSession,
  resetServerStoreCache,
  updateServerStore,
} from '@/lib/server-store';

const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'libretv-admin-users-route-'));
const TEST_PASSWORD = 'monitor-route-password';

const storePath = () => path.join(tempRoot, 'libretv-store.json');

function request(
  method: string,
  body?: unknown,
  role: 'admin' | 'member' | 'none' = 'admin'
): Request {
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (role !== 'none') {
    // admin 使用生产真实的内置兜底 uid：多账号模式下 uid 必须能在 users 里
    // 找到账号，或等于内置 'single-admin'，否则会话会被判定失效（C-03）。
    // member 用例由 seedMember 建出真实账号后再签 token。
    const { token } = signSession({
      role,
      uid: role === 'admin' ? 'single-admin' : 'usr_1',
      username: role,
    });
    headers.cookie = `${SESSION_COOKIE}=${token}`;
  }
  return new Request('https://local.test/api/admin/users', {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

function seedMember(id = 'usr_1', username = 'alice'): void {
  updateServerStore((draft) => {
    draft.authMode = 'multi';
    draft.users = [
      {
        id,
        username,
        displayName: '爱丽丝',
        role: 'member',
        passwordHash: hashUserPassword('alice-pass'),
        teenMode: false,
        disabled: false,
        createdAt: Date.now(),
      },
    ];
  });
}

beforeEach(() => {
  process.env.LIBRETV_DATA_DIR = tempRoot;
  process.env.PASSWORD = TEST_PASSWORD;
  resetServerStoreCache();
  if (fs.existsSync(storePath())) fs.unlinkSync(storePath());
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

describe('/api/admin/users 鉴权', () => {
  it('非管理员访问 GET/POST/PATCH/DELETE 一律 403', async () => {
    expect((await GET(request('GET', undefined, 'member'))).status).toBe(403);
    expect((await POST(request('POST', {}, 'member'))).status).toBe(403);
    expect((await PATCH(request('PATCH', {}, 'member'))).status).toBe(403);
    expect((await DELETE(request('DELETE', {}, 'member'))).status).toBe(403);
  });

  it('未登录访问返回 401', async () => {
    expect((await GET(request('GET', undefined, 'none'))).status).toBe(401);
  });
});

describe('GET /api/admin/users', () => {
  it('返回认证模式、用户列表与有效会话，且不含密码哈希', async () => {
    seedMember();
    recordSession({
      id: 'sess_1',
      userId: 'usr_1',
      username: 'alice',
      displayName: '爱丽丝',
      role: 'member',
      teenMode: false,
      userAgent: 'vitest',
      ip: '127.0.0.1',
      expiresAt: Date.now() + 60_000,
    });

    const res = await GET(request('GET'));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.authMode).toBe('multi');
    expect(body.users).toHaveLength(1);
    expect(body.users[0]).toMatchObject({ id: 'usr_1', username: 'alice', role: 'member' });
    expect(body.users[0]).not.toHaveProperty('passwordHash');
    expect(body.sessions.some((s: { id: string }) => s.id === 'sess_1')).toBe(true);
  });
});

describe('POST /api/admin/users 新增成员', () => {
  it('合法输入新增成员并返回脱敏用户列表', async () => {
    const res = await POST(
      request('POST', { username: 'bob', displayName: '鲍勃', password: 'bob-pass', role: 'member' })
    );
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.success).toBe(true);
    expect(body.users).toHaveLength(1);
    expect(body.users[0]).toMatchObject({ username: 'bob', displayName: '鲍勃', role: 'member' });
    expect(body.users[0]).not.toHaveProperty('passwordHash');

    const stored = readServerStore().users[0];
    expect(stored.passwordHash).toBeTruthy();
    expect(stored.passwordHash).not.toBe('bob-pass');
  });

  it('账号名非法返回 400', async () => {
    expect((await POST(request('POST', { username: 'a', password: 'bob-pass' }))).status).toBe(400);
    expect((await POST(request('POST', { username: '有中文', password: 'bob-pass' }))).status).toBe(400);
  });

  it('密码过短返回 400', async () => {
    expect((await POST(request('POST', { username: 'bob', password: '12' }))).status).toBe(400);
  });

  it('账号名重复（大小写不敏感）返回 409', async () => {
    seedMember('usr_1', 'alice');
    const res = await POST(request('POST', { username: 'ALICE', password: 'bob-pass' }));
    expect(res.status).toBe(409);
  });

  it('请求体非法 JSON 返回 400', async () => {
    const { token } = signSession({ role: 'admin', uid: 'single-admin', username: 'admin' });
    const req = new Request('https://local.test/api/admin/users', {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie: `${SESSION_COOKIE}=${token}` },
      body: '{bad-json',
    });
    expect((await POST(req)).status).toBe(400);
  });
});

describe('PATCH /api/admin/users 编辑', () => {
  it('切换认证模式', async () => {
    const res = await PATCH(request('PATCH', { authMode: 'multi' }));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.authMode).toBe('multi');
    expect(readServerStore().authMode).toBe('multi');
  });

  it('编辑显示名、角色、青少年模式与密码', async () => {
    seedMember();
    const res = await PATCH(
      request('PATCH', {
        id: 'usr_1',
        displayName: '新名字',
        role: 'admin',
        teenMode: true,
        password: '{{SECRET_9rgnh9jc}}',
      })
    );
    const body = await res.json();
    expect(body.users[0]).toMatchObject({ id: 'usr_1', displayName: '新名字', role: 'admin', teenMode: true });

    const stored = readServerStore().users[0];
    expect(stored.displayName).toBe('新名字');
    expect(stored.role).toBe('admin');
    expect(stored.teenMode).toBe(true);
  });

  it('停用账号会撤销该用户全部会话', async () => {
    seedMember();
    recordSession({
      id: 'sess_a',
      userId: 'usr_1',
      username: 'alice',
      displayName: '爱丽丝',
      role: 'member',
      teenMode: false,
      userAgent: 'vitest',
      ip: '127.0.0.1',
      expiresAt: Date.now() + 60_000,
    });

    await PATCH(request('PATCH', { id: 'usr_1', disabled: true }));

    const store = readServerStore();
    expect(store.users[0].disabled).toBe(true);
    expect(store.sessions.find((s) => s.id === 'sess_a')?.revoked).toBe(true);
  });
});

describe('DELETE /api/admin/users 删除', () => {
  it('删除账号并撤销其会话', async () => {
    seedMember();
    recordSession({
      id: 'sess_del',
      userId: 'usr_1',
      username: 'alice',
      displayName: '爱丽丝',
      role: 'member',
      teenMode: false,
      userAgent: 'vitest',
      ip: '127.0.0.1',
      expiresAt: Date.now() + 60_000,
    });

    const res = await DELETE(request('DELETE', { id: 'usr_1' }));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.success).toBe(true);
    expect(body.users).toHaveLength(0);

    const store = readServerStore();
    expect(store.users).toHaveLength(0);
    expect(store.sessions.find((s) => s.id === 'sess_del')?.revoked).toBe(true);
  });

  it('缺少 id 返回 400', async () => {
    expect((await DELETE(request('DELETE', {}))).status).toBe(400);
  });
});
