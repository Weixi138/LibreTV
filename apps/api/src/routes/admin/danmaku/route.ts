import { NextResponse } from 'next/server';
import crypto from 'node:crypto';
import { guardAdminRequest } from '@/lib/api-guard';
import {
  encryptApiKey,
  getFallbackDanmakuApiUrl,
  maskApiKey,
  readServerStore,
  toPublicDanmakuProvider,
  updateServerStore,
  type DanmakuConfig,
  type DanmakuProvider,
  type DanmakuProviderType,
  type ServerStoreData,
} from '@/lib/server-store';
import { bumpDanmakuCacheEpoch, danmakuProviderTypeLabel } from '@/lib/danmaku';

export const runtime = 'nodejs';

const VALID_TYPES = new Set<DanmakuProviderType>(['zxz-danmuku', 'dandan-compat', 'direct-template', 'xml-url']);

function sanitizeProvider(
  raw: Partial<DanmakuProvider>,
  index: number,
  existing: DanmakuProvider | undefined,
  store: ServerStoreData
): DanmakuProvider | null {
  if (!raw || typeof raw.name !== 'string' || !raw.name.trim()) return null;
  const type = VALID_TYPES.has(raw.type as DanmakuProviderType)
    ? (raw.type as DanmakuProviderType)
    : 'dandan-compat';
  const url = typeof raw.url === 'string' ? raw.url.trim() : '';
  // dandan-compat 允许留空：运行时自动回落读取 DANMAKU_INTERNAL_URL /
  // DEFAULT_DANMAKU_API_URL（docker-compose 内置的 danmu-api 侧车）。
  // 其余协议必须显式填写地址，否则一律视为无效源。
  const allowEmptyUrl = type === 'dandan-compat' && url === '';
  if (!/^https?:\/\//i.test(url) && !allowEmptyUrl) return null;
  const appSecretPlain = typeof (raw as { appSecret?: unknown }).appSecret === 'string'
    ? String((raw as { appSecret?: unknown }).appSecret).trim()
    : '';
  return {
    id: raw.id?.trim() || crypto.randomUUID(),
    name: raw.name.trim().slice(0, 60),
    type,
    url,
    appId: raw.appId?.trim() || undefined,
    // 明文密钥落库前加密；未提供明文时沿用服务端既有密文，绝不信任客户端回传
    appSecretEncrypted: appSecretPlain
      ? encryptApiKey(appSecretPlain, store)
      : existing?.appSecretEncrypted,
    appSecretMasked: appSecretPlain ? maskApiKey(appSecretPlain) : existing?.appSecretMasked,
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

/** GET /api/admin/danmaku */
export async function GET(req: Request) {
  const auth = guardAdminRequest(req);
  if (auth.error) return auth.error;

  const store = readServerStore();
  return NextResponse.json({
    danmakuConfig: {
      providers: store.danmakuConfig.providers.map(toPublicDanmakuProvider),
      blockedWords: store.danmakuConfig.blockedWords,
      subtitleSources: store.danmakuConfig.subtitleSources,
      providerTypeLabels: store.danmakuConfig.providers.map((p) => danmakuProviderTypeLabel(p.type)),
      // 部署环境注入的 dandan-compat 回落地址（docker-compose 里的 danmu-api 侧车）：
      // url 留空的源会自动跟随它，后台据此可以「一键填入」或直接留空省心
      fallbackUrl: getFallbackDanmakuApiUrl(),
    },
    adBlacklist: store.adBlacklist,
  });
}

/** PUT /api/admin/danmaku：更新弹幕/字幕源配置与广告域名黑名单 */
export async function PUT(req: Request) {
  const auth = guardAdminRequest(req);
  if (auth.error) return auth.error;

  let body: {
    danmakuConfig?: Partial<DanmakuConfig> & { providers?: Partial<DanmakuProvider>[] };
    adBlacklist?: string[];
  };
  try {
    body = (await req.json()) as typeof body;
  } catch {
    return NextResponse.json({ error: '请求格式错误' }, { status: 400 });
  }

  const { store } = updateServerStore((draft) => {
    if (body.danmakuConfig) {
      if (Array.isArray(body.danmakuConfig.providers)) {
        const existingById = new Map(draft.danmakuConfig.providers.map((p) => [p.id, p]));
        draft.danmakuConfig.providers = body.danmakuConfig.providers
          .map((p, i) => sanitizeProvider(p, i, p.id ? existingById.get(p.id) : undefined, draft))
          .filter((p): p is DanmakuProvider => p !== null);
      }
      if (Array.isArray(body.danmakuConfig.blockedWords)) {
        draft.danmakuConfig.blockedWords = Array.from(
          new Set(body.danmakuConfig.blockedWords.map((w) => String(w).trim()).filter(Boolean))
        );
      }
      if (Array.isArray(body.danmakuConfig.subtitleSources)) {
        draft.danmakuConfig.subtitleSources = body.danmakuConfig.subtitleSources
          .filter((s) => s && typeof s.name === 'string')
          .map((s, i) => ({
            id: s.id?.trim() || `sub_${i}`,
            name: s.name.trim(),
            url: typeof s.url === 'string' ? s.url.trim() : '',
            enabled: s.enabled !== false,
          }));
      }
    }
    if (Array.isArray(body.adBlacklist)) {
      draft.adBlacklist = Array.from(
        new Set(body.adBlacklist.map((d) => String(d).trim().toLowerCase()).filter(Boolean))
      );
    }
  });

  // 后台配置变更立即让旧弹幕缓存失效
  bumpDanmakuCacheEpoch();

  return NextResponse.json({
    success: true,
    danmakuConfig: {
      providers: store.danmakuConfig.providers.map(toPublicDanmakuProvider),
      blockedWords: store.danmakuConfig.blockedWords,
      subtitleSources: store.danmakuConfig.subtitleSources,
    },
    adBlacklist: store.adBlacklist,
  });
}