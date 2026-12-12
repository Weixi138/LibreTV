import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * 注册路由单测：四种注册模式的状态流、账号名边界、邀请码核销与 pending 返回。
 * 鉴权/会话签发使用「内存简化实现」，只断言路由自身的分支与 store 变更。
 */

/** 测试用 store 形状（只包含注册路由实际读写的字段） */
interface MockStore {
  authMode: 'single' | 'multi';
  users: Array<Record<string, unknown>>;
  sessions: Array<Record<string, unknown>>;
  registrationConfig: {
    mode: 'closed' | 'invite' | 'approval' | 'open';
    defaultTeenMode: boolean;
    maxUsers: number;
    requireReason: boolean;
    inviteCodes: Array<Record<string, unknown>>;
    pendingRegistrations: Array<Record<string, unknown>>;
  };
}

interface MockState {
  /** 记录 updateServerStore 被调用的次数，等价于「提交落盘的事务数」 */
  commitCount: number;
  /** 模拟「快照读取」：设置后 readServerStore 返回它，updateServerStore 仍克隆最新 store */
  snapshot: MockStore | undefined;
  store: MockStore;
}

const { mockState } = vi.hoisted<{ mockState: MockState }>(() => ({
  mockState: {
    commitCount: 0,
    snapshot: undefined,
    store: {
      authMode: 'single',
      users: [],
      sessions: [],
      registrationConfig: {
        mode: 'closed',
        defaultTeenMode: false,
        maxUsers: 0,
        requireReason: false,
        inviteCodes: [],
        pendingRegistrations: [],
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
  readServerStore: () => mockState.snapshot ?? mockState.store,
  updateServerStore: (mutator: (draft: MockStore) => unknown) => {
    mockState.commitCount += 1;
    const draft = structuredClone(mockState.store);
    const result = mutator(draft);
    mockState.store = draft;
    return { store: draft, result };
  },
  /** 与生产实现同语义：只把会话追加进 draft，不自行落盘 */
  appendSessionToDraft: (draft: MockStore, params: Record<string, unknown>) => {
    const session = { ...params, revoked: false, deviceName: 'Web 浏览器' };
    draft.sessions.push(session);
    return session;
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
  mockState.commitCount = 0;
  mockState.snapshot = undefined;
  mockState.store = {
    authMode: 'single',
    users: [],
    sessions: [],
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

describe('C-03 注册单次原子落盘', () => {
  it('open 模式注册成功只提交 1 次落盘，且会话与用户在同一次事务内写入', async () => {
    mockState.store.registrationConfig.mode = 'open';
    mockState.commitCount = 0;

    const res = await POST(registerRequest(validBody));
    expect(res.status).toBe(200);
    // 旧实现是 2 次：先 updateServerStore 建号，再 recordSession 写会话
    expect(mockState.commitCount).toBe(1);
    expect(mockState.store.users).toHaveLength(1);
    expect(mockState.store.sessions).toHaveLength(1);
    expect(mockState.store.authMode).toBe('multi');
  });

  it('invite 模式注册成功同样只提交 1 次落盘', async () => {
    mockState.store.registrationConfig.mode = 'invite';
    mockState.store.registrationConfig.inviteCodes = [
      { code: 'LTV-ABCD-2345', maxUses: 3, usedCount: 0, disabled: false },
    ];
    mockState.commitCount = 0;

    const res = await POST(registerRequest({ ...validBody, inviteCode: 'LTV-ABCD-2345' }));
    expect(res.status).toBe(200);
    expect(mockState.commitCount).toBe(1);
    expect(mockState.store.registrationConfig.inviteCodes[0].usedCount).toBe(1);
    expect(mockState.store.sessions).toHaveLength(1);
  });

  it('注册失败时不提交任何落盘', async () => {
    mockState.store.registrationConfig.mode = 'open';
    mockState.commitCount = 0;

    const res = await POST(registerRequest({ ...validBody, username: 'ab' }));
    expect(res.status).toBe(400);
    expect(mockState.commitCount).toBe(0);
  });
});

describe('C-03 邀请码按 code 核销（消除下标 TOCTOU）', () => {
  const codeA = { code: 'LTV-AAAA-1111', maxUses: 5, usedCount: 0, disabled: false };
  const codeB = { code: 'LTV-BBBB-2222', maxUses: 5, usedCount: 0, disabled: false };
  const codeC = { code: 'LTV-CCCC-3333', maxUses: 5, usedCount: 0, disabled: false };

  it('核销按 code 命中，即使列表在读取快照后顺序变化', async () => {
    mockState.store.registrationConfig.mode = 'invite';
    mockState.store.registrationConfig.inviteCodes = [codeA, codeB, codeC];

    // 模拟「读取快照」与「提交落盘」之间列表被重排：
    // 快照里目标码在下标 2，落盘时真实列表已把它挪到下标 0
    const snapshot = structuredClone(mockState.store);
    mockState.store.registrationConfig.inviteCodes = [
      structuredClone(codeC),
      structuredClone(codeA),
      structuredClone(codeB),
    ];
    mockState.snapshot = snapshot;

    const res = await POST(registerRequest({ ...validBody, inviteCode: 'ltv-cccc-3333' }));
    expect(res.status).toBe(200);

    const codes = mockState.store.registrationConfig.inviteCodes;
    // 只有 C 被核销，A / B 保持 0（旧实现按旧下标 2 会核销到 B）
    expect(codes.find((c) => c.code === 'LTV-CCCC-3333')?.usedCount).toBe(1);
    expect(codes.find((c) => c.code === 'LTV-AAAA-1111')?.usedCount).toBe(0);
    expect(codes.find((c) => c.code === 'LTV-BBBB-2222')?.usedCount).toBe(0);
  });

  it('列表在读取快照后长度变化（前置插入）仍准确核销对应条目', async () => {
    mockState.store.registrationConfig.mode = 'invite';
    mockState.store.registrationConfig.inviteCodes = [codeA, codeB];

    const snapshot = structuredClone(mockState.store);
    // 落盘前有人在最前面插入了新码，旧下标全部右移
    mockState.store.registrationConfig.inviteCodes = [
      { code: 'LTV-NEWX-9999', maxUses: 1, usedCount: 0, disabled: false },
      structuredClone(codeA),
      structuredClone(codeB),
    ];
    mockState.snapshot = snapshot;

    const res = await POST(registerRequest({ ...validBody, inviteCode: 'LTV-BBBB-2222' }));
    expect(res.status).toBe(200);

    const codes = mockState.store.registrationConfig.inviteCodes;
    expect(codes.find((c) => c.code === 'LTV-BBBB-2222')?.usedCount).toBe(1);
    expect(codes.find((c) => c.code === 'LTV-AAAA-1111')?.usedCount).toBe(0);
    expect(codes.find((c) => c.code === 'LTV-NEWX-9999')?.usedCount).toBe(0);
  });

  it('已用尽的邀请码在落盘回调内被复核并拒绝注册', async () => {
    mockState.store.registrationConfig.mode = 'invite';
    mockState.store.registrationConfig.inviteCodes = [{ ...codeA, maxUses: 1, usedCount: 0 }];

    // 快照里还有 1 次可用，落盘时真实数据已被并发耗尽
    const snapshot = structuredClone(mockState.store);
    mockState.store.registrationConfig.inviteCodes = [{ ...codeA, maxUses: 1, usedCount: 1 }];
    mockState.snapshot = snapshot;

    const res = await POST(registerRequest({ ...validBody, inviteCode: 'LTV-AAAA-1111' }));
    expect(res.status).toBe(403);
    const data = (await res.json()) as { error: string };
    expect(data.error).toContain('已用完');
    // 未创建账号，也未再自增
    expect(mockState.store.users).toHaveLength(0);
    expect(mockState.store.registrationConfig.inviteCodes[0].usedCount).toBe(1);
  });

  it('落盘时邀请码已被禁用 / 已过期，复核后拒绝', async () => {
    mockState.store.registrationConfig.mode = 'invite';
    mockState.store.registrationConfig.inviteCodes = [codeA];

    const snapshot = structuredClone(mockState.store);
    mockState.store.registrationConfig.inviteCodes = [{ ...codeA, disabled: true }];
    mockState.snapshot = snapshot;
    const disabled = await POST(registerRequest({ ...validBody, inviteCode: 'LTV-AAAA-1111' }));
    expect(disabled.status).toBe(403);

    mockState.snapshot = snapshot;
    mockState.store.registrationConfig.inviteCodes = [{ ...codeA, expiresAt: Date.now() - 1000 }];
    const expired = await POST(registerRequest({ ...validBody, inviteCode: 'LTV-AAAA-1111' }));
    expect(expired.status).toBe(403);

    expect(mockState.store.users).toHaveLength(0);
  });

  it('落盘时账号名已被并发占用 / 达到人数上限，复核后拒绝', async () => {
    mockState.store.registrationConfig.mode = 'open';

    const snapshot = structuredClone(mockState.store);
    mockState.store.users = [
      { id: 'usr_race', username: 'alice', displayName: 'alice', role: 'member', disabled: false },
    ];
    mockState.snapshot = snapshot;
    const dup = await POST(registerRequest(validBody));
    expect(dup.status).toBe(409);
    expect(mockState.store.users).toHaveLength(1);

    // 人数上限：快照里未满，落盘时已满
    mockState.store.users = [];
    mockState.store.registrationConfig.maxUsers = 1;
    mockState.snapshot = structuredClone({ ...mockState.store, users: [] });
    mockState.store.users = [
      { id: 'usr_full', username: 'bob', displayName: 'bob', role: 'member', disabled: false },
    ];
    const full = await POST(registerRequest(validBody));
    expect(full.status).toBe(403);
    expect(mockState.store.users).toHaveLength(1);
  });
});
