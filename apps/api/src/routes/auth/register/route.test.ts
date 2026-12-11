import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * 注册路由单测：四种注册模式的状态流、账号名边界、邀请码核销与 pending 返回。
 * 鉴权/会话签发使用「内存简化实现」，只断言路由自身的分支与 store 变更。
 */

const { mockState } = vi.hoisted(() => ({
  mockState: {
    store: {
      authMode: 'single' as 'single' | 'multi',
      users: [] as Array<Record<string, unknown>>,
      registrationConfig: {
        mode: 'closed' as 'closed' | 'invite' | 'approval' | 'open',
        defaultTeenMode: false,
        maxUsers: 0,
        requireReason: false,
        inviteCodes: [] as Array<Record<string, unknown>>,
        pendingRegistrations: [] as Array<Record<string, unknown>>,
      },
    },
  },
}));

vi.mock('@/lib/auth', () => ({
  SESSION_COOKIE: 'ltv_session',
  checkRateLimit: () => true,
  clearRateLimit: () => {},
  getClientIp: () => '203.0.113.9',
  resolveCookieSecure: () => true,
  signSession: () => ({ token: 'test-session-token', expiresAt: Date.now() + 86_400_000 }),
}));

vi.mock('@/lib/server-store', () => ({
  hashUserPassword: (pw: string) => `hashed:${pw}`,
  readServerStore: () => mockState.store,
  updateServerStore: (mutator: (draft: typeof mockState.store) => unknown) => {
    const draft = structuredClone(mockState.store);
    mutator(draft);
    mockState.store = draft;
    return { store: draft };
  },
  recordSession: () => {},
}));

import { POST } from './route';

function registerRequest(body: Record<string, unknown>): Request {
  return new Request('https://local.test/api/auth/register', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
}

const validBody = { username: 'alice', password: 'secret1', remember: true };

beforeEach(() => {
  mockState.store = {
    authMode: 'single',
    users: [],
    registrationConfig: {
      mode: 'closed',
      defaultTeenMode: false,
      maxUsers: 0,
      requireReason: false,
      inviteCodes: [],
      pendingRegistrations: [],
    },
  };
});

afterEach(() => {
  vi.clearAllMocks();
});

describe('POST /api/auth/register', () => {
  it('closed 模式返回 403', async () => {
    const res = await POST(registerRequest(validBody));
    expect(res.status).toBe(403);
  });

  it('open 模式创建账号、签发会话并切换到多账号模式', async () => {
    mockState.store.registrationConfig.mode = 'open';
    const res = await POST(registerRequest({ ...validBody, displayName: '爱丽丝' }));
    const data = (await res.json()) as { success: boolean; user?: { username: string; role: string } };

    expect(res.status).toBe(200);
    expect(data.success).toBe(true);
    expect(data.user?.username).toBe('alice');
    expect(data.user?.role).toBe('member');
    expect(res.headers.get('set-cookie')).toContain('ltv_session=test-session-token');
    expect(mockState.store.users).toHaveLength(1);
    expect(mockState.store.authMode).toBe('multi');
  });

  it('用户名边界：2 位拒绝、32 位通过', async () => {
    mockState.store.registrationConfig.mode = 'open';
    const tooShort = await POST(registerRequest({ ...validBody, username: 'ab' }));
    expect(tooShort.status).toBe(400);

    const max = await POST(registerRequest({ ...validBody, username: 'a'.repeat(32) }));
    expect(max.status).toBe(200);
  });

  it('保留名与重复账号分别返回 400 / 409', async () => {
    mockState.store.registrationConfig.mode = 'open';
    const reserved = await POST(registerRequest({ ...validBody, username: 'Admin' }));
    expect(reserved.status).toBe(400);

    await POST(registerRequest(validBody));
    const dup = await POST(registerRequest({ ...validBody, username: 'ALICE' }));
    expect(dup.status).toBe(409);
  });

  it('invite 模式：缺码 400、无效码 403、有效码创建并核销', async () => {
    mockState.store.registrationConfig.mode = 'invite';
    const missing = await POST(registerRequest(validBody));
    expect(missing.status).toBe(400);

    const invalid = await POST(registerRequest({ ...validBody, inviteCode: 'LTV-XXXX-XXXX' }));
    expect(invalid.status).toBe(403);

    mockState.store.registrationConfig.inviteCodes = [
      { code: 'LTV-ABCD-2345', maxUses: 1, usedCount: 0, disabled: false },
    ];
    const ok = await POST(registerRequest({ ...validBody, inviteCode: 'ltv-abcd-2345' }));
    expect(ok.status).toBe(200);
    expect(mockState.store.registrationConfig.inviteCodes[0].usedCount).toBe(1);
  });

  it('approval 模式写入待审队列并返回 pending，不创建账号', async () => {
    mockState.store.registrationConfig.mode = 'approval';
    mockState.store.registrationConfig.requireReason = true;

    const missingReason = await POST(registerRequest(validBody));
    expect(missingReason.status).toBe(400);

    const res = await POST(registerRequest({ ...validBody, reason: '朋友推荐' }));
    const data = (await res.json()) as { pending?: boolean };

    expect(res.status).toBe(200);
    expect(data.pending).toBe(true);
    expect(mockState.store.users).toHaveLength(0);
    expect(mockState.store.registrationConfig.pendingRegistrations).toHaveLength(1);
  });
});
