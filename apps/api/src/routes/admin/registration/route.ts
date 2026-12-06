import crypto from 'node:crypto';
import { NextResponse } from 'next/server';
import { guardAdminRequest } from '@/lib/api-guard';
import {
  getPublicRegistrationConfig,
  updateServerStore,
  type InviteCodeRecord,
  type RegistrationMode,
  type StoredUser,
} from '@/lib/server-store';

export const runtime = 'nodejs';

const VALID_MODES = new Set<RegistrationMode>(['closed', 'invite', 'approval', 'open']);

/** 生成形如 LTV-XXXX-XXXX 的邀请码（去掉了易混字符 O/0/I/1） */
function generateInviteCode(): string {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const pick = (n: number) =>
    Array.from({ length: n }, () => alphabet[crypto.randomInt(alphabet.length)]).join('');
  return `LTV-${pick(4)}-${pick(4)}`;
}

/** GET /api/admin/registration：注册策略 + 邀请码 + 待审队列（passwordHash 已脱敏） */
export async function GET(req: Request) {
  const auth = guardAdminRequest(req);
  if (auth.error) return auth.error;

  return NextResponse.json({ registrationConfig: getPublicRegistrationConfig() });
}

/** PUT：更新注册策略 */
export async function PUT(req: Request) {
  const auth = guardAdminRequest(req);
  if (auth.error) return auth.error;

  let body: {
    mode?: RegistrationMode;
    defaultTeenMode?: boolean;
    maxUsers?: number;
    requireReason?: boolean;
  };
  try {
    body = (await req.json()) as typeof body;
  } catch {
    return NextResponse.json({ error: '请求格式错误' }, { status: 400 });
  }

  const { result } = updateServerStore((draft) => {
    const c = draft.registrationConfig;
    if (body.mode && VALID_MODES.has(body.mode)) c.mode = body.mode;
    if (typeof body.defaultTeenMode === 'boolean') c.defaultTeenMode = body.defaultTeenMode;
    if (typeof body.maxUsers === 'number' && Number.isFinite(body.maxUsers)) {
      c.maxUsers = Math.max(0, Math.min(100000, Math.floor(body.maxUsers)));
    }
    if (typeof body.requireReason === 'boolean') c.requireReason = body.requireReason;
    return true;
  });

  return NextResponse.json({ success: result, registrationConfig: getPublicRegistrationConfig() });
}

