import Dexie, { type EntityTable } from 'dexie';
import type { SourceConfig } from './types';
// 仅类型引入：store.ts 运行时会引用本模块，反向只取类型不会形成运行时循环
import type { LiveProbeEntry } from './store';
import { PERSIST_KEY, flushPendingPersist } from './persist-storage';

/**
 * IndexedDB 持久化（替代旧版 localStorage 数据库）：
 * - 观看历史不再冗余存储全集 URL 列表（旧版长剧 × 50 条极易撑爆 5MB 配额），
 *   只存定位信息（sourceKey+vodId+index），进入播放页时按需重新拉详情，
 *   顺带免费获得「剧集更新同步」能力。
 * - v2：直播测活缓存从 localStorage（随 zustand persist 整体重写）迁入独立表，
 *   高频写入不再拖累设置快照的序列化。
 */

export interface HistoryEntry {
  /** 主键：默认账号 `${sourceKey}_${vodId}`，多账号 `${profileId}:${sourceKey}_${vodId}` */
  id: string;
  profileId?: string;
  sourceKey: string;
  sourceUrl?: string;
  vodId: string;
  title: string;
  pic?: string;
  episodeIndex: number;
  totalEpisodes: number;
  playbackPosition: number;
  duration: number;
  timestamp: number;
}

export interface ProgressEntry {
  key: string; // 默认 `${sourceKey}_${vodId}_${episodeIndex}`，多账号 `${profileId}:${sourceKey}_${vodId}_${episodeIndex}`
  profileId?: string;
  position: number;
  duration: number;
  updatedAt: number;
}

export type LibraryStatus = 'watching' | 'wish' | 'watched';

export interface LibraryEntry {
  /** 主键：`${profileId}:${sourceKey}_${vodId}` */
  id: string;
  profileId: string;
  sourceKey: string;
  sourceUrl?: string;
  vodId: string;
  title: string;
  pic?: string;
  typeName?: string;
  year?: string;
  area?: string;
  director?: string;
  actor?: string;
  desc?: string;
  status: LibraryStatus;
  totalEpisodes: number;
  watchedEpisode: number;
  latestEpisode: number;
  hasUpdate?: boolean;
  lastCheckedAt?: number;
  rating?: number;
  note?: string;
  antiSpoiler?: boolean;
  addedAt: number;
  updatedAt: number;
}

export interface CollectionItem {
  sourceKey: string;
  sourceUrl?: string;
  vodId: string;
  title: string;
  pic?: string;
  typeName?: string;
  year?: string;
  addedAt: number;
}

export interface CollectionEntry {
  id: string;
  profileId: string;
  name: string;
  description?: string;
  items: CollectionItem[];
  shareToken?: string;
  shareHasPassword?: boolean;
  createdAt: number;
  updatedAt: number;
}

export interface BookmarkEntry {
  id: string;
  profileId: string;
  sourceKey: string;
  sourceUrl?: string;
  vodId: string;
  title: string;
  episodeIndex: number;
  timeSeconds: number;
  screenshotDataUrl?: string;
  subtitleText?: string;
  note?: string;
  createdAt: number;
  updatedAt: number;
}

export type SyncTableName = 'history' | 'library' | 'collections' | 'bookmarks';

export interface SyncTombstone {
  id: string;
  profileId: string;
  table: SyncTableName;
  deletedAt: number;
}

export interface SearchHistoryEntry {
  text: string;
  timestamp: number;
}

export interface SegmentMetaEntry {
  /** Cache Storage 中的 key（归一化的分片绝对地址，或同源代理地址） */
  key: string;
  /** 所属剧集：`${source}:${vodId}:${episodeIndex}`，用于按集淘汰 */
  episodeKey: string;
  /** 片段序号（1 基，便于排查） */
  index: number;
  bytes: number;
  /** 预取时记录的真实耗时（毫秒），loader 命中缓存时合成进 hls.js stats 防 ABR 误判 */
  costMs: number;
  lastAccess: number;
}

export type DownloadStatus = 'waiting' | 'downloading' | 'paused' | 'completed' | 'error';

