import crypto from 'node:crypto';
import { NextResponse } from 'next/server';
import { guardAdminRequest } from '@/lib/api-guard';
import {
  hashUserPassword,
  readServerStore,
  toPublicUser,
  updateServerStore,
  type AuthMode,
  type UserRole,
} from '@/lib/server-store';

export const runtime = 'nodejs';

/** GET /api/admin/users */
export async function GET(req: Request) {
  const auth = guardAdminRequest(req);
  if (auth.error) return auth.error;

  const store = readServerStore();
  const now = Date.now();
  const sessions = store.sessions
    .filter((s) => !s.revoked && s.expiresAt > now)
    .sort((a, b) => b.lastActiveAt - a.lastActiveAt);

  return NextResponse.json({
    authMode: store.authMode,
    users: store.users.map(toPublicUser),
    sessions,
  });
}

/** POST /api/admin/users：新增成员账号 */
export async function POST(req: Request) {
  const auth = guardAdminRequest(req);
  if (auth.error) return auth.error;

  let body: {
    username?: string;
    displayName?: string;
    password?: string;
    role?: UserRole;
    teenMode?: boolean;
  };
  try {
    body = (await req.json()) as typeof body;
  } catch {
    return NextResponse.json({ error: '请求格式错误' }, { status: 400 });
  }

  const username = String(body.username ?? '').trim();
  const password = String(body.password ?? '');
  if (!/^[a-zA-Z0-9_.-]{2,32}$/.test(username)) {
    return NextResponse.json({ error: '账号名需为 2-32 位字母/数字/下划线' }, { status: 400 });
  }
  if (password.length < 4) {
    return NextResponse.json({ error: '密码长度至少 4 位' }, { status: 400 });
  }

  const store = readServerStore();
  if (store.users.some((u) => u.username.toLowerCase() === username.toLowerCase())) {
    return NextResponse.json({ error: '该账号名已存在' }, { status: 409 });
  }

  const { store: nextStore } = updateServerStore((draft) => {
    draft.users.push({
      id: crypto.randomUUID(),
      username,
      displayName: String(body.displayName ?? '').trim() || username,
      role: body.role === 'admin' ? 'admin' : 'member',
      passwordHash: hashUserPassword(password),
      teenMode: Boolean(body.teenMode),
      disabled: false,
      createdAt: Date.now(),
    });
  });

  return NextResponse.json({
    success: true,
    users: nextStore.users.map(toPublicUser),
  });
}

/** PATCH /api/admin/users：切换认证模式或编辑用户 */
export async function PATCH(req: Request) {
  const auth = guardAdminRequest(req);
  if (auth.error) return auth.error;

  let body: {
    authMode?: AuthMode;
    id?: string;
    displayName?: string;
    role?: UserRole;
    teenMode?: boolean;
    disabled?: boolean;
    password?: string;
  };
  try {
    body = (await req.json()) as typeof body;
  } catch {
    return NextResponse.json({ error: '请求格式错误' }, { status: 400 });
  }

  const { store: nextStore } = updateServerStore((draft) => {
    if (body.authMode === 'single' || body.authMode === 'multi') {
      draft.authMode = body.authMode;
    }
    if (body.id) {
      const target = draft.users.find((u) => u.id === body.id);
      if (target) {
        if (typeof body.displayName === 'string' && body.displayName.trim()) {
          target.displayName = body.displayName.trim();
        }
        if (body.role === 'admin' || body.role === 'member') {
          target.role = body.role;
        }
        if (typeof body.teenMode === 'boolean') {
          target.teenMode = body.teenMode;
        }
        if (typeof body.disabled === 'boolean') {
          target.disabled = body.disabled;
          if (body.disabled) {
            for (const s of draft.sessions) {
              if (s.userId === target.id) s.revoked = true;
            }
          }
        }
        if (typeof body.password === 'string' && body.password.length >= 4) {
          target.passwordHash = hashUserPassword(body.password);
        }
      }
    }
  });

  return NextResponse.json({
    success: true,
    authMode: nextStore.authMode,
    users: nextStore.users.map(toPublicUser),
  });
}

/** DELETE /api/admin/users：删除账号并撤销其会话 */
export async function DELETE(req: Request) {
  const auth = guardAdminRequest(req);
  if (auth.error) return auth.error;

  let id = '';
  try {
    const body = (await req.json()) as { id?: string };
    id = String(body.id ?? '').trim();
  } catch {
    return NextResponse.json({ error: '请求格式错误' }, { status: 400 });
  }
  if (!id) return NextResponse.json({ error: '缺少 id' }, { status: 400 });

  const { store: nextStore } = updateServerStore((draft) => {
    draft.users = draft.users.filter((u) => u.id !== id);
    for (const s of draft.sessions) {
      if (s.userId === id) s.revoked = true;
    }
  });

  return NextResponse.json({
    success: true,
    users: nextStore.users.map(toPublicUser),
  });
}
