/**
 * /api/status 路由基线表征单测：
 * 锁定未登录 / 已登录时的关键下发字段（passwordRequired、verified、user、
 * vodSources / defaultSources / liveSources 等），确保后续重构不改变对外契约。
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';

import { GET } from './route';
import { SESSION_COOKIE, signSession } from '@/lib/auth';
import {
  hashUserPassword,
  resetServerStoreCache,
  updateServerStore,
} from '@/lib/server-store';

const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'libretv-status-route-'));
const TEST_PASSWORD = 'test-password-123';

const storePath = () => path.join(tempRoot, 'libretv-store.json');

beforeEach(() => {
  process.env.LIBRETV_DATA_DIR = tempRoot;
  process.env.PASSWORD = TEST_PASSWORD;
  resetServerStoreCache();
  if (fs.existsSync(storePath())) fs.unlinkSync(storePath());
});

afterAll(() => {
  delete process.env.LIBRETV_DATA_DIR;
  delete process.env.PASSWORD;
  delete process.env.DEFAULT_SOURCES;
  resetServerStoreCache();
  fs.rmSync(tempRoot, { recursive: true, force: true });
});

describe('GET /api/status', () => {
  it('未登录时 passwordRequired=true 且 verified=false、user=null', async () => {
    const res = await GET(new Request('https://local.test/api/status'));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.passwordRequired).toBe(true);
    expect(body.verified).toBe(false);
    expect(body.user).toBeNull();
    expect(body.authMode).toBe('single');
  });

  it('下发源字段包含 vodSources / liveSources 及兼容字段 defaultSources', async () => {
    process.env.DEFAULT_SOURCES = JSON.stringify([
      { name: '环境变量源', url: 'https://env.example.com/api.php/provide/vod' },
    ]);
    resetServerStoreCache();
    const res = await GET(new Request('https://local.test/api/status'));
    const body = await res.json();
    expect(Array.isArray(body.vodSources)).toBe(true);
    expect(body.vodSources.length).toBeGreaterThan(0);
    expect(Array.isArray(body.liveSources)).toBe(true);
    expect(Array.isArray(body.defaultSources)).toBe(true);
    // 兼容字段仍带 URL
    expect(body.defaultSources[0]).toHaveProperty('url');
  });

  it('已登录时 verified=true 并回显用户信息与角色', async () => {
    const { token } = signSession({
      sid: 'sid_status',
      uid: 'single-admin',
      username: 'admin',
      displayName: '管理员',
      role: 'admin',
      teenMode: false,
    });
    const res = await GET(
      new Request('https://local.test/api/status', {
        headers: { cookie: `${SESSION_COOKIE}=${token}` },
      })
    );
    const body = await res.json();
    expect(body.verified).toBe(true);
    expect(body.user).toMatchObject({ id: 'single-admin', username: 'admin', role: 'admin' });
  });

  it('多账号成员登录后回显成员角色与青少年模式', async () => {
    updateServerStore((draft) => {
      draft.authMode = 'multi';
      draft.users = [
        {
          id: 'usr_m',
          username: 'mimi',
          displayName: '咪咪',
          role: 'member',
          passwordHash: hashUserPassword('x'),
          teenMode: true,
          disabled: false,
          createdAt: Date.now(),
        },
      ];
    });
    const { token } = signSession({
      sid: 'sid_member',
      uid: 'usr_m',
      username: 'mimi',
      displayName: '咪咪',
      role: 'member',
      teenMode: true,
    });
    const res = await GET(
      new Request('https://local.test/api/status', {
        headers: { cookie: `${SESSION_COOKIE}=${token}` },
      })
    );
    const body = await res.json();
    expect(body.authMode).toBe('multi');
    expect(body.user).toMatchObject({ id: 'usr_m', username: 'mimi', role: 'member', teenMode: true });
  });

  it('无效 Cookie 视为未登录', async () => {
    const res = await GET(
      new Request('https://local.test/api/status', {
        headers: { cookie: `${SESSION_COOKIE}=invalid.token` },
      })
    );
    const body = await res.json();
    expect(body.verified).toBe(false);
    expect(body.user).toBeNull();
  });
});
