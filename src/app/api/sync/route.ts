import { NextResponse } from 'next/server';
import { guardUserRequest } from '@/lib/api-guard';
import { readServerStore, updateServerStore } from '@/lib/server-store';
import { emptySyncPayload, mergeSyncPayloads, type UserSyncPayload } from '@/lib/sync';

export const runtime = 'nodejs';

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
    draft.userSyncData[userId] = mergedResult;
  });

  return NextResponse.json({ success: true, data: mergedResult });
}
