import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeAll, beforeEach, afterAll, describe, expect, it, vi } from 'vitest';
import {
  SESSION_COOKIE,
  checkPassword,
  checkRateLimit,
  clearRateLimit,
  getClientIp,
  parseSession,
  resolveCookieSecure,
  sessionFromCookieHeader,
  signSession,
  verifySession,
} from './auth';
import { resetServerStoreCache, updateServerStore } from './server-store';

/**
 * 会话鉴权单测：HMAC 签名/校验、过期、防篡改、密码恒定时间比较、登录限流。
 * 纯函数 + 内存状态，不需要网络与 IndexedDB。
 */

const TEST_PASSWORD = 'test-password-123';

beforeAll(() => {
  process.env.PASSWORD = TEST_PASSWORD;
});

afterAll(() => {
  delete process.env.PASSWORD;
});

describe('signSession / verifySession', () => {
  it(' freshly 签发的会话 token 校验通过', () => {
    const { token, expiresAt } = signSession();
    expect(expiresAt).toBeGreaterThan(Date.now());
    expect(verifySession(token)).toBe(true);
  });

  it('过期会话被拒绝', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-01-01T00:00:00Z'));
    const { token } = signSession();
    // 快进 91 天（TTL 90 天）
    vi.setSystemTime(new Date('2026-04-02T00:00:00Z'));
    expect(verifySession(token)).toBe(false);
    vi.useRealTimers();
  });

  it('篡改 payload（替换过期时间但沿用旧签名）被拒绝', () => {
    const { token } = signSession();
    const sig = token.slice(token.lastIndexOf('.') + 1);
    // 用与真实 TTL（90 天）不同的偏移构造新 payload，保证签名与 payload 不匹配
    const forged = `${String(Date.now() + 95 * 24 * 3600 * 1000)}.${sig}`;
    expect(verifySession(forged)).toBe(false);
  });

  it('用自算 HMAC 伪造签名也无法通过（密钥派生含盐）', () => {
    // 攻击者知道 PASSWORD 时最常见的伪造路径：按可猜想的派生方式构造签名
    const payload = String(Date.now() + 60_000);
    const naiveSecret = crypto.createHash('sha256').update(TEST_PASSWORD).digest('hex');
    const naive = crypto.createHmac('sha256', naiveSecret).update(payload).digest('hex');
    expect(verifySession(`${payload}.${naive}`)).toBe(false);
  });

  it('格式非法的 token 一律拒绝', () => {
    expect(verifySession(undefined)).toBe(false);
    expect(verifySession('')).toBe(false);
    expect(verifySession('no-dot-token')).toBe(false);
    expect(verifySession('.sig')).toBe(false);
    expect(verifySession('abc.not-hex-sig')).toBe(false);
  });
});

describe('checkPassword', () => {
  it('正确密码通过', () => {
    expect(checkPassword(TEST_PASSWORD)).toBe(true);
  });

  it('错误密码拒绝', () => {
    expect(checkPassword('wrong')).toBe(false);
    expect(checkPassword('')).toBe(false);
  });

  it('未配置 PASSWORD 时一律拒绝', () => {
    const saved = process.env.PASSWORD;
    delete process.env.PASSWORD;
    try {
      expect(checkPassword(TEST_PASSWORD)).toBe(false);
    } finally {
      process.env.PASSWORD = saved;
    }
  });
});

describe('sessionFromCookieHeader', () => {
  it('含有效会话的 Cookie 头通过', () => {
    const { token } = signSession();
    expect(sessionFromCookieHeader(`${SESSION_COOKIE}=${token}`)).toBe(true);
    expect(sessionFromCookieHeader(`other=1; ${SESSION_COOKIE}=${token}; x=2`)).toBe(true);
  });

  it('缺失 / 篡改 / 无关 Cookie 头拒绝', () => {
    const { token } = signSession();
    expect(sessionFromCookieHeader(null)).toBe(false);
    expect(sessionFromCookieHeader('')).toBe(false);
    expect(sessionFromCookieHeader(`other=1`)).toBe(false);
    expect(sessionFromCookieHeader(`${SESSION_COOKIE}=${token}x`)).toBe(false);
  });
});