export interface DownloadTaskEntry {
  id: string;
  /** 播放页 m3u8 地址（直连或代理形式，入队时的原样） */
  url: string;
  title: string;
  /** 输出格式 */
  format: 'TS' | 'MP4';
  status: DownloadStatus;
  /**
   * 是否已确认落盘：FS Access 直写为 true；内存聚合只能「发起」浏览器下载、
   * 拿不到任何回执，故为 false（issue #977）。旧记录没有这个字段，
   * 按 undefined 处理——等同已完成，不再补判。
   */
  savedToDisk?: boolean;
  finished: number;
  total: number;
  errorNum: number;
  createdAt: number;
  updatedAt: number;
}

export interface SubtitleCacheEntry {
  id: string;
  targetLang: string;
  cues: Array<{ start: number; end: number; text: string; translated?: string }>;
  updatedAt: number;
}

export const db = new Dexie('libretv') as Dexie & {
  history: EntityTable<HistoryEntry, 'id'>;
  progress: EntityTable<ProgressEntry, 'key'>;
  searchHistory: EntityTable<SearchHistoryEntry, 'text'>;
  liveProbe: EntityTable<LiveProbeEntry & { url: string }, 'url'>;
  segmentMeta: EntityTable<SegmentMetaEntry, 'key'>;
  downloads: EntityTable<DownloadTaskEntry, 'id'>;
  library: EntityTable<LibraryEntry, 'id'>;
  collections: EntityTable<CollectionEntry, 'id'>;
  bookmarks: EntityTable<BookmarkEntry, 'id'>;
  syncTombstones: EntityTable<SyncTombstone, 'id'>;
  subtitleCache: EntityTable<SubtitleCacheEntry, 'id'>;
};

db.version(1).stores({
  history: 'id, timestamp',
  progress: 'key, updatedAt',
  searchHistory: 'text, timestamp',
});

// v2 仅新增表；Dexie 会自动继承低版本的表结构
db.version(2).stores({
  liveProbe: 'url',
});

// v3：视频片段缓存元数据（Cache Storage 存字节、这里存 LRU 索引）与离线下载任务
db.version(3).stores({
  segmentMeta: 'key, episodeKey, lastAccess',
  downloads: 'id, createdAt',
});

// v4：我的片库（library）、自定义片单（collections）、高光影记（bookmarks）、删除墓碑（syncTombstones）及 profileId 隔离
db.version(4)
  .stores({
    history: 'id, profileId, timestamp',
    progress: 'key, profileId, updatedAt',
    library: 'id, profileId, status, updatedAt',
    collections: 'id, profileId, updatedAt',
    bookmarks: 'id, profileId, [sourceKey+vodId], createdAt',
    syncTombstones: 'id, profileId, deletedAt',
  })
  .upgrade(async (tx) => {
    await tx
      .table('history')
      .toCollection()
      .modify((item: HistoryEntry) => {
        if (!item.profileId) item.profileId = DEFAULT_PROFILE_ID;
      });
    await tx
      .table('progress')
      .toCollection()
      .modify((item: ProgressEntry) => {
        if (!item.profileId) item.profileId = DEFAULT_PROFILE_ID;
      });
  });

// v5：AI 双语字幕翻译缓存
db.version(5).stores({
  subtitleCache: 'id, updatedAt',
});

export async function getSubtitleCache(id: string): Promise<SubtitleCacheEntry | undefined> {
  try {
    return await db.subtitleCache.get(id);
  } catch {
    return undefined;
  }
}

export async function saveSubtitleCache(entry: SubtitleCacheEntry): Promise<void> {
  try {
    await db.subtitleCache.put(entry);
  } catch {
    // 忽略 IndexedDB 写入异常，不影响播放
  }
}

export const DEFAULT_PROFILE_ID = 'single-admin';
let activeProfileId = DEFAULT_PROFILE_ID;

export function setActiveProfileId(profileId: string | null | undefined): void {
  activeProfileId = profileId && profileId.trim() ? profileId.trim() : DEFAULT_PROFILE_ID;
}

export function getActiveProfileId(): string {
  return activeProfileId;
}

export function isCurrentProfile(profileId?: string, targetProfileId = activeProfileId): boolean {
  return (profileId || DEFAULT_PROFILE_ID) === targetProfileId;
}

