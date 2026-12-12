/**
 * server-store 子模块：纯类型定义（零运行期代码）。
 *
 * 本文件只允许出现 `type` / `interface` 与 `import type`，
 * 不依赖任何同级子模块，位于依赖图最底层，供其余子模块单向引用。
 */
import type {
  AdminVodSource as SharedAdminVodSource,
  AnnouncementItem,
  DanmakuProviderType as SharedDanmakuProviderType,
  SourceMonitorConfig,
  SourceMonitorRecord,
} from '@libretv/shared';
import type { LiveSourceConfig } from '../types';
import type { CollectionItem } from '@libretv/shared/sync-dto';
import type { UserSyncPayload } from '@libretv/shared/sync';

export type UserRole = 'admin' | 'member';
export type AuthMode = 'single' | 'multi';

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

export interface PublicUser {
  id: string;
  username: string;
  displayName: string;
  role: UserRole;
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

/** 后台播放源模型：以 packages/shared 中的六分类模型为唯一真相源 */
export type AdminVodSource = SharedAdminVodSource;

export interface AdminLiveSource extends LiveSourceConfig {
  enabled: boolean;
  latencyMs?: number;
  lastCheckedAt?: number;
  lastOk?: boolean;
  lastError?: string;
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

export interface PublicPrivateMediaSource {
  key: string;
  name: string;
  type: 'alist' | 'webdav';
  baseUrl: string;
  rootPath: string;
  username?: string;
  secretMasked?: string;
  hasSecret: boolean;
  enabled: boolean;
  latencyMs?: number;
  lastCheckedAt?: number;
  lastOk?: boolean;
  lastError?: string;
}

export interface AdminSubscription {
  url: string;
  name?: string;
  refreshDays?: number;
  enabled: boolean;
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

/** 脱敏后的 AI 中转站视图（严禁包含明文或加密 Key） */
export interface PublicAiRelay {
  id: string;
  name: string;
  baseUrl: string;
  apiKeyMasked: string;
  hasKey: boolean;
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

export interface AiPolicy {
  memberDailyLimit: number;
  allowMemberOwnKey: boolean;
  hideServerKey: boolean;
  /** 仅管理员可追加的合规观影偏好指令，永不覆盖服务端核心安全边界锁 */
  extraCinemaPrompt?: string;
  /** 越狱/非法场景拦截累计次数 */
  blockedAttempts: number;
}

export interface AiUsageState {
  date: string;
  totalCalls: number;
  totalTokens: number;
  byUser: Record<string, { calls: number; tokens: number }>;
}

export type DanmakuProviderType = SharedDanmakuProviderType;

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

/** 脱敏后的弹幕源视图：永不下发 appSecretEncrypted / headers 明文凭据 */
export interface PublicDanmakuProvider {
  id: string;
  name: string;
  type: DanmakuProviderType;
  url: string;
  appId?: string;
  appSecretMasked?: string;
  hasSecret: boolean;
  priority: number;
  enabled: boolean;
  lastCheckedAt?: number;
  lastOk?: boolean;
  lastCount?: number;
  latencyMs?: number;
  lastError?: string;
}

export interface SubtitleSource {
  id: string;
  name: string;
  url: string;
  enabled: boolean;
}

export interface DanmakuConfig {
  providers: DanmakuProvider[];
  blockedWords: string[];
  subtitleSources: SubtitleSource[];
}

export interface FeedbackItem {
  id: string;
  type: 'request' | 'repair';
  title: string;
  detail: string;
  sourceKey?: string;
  submittedBy: string;
  status: 'pending' | 'resolved' | 'dismissed';
  adminNote?: string;
  createdAt: number;
  updatedAt: number;
}

export interface ProxyConfig {
  upstreamProxy: string;
  noProxy: string;
  imageMode: 'direct' | 'proxy' | null;
  recommendSource: 'douban' | 'bangumi' | 'hot-list' | null;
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

// —— 网站管理 ——

export interface SiteConfig {
  siteName: string;
  siteSubtitle: string;
  siteDescription: string;
  logoUrl: string;
  faviconUrl: string;
  announcementEnabled: boolean;
  announcementText: string;
  announcementType: 'info' | 'warning';
  footerText: string;
  icpRecord: string;
  hideGithubLink: boolean;
  defaultTheme: 'light' | 'dark' | 'system';
  disableContextMenu: boolean;
  /** 输入框 / 文本域是否允许右键粘贴 */
  allowInputContextMenu: boolean;
  maintenanceMode: boolean;
  maintenanceMessage: string;
}

// —— 注册管理 ——

export type RegistrationMode = 'closed' | 'invite' | 'approval' | 'open';

export interface InviteCodeRecord {
  code: string;
  note?: string;
  maxUses: number;
  usedCount: number;
  expiresAt?: number;
  disabled: boolean;
  createdBy: string;
  createdAt: number;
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

/** 待审申请的下发视图：永不下发 passwordHash */
export type PublicPendingRegistration = Omit<PendingRegistration, 'passwordHash'>;

export interface PublicRegistrationConfig {
  mode: RegistrationMode;
  defaultTeenMode: boolean;
  maxUsers: number;
  requireReason: boolean;
  inviteCodes: InviteCodeRecord[];
  pendingRegistrations: PublicPendingRegistration[];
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