describe('getClientIp / resolveCookieSecure', () => {
  function makeRequest(headers: Record<string, string> = {}): Request {
    return new Request('https://local.test/api/auth', { headers });
  }

  afterEach(() => {
    delete process.env.COOKIE_SECURE;
  });

  it('getClientIp 优先取 x-forwarded-for 首段，其次 x-real-ip，都没有时返回 unknown', () => {
    expect(getClientIp(makeRequest({ 'x-forwarded-for': '203.0.113.7, 10.0.0.1' }))).toBe('203.0.113.7');
    expect(getClientIp(makeRequest({ 'x-real-ip': '198.51.100.2' }))).toBe('198.51.100.2');
    expect(getClientIp(makeRequest())).toBe('unknown');
  });

  it('getClientIp 对 x-real-ip 同样去除首尾空白', () => {
    // Headers 规范会自动裁掉收到的首尾空白，但 getClientIp 的入参并不保证
    // 总是标准 Headers：这里用桩对象直接喂入脏值，锁定 trim 行为本身，
    // 防止把 "1.2.3.4 " 与 "1.2.3.4" 拆成两个限流桶绕过登录限流
    const dirty = { headers: { get: (name: string) => (name === 'x-real-ip' ? '  198.51.100.9 \t' : null) } };
    expect(getClientIp(dirty as unknown as Request)).toBe('198.51.100.9');
  });

  it('COOKIE_SECURE 显式为 true / false 时覆盖协议判定', () => {
    process.env.COOKIE_SECURE = 'true';
    expect(resolveCookieSecure(makeRequest({ 'x-forwarded-proto': 'http' }))).toBe(true);
    process.env.COOKIE_SECURE = 'false';
    expect(resolveCookieSecure(makeRequest({ 'x-forwarded-proto': 'https' }))).toBe(false);
  });

  it('未设置 COOKIE_SECURE 时按 x-forwarded-proto 首段判定，缺省视为 http', () => {
    expect(resolveCookieSecure(makeRequest({ 'x-forwarded-proto': 'https, http' }))).toBe(true);
    expect(resolveCookieSecure(makeRequest({ 'x-forwarded-proto': 'http' }))).toBe(false);
    expect(resolveCookieSecure(makeRequest())).toBe(false);
  });
});

