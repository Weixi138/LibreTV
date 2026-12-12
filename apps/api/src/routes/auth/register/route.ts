import crypto from 'node:crypto';
import { NextResponse } from 'next/server';
import {
  SESSION_COOKIE,
  checkRateLimit,
  clearRateLimit,
  getClientIp,
  resolveCookieSecure,
  signSession,
} from '@/lib/auth';
import {
  appendSessionToDraft,
  hashUserPassword,
  readServerStore,
  updateServerStore,
  type StoredUser,
} from '@/lib/server-store';

const USERNAME_RE = /^[a-zA-Z0-9_-]{3,32}$/;
const RESERVED_USERNAMES = new Set(['admin', 'administrator', 'root', 'system']);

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
    return NextResponse.json({ success: false, error: '账号名需为 3~32 位字母、数字、下划线或短横线' }, { status: 400 });
  }
  if (RESERVED_USERNAMES.has(username.toLowerCase())) {
    return NextResponse.json({ success: false, error: '该账号名为系统保留名' }, { status: 400 });
  }
  if (password.length < 6) {
    return NextResponse.json({ success: false, error: '密码至少 6 位' }, { status: 400 });
  }

  // 以下全部校验与写入都在同一个 updateServerStore 回调内以最新数据完成，
  // 消除「先读快照校验、后落盘」之间的 TOCTOU 竞态：
  // 旧实现把邀请码位置（inviteIndex）从快照里带进回调，若两步之间
  // 邀请码列表被并发改动（新增/删除/排序变化），会核销到错误条目。
  const lower = username.toLowerCase();
  const sid = crypto.randomUUID();
  const newUserId = crypto.randomUUID();
  const ttlMs = remember ? 90 * 24 * 60 * 60 * 1000 : 24 * 60 * 60 * 1000;
  // 会话 token 只签一次：签名里的 exp 必须与落盘会话的 expiresAt 完全一致，
  // 若在落盘回调内再签一次，两次 Date.now() 会产生毫秒级差异。
  const { token, expiresAt } = signSession({
    sid,
    uid: newUserId,
    username,
    displayName,
    role: 'member',
    teenMode: store.registrationConfig.defaultTeenMode,
    ttlMs,
  });

  const { result } = updateServerStore<
    | { ok: true; pending?: boolean; user?: StoredUser }
    | { ok: false; status: number; error: string }
  >((draft) => {
    const reg = draft.registrationConfig;

    if (reg.mode === 'closed') {
      return { ok: false, status: 403, error: '本站暂未开放注册' };
    }
    if (reg.maxUsers > 0 && draft.users.length >= reg.maxUsers) {
      return { ok: false, status: 403, error: '本站注册人数已达上限' };
    }
    if (draft.users.some((u) => u.username.toLowerCase() === lower)) {
      return { ok: false, status: 409, error: '该账号名已被使用' };
    }
    if (reg.pendingRegistrations.some((p) => p.username.toLowerCase() === lower)) {
      return { ok: false, status: 409, error: '该账号名正在审批中' };
    }

    // 审批模式：写入待审队列，不创建账号
    if (reg.mode === 'approval') {
      if (reg.requireReason && !reason) {
        return { ok: false, status: 400, error: '请填写申请说明' };
      }
      reg.pendingRegistrations.push({
        id: crypto.randomUUID(),
        username,
        displayName,
        passwordHash: hashUserPassword(password),
        reason: reason || undefined,
        ip,
        createdAt: Date.now(),
      });
      return { ok: true, pending: true };
    }

    // 邀请码模式：在回调内按 code 重新查找并复核，核销直接作用于查到的对象
    let invite: (typeof reg.inviteCodes)[number] | undefined;
    if (reg.mode === 'invite') {
      if (!inviteCode) {
        return { ok: false, status: 400, error: '请输入邀请码' };
      }
      invite = reg.inviteCodes.find((c) => c.code.toLowerCase() === inviteCode.toLowerCase());
      if (!invite || invite.disabled) {
        return { ok: false, status: 403, error: '邀请码无效' };
      }
      if (invite.expiresAt && invite.expiresAt <= Date.now()) {
        return { ok: false, status: 403, error: '邀请码已过期' };
      }
      if (invite.maxUses !== 0 && invite.usedCount >= invite.maxUses) {
        return { ok: false, status: 403, error: '邀请码已用完' };
      }
    }

    const newUser: StoredUser = {
      id: newUserId,
      username,
      displayName,
      role: 'member',
      passwordHash: hashUserPassword(password),
      teenMode: reg.defaultTeenMode,
      disabled: false,
      createdAt: Date.now(),
      lastLoginAt: Date.now(),
    };

    // 新增用户、核销邀请码、切换多账号模式、写入设备会话：单次原子落盘
    draft.users.push(newUser);
    if (invite) invite.usedCount += 1;
    // 任何注册成功都切换到多账号模式，保证新成员能登录
    draft.authMode = 'multi';

    appendSessionToDraft(draft, {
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

    return { ok: true, user: newUser };
  });

  if (!result.ok) {
    return NextResponse.json({ success: false, error: result.error }, { status: result.status });
  }
  if (result.pending) {
    return NextResponse.json({ success: true, pending: true, message: '申请已提交，请等待管理员审批' });
  }

  const newUser = result.user!;
  clearRateLimit(ip);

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