import { NextResponse } from 'next/server';
import { guardAdminRequest } from '@/lib/api-guard';
import {
  readServerStore,
  updateServerStore,
  type DanmakuConfig,
} from '@/lib/server-store';

export const runtime = 'nodejs';

/** GET /api/admin/danmaku */
export async function GET(req: Request) {
  const auth = guardAdminRequest(req);
  if (auth.error) return auth.error;

  const store = readServerStore();
  return NextResponse.json({
    danmakuConfig: store.danmakuConfig,
    adBlacklist: store.adBlacklist,
  });
}

/** PUT /api/admin/danmaku：更新弹幕/字幕源配置与广告域名黑名单 */
export async function PUT(req: Request) {
  const auth = guardAdminRequest(req);
  if (auth.error) return auth.error;

  let body: {
    danmakuConfig?: Partial<DanmakuConfig>;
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
        draft.danmakuConfig.providers = body.danmakuConfig.providers
          .filter((p) => p && typeof p.name === 'string')
          .map((p, i) => ({
            id: p.id?.trim() || `dm_${i}`,
            name: p.name.trim(),
            url: typeof p.url === 'string' ? p.url.trim() : '',
            enabled: p.enabled !== false,
          }));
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

  return NextResponse.json({
    success: true,
    danmakuConfig: store.danmakuConfig,
    adBlacklist: store.adBlacklist,
  });
}
