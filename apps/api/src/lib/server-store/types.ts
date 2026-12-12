/**
 * server-store 子模块：纯类型定义（零运行期代码）。
 *
 * 本文件只允许出现 `type` / `interface` 与 `import type`，
 * 不依赖任何同级子模块，位于依赖图最底层，供其余子模块单向引用。
 *
 * 公开/脱敏管理后台 DTO 统一从 `@libretv/shared/admin-dto` 导入并重导出；
 * 本文件仅定义服务端专有的持久化存储类型（含密文/密码哈希等敏感字段）。
 */
import type { AnnouncementItem } from '@libretv/shared';
import type {
  AdminLiveSource,
  AdminSubscription,
  AdminVodSource,
  AiPolicy,
  AiUsageState,
  AuthMode,
  DanmakuProviderType,
  FeedbackItem,
  InviteCodeRecord,
  ProxyConfig,
  PublicAiRelay,
  PublicDanmakuConfig,
  PublicDanmakuProvider,
  PublicPendingRegistration,
  PublicPrivateMediaSource,
  PublicRegistrationConfig,
  PublicUser,
  RegistrationMode,
  SiteConfig,
  SourceMonitorConfig,
  SourceMonitorRecord,
  SubtitleSource,
  UserRole,
} from '@libretv/shared/admin-dto';
import type { CollectionItem } from '@libretv/shared/sync-dto';
import type { UserSyncPayload } from '@libretv/shared/sync';

export type {
  AdminLiveSource,
  AdminSubscription,
  AdminVodSource,
  AiPolicy,
  AiUsageState,
  AuthMode,
  DanmakuProviderType,
  FeedbackItem,
  InviteCodeRecord,
  ProxyConfig,
  PublicAiRelay,
  PublicDanmakuConfig,
  PublicDanmakuProvider,
  PublicPendingRegistration,
  PublicPrivateMediaSource,
  PublicRegistrationConfig,
  PublicUser,
  RegistrationMode,
  SiteConfig,
  SubtitleSource,
  UserRole,
};

export interface StoredUser {
  id: string;
  username: string;
  displayName: string;
  role: UserRole;
  passwordHash: string;
  teenMode: boolean;
  disabled: boolean;
  createdAt: number;
  lastLoginAt?: number;
}

export interface StoredSession {
  id: string;
  userId: string;
  username: string;
  displayName: string;
  role: UserRole;
  teenMode: boolean;
  deviceName: string;
  userAgent: string;
  ip: string;
  createdAt: number;
  lastActiveAt: number;
  expiresAt: number;
  revoked: boolean;
}

export interface PrivateMediaSource {
  key: string;
  name: string;
  type: 'alist' | 'webdav';
  baseUrl: string;
  rootPath: string;
  username?: string;
  secretEncrypted?: string;
  secretMasked?: string;
  enabled: boolean;
  latencyMs?: number;
  lastCheckedAt?: number;
  lastOk?: boolean;
  lastError?: string;
}

export interface StoredAiRelay {
  id: string;
  name: string;
  baseUrl: string;
  apiKeyEncrypted: string;
  apiKeyMasked: string;
  models: string[];
  defaultModel: string;
  enabled: boolean;
  isPrimary: boolean;
  priority: number;
  latencyMs?: number;
  lastCheckedAt?: number;
  lastOk?: boolean;
  lastError?: string;
}

export interface DanmakuProvider {
  id: string;
  name: string;
  /** 协议类型：弹弹play 兼容（自建 danmu_api）/ 通用 URL 模板 / B站 XML 直链 */
  type: DanmakuProviderType;
  url: string;
  /** 弹弹play 兼容源的可选鉴权（AppId 可明文，AppSecret 仅加密存储） */
  appId?: string;
  appSecretEncrypted?: string;
  appSecretMasked?: string;
  /** 可选自定义请求头（如 Token），仅服务端使用 */
  headers?: Record<string, string>;
  /** 越小越优先 */
  priority: number;
  enabled: boolean;
  lastCheckedAt?: number;
  lastOk?: boolean;
  lastCount?: number;
  latencyMs?: number;
  lastError?: string;
}

export interface DanmakuConfig {
  providers: DanmakuProvider[];
  blockedWords: string[];
  subtitleSources: SubtitleSource[];
}

export interface SharedCollectionRecord {
  token: string;
  ownerUserId: string;
  ownerName: string;
  name: string;
  description?: string;
  items: CollectionItem[];
  passwordHash?: string;
  createdAt: number;
  updatedAt: number;
}

export interface PendingRegistration {
  id: string;
  username: string;
  displayName: string;
  passwordHash: string;
  reason?: string;
  ip: string;
  createdAt: number;
}

export interface RegistrationConfig {
  mode: RegistrationMode;
  defaultTeenMode: boolean;
  /** 0 = 不限 */
  maxUsers: number;
  requireReason: boolean;
  inviteCodes: InviteCodeRecord[];
  pendingRegistrations: PendingRegistration[];
}

export interface ServerStoreData {
  version: 1;
  instanceSecret: string;
  authMode: AuthMode;
  users: StoredUser[];
  sessions: StoredSession[];
  sourcesConfigured: boolean;
  sources: AdminVodSource[];
  liveSourcesConfigured: boolean;
  liveSources: AdminLiveSource[];
  privateSources: PrivateMediaSource[];
  subscriptionsConfigured: boolean;
  subscriptions: AdminSubscription[];
  aiRelays: StoredAiRelay[];
  aiPolicy: AiPolicy;
  aiUsage: AiUsageState;
  danmakuConfig: DanmakuConfig;
  adBlacklist: string[];
  feedbackQueue: FeedbackItem[];
  proxyConfig: ProxyConfig;
  siteConfig: SiteConfig;
  /** 公告系统 2.0：由后台统一维护，前台仅接收当前生效项 */
  announcements: AnnouncementItem[];
  /** 兼容开关：默认关闭，禁止前端提交任意外部源 URL */
  legacyAllowClientSources: boolean;
  /** 后台自动巡检策略与最近 20 条快照 */
  sourceMonitorConfig: SourceMonitorConfig;
  sourceMonitorHistory: SourceMonitorRecord[];
  registrationConfig: RegistrationConfig;
  userSyncData?: Record<string, UserSyncPayload>;
  sharedCollections?: Record<string, SharedCollectionRecord>;
}
