import { NextResponse } from 'next/server';
import { guardUserRequest } from '@/lib/api-guard';
import { readServerStore, revokeSessionById } from '@/lib/server-store';

export const runtime = 'nodejs';

/** GET：列出当前登录用户的活跃设备会话 */
export async function GET(req: Request) {
  const auth = guardUserRequest(req);
  if (auth.error) return auth.error;

  const { session } = auth;
  const store = readServerStore();
  const now = Date.now();
  const list = store.sessions
    .filter((s) => !s.revoked && s.expiresAt > now && (session.role === 'admin' ? true : s.userId === session.userId))
    .map((s) => ({
      id: s.id,
      userId: s.userId,
      username: s.username,
      displayName: s.displayName,
      role: s.role,
      deviceName: s.deviceName,
      ip: s.ip,
      createdAt: s.createdAt,
      lastActiveAt: s.lastActiveAt,
      expiresAt: s.expiresAt,
      isCurrent: Boolean(session.sid && s.id === session.sid),
      isOwn: s.userId === session.userId,
    }))
    .sort((a, b) => b.lastActiveAt - a.lastActiveAt);

  return NextResponse.json({ sessions: list });
}

/** DELETE：踢下线指定设备会话（普通成员仅可操作自己的设备，管理员可操作全部） */
export async function DELETE(req: Request) {
  const auth = guardUserRequest(req);
  if (auth.error) return auth.error;

  const { session } = auth;
  let sessionId = '';
  try {
    const body = (await req.json()) as { sessionId?: string };
    sessionId = String(body.sessionId ?? '').trim();
  } catch {
    return NextResponse.json({ error: '请求格式错误' }, { status: 400 });
  }
  if (!sessionId) {
    return NextResponse.json({ error: '缺少 sessionId' }, { status: 400 });
  }

  const ok = revokeSessionById(
    sessionId,
    session.role === 'admin' ? undefined : session.userId
  );
  if (!ok) {
    return NextResponse.json({ error: '会话不存在或无权操作' }, { status: 404 });
  }
  return NextResponse.json({ success: true });
}
