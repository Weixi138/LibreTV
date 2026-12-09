import { NextResponse } from 'next/server';
import { guardUserRequest } from '@/lib/api-guard';
import { readServerStore, updateServerStore } from '@/lib/server-store';
import { emptySyncPayload, mergeSyncPayloads, type UserSyncPayload } from '@/lib/sync';

export const runtime = 'nodejs';

/**
 * 同步内容的稳定签名（忽略 updatedAt）：按主键排序后序列化，
 * 避免数组顺序差异造成「伪变更」。内容未变时跳过写盘——
 * 客户端每次进页都会自动同步一次，全量重写 store 文件并无必要。
 */
function contentSignature(payload: UserSyncPayload): string {
  const sorted = <T>(rows: T[], keyOf: (row: T) => string): T[] =>
    [...rows].sort((a, b) => (keyOf(a) < keyOf(b) ? -1 : keyOf(a) > keyOf(b) ? 1 : 0));
  return JSON.stringify([
    sorted(payload.history, (x) => x.id),
    sorted(payload.progress, (x) => x.key),
    sorted(payload.library, (x) => x.id),
    sorted(payload.collections, (x) => x.id),
    sorted(payload.bookmarks, (x) => x.id),
    sorted(payload.tombstones, (x) => x.id),
  ]);
}

export async function GET(req: Request) {
  const guard = guardUserRequest(req);
  if (guard.error) return guard.error;
  const { userId } = guard.session;

  const store = readServerStore();
  const payload = store.userSyncData?.[userId] ?? emptySyncPayload(userId);
  return NextResponse.json({ success: true, data: payload });
}

export async function POST(req: Request) {
  const guard = guardUserRequest(req);
  if (guard.error) return guard.error;
  const { userId } = guard.session;

  let body: Partial<UserSyncPayload>;
  try {
    body = (await req.json()) as Partial<UserSyncPayload>;
  } catch {
    return NextResponse.json({ error: '请求格式错误' }, { status: 400 });
  }

  const localPayload: UserSyncPayload = {
    profileId: userId,
    updatedAt: typeof body.updatedAt === 'number' ? body.updatedAt : Date.now(),
    history: Array.isArray(body.history) ? body.history : [],
    progress: Array.isArray(body.progress) ? body.progress : [],
    library: Array.isArray(body.library) ? body.library : [],
    collections: Array.isArray(body.collections) ? body.collections : [],
    bookmarks: Array.isArray(body.bookmarks) ? body.bookmarks : [],
    tombstones: Array.isArray(body.tombstones) ? body.tombstones : [],
  };

  let mergedResult: UserSyncPayload = localPayload;
  updateServerStore((draft) => {
    if (!draft.userSyncData) draft.userSyncData = {};
    const remote = draft.userSyncData[userId] ?? emptySyncPayload(userId);
    mergedResult = mergeSyncPayloads(localPayload, remote);
    // 合并结果与服务端已有内容一致（只有 updatedAt 变化）：不做赋值，
    // updateServerStore 的变更检测随即跳过整个文件的同步写盘。
    if (contentSignature(mergedResult) !== contentSignature(remote)) {
      draft.userSyncData[userId] = mergedResult;
    }
  });

  return NextResponse.json({ success: true, data: mergedResult });
}