export function historyIdOf(sourceKey: string, vodId: string, profileId = activeProfileId): string {
  const base = `${sourceKey}_${vodId}`;
  return profileId === DEFAULT_PROFILE_ID ? base : `${profileId}:${base}`;
}

export function libraryIdOf(sourceKey: string, vodId: string, profileId = activeProfileId): string {
  return `${profileId}:${sourceKey}_${vodId}`;
}

async function recordTombstone(id: string, table: SyncTableName, profileId = activeProfileId): Promise<void> {
  await db.syncTombstones.put({ id, profileId, table, deletedAt: Date.now() });
}

async function clearTombstone(id: string): Promise<void> {
  await db.syncTombstones.delete(id);
}

export const MAX_HISTORY = 100;
export const MAX_SEARCH_HISTORY = 10;

export async function upsertHistory(entry: Omit<HistoryEntry, 'id'>): Promise<void> {
  const profileId = entry.profileId || activeProfileId;
  const id = historyIdOf(entry.sourceKey, entry.vodId, profileId);
  const existing = await db.history.get(id);
  const merged: HistoryEntry = {
    ...existing,
    ...entry,
    id,
    profileId,
    playbackPosition: entry.playbackPosition > 10 ? entry.playbackPosition : existing?.playbackPosition ?? 0,
    duration: entry.duration || existing?.duration || 0,
    timestamp: Date.now(),
  };
  await db.history.put(merged);
  await clearTombstone(id);
  // 淘汰最旧记录（按当前 profileId 隔离）
  const profileRows = (await db.history.orderBy('timestamp').toArray()).filter((r) =>
    isCurrentProfile(r.profileId, profileId)
  );
  if (profileRows.length > MAX_HISTORY) {
    const oldest = profileRows.slice(0, profileRows.length - MAX_HISTORY);
    await db.history.bulkDelete(oldest.map((o) => o.id));
  }
}

export async function updateHistoryProgress(
  sourceKey: string,
  vodId: string,
  position: number,
  duration: number
): Promise<void> {
  const id = historyIdOf(sourceKey, vodId);
  const existing = await db.history.get(id);
  if (!existing) return;
  if (Math.abs(existing.playbackPosition - position) < 2 && Math.abs(existing.duration - duration) < 2) return;
  await db.history.update(id, {
    playbackPosition: position,
    duration,
    timestamp: Date.now(),
  });
}

export async function removeHistory(sourceKey: string, vodId: string): Promise<void> {
  const id = historyIdOf(sourceKey, vodId);
  await db.history.delete(id);
  await recordTombstone(id, 'history');
}

export async function clearAllHistory(): Promise<void> {
  const profileId = activeProfileId;
  const histRows = (await db.history.toArray()).filter((r) => isCurrentProfile(r.profileId, profileId));
  const progRows = (await db.progress.toArray()).filter((r) => isCurrentProfile(r.profileId, profileId));
  await Promise.all([
    db.history.bulkDelete(histRows.map((r) => r.id)),
    db.progress.bulkDelete(progRows.map((r) => r.key)),
    ...histRows.map((r) => recordTombstone(r.id, 'history', profileId)),
  ]);
}

export function progressKeyOf(
  sourceKey: string,
  vodId: string,
  episodeIndex: number,
  profileId = activeProfileId
): string {
  const base = `${sourceKey}_${vodId}_${episodeIndex}`;
  return profileId === DEFAULT_PROFILE_ID ? base : `${profileId}:${base}`;
}

export async function saveProgress(sourceKey: string, vodId: string, episodeIndex: number, position: number, duration: number): Promise<void> {
  if (!duration || position < 1) return;
  const profileId = activeProfileId;
  await db.progress.put({
    key: progressKeyOf(sourceKey, vodId, episodeIndex, profileId),
    profileId,
    position,
    duration,
    updatedAt: Date.now(),
  });
}

export async function clearProgress(sourceKey: string, vodId: string, episodeIndex: number): Promise<void> {
  await db.progress.delete(progressKeyOf(sourceKey, vodId, episodeIndex));
}

export async function getProfileHistory(limit = MAX_HISTORY, profileId = activeProfileId): Promise<HistoryEntry[]> {
  const rows = await db.history.orderBy('timestamp').reverse().toArray();
  return rows.filter((r) => isCurrentProfile(r.profileId, profileId)).slice(0, limit);
}

