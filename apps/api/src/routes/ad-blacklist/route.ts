import { NextResponse } from 'next/server';
import { guardRequest, guardUserRequest } from '@/lib/api-guard';
import { readServerStore, updateServerStore } from '@/lib/server-store';

export const runtime = 'nodejs';

/** GET /api/ad-blacklist：读取全局广告域名黑名单（供播放端 m3u8 过滤使用） */
export async function GET(req: Request) {
  const guarded = guardRequest(req);
  if (guarded) return guarded;

  const store = readServerStore();
  return NextResponse.json({ adBlacklist: store.adBlacklist ?? [] });
}

/** POST /api/ad-blacklist：播放页「这段是广告」一键上报异常域名到全局黑名单 */
export async function POST(req: Request) {
  const auth = guardUserRequest(req);
  if (auth.error) return auth.error;

  let body: { domain?: string; url?: string };
  try {
    body = (await req.json()) as typeof body;
  } catch {
    return NextResponse.json({ error: '请求格式错误' }, { status: 400 });
  }

  let domain = (body.domain || '').trim().toLowerCase();
  if (!domain && body.url) {
    try {
      domain = new URL(body.url).hostname.toLowerCase();
    } catch {
      domain = '';
    }
  }

  if (!domain || !/^[a-z0-9.-]+\.[a-z]{2,}$/i.test(domain)) {
    return NextResponse.json({ error: '无效的广告域名' }, { status: 400 });
  }

  const { store } = updateServerStore((draft) => {
    const existing = new Set((draft.adBlacklist ?? []).map((d) => d.toLowerCase()));
    existing.add(domain);
    draft.adBlacklist = Array.from(existing);
  });

  return NextResponse.json({
    success: true,
    domain,
    adBlacklist: store.adBlacklist,
  });
}
