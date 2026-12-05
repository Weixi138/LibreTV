import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { LiveSourceConfig, SourceConfig } from './types';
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

export interface AdminVodSource extends SourceConfig {
  category?: 'vod' | 'short';
  enabled: boolean;
  latencyMs?: number;
  lastCheckedAt?: number;
  lastOk?: boolean;
  lastError?: string;
}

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
}

export interface AiUsageState {
  date: string;
  totalCalls: number;
  totalTokens: number;
  byUser: Record<string, { calls: number; tokens: number }>;
}

export interface DanmakuProvider {
  id: string;
  name: string;
  url: string;
  enabled: boolean;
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
    },
    aiUsage: {
      date: todayDateStr(),
      totalCalls: 0,
      totalTokens: 0,
      byUser: {},
    },
    danmakuConfig: {
      providers: [
        { id: 'dandan', name: '弹弹play', url: 'https://api.dandanplay.net', enabled: true },
        { id: 'bili', name: '哔哩哔哩聚合', url: '', enabled: true },
        { id: 'tencent', name: '腾讯视频聚合', url: '', enabled: true },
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
    userSyncData: {},
    sharedCollections: {},
  };
}

let cachedPath: string | null = null;
let cachedStore: ServerStoreData | null = null;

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
    sources: Array.isArray(raw.sources) ? raw.sources : [],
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
      providers: Array.isArray(raw.danmakuConfig?.providers) ? raw.danmakuConfig.providers : def.danmakuConfig.providers,
      blockedWords: Array.isArray(raw.danmakuConfig?.blockedWords) ? raw.danmakuConfig.blockedWords : [],
      subtitleSources: Array.isArray(raw.danmakuConfig?.subtitleSources) ? raw.danmakuConfig.subtitleSources : def.danmakuConfig.subtitleSources,
    },
    adBlacklist: Array.isArray(raw.adBlacklist) ? raw.adBlacklist : [],
    feedbackQueue: Array.isArray(raw.feedbackQueue) ? raw.feedbackQueue : [],
    proxyConfig: {
      ...def.proxyConfig,
      ...(raw.proxyConfig ?? {}),
    },
    userSyncData: raw.userSyncData && typeof raw.userSyncData === 'object' ? raw.userSyncData : {},
    sharedCollections: raw.sharedCollections && typeof raw.sharedCollections === 'object' ? raw.sharedCollections : {},
  };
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
  try {
    if (fs.existsSync(filePath)) {
      const text = fs.readFileSync(filePath, 'utf8');
      loaded = normalizeStore(JSON.parse(text) as Partial<ServerStoreData>);
    } else {
      loaded = createDefaultStore();
    }
  } catch {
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
  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(next, null, 2), 'utf8');
  fs.renameSync(tmpPath, filePath);
  cachedPath = filePath;
  cachedStore = next;
}

export function updateServerStore<T = ServerStoreData>(
  updater: (draft: ServerStoreData) => T
): { store: ServerStoreData; result: T } {
  const current = readServerStore();
  const cloned = JSON.parse(JSON.stringify(current)) as ServerStoreData;
  const result = updater(cloned);
  writeServerStore(cloned);
  return { store: cloned, result };
}

// —— 加密与脱敏工具 ——

function deriveAesKey(store?: ServerStoreData): Buffer {
  const base =
    process.env.PROXY_SECRET ||
    process.env.PASSWORD ||
    store?.instanceSecret ||
    'libretv-local-store-key';
  return crypto.createHash('sha256').update(`${base}::aes-key-v1`).digest();
}

export function encryptApiKey(plain: string, store?: ServerStoreData): string {
  const trimmed = plain.trim();
  if (!trimmed) return '';
  const key = deriveAesKey(store);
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
  try {
    const key = deriveAesKey(store);
    const iv = Buffer.from(parts[1], 'hex');
    const tag = Buffer.from(parts[2], 'hex');
    const data = Buffer.from(parts[3], 'hex');
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8');
  } catch {
    return '';
  }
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

export function recordSession(params: {
  id: string;
  userId: string;
  username: string;
  displayName: string;
  role: UserRole;
  teenMode: boolean;
  userAgent: string;
  ip: string;
  expiresAt: number;
}): StoredSession {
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

  updateServerStore((draft) => {
    // 清理过期与被踢下线的旧记录，控制数组上限
    draft.sessions = draft.sessions
      .filter((item) => !item.revoked && item.expiresAt > now)
      .slice(-(MAX_SESSIONS - 1));
    draft.sessions.push(session);
  });

  return session;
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
    return store.sources.filter((s) => s.enabled);
  }
  return getEnvSources().map((s) => ({ ...s, category: 'vod', enabled: true }));
}

export function getAllAdminVodSources(): AdminVodSource[] {
  const store = readServerStore();
  if (store.sourcesConfigured) return store.sources;
  return getEnvSources().map((s) => ({ ...s, category: 'vod', enabled: true }));
}

export function getEffectiveLiveSources(): AdminLiveSource[] {
  const store = readServerStore();
  if (store.liveSourcesConfigured) {
    return store.liveSources.filter((s) => s.enabled);
  }
  return getEnvLiveSources().map((s) => ({ ...s, enabled: true }));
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
    danmakuConfig: store.danmakuConfig,
    adBlacklist: store.adBlacklist,
    proxyConfig: {
      ...store.proxyConfig,
      upstreamProxy: store.proxyConfig.upstreamProxy ? '***REDACTED***' : '',
    },
  };
}