describe('parseSession 多账号：用户被删除后会话立即失效', () => {
  const dataRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'libretv-auth-parse-'));

  beforeEach(() => {
    process.env.LIBRETV_DATA_DIR = dataRoot;
    resetServerStoreCache();
    const filePath = path.join(dataRoot, 'libretv-store.json');
    if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
  });

  afterEach(() => {
    delete process.env.LIBRETV_DATA_DIR;
    delete process.env.COOKIE_SECURE;
    resetServerStoreCache();
  });

  afterAll(() => {
    fs.rmSync(dataRoot, { recursive: true, force: true });
  });

  function seedMultiUser(id = 'usr_kept'): void {
    updateServerStore((draft) => {
      draft.authMode = 'multi';
      draft.users = [
        {
          id,
          username: 'alice',
          displayName: '爱丽丝',
          role: 'member',
          passwordHash: 'scrypt:placeholder',
          teenMode: false,
          disabled: false,
          createdAt: Date.now(),
        },
      ];
    });
  }

  it('用户被删除且 sid 未进入撤销列表时，旧 token 仍必须失效', () => {
    seedMultiUser('usr_gone');
    const { token } = signSession({
      sid: 'sid_of_deleted_user',
      uid: 'usr_gone',
      username: 'alice',
      displayName: '爱丽丝',
      role: 'member',
      teenMode: false,
    });
    // 前提确认：该会话从未被写入撤销列表（模拟删除时撤销步骤遗漏 /
    // 会话记录已过期被清理，导致 isSessionRevokedInStore 无从判定）
    expect(parseSession(token).valid).toBe(true);

    // 删除用户，但不触碰 sessions
    updateServerStore((draft) => {
      draft.users = draft.users.filter((u) => u.id !== 'usr_gone');
    });

    const parsed = parseSession(token);
    expect(parsed.valid).toBe(false);
    expect(parsed.userId).toBe('');
    expect(verifySession(token)).toBe(false);
    expect(sessionFromCookieHeader(`${SESSION_COOKIE}=${token}`)).toBe(false);
  });

  it('内置 single-admin 兜底会话在多账号模式下仍然有效', () => {
    seedMultiUser('usr_kept');
    const { token } = signSession({
      sid: 'sid_builtin_admin',
      uid: 'single-admin',
      username: 'admin',
      displayName: '管理员',
      role: 'admin',
      teenMode: false,
    });
    const parsed = parseSession(token);
    expect(parsed.valid).toBe(true);
    expect(parsed.userId).toBe('single-admin');
    expect(parsed.role).toBe('admin');
  });

  it('单密码模式（authMode=single）下未知 uid 保持放行，兼容 .env 兜底', () => {
    // 单密码模式没有 users 表，历史 token 里的 uid 可能对不上任何账号，
    // 此时不能因为「查不到用户」就整站锁死
    updateServerStore((draft) => {
      draft.authMode = 'single';
      draft.users = [];
    });
    const { token } = signSession({ sid: 'sid_single_mode', uid: 'legacy-uid', username: 'admin', role: 'admin' });
    const parsed = parseSession(token);
    expect(parsed.valid).toBe(true);
    expect(parsed.userId).toBe('legacy-uid');
  });

  it('已停用账号即使未被删除也立即失效', () => {
    seedMultiUser('usr_disabled_later');
    const { token } = signSession({ sid: 'sid_disabled', uid: 'usr_disabled_later', username: 'alice', role: 'member' });
    expect(parseSession(token).valid).toBe(true);

    updateServerStore((draft) => {
      draft.users[0].disabled = true;
    });
    expect(parseSession(token).valid).toBe(false);
  });

  it('账号存在时角色与青少年模式以服务端最新值为准', () => {
    seedMultiUser('usr_role_sync');
    const { token } = signSession({ sid: 'sid_role', uid: 'usr_role_sync', username: 'alice', role: 'member', teenMode: false });

    updateServerStore((draft) => {
      draft.users[0].role = 'admin';
      draft.users[0].teenMode = true;
      draft.users[0].displayName = '新显示名';
    });

    const parsed = parseSession(token);
    expect(parsed.valid).toBe(true);
    expect(parsed.role).toBe('admin');
    expect(parsed.teenMode).toBe(true);
    expect(parsed.displayName).toBe('新显示名');
  });
});

describe('checkRateLimit', () => {
  afterEach(() => {
    clearRateLimit('1.2.3.4');
    clearRateLimit('5.6.7.8');
  });

  it('窗口内允许 MAX_ATTEMPTS 次后拒绝', () => {
    clearRateLimit('1.2.3.4');
    for (let i = 0; i < 10; i++) {
      expect(checkRateLimit('1.2.3.4')).toBe(true);
    }
    expect(checkRateLimit('1.2.3.4')).toBe(false);
  });

  it('不同 IP 互不影响', () => {
    expect(checkRateLimit('5.6.7.8')).toBe(true);
    // 耗尽 1.2.3.4 不影响 5.6.7.8
    for (let i = 0; i < 11; i++) checkRateLimit('1.2.3.4');
    expect(checkRateLimit('5.6.7.8')).toBe(true);
  });

  it('clearRateLimit 解除限制', () => {
    clearRateLimit('1.2.3.4');
    for (let i = 0; i < 11; i++) checkRateLimit('1.2.3.4');
    expect(checkRateLimit('1.2.3.4')).toBe(false);
    clearRateLimit('1.2.3.4');
    expect(checkRateLimit('1.2.3.4')).toBe(true);
  });
});
