import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import type {
  AdminVodSource as SharedAdminVodSource,
  AnnouncementItem,
  DanmakuProviderType as SharedDanmakuProviderType,
  SourceMonitorConfig,
  SourceMonitorRecord,
} from '@libretv/shared';
import { normalizeVodSourceCategory } from '@libretv/shared';
import type { LiveSourceConfig } from './types';
import type { CollectionItem } from './db';
import type { UserSyncPayload } from './sync';
import { getEnvImageMode } from './env-image-mode';
import { getEnvLiveSources } from './env-live-sources';
import { getEnvRecommendSource } from './env-recommend-source';
import { getEnvSources } from './env-sources';
import { getEnvSubscriptions } from './env-subscriptions';

/**
 * 服务端轻量持久化层（加密 JSON 原子落盘）：
 * - 统一管理用户账号、设备会话、全局影视/短剧/直播源、AI 中转站池（Key 仅服务端加密存储，永不下发前端）、
 *   弹幕/字幕源、广告域名黑名单、求片/报修待办队列与出网代理配置。
 * - 100% 向下兼容 .env：未在后台显式覆盖的配置项自动回落到环境变量。
 */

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

export function createDefaultSourceMonitorConfig(): SourceMonitorConfig {
  return {
    enabled: true,
    intervalMinutes: 60,
    failThreshold: 3,
    deepProbeM3u8: true,
    autoRecover: true,
  };
}