// —— 我的片库（在看 / 想看 / 已看） ——

export async function getProfileLibrary(profileId = activeProfileId): Promise<LibraryEntry[]> {
  const rows = await db.library.where('profileId').equals(profileId).toArray();
  return rows.sort((a, b) => b.updatedAt - a.updatedAt);
}

export async function getLibraryEntry(
  sourceKey: string,
  vodId: string,
  profileId = activeProfileId
): Promise<LibraryEntry | undefined> {
  return db.library.get(libraryIdOf(sourceKey, vodId, profileId));
}

export async function upsertLibraryEntry(
  input: Omit<LibraryEntry, 'id' | 'profileId' | 'addedAt' | 'updatedAt'> & {
    profileId?: string;
    addedAt?: number;
  }
): Promise<LibraryEntry> {
  const profileId = input.profileId || activeProfileId;
  const id = libraryIdOf(input.sourceKey, input.vodId, profileId);
  const existing = await db.library.get(id);
  const now = Date.now();
  const next: LibraryEntry = {
    ...existing,
    ...input,
    id,
    profileId,
    antiSpoiler:
      input.antiSpoiler ?? existing?.antiSpoiler ?? (input.status === 'watching' ? true : existing?.antiSpoiler ?? false),
    addedAt: existing?.addedAt ?? input.addedAt ?? now,
    updatedAt: now,
  };
  await db.library.put(next);
  await clearTombstone(id);
  return next;
}

export async function removeLibraryEntry(
  sourceKey: string,
  vodId: string,
  profileId = activeProfileId
): Promise<LibraryEntry | undefined> {
  const id = libraryIdOf(sourceKey, vodId, profileId);
  const existing = await db.library.get(id);
  if (!existing) return undefined;
  await db.library.delete(id);
  await recordTombstone(id, 'library', profileId);
  return existing;
}

export async function restoreLibraryEntry(entry: LibraryEntry): Promise<void> {
  await db.library.put({ ...entry, updatedAt: Date.now() });
  await clearTombstone(entry.id);
}

// —— 自定义片单 ——

export async function getProfileCollections(profileId = activeProfileId): Promise<CollectionEntry[]> {
  const rows = await db.collections.where('profileId').equals(profileId).toArray();
  return rows.sort((a, b) => b.updatedAt - a.updatedAt);
}

export async function createCollection(
  name: string,
  description?: string,
  profileId = activeProfileId
): Promise<CollectionEntry> {
  const now = Date.now();
  const id = `${profileId}:col_${now}_${Math.random().toString(36).slice(2, 8)}`;
  const entry: CollectionEntry = {
    id,
    profileId,
    name: name.trim() || '未命名片单',
    description: description?.trim() || undefined,
    items: [],
    createdAt: now,
    updatedAt: now,
  };
  await db.collections.put(entry);
  return entry;
}

export async function updateCollection(
  id: string,
  patch: Partial<Pick<CollectionEntry, 'name' | 'description' | 'items' | 'shareToken' | 'shareHasPassword'>>
): Promise<CollectionEntry | undefined> {
  const existing = await db.collections.get(id);
  if (!existing) return undefined;
  const next: CollectionEntry = {
    ...existing,
    ...patch,
    updatedAt: Date.now(),
  };
  await db.collections.put(next);
  return next;
}

export async function addItemToCollection(collectionId: string, item: Omit<CollectionItem, 'addedAt'>): Promise<CollectionEntry | undefined> {
  const existing = await db.collections.get(collectionId);
  if (!existing) return undefined;
  const dup = existing.items.some((x) => x.sourceKey === item.sourceKey && x.vodId === item.vodId);
  if (dup) return existing;
  const next: CollectionEntry = {
    ...existing,
    items: [{ ...item, addedAt: Date.now() }, ...existing.items],
    updatedAt: Date.now(),
  };
  await db.collections.put(next);
  return next;
}

