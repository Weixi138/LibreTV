import crypto from 'node:crypto';
import { NextResponse } from 'next/server';
import {
  SESSION_COOKIE,
  checkRateLimit,
  clearRateLimit,
  getClientIp,
  signSession,
} from '@/lib/auth';
import {
  hashUserPassword,
  readServerStore,
  recordSession,
  updateServerStore,
  type StoredUser,
} from '@/lib/server-store';

export const runtime = 'nodejs';

const USERNAME_RE = /^[a-zA-Z0-9_-]{3,24}$/;
const RESERVED_USERNAMES = new Set(['admin', 'administrator', 'root', 'system']);

function resolveCookieSecure(req: Request): boolean {
  if (process.env.COOKIE_SECURE === 'true') return true;
  if (process.env.COOKIE_SECURE === 'false') return false;
  return (req.headers.get('x-forwarded-proto')?.split(',')[0]?.trim() ?? 'http') === 'https';
}

interface RegisterBody {
  username?: string;
  displayName?: string;
  password?: string;
  inviteCode?: string;
  reason?: string;
  remember?: boolean;
}

/** POST /api/auth/register：关闭 / 邀请码 / 审批 / 开放 四种注册模式 */
export async function POST(req: Request) {
  const ip = getClientIp(req);
  if (!checkRateLimit(ip)) {
    return NextResponse.json({ success: false, error: '尝试次数过多，请 10 分钟后再试' }, { status: 429 });
  }

  let body: RegisterBody;
  try {
    body = (await req.json()) as RegisterBody;
  } catch {
    return NextResponse.json({ success: false, error: '请求格式错误' }, { status: 400 });
  }

  const store = readServerStore();
  const config = store.registrationConfig;

  if (config.mode === 'closed') {
    return NextResponse.json({ success: false, error: '本站暂未开放注册' }, { status: 403 });
  }

  const username = String(body.username ?? '').trim();
  const displayName = String(body.displayName ?? '').trim().slice(0, 30) || username;
  const password = String(body.password ?? '');
  const inviteCode = String(body.inviteCode ?? '').trim();
  const reason = String(body.reason ?? '').trim().slice(0, 300);
  const remember = body.remember !== false;

  if (!USERNAME_RE.test(username)) {
    return NextResponse.json({ success: false, error: '账号名需为 3~24 位字母、数字、下划线或短横线' }, { status: 400 });
  }
  if (RESERVED_USERNAMES.has(username.toLowerCase())) {
    return NextResponse.json({ success: false, error: '该账号名为系统保留名' }, { status: 400 });
  }
  if (password.length < 6) {
    return NextResponse.json({ success: false, error: '密码至少 6 位' }, { status: 400 });
  }
  if (config.maxUsers > 0 && store.users.length >= config.maxUsers) {
    return NextResponse.json({ success: false, error: '本站注册人数已达上限' }, { status: 403 });
  }

  const lower = username.toLowerCase();
  if (store.users.some((u) => u.username.toLowerCase() === lower)) {
    return NextResponse.json({ success: false, error: '该账号名已被使用' }, { status: 409 });
  }
  if (config.pendingRegistrations.some((p) => p.username.toLowerCase() === lower)) {
    return NextResponse.json({ success: false, error: '该账号名正在审批中' }, { status: 409 });
  }

  // 审批模式：写入待审队列，不创建账号
  if (config.mode === 'approval') {
    if (config.requireReason && !reason) {
      return NextResponse.json({ success: false, error: '请填写申请说明' }, { status: 400 });
    }
    updateServerStore((draft) => {
      draft.registrationConfig.pendingRegistrations.push({
        id: crypto.randomUUID(),
        username,
        displayName,
        passwordHash: hashUserPassword(password),
        reason: reason || undefined,
        ip,
        createdAt: Date.now(),
      });
    });
    return NextResponse.json({ success: true, pending: true, message: '申请已提交，请等待管理员审批' });
  }

  // 邀请码模式：核销邀请码后直接创建
  let inviteIndex = -1;
  if (config.mode === 'invite') {
    if (!inviteCode) {
      return NextResponse.json({ success: false, error: '请输入邀请码' }, { status: 400 });
    }
    inviteIndex = config.inviteCodes.findIndex((c) => c.code.toLowerCase() === inviteCode.toLowerCase());
    const code = inviteIndex >= 0 ? config.inviteCodes[inviteIndex] : undefined;
    if (!code || code.disabled) {
      return NextResponse.json({ success: false, error: '邀请码无效' }, { status: 403 });
    }
    if (code.expiresAt && code.expiresAt <= Date.now()) {
      return NextResponse.json({ success: false, error: '邀请码已过期' }, { status: 403 });
    }
    if (code.maxUses !== 0 && code.usedCount >= code.maxUses) {
      return NextResponse.json({ success: false, error: '邀请码已用完' }, { status: 403 });
    }
  }

  const newUser: StoredUser = {
    id: crypto.randomUUID(),
    username,
    displayName,
    role: 'member',
    passwordHash: hashUserPassword(password),
    teenMode: config.defaultTeenMode,
    disabled: false,
    createdAt: Date.now(),
    lastLoginAt: Date.now(),
  };

  const sid = crypto.randomUUID();
  const ttlMs = remember ? 90 * 24 * 60 * 60 * 1000 : 24 * 60 * 60 * 1000;
  const { token, expiresAt } = signSession({
    sid,
    uid: newUser.id,
    username: newUser.username,
    displayName: newUser.displayName,
    role: 'member',
    teenMode: newUser.teenMode,
    ttlMs,
  });

  updateServerStore((draft) => {
    draft.users.push(newUser);
    // 邀请码核销
    if (inviteIndex >= 0) {
      const code = draft.registrationConfig.inviteCodes[inviteIndex];
      if (code) code.usedCount += 1;
    }
    // 任何注册成功都切换到多账号模式，保证新成员能登录
    draft.authMode = 'multi';
  });

  clearRateLimit(ip);
  recordSession({
    id: sid,
    userId: newUser.id,
    username: newUser.username,
    displayName: newUser.displayName,
    role: 'member',
    teenMode: newUser.teenMode,
    userAgent: req.headers.get('user-agent') || '',
    ip,
    expiresAt,
  });

  const res = NextResponse.json({
    success: true,
    user: {
      id: newUser.id,
      username: newUser.username,
      displayName: newUser.displayName,
      role: newUser.role,
      teenMode: newUser.teenMode,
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