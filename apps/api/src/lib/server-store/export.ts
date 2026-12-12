/**
 * server-store 子模块：一键脱敏导出（密钥、掩码与自定义请求头一律不导出）。
 *
 * 依赖方向：`./storage`、`./views`（依赖图末端，无任何子模块引用本文件）。
 */
import { readServerStore } from './storage';
import { getAllAdminLiveSources, getAllAdminVodSources } from './views';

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