/** 后台策略只允许白名单值，避免持久化异常数据 */
export function normalizeSourceMonitorConfig(raw: Partial<SourceMonitorConfig> | undefined): SourceMonitorConfig {
  const def = createDefaultSourceMonitorConfig();
  if (!raw || typeof raw !== 'object') return def;
  const intervals: SourceMonitorConfig['intervalMinutes'][] = [15, 30, 60, 180, 360];
  const threshold = Number(raw.failThreshold);
  return {
    enabled: typeof raw.enabled === 'boolean' ? raw.enabled : def.enabled,
    intervalMinutes: intervals.includes(raw.intervalMinutes as SourceMonitorConfig['intervalMinutes'])
      ? (raw.intervalMinutes as SourceMonitorConfig['intervalMinutes'])
      : def.intervalMinutes,
    failThreshold: Number.isFinite(threshold) ? Math.min(20, Math.max(1, Math.round(threshold))) : def.failThreshold,
    deepProbeM3u8: typeof raw.deepProbeM3u8 === 'boolean' ? raw.deepProbeM3u8 : def.deepProbeM3u8,
    autoRecover: typeof raw.autoRecover === 'boolean' ? raw.autoRecover : def.autoRecover,
  };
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

const MAX_SESSIONS = 200;
const MAX_FEEDBACK = 300;

function todayDateStr(): string {
  return new Date().toISOString().slice(0, 10);
}

function getDataDir(): string {
  return process.env.LIBRETV_DATA_DIR?.trim() || path.join(process.cwd(), 'data');
}

function getStorePath(): string {
  return path.join(getDataDir(), 'libretv-store.json');
}

export function createDefaultSiteConfig(): SiteConfig {
  return {
    siteName: 'LibreTV',
    siteSubtitle: '纯净私人影院',
    siteDescription: '免费在线视频聚合搜索与私人影院',
    logoUrl: '',
    faviconUrl: '',
    announcementEnabled: false,
    announcementText: '',
    announcementType: 'info',
    footerText: '',
    icpRecord: '',
    hideGithubLink: false,
    defaultTheme: 'light',
    disableContextMenu: true,
    allowInputContextMenu: true,
    maintenanceMode: false,
    maintenanceMessage: '影院正在维护中，请稍后再来。',
  };
}

export function createDefaultRegistrationConfig(): RegistrationConfig {
  return {
    mode: 'closed',
    defaultTeenMode: false,
    maxUsers: 0,
    requireReason: false,
    inviteCodes: [],
    pendingRegistrations: [],
  };
}

function createDefaultStore(): ServerStoreData {
  return {
    version: 1,
    instanceSecret: crypto.randomBytes(32).toString('hex'),
    authMode: 'single',
    users: [],
    sessions: [],
    sourcesConfigured: false,
    sources: [],
    liveSourcesConfigured: false,
    liveSources: [],
    privateSources: [],
    subscriptionsConfigured: false,
    subscriptions: [],
    aiRelays: [],
    aiPolicy: {
      memberDailyLimit: 50,
      allowMemberOwnKey: true,
      hideServerKey: true,
      extraCinemaPrompt: '',
      blockedAttempts: 0,
    },
    aiUsage: {
      date: todayDateStr(),
      totalCalls: 0,
      totalTokens: 0,
      byUser: {},
    },
    danmakuConfig: {
      providers: [
        {
          id: 'zxz-danmuku-public',
          name: '公共弹幕库 (danmu.zxz.ee)',
          type: 'zxz-danmuku',
          url: 'https://danmu.zxz.ee/',
          priority: 10,
          enabled: true,
        },
        {
          id: 'dandan-compat',
          name: '自建弹弹play 兼容源（danmu_api）',
          type: 'dandan-compat',
          url: '',
          priority: 20,
          enabled: true,
        },
      ],
      blockedWords: [],
      subtitleSources: [
        { id: 'assrt', name: '伪射手字幕', url: 'https://assrt.net', enabled: true },
      ],
    },
    adBlacklist: [],
    feedbackQueue: [],
    proxyConfig: {
      upstreamProxy: '',
      noProxy: '',
      imageMode: null,
      recommendSource: null,
    },
    siteConfig: createDefaultSiteConfig(),
    announcements: [],
    legacyAllowClientSources: false,
    sourceMonitorConfig: createDefaultSourceMonitorConfig(),
    sourceMonitorHistory: [],
    registrationConfig: createDefaultRegistrationConfig(),
    userSyncData: {},
    sharedCollections: {},
  };
}

let cachedPath: string | null = null;
let cachedStore: ServerStoreData | null = null;

/** 旧配置兼容：补齐 type / priority / enabled 等新字段，丢弃空壳占位源 */
function normalizeDanmakuProvider(raw: DanmakuProvider, index: number): DanmakuProvider {
  const type: DanmakuProviderType =
    raw.type === 'direct-template' || raw.type === 'xml-url' || raw.type === 'zxz-danmuku'
      ? raw.type
      : 'dandan-compat';
  return {
    id: raw.id?.trim() || `dm_${index}`,
    name: typeof raw.name === 'string' && raw.name.trim() ? raw.name.trim() : `弹幕源 ${index + 1}`,
    type,
    url: typeof raw.url === 'string' ? raw.url.trim() : '',
    appId: raw.appId?.trim() || undefined,
    appSecretEncrypted: raw.appSecretEncrypted || undefined,
    appSecretMasked: raw.appSecretMasked || undefined,
    headers: raw.headers && typeof raw.headers === 'object' ? raw.headers : undefined,
    priority: Number.isFinite(raw.priority) ? Number(raw.priority) : index * 10,
    enabled: raw.enabled !== false,
    lastCheckedAt: raw.lastCheckedAt,
    lastOk: raw.lastOk,
    lastCount: raw.lastCount,
    latencyMs: raw.latencyMs,
    lastError: raw.lastError,
  };
}

export function toPublicDanmakuProvider(p: DanmakuProvider): PublicDanmakuProvider {
  return {
    id: p.id,
    name: p.name,
    type: p.type,
    url: p.url,
    appId: p.appId,
    appSecretMasked: p.appSecretMasked,
    hasSecret: Boolean(p.appSecretEncrypted),
    priority: p.priority,
    enabled: p.enabled,
    lastCheckedAt: p.lastCheckedAt,
    lastOk: p.lastOk,
    lastCount: p.lastCount,
    latencyMs: p.latencyMs,
    lastError: p.lastError,
  };
}

/**
 * 内部弹幕聚合侧车（danmu_api）地址回落。
 *
 * 后台从未填写过 `dandan-compat` 地址时，读取 `DEFAULT_DANMAKU_API_URL`、
 * 再退到 `DANMAKU_INTERNAL_URL`（docker-compose 注入的 `http://danmu-api:9321`），
 * 让 `docker compose up -d` 之后无需任何手工配置就能命中腾讯视频/爱奇艺/优酷/
 * 芒果TV/B站的全网弹幕。非 http(s) 值一律忽略，避免把脏配置当接口地址用。
 */
export function getFallbackDanmakuApiUrl(): string {
  const raw = (process.env.DEFAULT_DANMAKU_API_URL || process.env.DANMAKU_INTERNAL_URL || '').trim();
  return /^https?:\/\//i.test(raw) ? raw : '';
}

/**
 * 取「实际生效」的弹幕源列表：仅对 `url` 为空的 dandan-compat 源注入环境变量回落地址。
 *
 * 刻意不写回 `data/libretv-store.json`：部署地址属于运行环境事实，不该固化成用户配置，
 * 换机器或调整 compose 后仍能自动跟随；后台表单里留空也依然表示「跟随部署环境」。
 */
export function getEffectiveDanmakuProviders(
  store: ServerStoreData = readServerStore()
): DanmakuProvider[] {
  const providers = store.danmakuConfig?.providers ?? [];
  const fallback = getFallbackDanmakuApiUrl();
  if (!fallback) return providers;
  return providers.map((p) =>
    p.type === 'dandan-compat' && !(p.url || '').trim() ? { ...p, url: fallback } : p
  );
}

/** 测试用：清空内存缓存，确保切换 LIBRETV_DATA_DIR 后重新读取 */
export function resetServerStoreCache(): void {
  cachedPath = null;
  cachedStore = null;
}

function normalizeStore(raw: Partial<ServerStoreData>): ServerStoreData {
  const def = createDefaultStore();
  return {
    ...def,
    ...raw,
    version: 1,
    instanceSecret: typeof raw.instanceSecret === 'string' && raw.instanceSecret ? raw.instanceSecret : def.instanceSecret,
    authMode: raw.authMode === 'multi' ? 'multi' : 'single',
    users: Array.isArray(raw.users) ? raw.users : [],
    sessions: Array.isArray(raw.sessions) ? raw.sessions : [],
    sourcesConfigured: Boolean(raw.sourcesConfigured),
    sources: Array.isArray(raw.sources)
      ? raw.sources.map((s) => ({
          ...s,
          category: normalizeVodSourceCategory((s as { category?: unknown }).category),
          tags: Array.isArray(s.tags) ? s.tags : [],
          weight: Number.isFinite(s.weight) ? Math.min(100, Math.max(1, Number(s.weight))) : 50,
          healthScore: Number.isFinite(s.healthScore) ? Math.min(100, Math.max(0, Number(s.healthScore))) : 100,
        }))
      : [],
    liveSourcesConfigured: Boolean(raw.liveSourcesConfigured),
    liveSources: Array.isArray(raw.liveSources) ? raw.liveSources : [],
    privateSources: Array.isArray(raw.privateSources) ? raw.privateSources : [],
    subscriptionsConfigured: Boolean(raw.subscriptionsConfigured),
    subscriptions: Array.isArray(raw.subscriptions) ? raw.subscriptions : [],
    aiRelays: Array.isArray(raw.aiRelays) ? raw.aiRelays : [],
    aiPolicy: {
      ...def.aiPolicy,
      ...(raw.aiPolicy ?? {}),
    },
    aiUsage: raw.aiUsage && raw.aiUsage.date === todayDateStr()
      ? raw.aiUsage
      : { date: todayDateStr(), totalCalls: 0, totalTokens: 0, byUser: {} },
    danmakuConfig: {
      providers: (() => {
        const providers = Array.isArray(raw.danmakuConfig?.providers)
          ? raw.danmakuConfig.providers.map((p, i) => normalizeDanmakuProvider(p, i))
          : def.danmakuConfig.providers;
        // 旧版本可能持久化过空 providers：无人能收到弹幕且前台毫无提示，
        // 这里自动补回默认公共弹幕库，保证默认链路可用。
        return providers.length > 0 ? providers : def.danmakuConfig.providers;
      })(),
      blockedWords: Array.isArray(raw.danmakuConfig?.blockedWords) ? raw.danmakuConfig.blockedWords : [],
      subtitleSources: Array.isArray(raw.danmakuConfig?.subtitleSources) ? raw.danmakuConfig.subtitleSources : def.danmakuConfig.subtitleSources,
    },
    adBlacklist: Array.isArray(raw.adBlacklist) ? raw.adBlacklist : [],
    feedbackQueue: Array.isArray(raw.feedbackQueue) ? raw.feedbackQueue : [],
    proxyConfig: {
      ...def.proxyConfig,
      ...(raw.proxyConfig ?? {}),
    },
    announcements: (() => {
      const list = Array.isArray(raw.announcements)
        ? raw.announcements.filter((a) => a && typeof a.id === 'string' && typeof a.content === 'string')
        : [];
      if (
        list.length === 0 &&
        raw.siteConfig?.announcementEnabled &&
        typeof raw.siteConfig.announcementText === 'string' &&
        raw.siteConfig.announcementText.trim()
      ) {
        const now = Date.now();
        return [
          {
            id: 'legacy-migrated',
            title: raw.siteConfig.announcementType === 'warning' ? '站点警示' : '站点公告',
            content: raw.siteConfig.announcementText.trim(),
            level: raw.siteConfig.announcementType === 'warning' ? 'warning' : 'info',
            displayMode: 'banner',
            pinned: false,
            enabled: true,
            createdAt: now,
            updatedAt: now,
          } satisfies AnnouncementItem,
        ];
      }
      return list;
    })(),
    legacyAllowClientSources: raw.legacyAllowClientSources === true,
    sourceMonitorConfig: normalizeSourceMonitorConfig(raw.sourceMonitorConfig),
    sourceMonitorHistory: Array.isArray(raw.sourceMonitorHistory)
      ? raw.sourceMonitorHistory.slice(-20)
      : [],
    siteConfig: {
      ...def.siteConfig,
      ...(raw.siteConfig ?? {}),
      announcementType: raw.siteConfig?.announcementType === 'warning' ? 'warning' : 'info',
      defaultTheme:
        raw.siteConfig?.defaultTheme === 'dark' || raw.siteConfig?.defaultTheme === 'system'
          ? raw.siteConfig.defaultTheme
          : 'light',
    },
    registrationConfig: {
      ...def.registrationConfig,
      ...(raw.registrationConfig ?? {}),
      mode:
        raw.registrationConfig?.mode === 'invite' ||
        raw.registrationConfig?.mode === 'approval' ||
        raw.registrationConfig?.mode === 'open'
          ? raw.registrationConfig.mode
          : 'closed',
      inviteCodes: Array.isArray(raw.registrationConfig?.inviteCodes)
        ? raw.registrationConfig.inviteCodes
        : [],
      pendingRegistrations: Array.isArray(raw.registrationConfig?.pendingRegistrations)
        ? raw.registrationConfig.pendingRegistrations
        : [],
    },
    userSyncData: raw.userSyncData && typeof raw.userSyncData === 'object' ? raw.userSyncData : {},
    sharedCollections: raw.sharedCollections && typeof raw.sharedCollections === 'object' ? raw.sharedCollections : {},
  };
}

/**
 * 损坏 store 文件的保护性备份：把原始字节完整复制一份后再返回默认配置。
 * 备份失败（磁盘满 / 只读 / 权限异常）时直接抛出，阻止调用方继续走到写盘分支——
 * 否则下一次 writeServerStore 会用默认配置静默覆盖掉那份可能还能人工抢救的数据。
 */
function backupCorruptStore(filePath: string, cause: unknown): void {
  const backupPath = `${filePath}.corrupt.${Date.now()}.${crypto.randomUUID().slice(0, 8)}`;
  console.error(
    `[server-store] 配置文件解析失败，已停止使用并尝试备份：${filePath} → ${backupPath}`,
    cause instanceof Error ? cause.message : cause
  );
  try {
    // copyFileSync 逐字节复制，不经 JSON 解析，损坏内容原样留存便于人工恢复
    fs.copyFileSync(filePath, backupPath);
  } catch (err) {
    console.error(
      `[server-store] 损坏文件备份失败，已中止读取以避免后续写盘覆盖原始数据：${filePath}`,
      err instanceof Error ? err.message : err
    );
    throw err instanceof Error ? err : new Error('配置文件损坏且备份失败');
  }
  console.error(`[server-store] 已备份损坏配置到 ${backupPath}，本次以默认配置继续运行`);
}

export function readServerStore(): ServerStoreData {
  const filePath = getStorePath();
  if (cachedStore && cachedPath === filePath) {
    // 若跨天则重置每日用量统计
    if (cachedStore.aiUsage.date !== todayDateStr()) {
      cachedStore.aiUsage = { date: todayDateStr(), totalCalls: 0, totalTokens: 0, byUser: {} };
    }
    return cachedStore;
  }

  let loaded: ServerStoreData;
  if (fs.existsSync(filePath)) {
    // 文件存在时不能再让「解析失败」和「文件不存在」共用同一个 catch：
    // 那会把损坏文件静默当成空配置，下一次写盘就把用户数据整份覆盖掉。
    let text: string;
    try {
      text = fs.readFileSync(filePath, 'utf8');
    } catch (err) {
      // 读不动（权限 / 占用）也属于「有文件但取不到内容」，一律按损坏处理并抛出
      backupCorruptStore(filePath, err);
      throw err instanceof Error ? err : new Error('配置文件读取失败');
    }
    let parsed: unknown;
    let parseOk = true;
    try {
      parsed = JSON.parse(text);
    } catch (err) {
      parseOk = false;
      backupCorruptStore(filePath, err);
    }
    if (parseOk) {
      // 顶层必须是普通对象：null / 数组 / 字符串 / 数字 / 布尔都视为损坏，
      // 否则 normalizeStore 会把它们当空表补齐，等于静默丢数据
      const isPlainObject =
        typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed);
      if (isPlainObject) {
        loaded = normalizeStore(parsed as Partial<ServerStoreData>);
      } else {
        backupCorruptStore(filePath, new TypeError('配置文件顶层不是普通对象'));
        loaded = createDefaultStore();
      }
    } else {
      loaded = createDefaultStore();
    }
  } else {
    loaded = createDefaultStore();
  }

  cachedPath = filePath;
  cachedStore = loaded;
  return loaded;
}

