import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PUT } from './route';

/**
 * 站点配置接口单测：logoUrl / faviconUrl 只接受空值、站内相对路径或 http(s) 绝对地址，
 * 挡掉 javascript: 等注入；合法值应继续走 sanitize + 持久化流程。
 */

const state = vi.hoisted(() => ({
  siteConfig: {} as Record<string, unknown>,
}));

const defaultSiteConfig = () => ({
  siteName: 'LibreTV',
  siteSubtitle: '',
  siteDescription: '',
  logoUrl: '',
  faviconUrl: '',
  announcementEnabled: false,
  announcementText: '',
  announcementType: 'info',
  footerText: '',
  icpRecord: '',
  hideGithubLink: false,
  defaultTheme: 'light',
  disableContextMenu: false,
  allowInputContextMenu: true,
  maintenanceMode: false,
  maintenanceMessage: '',
});

vi.mock('@/lib/api-guard', () => ({
  guardAdminRequest: vi.fn(() => ({ error: null, session: { role: 'admin' } })),
}));

vi.mock('@/lib/server-store', () => ({
  readServerStore: () => ({ siteConfig: state.siteConfig }),
  updateServerStore: (mutator: (draft: { siteConfig: Record<string, unknown> }) => unknown) => {
    const draft = { siteConfig: JSON.parse(JSON.stringify(state.siteConfig)) as Record<string, unknown> };
    mutator(draft);
    state.siteConfig = draft.siteConfig;
    return { store: draft };
  },
}));

function put(siteConfig: Record<string, unknown>): Request {
  return new Request('https://local.test/api/admin/site', {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ siteConfig }),
  });
}

beforeEach(() => {
  state.siteConfig = defaultSiteConfig();
});

describe('PUT /api/admin/site 资源地址校验', () => {
  it('非法 logoUrl 返回 400 且不写入', async () => {
    const res = await PUT(put({ logoUrl: 'javascript:alert(1)' }));
    const data = (await res.json()) as { error?: string };

    expect(res.status).toBe(400);
    expect(data.error).toContain('logoUrl');
    expect(state.siteConfig.logoUrl).toBe('');
  });

  it('非法 faviconUrl 返回 400', async () => {
    const res = await PUT(put({ faviconUrl: 'data:text/html,<script>alert(1)</script>' }));
    const data = (await res.json()) as { error?: string };

    expect(res.status).toBe(400);
    expect(data.error).toContain('faviconUrl');
  });

  it('空字符串与 https:// 合法：返回 200 且 patch 生效', async () => {
    const res = await PUT(
      put({ logoUrl: '  ', faviconUrl: 'https://cdn.example.com/favicon.ico', siteName: '影院' })
    );
    const data = (await res.json()) as { success?: boolean; siteConfig?: Record<string, unknown> };

    expect(res.status).toBe(200);
    expect(data.success).toBe(true);
    expect(data.siteConfig?.logoUrl).toBe('');
    expect(data.siteConfig?.faviconUrl).toBe('https://cdn.example.com/favicon.ico');
    expect(data.siteConfig?.siteName).toBe('影院');
  });

  it('/ 开头的站内相对路径合法', async () => {
    const res = await PUT(put({ logoUrl: '/assets/logo.png' }));

    expect(res.status).toBe(200);
    expect(state.siteConfig.logoUrl).toBe('/assets/logo.png');
  });
});
