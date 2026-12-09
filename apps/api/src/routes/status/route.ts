import { NextResponse } from 'next/server';
import { isPasswordConfigured, parseSessionFromCookieHeader } from '@/lib/auth';
import {
  getEffectiveImageMode,
  getEffectiveLiveSources,
  getEffectiveRecommendSource,
  getEffectiveSubscriptions,
  getEffectiveVodSources,
  getEffectivePrivateSources,
  getPublicRegistrationConfig,
  getPublicSiteConfig,
  readServerStore,
  getPublicAnnouncements,
  toPublicVodSource,
} from '@/lib/server-store';

export const runtime = 'nodejs';

/** 站点状态：客户端据此决定是否弹出登录框 / 跳转登录页，并获取有效影视源与直播源 */
export async function GET(req: Request) {
  const passwordRequired = isPasswordConfigured();
  const parsed = parseSessionFromCookieHeader(req.headers.get('cookie'));
  const verified = passwordRequired && parsed.valid;
  const store = readServerStore();
  const registration = getPublicRegistrationConfig();
  // 一次请求内只计算一次有效源列表，避免各字段重复拼装
  const vodSources = getEffectiveVodSources();
  const liveSources = getEffectiveLiveSources();

  return NextResponse.json({
    passwordRequired,
    verified,
    version: process.env.APP_VERSION || 'dev',
    authMode: store.authMode,
    user: verified
      ? {
          id: parsed.userId,
          username: parsed.username,
          displayName: parsed.displayName,
          role: parsed.role,
          teenMode: parsed.teenMode,
        }
      : null,
    aiConfigured: store.aiRelays.some((r) => r.enabled && Boolean(r.apiKeyEncrypted)),
    allowMemberOwnKey: store.aiPolicy.allowMemberOwnKey,
    adBlacklist: store.adBlacklist,
    // 站点公开配置（品牌 / 公告 / 页脚 / 安全策略 / 维护模式）
    siteConfig: getPublicSiteConfig(),
    // 注册公开配置：仅下发策略与是否显示注册入口，邀请码与待审队列不下发
    registrationMode: registration.mode,
    requireReason: registration.requireReason,
    // v4.0：后台为播放源唯一真相源，下发的只读视图不含源 URL 或私有密钥
    vodSources: vodSources.map(toPublicVodSource),
    liveSources: liveSources.map((s) => ({
      key: s.key,
      name: s.name,
      latencyMs: s.latencyMs,
      lastOk: s.lastOk,
    })),
    privateSources: getEffectivePrivateSources().map((p) => ({
      key: p.key,
      name: p.name,
      type: p.type,
      enabled: p.enabled,
      latencyMs: p.latencyMs,
    })),
    announcements: getPublicAnnouncements(),
    // 兼容旧客户端字段；仍下发 URL，但新前端只使用 vodSources / sourceKeys
    defaultSources: vodSources.map((s) => ({
      key: s.key,
      name: s.name,
      url: s.url,
      detail: s.detail,
      isAdult: s.isAdult,
    })),
    defaultLiveSources: liveSources.map((s) => ({
      key: s.key,
      name: s.name,
      url: s.url,
      epg: s.epg,
    })),
    defaultSubscriptions: getEffectiveSubscriptions(),
    defaultRecommendSource: getEffectiveRecommendSource(),
    defaultImageMode: getEffectiveImageMode(),
  });
}