export function writeServerStore(next: ServerStoreData): void {
  const filePath = getStorePath();
  const dir = path.dirname(filePath);
  fs.mkdirSync(dir, { recursive: true });
  // 同一进程内的多次落盘可能落在同一毫秒（bulk 导入、并发的多个 updateServerStore），
  // 只用 pid + 时间戳会撞名：后写入者覆盖前者的临时文件，rename 时内容还会串。
  // 补一枚 randomUUID 让每次落盘的临时文件名唯一。
  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.${crypto.randomUUID()}.tmp`;
  try {
    fs.writeFileSync(tmpPath, JSON.stringify(next, null, 2), 'utf8');
    fs.renameSync(tmpPath, filePath);
  } catch (err) {
    // 失败路径上不留下垃圾 .tmp：先尽力清理，再把原始错误抛给调用方
    try {
      fs.rmSync(tmpPath, { force: true });
    } catch {
      /* 清理失败不覆盖原始错误 */
    }
    throw err;
  }
  cachedPath = filePath;
  cachedStore = next;
}

/**
 * 读取→修改→原子落盘。
 * - 注意：updater 必须原地修改 draft；返回值仅作为 result 透传，
 *   绝不会覆盖 store，切勿以不可变风格返回新对象；
 * - 深拷贝改用 structuredClone：旧实现 JSON.parse(JSON.stringify()) 在 store
 *   变大（888 条源 + 会话 + 同步数据）时是纯 CPU 的整树序列化，明显拖慢接口响应；
 * - 变更判定改用 isDeepStrictEqual：旧实现对 cloned / current 各做一次整库
 *   JSON.stringify 再比字符串，等于每次更新在内存里多构造两份全量 JSON 文本
 *   （且每份都要完整走一遍序列化）。isDeepStrictEqual 递归比较到第一处差异即
 *   短路返回，纯读取型 updater 也只做一次结构遍历，不再产生任何大字符串；
 * - 修改后若数据与修改前完全相同（纯读取型 updater），跳过同步写盘，
 *   避免每次请求都重写整个 libretv-store.json。
 */
export function updateServerStore<T = ServerStoreData>(
  updater: (draft: ServerStoreData) => T
): { store: ServerStoreData; result: T } {
  const current = readServerStore();
  const cloned = structuredClone(current);
  const result = updater(cloned);
  if (!isDeepStrictEqual(cloned, current)) {
    writeServerStore(cloned);
  }
  return { store: cloned, result };
}

// —— 加密与脱敏工具 ——

/**
 * AES 候选密钥（按优先级）：
 * 1. PROXY_SECRET / PASSWORD 环境变量；
 * 2. 当前 store 的随机实例密钥（未配置 .env 密钥时绝不再退回静态字符串）；
 * 3. 历史版本在未传 store 时使用的静态 fallback key，仅用于平滑解密旧密文。
 */
function deriveAesKeys(store?: ServerStoreData): Buffer[] {
  const current = store ?? readServerStore();
  const bases = Array.from(
    new Set(
      [
        process.env.PROXY_SECRET,
        process.env.PASSWORD,
        current.instanceSecret,
        'libretv-local-store-key',
      ].filter((value): value is string => Boolean(value))
    )
  );
  return bases.map((base) => crypto.createHash('sha256').update(`${base}::aes-key-v1`).digest());
}

export function encryptApiKey(plain: string, store?: ServerStoreData): string {
  const trimmed = plain.trim();
  if (!trimmed) return '';
  const key = deriveAesKeys(store)[0];
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(trimmed, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `v1:${iv.toString('hex')}:${tag.toString('hex')}:${encrypted.toString('hex')}`;
}

export function decryptApiKey(encoded: string, store?: ServerStoreData): string {
  if (!encoded) return '';
  if (!encoded.startsWith('v1:')) return encoded;
  const parts = encoded.split(':');
  if (parts.length !== 4) return '';
  const iv = Buffer.from(parts[1], 'hex');
  const tag = Buffer.from(parts[2], 'hex');
  const data = Buffer.from(parts[3], 'hex');
  // 逐个候选密钥尝试：当前密钥解不开时回落到历史静态 key / 实例密钥密文
  for (const key of deriveAesKeys(store)) {
    try {
      const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
      decipher.setAuthTag(tag);
      return Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8');
    } catch {
      // 继续尝试下一个候选密钥
    }
  }
  return '';
}

export function maskApiKey(plain: string): string {
  const s = plain.trim();
  if (!s) return '';
  if (s.length <= 8) return `${'•'.repeat(Math.max(4, s.length - 2))}${s.slice(-2)}`;
  return `${s.slice(0, 3)}••••••••${s.slice(-4)}`;
}

export function toPublicAiRelay(relay: StoredAiRelay): PublicAiRelay {
  return {
    id: relay.id,
    name: relay.name,
    baseUrl: relay.baseUrl,
    apiKeyMasked: relay.apiKeyMasked,
    hasKey: Boolean(relay.apiKeyEncrypted),
    models: relay.models,
    defaultModel: relay.defaultModel,
    enabled: relay.enabled,
    isPrimary: relay.isPrimary,
    priority: relay.priority,
    latencyMs: relay.latencyMs,
    lastCheckedAt: relay.lastCheckedAt,
    lastOk: relay.lastOk,
    lastError: relay.lastError,
  };
}

export function toPublicPrivateSource(src: PrivateMediaSource): PublicPrivateMediaSource {
  return {
    key: src.key,
    name: src.name,
    type: src.type,
    baseUrl: src.baseUrl,
    rootPath: src.rootPath,
    username: src.username,
    secretMasked: src.secretMasked,
    hasSecret: Boolean(src.secretEncrypted),
    enabled: src.enabled,
    latencyMs: src.latencyMs,
    lastCheckedAt: src.lastCheckedAt,
    lastOk: src.lastOk,
    lastError: src.lastError,
  };
}

export function getEffectivePrivateSources(): PrivateMediaSource[] {
  return readServerStore().privateSources.filter((s) => s.enabled);
}

// —— 密码哈希与用户管理 ——

export function hashUserPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `scrypt:${salt}:${derived}`;
}

export function verifyUserPassword(password: string, storedHash: string): boolean {
  if (!storedHash.startsWith('scrypt:')) return false;
  const [, salt, expectedHex] = storedHash.split(':');
  if (!salt || !expectedHex) return false;
  try {
    const actual = crypto.scryptSync(password, salt, 64);
    const expected = Buffer.from(expectedHex, 'hex');
    if (actual.length !== expected.length) return false;
    return crypto.timingSafeEqual(actual, expected);
  } catch {
    return false;
  }
}

export function toPublicUser(u: StoredUser): PublicUser {
  return {
    id: u.id,
    username: u.username,
    displayName: u.displayName,
    role: u.role,
    teenMode: u.teenMode,
    disabled: u.disabled,
    createdAt: u.createdAt,
    lastLoginAt: u.lastLoginAt,
  };
}

// —— 设备会话管理 ——

export function parseDeviceName(ua: string): string {
  const s = ua || '';
  if (/Xiaomi|Miui|HyperOS/i.test(s)) return '小米设备';
  if (/iPhone/i.test(s)) return 'iPhone';
  if (/iPad/i.test(s)) return 'iPad';
  if (/Android/i.test(s)) return 'Android 设备';
  if (/Macintosh|Mac OS X/i.test(s)) return 'Mac 桌面端';
  if (/Windows/i.test(s)) return 'Windows 桌面端';
  if (/Linux/i.test(s)) return 'Linux 桌面端';
  return 'Web 浏览器';
}

export interface SessionRecordParams {
  id: string;
  userId: string;
  username: string;
  displayName: string;
  role: UserRole;
  teenMode: boolean;
  userAgent: string;
  ip: string;
  expiresAt: number;
}

/**
 * 把一条设备会话追加进给定的 draft（本函数不落盘）。
 *
 * 抽出来是为了让「登录 / 注册」能在同一个 updateServerStore 回调里，把
 * 「更新 lastLoginAt、新增用户、核销邀请码、切换 authMode、写会话」合并成
 * 单次原子落盘，避免一次请求触发多次全库写盘。
 */
export function appendSessionToDraft(
  draft: ServerStoreData,
  params: SessionRecordParams
): StoredSession {
  const now = Date.now();
  const session: StoredSession = {
    id: params.id,
    userId: params.userId,
    username: params.username,
    displayName: params.displayName,
    role: params.role,
    teenMode: params.teenMode,
    deviceName: parseDeviceName(params.userAgent),
    userAgent: params.userAgent.slice(0, 240),
    ip: params.ip,
    createdAt: now,
    lastActiveAt: now,
    expiresAt: params.expiresAt,
    revoked: false,
  };

  // 清理过期与被踢下线的旧记录，控制数组上限
  draft.sessions = draft.sessions
    .filter((item) => !item.revoked && item.expiresAt > now)
    .slice(-(MAX_SESSIONS - 1));
  draft.sessions.push(session);

  return session;
}

export function recordSession(params: SessionRecordParams): StoredSession {
  return updateServerStore((draft) => appendSessionToDraft(draft, params)).result;
}

export function isSessionRevokedInStore(sessionId: string | undefined): boolean {
  if (!sessionId) return false;
  const store = readServerStore();
  const found = store.sessions.find((s) => s.id === sessionId);
  if (!found) return false;
  return found.revoked || found.expiresAt <= Date.now();
}

export function revokeSessionById(sessionId: string, ownerUserId?: string): boolean {
  const { result } = updateServerStore((draft) => {
    const target = draft.sessions.find((s) => s.id === sessionId);
    if (!target) return false;
    if (ownerUserId && target.userId !== ownerUserId) return false;
    target.revoked = true;
    return true;
  });
  return result;
}

// —— 向下兼容 .env 的有效配置读取 ——

export function getEffectiveVodSources(): AdminVodSource[] {
  const store = readServerStore();
  if (store.sourcesConfigured) {
    return store.sources.filter((s) => s.enabled && !s.autoDisabled);
  }
  return getEnvSources().map((s) => ({
    ...s,
    category: normalizeVodSourceCategory((s as { category?: unknown }).category),
    tags: [],
    weight: 50,
    healthScore: 100,
    enabled: true,
  }));
}

export function getAllAdminVodSources(): AdminVodSource[] {
  const store = readServerStore();
  if (store.sourcesConfigured) return store.sources;
  return getEnvSources().map((s) => ({
    ...s,
    category: normalizeVodSourceCategory((s as { category?: unknown }).category),
    tags: [],
    weight: 50,
    healthScore: 100,
    enabled: true,
  }));
}

export function getEffectiveLiveSources(): AdminLiveSource[] {
  const store = readServerStore();
  if (store.liveSourcesConfigured) {
    return store.liveSources.filter((s) => s.enabled);
  }
  return getEnvLiveSources().map((s) => ({ ...s, enabled: true }));
}

/** 后台显式开启后才允许前端提交外部源 URL，默认 false */
export function isLegacyClientSourcesAllowed(): boolean {
  return readServerStore().legacyAllowClientSources === true;
}

/** 当前生效公告：已启用且在有效期内，按置顶与更新时间排序 */
export function getPublicAnnouncements(now = Date.now()): AnnouncementItem[] {
  const store = readServerStore();
  const list = store.announcements;
  return list
    .filter(
      (a) =>
        a.enabled &&
        (a.startsAt === undefined || a.startsAt <= now) &&
        (a.endsAt === undefined || a.endsAt >= now)
    )
    .sort((a, b) => Number(Boolean(b.pinned)) - Number(Boolean(a.pinned)) || b.updatedAt - a.updatedAt);
}

/** 后台全部公告列表：按置顶与更新时间倒序 */
export function getAllAdminAnnouncements(): AnnouncementItem[] {
  return [...readServerStore().announcements].sort(
    (a, b) => Number(Boolean(b.pinned)) - Number(Boolean(a.pinned)) || b.updatedAt - a.updatedAt
  );
}

export function toPublicVodSource(s: AdminVodSource) {
  return {
    key: s.key,
    name: s.name,
    category: s.category,
    tags: s.tags ?? [],
    weight: s.weight ?? 50,
    healthScore: s.healthScore ?? 100,
    latencyMs: s.latencyMs,
    isAdult: Boolean(s.isAdult),
  };
}

export function getAllAdminLiveSources(): AdminLiveSource[] {
  const store = readServerStore();
  if (store.liveSourcesConfigured) return store.liveSources;
  return getEnvLiveSources().map((s) => ({ ...s, enabled: true }));
}

export function getEffectiveSubscriptions(): { url: string; name?: string; refreshDays?: number }[] {
  const store = readServerStore();
  if (store.subscriptionsConfigured) {
    return store.subscriptions
      .filter((s) => s.enabled)
      .map(({ url, name, refreshDays }) => ({ url, name, refreshDays }));
  }
  return getEnvSubscriptions();
}

export function getEffectiveRecommendSource(): 'douban' | 'bangumi' | 'hot-list' | null {
  const store = readServerStore();
  return store.proxyConfig.recommendSource ?? getEnvRecommendSource() ?? null;
}

export function getEffectiveImageMode(): 'direct' | 'proxy' | null {
  const store = readServerStore();
  return store.proxyConfig.imageMode ?? getEnvImageMode() ?? null;
}

/** 公开站点配置（/api/status 下发，全部为安全字段） */
export function getPublicSiteConfig(): SiteConfig {
  return { ...readServerStore().siteConfig };
}

/** 公开注册配置：脱敏 pendingRegistrations 的 passwordHash */
export function getPublicRegistrationConfig(): PublicRegistrationConfig {
  const config = readServerStore().registrationConfig;
  return {
    mode: config.mode,
    defaultTeenMode: config.defaultTeenMode,
    maxUsers: config.maxUsers,
    requireReason: config.requireReason,
    // 邀请码下发到客户端仅用于展示/复制；普通用户拿不到此接口
    inviteCodes: config.inviteCodes,
    pendingRegistrations: config.pendingRegistrations.map((p) => ({
      id: p.id,
      username: p.username,
      displayName: p.displayName,
      reason: p.reason,
      ip: p.ip,
      createdAt: p.createdAt,
    })),
  };
}

/** 判别服务端是否已配置至少一种可用认证方式 */
export function isAuthConfiguredInStore(): boolean {
  const envPw = (process.env.PASSWORD || '').length > 0;
  const store = readServerStore();
  if (store.authMode === 'multi') {
    return store.users.some((u) => !u.disabled) || envPw;
  }
  return envPw || store.users.some((u) => !u.disabled);
}

// —— 求片/报修待办 ——

export function addFeedbackItem(input: {
  type: 'request' | 'repair';
  title: string;
  detail: string;
  sourceKey?: string;
  submittedBy: string;
}): FeedbackItem {
  const now = Date.now();
  const item: FeedbackItem = {
    id: crypto.randomUUID(),
    type: input.type,
    title: input.title.trim().slice(0, 120),
    detail: input.detail.trim().slice(0, 600),
    sourceKey: input.sourceKey?.trim() || undefined,
    submittedBy: input.submittedBy || '匿名成员',
    status: 'pending',
    createdAt: now,
    updatedAt: now,
  };
  updateServerStore((draft) => {
    draft.feedbackQueue.unshift(item);
    if (draft.feedbackQueue.length > MAX_FEEDBACK) {
      draft.feedbackQueue = draft.feedbackQueue.slice(0, MAX_FEEDBACK);
    }
  });
  return item;
}

// —— AI 调用统计与限额 ——

export function checkMemberAiQuota(userId: string, role: UserRole): { allowed: boolean; used: number; limit: number } {
  const store = readServerStore();
  if (role === 'admin') {
    return { allowed: true, used: 0, limit: 0 };
  }
  const limit = store.aiPolicy.memberDailyLimit;
  if (limit <= 0) return { allowed: true, used: 0, limit: 0 };
  const used = store.aiUsage.byUser[userId]?.calls ?? 0;
  return { allowed: used < limit, used, limit };
}

export function recordAiUsage(userId: string, tokens = 0): void {
  updateServerStore((draft) => {
    const today = todayDateStr();
    if (draft.aiUsage.date !== today) {
      draft.aiUsage = { date: today, totalCalls: 0, totalTokens: 0, byUser: {} };
    }
    draft.aiUsage.totalCalls += 1;
    draft.aiUsage.totalTokens += Math.max(0, Math.round(tokens));
    const prev = draft.aiUsage.byUser[userId] ?? { calls: 0, tokens: 0 };
    draft.aiUsage.byUser[userId] = {
      calls: prev.calls + 1,
      tokens: prev.tokens + Math.max(0, Math.round(tokens)),
    };
  });
}

// —— 一键脱敏导出 ——

export function exportSanitizedConfig() {
  const store = readServerStore();
  return {
    exportedAt: new Date().toISOString(),
    version: store.version,
    authMode: store.authMode,
    sources: getAllAdminVodSources().map((s) => ({
      key: s.key,
      name: s.name,
      url: s.url,
      detail: s.detail,
      isAdult: s.isAdult,
      category: s.category ?? 'vod',
      enabled: s.enabled,
    })),
    liveSources: getAllAdminLiveSources().map((s) => ({
      key: s.key,
      name: s.name,
      url: s.url,
      epg: s.epg,
      enabled: s.enabled,
    })),
    subscriptions: store.subscriptions,
    aiRelays: store.aiRelays.map((r) => ({
      id: r.id,
      name: r.name,
      baseUrl: r.baseUrl,
      apiKeyMasked: r.apiKeyMasked ? '***REDACTED***' : '',
      models: r.models,
      defaultModel: r.defaultModel,
      enabled: r.enabled,
      isPrimary: r.isPrimary,
      priority: r.priority,
    })),
    aiPolicy: store.aiPolicy,
    danmakuConfig: {
      providers: store.danmakuConfig.providers.map((p) => ({
        id: p.id,
        name: p.name,
        type: p.type,
        url: p.url,
        appId: p.appId,
        // 仅保留「是否已配置密钥」的布尔状态，密文、掩码与自定义请求头一律不导出
        hasAppSecret: Boolean(p.appSecretEncrypted),
        priority: p.priority,
        enabled: p.enabled,
        lastCheckedAt: p.lastCheckedAt,
        lastOk: p.lastOk,
        lastCount: p.lastCount,
        latencyMs: p.latencyMs,
        lastError: p.lastError,
      })),
      blockedWords: store.danmakuConfig.blockedWords,
      subtitleSources: store.danmakuConfig.subtitleSources,
    },
    adBlacklist: store.adBlacklist,
    proxyConfig: {
      ...store.proxyConfig,
      upstreamProxy: store.proxyConfig.upstreamProxy ? '***REDACTED***' : '',
    },
  };
}
