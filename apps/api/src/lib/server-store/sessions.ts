/**
 * server-store 子模块：设备名解析与会话管理。
 *
 * 依赖方向：`./types`、`./storage`、`./defaults`（仅取上限常量）。
 */
import type { ServerStoreData, StoredSession, UserRole } from './types';
import { readServerStore, updateServerStore } from './storage';
import { MAX_SESSIONS } from './defaults';

export function parseDeviceName(ua: string): string {
  const s = ua || '';
  if (/Xiaomi|Miui|HyperOS/i.test(s)) return '小米设备';
  if (/iPhone/i.test(s)) return 'iPhone';
  if (/iPad/i.test(s)) return 'iPad';
  if (/Android/i.test(s)) return 'Android 设备';
  if (/Macintosh|Mac OS X/i.test(s)) return 'Mac 桌面端';
  if (/Windows/i.test(s)) return 'Windows 桌面端';
  if (/Linux/i.test(s)) return 'Linux 桌面端';
  return 'Web 浏览器';
}

export interface SessionRecordParams {
  id: string;
  userId: string;
  username: string;
  displayName: string;
  role: UserRole;
  teenMode: boolean;
  userAgent: string;
  ip: string;
  expiresAt: number;
}

/**
 * 把一条设备会话追加进给定的 draft（本函数不落盘）。
 *
 * 抽出来是为了让「登录 / 注册」能在同一个 updateServerStore 回调里，把
 * 「更新 lastLoginAt、新增用户、核销邀请码、切换 authMode、写会话」合并成
 * 单次原子落盘，避免一次请求触发多次全库写盘。
 */
export function appendSessionToDraft(
  draft: ServerStoreData,
  params: SessionRecordParams
): StoredSession {
  const now = Date.now();
  const session: StoredSession = {
    id: params.id,
    userId: params.userId,
    username: params.username,
    displayName: params.displayName,
    role: params.role,
    teenMode: params.teenMode,
    deviceName: parseDeviceName(params.userAgent),
    userAgent: params.userAgent.slice(0, 240),
    ip: params.ip,
    createdAt: now,
    lastActiveAt: now,
    expiresAt: params.expiresAt,
    revoked: false,
  };

  // 清理过期与被踢下线的旧记录，控制数组上限
  draft.sessions = draft.sessions
    .filter((item) => !item.revoked && item.expiresAt > now)
    .slice(-(MAX_SESSIONS - 1));
  draft.sessions.push(session);

  return session;
}

export function recordSession(params: SessionRecordParams): StoredSession {
  return updateServerStore((draft) => appendSessionToDraft(draft, params)).result;
}

export function isSessionRevokedInStore(sessionId: string | undefined): boolean {
  if (!sessionId) return false;
  const store = readServerStore();
  const found = store.sessions.find((s) => s.id === sessionId);
  if (!found) return false;
  return found.revoked || found.expiresAt <= Date.now();
}

export function revokeSessionById(sessionId: string, ownerUserId?: string): boolean {
  const { result } = updateServerStore((draft) => {
    const target = draft.sessions.find((s) => s.id === sessionId);
    if (!target) return false;
    if (ownerUserId && target.userId !== ownerUserId) return false;
    target.revoked = true;
    return true;
  });
  return result;
}
