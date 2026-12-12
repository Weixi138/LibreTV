import type {
  BookmarkEntry,
  CollectionEntry,
  HistoryEntry,
  LibraryEntry,
  ProgressEntry,
  SyncTombstone,
} from './sync-dto';

export interface UserSyncPayload {
  profileId: string;
  updatedAt: number;
  history: HistoryEntry[];
  progress: ProgressEntry[];
  library: LibraryEntry[];
  collections: CollectionEntry[];
  bookmarks: BookmarkEntry[];
  tombstones: SyncTombstone[];
}

const TOMBSTONE_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const MAX_SYNC_HISTORY = 100;

export function emptySyncPayload(profileId: string): UserSyncPayload {
  return {
    profileId,
    updatedAt: 0,
    history: [],
    progress: [],
    library: [],
    collections: [],
    bookmarks: [],
    tombstones: [],
  };
}

function mergeByKey<T>(
  localItems: T[],
  remoteItems: T[],
  getKey: (item: T) => string,
  getTime: (item: T) => number,
  tombstoneMap: Map<string, number>
): T[] {
  const map = new Map<string, T>();
  for (const item of [...remoteItems, ...localItems]) {
    const key = getKey(item);
    const ts = getTime(item);
    const deletedAt = tombstoneMap.get(key);
    if (deletedAt !== undefined && deletedAt >= ts) {
      map.delete(key);
      continue;
    }
    const prev = map.get(key);
    if (!prev || ts >= getTime(prev)) {
      map.set(key, item);
    }
  }
  return Array.from(map.values());
}

/**
 * 合并本地与服务端同步快照（纯函数，可在单测与服务端/客户端共用）：
 * - 每条记录按 updatedAt / timestamp 做 LWW（Last-Write-Wins）
 * - 删除操作通过 tombstone 传播，若之后重新添加且时间戳更新则可恢复
 */
export function mergeSyncPayloads(
  local: UserSyncPayload,
  remote: UserSyncPayload,
  now = Date.now()
): UserSyncPayload {
  const profileId = local.profileId || remote.profileId || 'single-admin';
  const cutoff = now - TOMBSTONE_TTL_MS;

  const tombstoneMap = new Map<string, number>();
  const tombstoneObjMap = new Map<string, SyncTombstone>();
  for (const t of [...(remote.tombstones || []), ...(local.tombstones || [])]) {
    if (!t?.id || t.deletedAt < cutoff) continue;
    const prev = tombstoneMap.get(t.id);
    if (prev === undefined || t.deletedAt > prev) {
      tombstoneMap.set(t.id, t.deletedAt);
      tombstoneObjMap.set(t.id, { ...t, profileId });
    }
  }

  const history = mergeByKey(
    local.history || [],
    remote.history || [],
    (x) => x.id,
    (x) => x.timestamp || 0,
    tombstoneMap
  )
    .sort((a, b) => b.timestamp - a.timestamp)
    .slice(0, MAX_SYNC_HISTORY);

  const progress = mergeByKey(
    local.progress || [],
    remote.progress || [],
    (x) => x.key,
    (x) => x.updatedAt || 0,
    tombstoneMap
  );

  const library = mergeByKey(
    local.library || [],
    remote.library || [],
    (x) => x.id,
    (x) => x.updatedAt || 0,
    tombstoneMap
  ).sort((a, b) => b.updatedAt - a.updatedAt);

  const collections = mergeByKey(
    local.collections || [],
    remote.collections || [],
    (x) => x.id,
    (x) => x.updatedAt || 0,
    tombstoneMap
  ).sort((a, b) => b.updatedAt - a.updatedAt);

  const bookmarks = mergeByKey(
    local.bookmarks || [],
    remote.bookmarks || [],
    (x) => x.id,
    (x) => x.updatedAt || x.createdAt || 0,
    tombstoneMap
  ).sort((a, b) => b.createdAt - a.createdAt);

  return {
    profileId,
    updatedAt: now,
    history,
    progress,
    library,
    collections,
    bookmarks,
    tombstones: Array.from(tombstoneObjMap.values()),
  };
}