export async function removeItemFromCollection(
  collectionId: string,
  sourceKey: string,
  vodId: string
): Promise<CollectionEntry | undefined> {
  const existing = await db.collections.get(collectionId);
  if (!existing) return undefined;
  const next: CollectionEntry = {
    ...existing,
    items: existing.items.filter((x) => !(x.sourceKey === sourceKey && x.vodId === vodId)),
    updatedAt: Date.now(),
  };
  await db.collections.put(next);
  return next;
}

export async function removeCollection(id: string): Promise<CollectionEntry | undefined> {
  const existing = await db.collections.get(id);
  if (!existing) return undefined;
  await db.collections.delete(id);
  await recordTombstone(id, 'collections', existing.profileId);
  return existing;
}

export async function restoreCollection(entry: CollectionEntry): Promise<void> {
  await db.collections.put({ ...entry, updatedAt: Date.now() });
  await clearTombstone(entry.id);
}

// —— 时间轴高光书签（个人影记） ——

export async function getProfileBookmarks(profileId = activeProfileId): Promise<BookmarkEntry[]> {
  const rows = await db.bookmarks.where('profileId').equals(profileId).toArray();
  return rows.sort((a, b) => b.createdAt - a.createdAt);
}

export async function addBookmark(
  input: Omit<BookmarkEntry, 'id' | 'profileId' | 'createdAt' | 'updatedAt'> & { profileId?: string }
): Promise<BookmarkEntry> {
  const profileId = input.profileId || activeProfileId;
  const now = Date.now();
  const id = `${profileId}:bm_${now}_${Math.random().toString(36).slice(2, 8)}`;
  const entry: BookmarkEntry = {
    ...input,
    id,
    profileId,
    createdAt: now,
    updatedAt: now,
  };
  await db.bookmarks.put(entry);
  return entry;
}

export async function removeBookmark(id: string): Promise<BookmarkEntry | undefined> {
  const existing = await db.bookmarks.get(id);
  if (!existing) return undefined;
  await db.bookmarks.delete(id);
  await recordTombstone(id, 'bookmarks', existing.profileId);
  return existing;
}

export async function restoreBookmark(entry: BookmarkEntry): Promise<void> {
  await db.bookmarks.put({ ...entry, updatedAt: Date.now() });
  await clearTombstone(entry.id);
}

export async function addSearchHistory(text: string): Promise<void> {
  const t = text.trim().slice(0, 50);
  if (!t) return;
  await db.searchHistory.put({ text: t, timestamp: Date.now() });
  const count = await db.searchHistory.count();
  if (count > MAX_SEARCH_HISTORY) {
    const oldest = await db.searchHistory.orderBy('timestamp').limit(count - MAX_SEARCH_HISTORY).toArray();
    await db.searchHistory.bulkDelete(oldest.map((o) => o.text));
  }
}

export async function removeSearchHistory(text: string): Promise<void> {
  await db.searchHistory.delete(text);
}

export async function clearSearchHistory(): Promise<void> {
  await db.searchHistory.clear();
}

/** 撤销「清空搜索记录」：按原时间戳回填，保持原有顺序 */
export async function restoreSearchHistory(entries: SearchHistoryEntry[]): Promise<void> {
  if (entries.length === 0) return;
  await db.searchHistory.bulkPut(entries);
}

// —— 直播测活缓存（TTL 过滤由调用方负责，本层只管存取） ——

export async function loadLiveProbeResults(): Promise<Record<string, LiveProbeEntry>> {
  const rows = await db.liveProbe.toArray();
  const out: Record<string, LiveProbeEntry> = {};
  for (const r of rows) out[r.url] = r;
  return out;
}

export async function saveLiveProbeResults(entries: Record<string, LiveProbeEntry>): Promise<void> {
  const rows = Object.entries(entries).map(([url, e]) => ({ ...e, url }));
  if (rows.length > 0) await db.liveProbe.bulkPut(rows);
}

export async function clearLiveProbeResultsDb(): Promise<void> {
  await db.liveProbe.clear();
}

// —— 配置导入导出（兼容旧版 LibreTV-Settings JSON 结构的导出格式） ——

