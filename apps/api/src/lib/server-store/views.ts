/**
 * server-store 子模块：脱敏视图转换、`.env` 兼容有效配置读取、待办与 AI 限额。
 *
 * 依赖方向：`./types`、`./storage`、`./defaults` + 外部 env 工具。
 */
import crypto from 'node:crypto';
import type { AnnouncementItem } from '@libretv/shared';
import { normalizeVodSourceCategory } from '@libretv/shared';
import type {
  AdminLiveSource,
  AdminVodSource,
  DanmakuProvider,
  FeedbackItem,
  PrivateMediaSource,
  PublicAiRelay,
  PublicDanmakuProvider,
  PublicPrivateMediaSource,
  PublicRegistrationConfig,
  PublicUser,
  ServerStoreData,
  SiteConfig,
  StoredAiRelay,
  StoredUser,
  UserRole,
} from './types';
import { readServerStore, updateServerStore } from './storage';
import { MAX_FEEDBACK, getFallbackDanmakuApiUrl, todayDateStr } from './defaults';
import { getEnvImageMode } from '../env-image-mode';
import { getEnvLiveSources } from '../env-live-sources';
import { getEnvRecommendSource } from '../env-recommend-source';
import { getEnvSources } from '../env-sources';
import { getEnvSubscriptions } from '../env-subscriptions';

// —— 弹幕源脱敏与生效配置 ——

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

// —— AI 中转站与私有媒体源脱敏 ——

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

// —— 用户视图 ——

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
