import crypto from 'node:crypto';
import {
  isAuthConfiguredInStore,
  isSessionRevokedInStore,
  readServerStore,
  type UserRole,
} from './server-store';

/**
 * 会话鉴权：httpOnly cookie + HMAC 签名。
 *
 * - 兼容单密码模式（.env PASSWORD，默认视为 admin）与多账号模式（server-store）；
 * - 支持携带 sid / uid / role / teenMode 声明，支持服务端设备会话踢下线。
 */

export const SESSION_COOKIE = 'ltv_session';
const SESSION_TTL_MS = 90 * 24 * 60 * 60 * 1000; // 90 天

export interface SessionClaims {
  sid?: string;
  uid?: string;
  username?: string;
  displayName?: string;
  role?: UserRole;
  teenMode?: boolean;
  ttlMs?: number;
}

export interface ParsedSession {
  valid: boolean;
  expiresAt: number;
  sid?: string;
  userId: string;
  username: string;
  displayName: string;
  role: UserRole;
  teenMode: boolean;
}

export function getPassword(): string {
  return process.env.PASSWORD || '';
}

export function isPasswordConfigured(): boolean {
  return isAuthConfiguredInStore();
}

function getSecret(): string {
  if (process.env.PROXY_SECRET) return process.env.PROXY_SECRET;
  const pw = getPassword();
  if (pw) {
    return crypto.createHash('sha256').update(pw + ':libretv::session-salt').digest('hex');
  }
  const store = readServerStore();
  return crypto.createHash('sha256').update(store.instanceSecret + ':libretv::session-salt').digest('hex');
}

function hmac(payload: string): string {
  return crypto.createHmac('sha256', getSecret()).update(payload).digest('hex');
}

/** 生成签名会话 token：无 claims 时为 `<expiresAtMs>.<hmac>`，有 claims 时为 `<base64url>.<hmac>` */
export function signSession(claims?: SessionClaims): { token: string; expiresAt: number } {
  const ttl = claims?.ttlMs && claims.ttlMs > 0 ? claims.ttlMs : SESSION_TTL_MS;
  const expiresAt = Date.now() + ttl;
  if (!claims || (!claims.sid && !claims.uid && !claims.username && !claims.role)) {
    const payload = String(expiresAt);
    return { token: `${payload}.${hmac(payload)}`, expiresAt };
  }
  const body = {
    exp: expiresAt,
    sid: claims.sid,
    uid: claims.uid ?? 'single-admin',
    usr: claims.username ?? 'admin',
    dsp: claims.displayName ?? claims.username ?? '管理员',
    rol: claims.role ?? 'admin',
    teen: Boolean(claims.teenMode),
  };
  const payload = Buffer.from(JSON.stringify(body), 'utf8').toString('base64url');
  return { token: `${payload}.${hmac(payload)}`, expiresAt };
}

const INVALID_SESSION: ParsedSession = {
  valid: false,
  expiresAt: 0,
  userId: '',
  username: '',
  displayName: '',
  role: 'member',
  teenMode: false,
};

/** 解析并校验会话 token 的签名、有效期与服务端撤销状态 */
export function parseSession(token: string | undefined | null): ParsedSession {
  if (!token) return INVALID_SESSION;
  const dot = token.lastIndexOf('.');
  if (dot <= 0) return INVALID_SESSION;
  const payload = token.slice(0, dot);
  const sig = token.slice(dot + 1);
  const expected = hmac(payload);
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return INVALID_SESSION;

  // 旧版纯数字时间戳格式（单密码模式）
  if (/^\d+$/.test(payload)) {
    const expiresAt = parseInt(payload, 10);
    if (!Number.isFinite(expiresAt) || Date.now() >= expiresAt) return INVALID_SESSION;
    return {
      valid: true,
      expiresAt,
      userId: 'single-admin',
      username: 'admin',
      displayName: '管理员',
      role: 'admin',
      teenMode: false,
    };
  }

  // 新版 base64url JSON claims
  try {
    const decoded = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as {
      exp?: number;
      sid?: string;
      uid?: string;
      usr?: string;
      dsp?: string;
      rol?: UserRole;
      teen?: boolean;
    };
    const expiresAt = Number(decoded.exp);
    if (!Number.isFinite(expiresAt) || Date.now() >= expiresAt) return INVALID_SESSION;

    if (decoded.sid && isSessionRevokedInStore(decoded.sid)) {
      return INVALID_SESSION;
    }

    // 多账号模式下检查账号是否被禁用，并同步最新角色与青少年模式开关
    let role: UserRole = decoded.rol === 'admin' ? 'admin' : 'member';
    let teenMode = Boolean(decoded.teen);
    let displayName = decoded.dsp || decoded.usr || '成员';
    if (decoded.uid && decoded.uid !== 'single-admin') {
      const store = readServerStore();
      const user = store.users.find((u) => u.id === decoded.uid);
      if (user) {
        if (user.disabled) return INVALID_SESSION;
        role = user.role;
        teenMode = user.teenMode;
        displayName = user.displayName;
      } else if (store.authMode === 'multi') {
        // 多账号模式下账号已被删除：即使该 sid 不在撤销列表里（例如删除时
        // 会话记录已过期被清理、或撤销步骤未覆盖），旧 token 也必须立刻失效，
        // 不能继续以「查不到用户就当合法」放行。
        // 单密码模式（authMode === 'single'）仍放行，兼容 .env PASSWORD 兜底。
        return INVALID_SESSION;
      }
    }

    return {
      valid: true,
      expiresAt,
      sid: decoded.sid,
      userId: decoded.uid || 'single-admin',
      username: decoded.usr || 'admin',
      displayName,
      role,
      teenMode,
    };
  } catch {
    return INVALID_SESSION;
  }
}

