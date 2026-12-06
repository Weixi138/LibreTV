import { NextResponse } from 'next/server';
import { guardAdminRequest } from '@/lib/api-guard';
import {
  exportSanitizedConfig,
  readServerStore,
  updateServerStore,
  type ProxyConfig,
} from '@/lib/server-store';

export const runtime = 'nodejs';

/** GET /api/admin/system：系统代理配置或一键脱敏导出 */
export async function GET(req: Request) {
  const auth = guardAdminRequest(req);
  if (auth.error) return auth.error;

  const { searchParams } = new URL(req.url);
  if (searchParams.get('export') === 'sanitized') {
    const payload = exportSanitizedConfig();
    return new NextResponse(JSON.stringify(payload, null, 2), {
      status: 200,
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Content-Disposition': `attachment; filename="libretv-config-sanitized-${new Date().toISOString().slice(0, 10)}.json"`,
      },
    });
  }

  const store = readServerStore();
  return NextResponse.json({
    proxyConfig: store.proxyConfig,
    envProxy: process.env.HTTPS_PROXY || process.env.HTTP_PROXY || '',
    envNoProxy: process.env.NO_PROXY || '',
    envHasPassword: Boolean(process.env.PASSWORD),
  });
}

/** PUT /api/admin/system：更新代理与默认站点策略 */
export async function PUT(req: Request) {
  const auth = guardAdminRequest(req);
  if (auth.error) return auth.error;

  let body: Partial<ProxyConfig>;
  try {
    body = (await req.json()) as typeof body;
  } catch {
    return NextResponse.json({ error: '请求格式错误' }, { status: 400 });
  }

  const { store } = updateServerStore((draft) => {
    if (typeof body.upstreamProxy === 'string') {
      draft.proxyConfig.upstreamProxy = body.upstreamProxy.trim();
    }
    if (typeof body.noProxy === 'string') {
      draft.proxyConfig.noProxy = body.noProxy.trim();
    }
    if (body.imageMode === 'direct' || body.imageMode === 'proxy' || body.imageMode === null) {
      draft.proxyConfig.imageMode = body.imageMode;
    }
    if (
      body.recommendSource === 'douban' ||
      body.recommendSource === 'bangumi' ||
      body.recommendSource === 'hot-list' ||
      body.recommendSource === null
    ) {
      draft.proxyConfig.recommendSource = body.recommendSource;
    }
  });

  return NextResponse.json({
    success: true,
    proxyConfig: store.proxyConfig,
  });
}
