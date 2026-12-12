/**
 * server-store 子模块：默认配置工厂、持久化数据归一化与环境变量回落解析。
 *
 * 依赖方向：`./types` + 外部共享/env 工具（不含任何磁盘 IO，不引用 `./storage`）。
 */
import crypto from 'node:crypto';
import type { AnnouncementItem, SourceMonitorConfig } from '@libretv/shared';
import { normalizeVodSourceCategory } from '@libretv/shared';
import type {
  DanmakuProvider,
  DanmakuProviderType,
  RegistrationConfig,
  ServerStoreData,
  SiteConfig,
} from './types';

/** 设备会话数组上限（供 `./sessions` 使用，不经 barrel 导出） */
export const MAX_SESSIONS = 200;
/** 求片/报修待办队列上限（供 `./views` 使用，不经 barrel 导出） */
export const MAX_FEEDBACK = 300;

/** 当日日期字符串（YYYY-MM-DD，供 `./storage`、`./views` 使用，不经 barrel 导出） */
export function todayDateStr(): string {
  return new Date().toISOString().slice(0, 10);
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

/** 全新 store 的默认数据（供 `./storage` 使用，不经 barrel 导出） */
export function createDefaultStore(): ServerStoreData {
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

/** 读取到的原始配置补齐缺省值（供 `./storage` 使用，不经 barrel 导出） */
export function normalizeStore(raw: Partial<ServerStoreData>): ServerStoreData {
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
