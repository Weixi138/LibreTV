import { NextResponse } from 'next/server';
import { guardAdminRequest } from '@/lib/api-guard';
import { readServerStore, updateServerStore, type SiteConfig } from '@/lib/server-store';

export const runtime = 'nodejs';

/** 站点资源地址只允许未提交、空值、站内相对路径或 http(s) 绝对地址，挡掉 javascript: 等注入 */
function isSafeAssetUrl(value: unknown): boolean {
  if (value === undefined) return true;
  if (typeof value !== 'string') return false;
  const trimmed = value.trim();
  if (!trimmed) return true;
  return /^https?:\/\//i.test(trimmed) || trimmed.startsWith('/');
}

function sanitizeSiteConfig(raw: Partial<SiteConfig>): Partial<SiteConfig> {
  const out: Partial<SiteConfig> = {};
  const str = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : undefined);

  const siteName = str(raw.siteName, 30);
  if (siteName !== undefined && siteName) out.siteName = siteName;
  const subtitle = str(raw.siteSubtitle, 40);
  if (subtitle !== undefined) out.siteSubtitle = subtitle;
  const description = str(raw.siteDescription, 160);
  if (description !== undefined) out.siteDescription = description;
  const logoUrl = str(raw.logoUrl, 300);
  if (logoUrl !== undefined) out.logoUrl = logoUrl;
  const faviconUrl = str(raw.faviconUrl, 300);
  if (faviconUrl !== undefined) out.faviconUrl = faviconUrl;
  if (typeof raw.announcementEnabled === 'boolean') out.announcementEnabled = raw.announcementEnabled;
  const announcementText = str(raw.announcementText, 200);
  if (announcementText !== undefined) out.announcementText = announcementText;
  if (raw.announcementType === 'warning' || raw.announcementType === 'info') {
    out.announcementType = raw.announcementType;
  }
  const footerText = str(raw.footerText, 80);
  if (footerText !== undefined) out.footerText = footerText;
  const icpRecord = str(raw.icpRecord, 80);
  if (icpRecord !== undefined) out.icpRecord = icpRecord;
  if (typeof raw.hideGithubLink === 'boolean') out.hideGithubLink = raw.hideGithubLink;
  if (raw.defaultTheme === 'light' || raw.defaultTheme === 'dark' || raw.defaultTheme === 'system') {
    out.defaultTheme = raw.defaultTheme;
  }
  if (typeof raw.disableContextMenu === 'boolean') out.disableContextMenu = raw.disableContextMenu;
  if (typeof raw.allowInputContextMenu === 'boolean') {
    out.allowInputContextMenu = raw.allowInputContextMenu;
  }
  if (typeof raw.maintenanceMode === 'boolean') out.maintenanceMode = raw.maintenanceMode;
  const maintenanceMessage = str(raw.maintenanceMessage, 200);
  if (maintenanceMessage !== undefined) out.maintenanceMessage = maintenanceMessage;
  return out;
}

/** GET /api/admin/site */
export async function GET(req: Request) {
  const auth = guardAdminRequest(req);
  if (auth.error) return auth.error;

  return NextResponse.json({ siteConfig: readServerStore().siteConfig });
}

/** PUT /api/admin/site：更新站点品牌 / 公告 / 页脚 / 安全策略 */
export async function PUT(req: Request) {
  const auth = guardAdminRequest(req);
  if (auth.error) return auth.error;

  let body: { siteConfig?: Partial<SiteConfig> };
  try {
    body = (await req.json()) as typeof body;
  } catch {
    return NextResponse.json({ error: '请求格式错误' }, { status: 400 });
  }
  if (!body.siteConfig || typeof body.siteConfig !== 'object') {
    return NextResponse.json({ error: '缺少 siteConfig' }, { status: 400 });
  }

  if (!isSafeAssetUrl(body.siteConfig.logoUrl)) {
    return NextResponse.json(
      { error: 'logoUrl 仅支持空值或 http(s):// 与 / 开头的地址' },
      { status: 400 }
    );
  }
  if (!isSafeAssetUrl(body.siteConfig.faviconUrl)) {
    return NextResponse.json(
      { error: 'faviconUrl 仅支持空值或 http(s):// 与 / 开头的地址' },
      { status: 400 }
    );
  }

  const patch = sanitizeSiteConfig(body.siteConfig);
  const { store } = updateServerStore((draft) => {
    draft.siteConfig = { ...draft.siteConfig, ...patch };
  });

  return NextResponse.json({ success: true, siteConfig: store.siteConfig });
}