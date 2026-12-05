'use client';

import {
  db,
  getActiveProfileId,
  getProfileBookmarks,
  getProfileCollections,
  getProfileHistory,
  getProfileLibrary,
  isCurrentProfile,
  MAX_HISTORY,
} from './db';
import { mergeSyncPayloads, type UserSyncPayload } from './sync';

let syncInFlight: Promise<UserSyncPayload | null> | null = null;
let syncTimer: ReturnType<typeof setTimeout> | null = null;

export async function collectLocalSyncPayload(profileId = getActiveProfileId()): Promise<UserSyncPayload> {
  const [history, progress, library, collections, bookmarks, tombstones] = await Promise.all([
    getProfileHistory(MAX_HISTORY, profileId),
    db.progress.toArray().then((rows) => rows.filter((r) => isCurrentProfile(r.profileId, profileId))),
    getProfileLibrary(profileId),
    getProfileCollections(profileId),
    getProfileBookmarks(profileId),
    db.syncTombstones.where('profileId').equals(profileId).toArray(),
  ]);

  return {
    profileId,
    updatedAt: Date.now(),
    history,
    progress,
    library,
    collections,
    bookmarks,
    tombstones,
  };
}

export async function applyMergedSyncPayload(merged: UserSyncPayload): Promise<void> {
  const profileId = merged.profileId || getActiveProfileId();
  const deletedIds = new Set((merged.tombstones || []).map((t) => t.id));

  await db.transaction(
    'rw',
    [db.history, db.progress, db.library, db.collections, db.bookmarks, db.syncTombstones],
    async () => {
      if (merged.history.length > 0) {
        await db.history.bulkPut(merged.history.map((h) => ({ ...h, profileId })));
      }
      if (merged.progress.length > 0) {
        await db.progress.bulkPut(merged.progress.map((p) => ({ ...p, profileId })));
      }
      if (merged.library.length > 0) {
        await db.library.bulkPut(merged.library.map((l) => ({ ...l, profileId })));
      }
      if (merged.collections.length > 0) {
        await db.collections.bulkPut(merged.collections.map((c) => ({ ...c, profileId })));
      }
      if (merged.bookmarks.length > 0) {
        await db.bookmarks.bulkPut(merged.bookmarks.map((b) => ({ ...b, profileId })));
      }
      if (merged.tombstones.length > 0) {
        await db.syncTombstones.bulkPut(merged.tombstones);
      }

      // 仅清理仍处于删除态的本地条目（若同 ID 在删除后被重新添加并保留在 merged 中，不得误删）
      const delArr = Array.from(deletedIds);
      if (delArr.length > 0) {
        const survivingHistory = new Set(merged.history.map((x) => x.id));
        const survivingLibrary = new Set(merged.library.map((x) => x.id));
        const survivingCollections = new Set(merged.collections.map((x) => x.id));
        const survivingBookmarks = new Set(merged.bookmarks.map((x) => x.id));
        const delHistory = delArr.filter((id) => !survivingHistory.has(id));
        const delLibrary = delArr.filter((id) => !survivingLibrary.has(id));
        const delCollections = delArr.filter((id) => !survivingCollections.has(id));
        const delBookmarks = delArr.filter((id) => !survivingBookmarks.has(id));
        await Promise.all([
          delHistory.length > 0 ? db.history.bulkDelete(delHistory) : Promise.resolve(),
          delLibrary.length > 0 ? db.library.bulkDelete(delLibrary) : Promise.resolve(),
          delCollections.length > 0 ? db.collections.bulkDelete(delCollections) : Promise.resolve(),
          delBookmarks.length > 0 ? db.bookmarks.bulkDelete(delBookmarks) : Promise.resolve(),
        ]);
      }
    }
  );
}

/** 立即与服务端 /api/sync 双向合并并落盘 */
export async function syncNow(profileId = getActiveProfileId()): Promise<UserSyncPayload | null> {
  if (syncInFlight) return syncInFlight;
  syncInFlight = (async () => {
    try {
      const local = await collectLocalSyncPayload(profileId);
      const res = await fetch('/api/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(local),
      });
      if (!res.ok) return null;
      const json = (await res.json()) as { success?: boolean; data?: UserSyncPayload };
      if (!json.success || !json.data) return null;
      const merged = mergeSyncPayloads(local, json.data);
      await applyMergedSyncPayload(merged);
      return merged;
    } catch {
      return null;
    } finally {
      syncInFlight = null;
    }
  })();
  return syncInFlight;
}

/** 防抖后台同步（变更后 2.5s 自动推送至服务端） */
export function scheduleSync(profileId = getActiveProfileId()): void {
  if (syncTimer) clearTimeout(syncTimer);
  syncTimer = setTimeout(() => {
    syncTimer = null;
    void syncNow(profileId);
  }, 2500);
}
