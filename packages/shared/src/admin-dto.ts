/**
 * 前后端共享的管理后台公开/脱敏 DTO 唯一真相源（纯类型，零运行时代码）。
 *
 * 严格约束：本文件仅包含可安全下发至前端的公开或脱敏接口契约，
 * 严禁定义任何服务端持久化存储类型、密码哈希、加密密钥或自定义请求头凭据。
 */
import type {
  AdminVodSource,
  DanmakuProviderType,
  LiveSourceConfig,
  RegistrationMode,
  SourceClassificationSuggestion,
  SourceMonitorConfig,
  SourceMonitorRecord,
} from './types';

export type {
  AdminVodSource,
  DanmakuProviderType,
  LiveSourceConfig,
  RegistrationMode,
  SourceClassificationSuggestion,
  SourceMonitorConfig,
  SourceMonitorRecord,
};

export type UserRole = 'admin' | 'member';
export type AuthMode = 'single' | 'multi';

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

export interface AdminLiveSource extends LiveSourceConfig {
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

/** 脱敏后的弹幕源视图：仅含公开字段与掩码，永不下发服务端凭据 */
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

export interface PublicDanmakuConfig {
  providers: PublicDanmakuProvider[];
  blockedWords: string[];
  subtitleSources: SubtitleSource[];
  /** 部署环境注入的 dandan-compat 回落地址（如 docker-compose 内置的 danmu-api 侧车） */
  fallbackUrl?: string;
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

/** 待审申请的公开下发视图：不含任何密码哈希 */
export interface PublicPendingRegistration {
  id: string;
  username: string;
  displayName: string;
  reason?: string;
  ip: string;
  createdAt: number;
}

export interface PublicRegistrationConfig {
  mode: RegistrationMode;
  defaultTeenMode: boolean;
  maxUsers: number;
  requireReason: boolean;
  inviteCodes: InviteCodeRecord[];
  pendingRegistrations: PublicPendingRegistration[];
}
