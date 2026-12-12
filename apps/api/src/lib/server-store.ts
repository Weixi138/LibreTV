/**
 * 服务端轻量持久化层（加密 JSON 原子落盘）—— 统一 barrel 入口。
 *
 * - 统一管理用户账号、设备会话、全局影视/短剧/直播源、AI 中转站池（Key 仅服务端加密存储，永不下发前端）、
 *   弹幕/字幕源、广告域名黑名单、求片/报修待办队列与出网代理配置。
 * - 100% 向下兼容 .env：未在后台显式覆盖的配置项自动回落到环境变量。
 *
 * 自 C-06 起实现按职责拆分为 `./server-store/` 下的无环子模块，本文件仅做符号重导出，
 * 对外导出签名与运行期行为与拆分前完全一致（调用方无需任何改动）：
 *
 *   types.ts    纯类型定义（零运行期代码，依赖图最底层）
 *   defaults.ts 默认配置工厂、归一化与环境变量回落解析
 *   storage.ts  磁盘读写、内存缓存与损坏文件保护性备份
 *   crypto.ts   AES-256-GCM 加解密、掩码与 scrypt 密码哈希
 *   sessions.ts 设备名解析与会话管理
 *   views.ts    脱敏视图转换、.env 兼容有效配置读取、待办与 AI 限额
 *   export.ts   一键脱敏导出
 */

export type {
  AdminLiveSource,
  AdminSubscription,
  AdminVodSource,
  AiPolicy,
  AiUsageState,
  AuthMode,
  DanmakuConfig,
  DanmakuProvider,
  DanmakuProviderType,
  FeedbackItem,
  InviteCodeRecord,
  PendingRegistration,
  PrivateMediaSource,
  ProxyConfig,
  PublicAiRelay,
  PublicDanmakuProvider,
  PublicPendingRegistration,
  PublicPrivateMediaSource,
  PublicRegistrationConfig,
  PublicUser,
  RegistrationConfig,
  RegistrationMode,
  ServerStoreData,
  SharedCollectionRecord,
  SiteConfig,
  StoredAiRelay,
  StoredSession,
  StoredUser,
  SubtitleSource,
  UserRole,
} from './server-store/types';

export type { SessionRecordParams } from './server-store/sessions';

export {
  createDefaultRegistrationConfig,
  createDefaultSiteConfig,
  createDefaultSourceMonitorConfig,
  getFallbackDanmakuApiUrl,
  normalizeSourceMonitorConfig,
} from './server-store/defaults';

export {
  readServerStore,
  resetServerStoreCache,
  updateServerStore,
  writeServerStore,
} from './server-store/storage';

export {
  decryptApiKey,
  encryptApiKey,
  hashUserPassword,
  maskApiKey,
  verifyUserPassword,
} from './server-store/crypto';

export {
  appendSessionToDraft,
  isSessionRevokedInStore,
  parseDeviceName,
  recordSession,
  revokeSessionById,
} from './server-store/sessions';

export {
  addFeedbackItem,
  checkMemberAiQuota,
  getAllAdminAnnouncements,
  getAllAdminLiveSources,
  getAllAdminVodSources,
  getEffectiveDanmakuProviders,
  getEffectiveImageMode,
  getEffectiveLiveSources,
  getEffectivePrivateSources,
  getEffectiveRecommendSource,
  getEffectiveSubscriptions,
  getEffectiveVodSources,
  getPublicAnnouncements,
  getPublicRegistrationConfig,
  getPublicSiteConfig,
  isAuthConfiguredInStore,
  isLegacyClientSourcesAllowed,
  recordAiUsage,
  toPublicAiRelay,
  toPublicDanmakuProvider,
  toPublicPrivateSource,
  toPublicUser,
  toPublicVodSource,
} from './server-store/views';

export { exportSanitizedConfig } from './server-store/export';