/** 校验会话 token 的签名与有效期 */
export function verifySession(token: string | undefined | null): boolean {
  return parseSession(token).valid;
}

/** 恒定时间比较密码（比较 sha256 摘要避免长度泄漏） */
export function checkPassword(input: string): boolean {
  const password = getPassword();
  if (!password) return false;
  const a = crypto.createHash('sha256').update(input).digest();
  const b = crypto.createHash('sha256').update(password).digest();
  return crypto.timingSafeEqual(a, b);
}

export function extractSessionToken(cookieHeader: string | null): string | null {
  if (!cookieHeader) return null;
  const cookies = cookieHeader.split(';');
  for (const c of cookies) {
    const eq = c.indexOf('=');
    if (eq === -1) continue;
    const name = c.slice(0, eq).trim();
    if (name === SESSION_COOKIE) {
      return decodeURIComponent(c.slice(eq + 1).trim());
    }
  }
  return null;
}

/** 从请求 Cookie 中解析会话 */
export function sessionFromCookieHeader(cookieHeader: string | null): boolean {
  return verifySession(extractSessionToken(cookieHeader));
}

export function parseSessionFromCookieHeader(cookieHeader: string | null): ParsedSession {
  return parseSession(extractSessionToken(cookieHeader));
}

export function getClientIp(req: Request): string {
  return (
    req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ||
    req.headers.get('x-real-ip')?.trim() ||
    'unknown'
  );
}

/**
 * 会话 Cookie 是否打 Secure 标记：COOKIE_SECURE 显式设置时优先（true / false 都可强制），
 * 未设置时按本次请求的 x-forwarded-proto 判定（反代后 req.url 是 http，不能作依据）。
 */
export function resolveCookieSecure(req: Request): boolean {
  if (process.env.COOKIE_SECURE === 'true') return true;
  if (process.env.COOKIE_SECURE === 'false') return false;
  return (req.headers.get('x-forwarded-proto')?.split(',')[0]?.trim() ?? 'http') === 'https';
}

// —— 登录速率限制（内存实现，单实例部署足够；多实例可换 Redis） ——

const attemptMap = new Map<string, { count: number; resetAt: number }>();
const MAX_ATTEMPTS = 10;
const WINDOW_MS = 10 * 60 * 1000;

export function checkRateLimit(ip: string): boolean {
  const now = Date.now();
  const entry = attemptMap.get(ip);
  if (!entry || now > entry.resetAt) {
    attemptMap.set(ip, { count: 1, resetAt: now + WINDOW_MS });
    return true;
  }
  if (entry.count >= MAX_ATTEMPTS) return false;
  entry.count += 1;
  return true;
}

export function clearRateLimit(ip: string): void {
  attemptMap.delete(ip);
}

// 定期清理过期限流记录，避免长期运行下 Map 膨胀
if (typeof setInterval === 'function') {
  const timer = setInterval(() => {
    const now = Date.now();
    for (const [ip, entry] of attemptMap) {
      if (now > entry.resetAt) attemptMap.delete(ip);
    }
  }, 60 * 1000);
  if (typeof timer.unref === 'function') timer.unref();
}
