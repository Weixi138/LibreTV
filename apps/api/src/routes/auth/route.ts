import crypto from 'node:crypto';
import { NextResponse } from 'next/server';
import {
  SESSION_COOKIE,
  checkPassword,
  checkRateLimit,
  clearRateLimit,
  getClientIp,
  getPassword,
  isPasswordConfigured,
  parseSessionFromCookieHeader,
  signSession,
} from '@/lib/auth';
import {
  readServerStore,
  recordSession,
  revokeSessionById,
  updateServerStore,
  verifyUserPassword,
} from '@/lib/server-store';

export const runtime = 'nodejs';

function resolveCookieSecure(req: Request): boolean {
  if (process.env.COOKIE_SECURE === 'true') return true;
  if (process.env.COOKIE_SECURE === 'false') return false;
  return (req.headers.get('x-forwarded-proto')?.split(',')[0]?.trim() ?? 'http') === 'https';
}

export async function POST(req: Request) {
  if (!isPasswordConfigured()) {
    return NextResponse.json(
      { success: false, error: '服务器未设置 PASSWORD 环境变量，请联系管理员配置' },
      { status: 503 }
    );
  }

  const ip = getClientIp(req);
  if (!checkRateLimit(ip)) {
    return NextResponse.json(
      { success: false, error: '尝试次数过多，请 10 分钟后再试' },
      { status: 429 }
    );
  }

  let mode: 'single' | 'multi' | undefined;
  let username = '';
  let password = '';
  let remember = true;
  try {
    const body = (await req.json()) as {
      mode?: 'single' | 'multi';
      username?: string;
      password?: string;
      remember?: boolean;
    };
    mode = body.mode;
    username = String(body.username ?? '').trim();
    password = String(body.password ?? '');
    if (typeof body.remember === 'boolean') remember = body.remember;
  } catch {
    return NextResponse.json({ success: false, error: '请求格式错误' }, { status: 400 });
  }

  const store = readServerStore();
  const ttlMs = remember ? 90 * 24 * 60 * 60 * 1000 : 24 * 60 * 60 * 1000;
  const userAgent = req.headers.get('user-agent') || '';
  const sid = crypto.randomUUID();

  let userId = 'single-admin';
  let resolvedUsername = 'admin';
  let displayName = '管理员';
  let role: 'admin' | 'member' = 'admin';
  let teenMode = false;

  const useMulti = mode === 'multi' || (mode !== 'single' && store.authMode === 'multi' && username.length > 0);

  if (useMulti) {
    if (!username) {
      return NextResponse.json({ success: false, error: '请输入账号名' }, { status: 400 });
    }
    const targetUser = store.users.find(
      (u) => u.username.toLowerCase() === username.toLowerCase()
    );
    if (targetUser) {
      if (targetUser.disabled) {
        return NextResponse.json({ success: false, error: '该账号已被停用' }, { status: 403 });
      }
      if (!verifyUserPassword(password, targetUser.passwordHash)) {
        return NextResponse.json({ success: false, error: '账号或密码错误' }, { status: 401 });
      }
      userId = targetUser.id;
      resolvedUsername = targetUser.username;
      displayName = targetUser.displayName;
      role = targetUser.role;
      teenMode = targetUser.teenMode;
      updateServerStore((draft) => {
        const u = draft.users.find((x) => x.id === targetUser.id);
        if (u) u.lastLoginAt = Date.now();
      });
    } else if (username.toLowerCase() === 'admin' && getPassword() && checkPassword(password)) {
      // 多账号模式下仍允许内置 admin 使用 .env PASSWORD 兜底登录，防止锁死
      userId = 'single-admin';
      resolvedUsername = 'admin';
      displayName = '管理员';
      role = 'admin';
      teenMode = false;
    } else {
      return NextResponse.json({ success: false, error: '账号或密码错误' }, { status: 401 });
    }
  } else {
    // 单密码模式（兼容 .env PASSWORD）
    if (!checkPassword(password)) {
      return NextResponse.json({ success: false, error: '密码错误' }, { status: 401 });
    }
  }

  clearRateLimit(ip);
  const { token, expiresAt } = signSession({
    sid,
    uid: userId,
    username: resolvedUsername,
    displayName,
    role,
    teenMode,
    ttlMs,
  });

  recordSession({
    id: sid,
    userId,
    username: resolvedUsername,
    displayName,
    role,
    teenMode,
    userAgent,
    ip,
    expiresAt,
  });

  const res = NextResponse.json({
    success: true,
    user: {
      id: userId,
      username: resolvedUsername,
      displayName,
      role,
      teenMode,
    },
  });
  res.cookies.set(SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: resolveCookieSecure(req),
    maxAge: remember ? Math.floor((expiresAt - Date.now()) / 1000) : undefined,
    path: '/',
  });
  return res;
}

/** GET：查询当前会话状态 */
export async function GET(req: Request) {
  const parsed = parseSessionFromCookieHeader(req.headers.get('cookie'));
  return NextResponse.json({
    success: true,
    verified: parsed.valid,
    user: parsed.valid
      ? {
          id: parsed.userId,
          username: parsed.username,
          displayName: parsed.displayName,
          role: parsed.role,
          teenMode: parsed.teenMode,
        }
      : null,
  });
}

/** DELETE：登出（同时撤销当前设备会话） */
export async function DELETE(req: Request) {
  const parsed = parseSessionFromCookieHeader(req.headers.get('cookie'));
  if (parsed.valid && parsed.sid) {
    revokeSessionById(parsed.sid);
  }
  const res = NextResponse.json({ success: true });
  res.cookies.set(SESSION_COOKIE, '', { httpOnly: true, maxAge: 0, path: '/' });
  return res;
}