/** POST：邀请码批量生成 / 审批通过 / 审批拒绝 */
export async function POST(req: Request) {
  const auth = guardAdminRequest(req);
  if (auth.error) return auth.error;
  const admin = auth.session;

  let body: {
    action?: 'create-invite' | 'approve' | 'reject';
    count?: number;
    maxUses?: number;
    note?: string;
    expiresInDays?: number;
    pendingId?: string;
  };
  try {
    body = (await req.json()) as typeof body;
  } catch {
    return NextResponse.json({ error: '请求格式错误' }, { status: 400 });
  }

  if (body.action === 'create-invite') {
    const count = Math.min(20, Math.max(1, Math.floor(Number(body.count) || 1)));
    const maxUses = Math.max(0, Math.min(1000, Math.floor(Number(body.maxUses) || 0)));
    const expiresInDays = Math.max(0, Math.min(3650, Math.floor(Number(body.expiresInDays) || 0)));
    const note = typeof body.note === 'string' ? body.note.trim().slice(0, 60) : undefined;
    const now = Date.now();
    const created: InviteCodeRecord[] = [];
    updateServerStore((draft) => {
      const existing = new Set(draft.registrationConfig.inviteCodes.map((c) => c.code));
      for (let i = 0; i < count; i++) {
        let code = generateInviteCode();
        while (existing.has(code)) code = generateInviteCode();
        existing.add(code);
        const record: InviteCodeRecord = {
          code,
          note,
          maxUses,
          usedCount: 0,
          expiresAt: expiresInDays > 0 ? now + expiresInDays * 24 * 60 * 60 * 1000 : undefined,
          disabled: false,
          createdBy: admin.username || admin.userId,
          createdAt: now,
        };
        draft.registrationConfig.inviteCodes.push(record);
        created.push(record);
      }
    });
    return NextResponse.json({ success: true, created });
  }

  if (body.action === 'approve' || body.action === 'reject') {
    const pendingId = body.pendingId;
    if (!pendingId) {
      return NextResponse.json({ error: '缺少 pendingId' }, { status: 400 });
    }
    if (body.action === 'approve') {
      const outcome = updateServerStore((draft) => {
        const idx = draft.registrationConfig.pendingRegistrations.findIndex((p) => p.id === pendingId);
        if (idx < 0) return { ok: false, error: '申请不存在或已处理' };
        const pending = draft.registrationConfig.pendingRegistrations[idx];
        if (draft.users.some((u) => u.username.toLowerCase() === pending.username.toLowerCase())) {
          draft.registrationConfig.pendingRegistrations.splice(idx, 1);
          return { ok: false, error: '该账号名已被占用，申请已移除' };
        }
        const user: StoredUser = {
          id: crypto.randomUUID(),
          username: pending.username,
          displayName: pending.displayName,
          role: 'member',
          passwordHash: pending.passwordHash,
          teenMode: draft.registrationConfig.defaultTeenMode,
          disabled: false,
          createdAt: Date.now(),
          lastLoginAt: undefined,
        };
        draft.users.push(user);
        draft.registrationConfig.pendingRegistrations.splice(idx, 1);
        // 审批通过后切多账号模式，保证新成员可登录
        draft.authMode = 'multi';
        return { ok: true, username: user.username };
      }).result;
      if (!outcome.ok) return NextResponse.json({ error: outcome.error }, { status: 400 });
      return NextResponse.json({ success: true, registrationConfig: getPublicRegistrationConfig() });
    }
    // reject
    updateServerStore((draft) => {
      draft.registrationConfig.pendingRegistrations = draft.registrationConfig.pendingRegistrations.filter(
        (p) => p.id !== pendingId
      );
    });
    return NextResponse.json({ success: true, registrationConfig: getPublicRegistrationConfig() });
  }

  return NextResponse.json({ error: '未知操作' }, { status: 400 });
}

/** PATCH：启用 / 停用邀请码 */
export async function PATCH(req: Request) {
  const auth = guardAdminRequest(req);
  if (auth.error) return auth.error;

  let body: { code?: string; disabled?: boolean };
  try {
    body = (await req.json()) as typeof body;
  } catch {
    return NextResponse.json({ error: '请求格式错误' }, { status: 400 });
  }
  if (!body.code || typeof body.disabled !== 'boolean') {
    return NextResponse.json({ error: '参数不完整' }, { status: 400 });
  }

  updateServerStore((draft) => {
    const target = draft.registrationConfig.inviteCodes.find(
      (c) => c.code.toLowerCase() === String(body.code).toLowerCase()
    );
    if (target) target.disabled = body.disabled!;
  });
  return NextResponse.json({ success: true, registrationConfig: getPublicRegistrationConfig() });
}

/** DELETE：删除邀请码 */
export async function DELETE(req: Request) {
  const auth = guardAdminRequest(req);
  if (auth.error) return auth.error;

  let body: { code?: string };
  try {
    body = (await req.json()) as typeof body;
  } catch {
    return NextResponse.json({ error: '请求格式错误' }, { status: 400 });
  }
  if (!body.code) return NextResponse.json({ error: '缺少邀请码' }, { status: 400 });

  updateServerStore((draft) => {
    draft.registrationConfig.inviteCodes = draft.registrationConfig.inviteCodes.filter(
      (c) => c.code.toLowerCase() !== String(body.code).toLowerCase()
    );
  });
  return NextResponse.json({ success: true, registrationConfig: getPublicRegistrationConfig() });
}