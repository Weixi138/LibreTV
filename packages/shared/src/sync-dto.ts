/** 同步与分享接口所需的最小数据契约，避免后端依赖前端 Dexie 模型。 */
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
