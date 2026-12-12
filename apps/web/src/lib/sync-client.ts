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
import { mergeSyncPayloads, type UserSyncPayload } from '@libretv/shared/sync';
import { apiPath } from './client-api';

let syncInFlight: Promise<UserSyncPayload | null> | null = null;
let syncTimer: ReturnType<typeof setTimeout> | null = null;
/** 已调度过自动同步的 profile：切换账号后的新 profile 需要单独调度 */
const idleSyncScheduled = new Set<string>();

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

/** 单表稳定序列化：按主键排序后逐一序列化，避免数组顺序差异造成「伪变更」 */
function tableSignature<T>(rows: T[], keyOf: (row: T) => string): string {
  return JSON.stringify([...rows].sort((a, b) => (keyOf(a) < keyOf(b) ? -1 : keyOf(a) > keyOf(b) ? 1 : 0)));
}

/**
 * 合并结果与本地快照内容是否一致（忽略 updatedAt）。
 * 进页自动同步时服务端往往没有任何新变化，此时逐表 bulkPut 等于白白重写 6 张表。
 */
export function syncPayloadsEqual(a: UserSyncPayload, b: UserSyncPayload): boolean {
  return (
    tableSignature(a.history, (x) => x.id) === tableSignature(b.history, (x) => x.id) &&
    tableSignature(a.progress, (x) => x.key) === tableSignature(b.progress, (x) => x.key) &&
    tableSignature(a.library, (x) => x.id) === tableSignature(b.library, (x) => x.id) &&
    tableSignature(a.collections, (x) => x.id) === tableSignature(b.collections, (x) => x.id) &&
    tableSignature(a.bookmarks, (x) => x.id) === tableSignature(b.bookmarks, (x) => x.id) &&
    tableSignature(a.tombstones, (x) => x.id) === tableSignature(b.tombstones, (x) => x.id)
  );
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
      const res = await fetch(apiPath('/api/sync'), {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(local),
      });
      if (!res.ok) return null;
      const json = (await res.json()) as { success?: boolean; data?: UserSyncPayload };
      if (!json.success || !json.data) return null;
      const merged = mergeSyncPayloads(local, json.data);
      // 服务端没有任何新变化时，合并结果与本地快照一致：跳过 6 张表的全量 bulkPut
      if (!syncPayloadsEqual(local, merged)) {
        await applyMergedSyncPayload(merged);
      }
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

/**
 * 进页自动同步：延后到浏览器空闲（或 1.5s 兜底）再发起，
 * 避免与首屏数据、字体、封面图加载抢网络与主线程；
 * 同一 profile 每个页面生命周期最多调度一次（切换账号时为新 profile 再调度），重复调用直接忽略。
 */
export function scheduleIdleSync(profileId = getActiveProfileId(), delayMs = 1500): void {
  if (typeof window === 'undefined') return;
  if (idleSyncScheduled.has(profileId)) return;
  idleSyncScheduled.add(profileId);
  const run = () => {
    void syncNow(profileId);
  };
  const ric = window.requestIdleCallback;
  if (typeof ric === 'function') {
    // 空闲回调不保证在 delayMs 内触发（页面繁忙时可拖很久），再挂一个兜底定时器，谁先到谁执行
    let done = false;
    const fire = () => {
      if (done) return;
      done = true;
      run();
    };
    ric(fire, { timeout: delayMs });
    window.setTimeout(fire, delayMs);
    return;
  }
  window.setTimeout(run, delayMs);
}