import { NextResponse } from 'next/server';
import { guardAdminRequest } from '@/lib/api-guard';
import {
  getAllAdminLiveSources,
  getAllAdminVodSources,
  readServerStore,
  toPublicAiRelay,
} from '@/lib/server-store';

export const runtime = 'nodejs';

/** GET /api/admin/overview：管理后台总览统计 */
export async function GET(req: Request) {
  const auth = guardAdminRequest(req);
  if (auth.error) return auth.error;

  const store = readServerStore();
  const vodSources = getAllAdminVodSources();
  const liveSources = getAllAdminLiveSources();

  const enabledVod = vodSources.filter((s) => s.enabled);
  const onlineVod = enabledVod.filter((s) => s.lastOk !== false);
  const latencies = enabledVod
    .map((s) => s.latencyMs)
    .filter((ms): ms is number => typeof ms === 'number' && ms > 0);
  const avgLatencyMs =
    latencies.length > 0
      ? Math.round(latencies.reduce((acc, v) => acc + v, 0) / latencies.length)
      : null;

  const enabledLive = liveSources.filter((s) => s.enabled);
  const onlineLive = enabledLive.filter((s) => s.lastOk !== false);

  const relays = store.aiRelays.map(toPublicAiRelay);
  const enabledRelays = relays.filter((r) => r.enabled);
  const onlineRelays = enabledRelays.filter((r) => r.lastOk !== false);

  const now = Date.now();
  const activeSessions = store.sessions.filter((s) => !s.revoked && s.expiresAt > now).length;
  const pendingFeedback = store.feedbackQueue.filter((f) => f.status === 'pending').length;

  return NextResponse.json({
    sources: {
      total: vodSources.length + liveSources.length,
      online: onlineVod.length + onlineLive.length,
      vodTotal: vodSources.length,
      vodEnabled: enabledVod.length,
      liveTotal: liveSources.length,
      liveEnabled: enabledLive.length,
      avgLatencyMs,
    },
    ai: {
      totalRelays: relays.length,
      onlineRelays: onlineRelays.length,
      todayCalls: store.aiUsage.totalCalls,
      todayTokens: store.aiUsage.totalTokens,
      relays,
      policy: store.aiPolicy,
    },
    danmaku: {
      totalProviders: store.danmakuConfig.providers.length,
      // 仅统计真正配置了 HTTP(S) 地址且已启用的弹幕源，不再误把空壳占位源算作已连通
      enabledProviders: store.danmakuConfig.providers.filter(
        (p) => p.enabled && /^https?:\/\//i.test(p.url || '')
      ).length,
      providerNames: store.danmakuConfig.providers
        .filter((p) => p.enabled && /^https?:\/\//i.test(p.url || ''))
        .map((p) => p.name),
      blockedWordsCount: store.danmakuConfig.blockedWords.length,
      adBlacklistCount: store.adBlacklist.length,
    },
    users: {
      authMode: store.authMode,
      totalUsers: store.users.length,
      activeSessions,
      pendingFeedback,
    },
    previewVodSources: vodSources.slice(0, 6),
    previewLiveSources: liveSources.slice(0, 4),
  });
}
