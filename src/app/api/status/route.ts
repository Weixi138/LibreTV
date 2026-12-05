import { NextResponse } from 'next/server';
import { isPasswordConfigured, parseSessionFromCookieHeader } from '@/lib/auth';
import {
  getEffectiveImageMode,
  getEffectiveLiveSources,
  getEffectiveRecommendSource,
  getEffectiveSubscriptions,
  getEffectiveVodSources,
  getEffectivePrivateSources,
  readServerStore,
} from '@/lib/server-store';

export const runtime = 'nodejs';

/** 站点状态：客户端据此决定是否弹出登录框 / 跳转登录页，并获取有效影视源与直播源 */
export async function GET(req: Request) {
  const passwordRequired = isPasswordConfigured();
  const parsed = parseSessionFromCookieHeader(req.headers.get('cookie'));
  const verified = passwordRequired && parsed.valid;
  const store = readServerStore();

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
    defaultSources: getEffectiveVodSources().map((s) => ({
      key: s.key,
      name: s.name,
      url: s.url,
      detail: s.detail,
      isAdult: s.isAdult,
    })),
    privateSources: getEffectivePrivateSources().map((p) => ({
      key: p.key,
      name: p.name,
      type: p.type,
      enabled: p.enabled,
    })),
    defaultLiveSources: getEffectiveLiveSources().map((s) => ({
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