export async function exportConfig(): Promise<string> {
  // 导出前 flush：把节流缓冲中的最新设置落盘，避免导出的是 800ms 前的旧快照
  flushPendingPersist();
  const profileId = activeProfileId;
  const [history, progress, library, collections, bookmarks] = await Promise.all([
    getProfileHistory(MAX_HISTORY, profileId),
    db.progress.toArray().then((rows) => rows.filter((r) => isCurrentProfile(r.profileId, profileId))),
    getProfileLibrary(profileId),
    getProfileCollections(profileId),
    getProfileBookmarks(profileId),
  ]);
  const settings = localStorage.getItem(PERSIST_KEY);

  const data: Record<string, unknown> = {
    viewingHistory: JSON.stringify(history),
    progress: JSON.stringify(progress),
    library: JSON.stringify(library),
    collections: JSON.stringify(collections),
    bookmarks: JSON.stringify(bookmarks),
  };
  if (settings) data[PERSIST_KEY] = settings;

  return JSON.stringify({
    name: 'LibreTV-Settings',
    time: Date.now().toString(),
    cfgVer: '2.1.0',
    data,
  });
}

export async function importConfig(content: string): Promise<void> {
  const config = JSON.parse(content) as {
    name?: string;
    data?: Record<string, string>;
  };
  if (config.name !== 'LibreTV-Settings') throw new Error('配置文件格式不正确');
  const data = config.data || {};
  const profileId = activeProfileId;

  if (typeof data[PERSIST_KEY] === 'string') {
    // 关键：先 flush 节流缓冲中的旧状态再写导入配置，否则缓冲会在
    // 之后 flush 时用导入前的旧状态覆盖刚写入的配置（导入静默丢失）
    flushPendingPersist();
    localStorage.setItem(PERSIST_KEY, data[PERSIST_KEY]);
  }

  if (typeof data['viewingHistory'] === 'string') {
    // 兼容新版 HistoryEntry 与旧版（sourceCode + vod_id）结构
    const legacy = JSON.parse(data['viewingHistory']) as Record<string, unknown>[];
    for (const item of legacy.slice(0, MAX_HISTORY)) {
      const sourceKey = String(item.sourceKey || item.sourceCode || item.sourceName || '');
      const vodId = String(item.vodId || item.vod_id || '');
      const title = String(item.title || '未知视频');
      if (!sourceKey || !vodId) continue;
      const totalEpisodes =
        typeof item.totalEpisodes === 'number'
          ? item.totalEpisodes
          : Array.isArray(item.episodes)
            ? item.episodes.length
            : 0;
      await upsertHistory({
        profileId,
        sourceKey,
        sourceUrl: typeof item.sourceUrl === 'string' ? item.sourceUrl : undefined,
        vodId,
        title,
        pic: typeof item.pic === 'string' ? item.pic : undefined,
        episodeIndex: typeof item.episodeIndex === 'number' ? item.episodeIndex : 0,
        totalEpisodes,
        playbackPosition: typeof item.playbackPosition === 'number' ? item.playbackPosition : 0,
        duration: typeof item.duration === 'number' ? item.duration : 0,
        timestamp: typeof item.timestamp === 'number' ? item.timestamp : Date.now(),
      });
    }
  }

  if (typeof data['progress'] === 'string') {
    const rows = JSON.parse(data['progress']) as ProgressEntry[];
    if (Array.isArray(rows)) {
      await db.progress.bulkPut(
        rows.map((r) => ({ ...r, profileId }))
      );
    }
  }

  if (typeof data['library'] === 'string') {
    const rows = JSON.parse(data['library']) as LibraryEntry[];
    if (Array.isArray(rows)) {
      await db.library.bulkPut(
        rows.map((r) => ({
          ...r,
          profileId,
          id: libraryIdOf(r.sourceKey, r.vodId, profileId),
        }))
      );
    }
  }

  if (typeof data['collections'] === 'string') {
    const rows = JSON.parse(data['collections']) as CollectionEntry[];
    if (Array.isArray(rows)) {
      await db.collections.bulkPut(rows.map((r) => ({ ...r, profileId })));
    }
  }

  if (typeof data['bookmarks'] === 'string') {
    const rows = JSON.parse(data['bookmarks']) as BookmarkEntry[];
    if (Array.isArray(rows)) {
      await db.bookmarks.bulkPut(rows.map((r) => ({ ...r, profileId })));
    }
  }
}

export type { SourceConfig };
