'use client';

import type {
  AdminLiveSource,
  AdminSubscription,
  AdminVodSource,
  AiPolicy,
  AiUsageState,
  AuthMode,
  FeedbackItem,
  ProxyConfig,
  PublicAiRelay,
  PublicDanmakuConfig,
  PublicPrivateMediaSource,
  PublicUser,
  SiteConfig,
} from '@/lib/admin-dto';
import type { DeviceSessionInfo } from '@/lib/types';
import { apiPath } from '@/lib/client-api';

export type AdminTab = 'overview' | 'sources' | 'ai' | 'danmaku' | 'site' | 'users' | 'system';

export interface OverviewData {
  sources: {
    total: number;
    online: number;
    vodTotal: number;
    vodEnabled: number;
    liveTotal: number;
    liveEnabled: number;
    avgLatencyMs: number | null;
  };
  ai: {
    totalRelays: number;
    onlineRelays: number;
    todayCalls: number;
    todayTokens: number;
    relays: PublicAiRelay[];
    policy: AiPolicy;
  };
  danmaku: {
    totalProviders: number;
    enabledProviders: number;
    providerNames: string[];
    blockedWordsCount: number;
    adBlacklistCount: number;
  };
  users: {
    authMode: AuthMode;
    totalUsers: number;
    activeSessions: number;
    pendingFeedback: number;
  };
  previewVodSources: AdminVodSource[];
  previewLiveSources: AdminLiveSource[];
}

export interface SourcesData {
  sourcesConfigured: boolean;
  liveSourcesConfigured: boolean;
  subscriptionsConfigured?: boolean;
  sources: AdminVodSource[];
  liveSources: AdminLiveSource[];
  privateSources?: PublicPrivateMediaSource[];
  subscriptions?: AdminSubscription[];
}

export interface AiPoolData {
  relays: PublicAiRelay[];
  policy: AiPolicy;
  usage: AiUsageState;
}

export interface UsersData {
  authMode: AuthMode;
  users: PublicUser[];
  sessions: DeviceSessionInfo[];
}

export interface SiteData {
  siteConfig: SiteConfig;
}

export interface DanmakuData {
  danmakuConfig: PublicDanmakuConfig;
  adBlacklist: string[];
}

export interface RegistrationData {
  registrationConfig: import('./registration-panel').RegistrationConfigView;
}

export interface SystemData {
  proxyConfig: ProxyConfig;
  envProxy: string;
  envNoProxy: string;
  envHasPassword: boolean;
}

export type { FeedbackItem };

export async function adminJson<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(apiPath(url), { credentials: 'include', ...init });
  if (!res.ok) {
    let msg = `请求失败 (${res.status})`;
    try {
      const err = (await res.json()) as { error?: string };
      if (err?.error) msg = err.error;
    } catch {
      // ignore
    }
    throw new Error(msg);
  }
  return (await res.json()) as T;
}
