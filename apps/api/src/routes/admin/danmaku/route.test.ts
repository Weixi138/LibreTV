import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { DanmakuProvider } from '@/lib/server-store';
import { PUT } from './route';

/**
 * 弹幕源 PUT 单测：重点验证「未提供新明文 AppSecret 时必须沿用服务端已加密密钥」，
 * 避免切换开关 / 保存屏蔽词 / 重排等操作抹掉既有密钥。存储层与加密一律 mock。
 */

const state = vi.hoisted(() => ({
  draft: {
    danmakuConfig: {
      providers: [] as DanmakuProvider[],
      blockedWords: [] as string[],
      subtitleSources: [] as { id: string; name: string; url: string; enabled: boolean }[],
    },
    adBlacklist: [] as string[],
  },
}));

vi.mock('@/lib/api-guard', () => ({
  guardAdminRequest: vi.fn(() => ({ error: null })),
}));

vi.mock('@/lib/server-store', () => ({
  readServerStore: vi.fn(() => state.draft),
  updateServerStore: vi.fn((mutator: (draft: typeof state.draft) => void) => {
    mutator(state.draft);
    return { store: state.draft };
  }),
  encryptApiKey: vi.fn((plain: string) => `enc:${plain}`),
  maskApiKey: vi.fn((plain: string) => `mask:${plain}`),
  toPublicDanmakuProvider: vi.fn((p: object) => ({ ...p })),
  getFallbackDanmakuApiUrl: vi.fn(() => ''),
}));

vi.mock('@libretv/shared/danmaku', () => ({
  bumpDanmakuCacheEpoch: vi.fn(),
  danmakuProviderTypeLabel: vi.fn(() => '弹弹play 兼容'),
}));

function makeRequest(payload: unknown): Request {
  return new Request('https://local.test/api/admin/danmaku', {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(payload),
  });
}

function seededProvider(overrides: Partial<DanmakuProvider> = {}): DanmakuProvider {
  return {
    id: 'p1',
    name: '旧弹幕源',
    type: 'dandan-compat',
    url: 'https://dm.example.com/api',
    appSecretEncrypted: 'ENC_OLD',
    appSecretMasked: '****old',
    priority: 0,
    enabled: true,
    ...overrides,
  };
}

beforeEach(() => {
  state.draft = {
    danmakuConfig: {
      providers: [seededProvider()],
      blockedWords: [],
      subtitleSources: [],
    },
    adBlacklist: [],
  };
});

describe('PUT /api/admin/danmaku', () => {
  it('未提供新 AppSecret 时保留既有密文与掩码，同时更新开关与屏蔽词', async () => {
    const res = await PUT(
      makeRequest({
        danmakuConfig: {
          providers: [
            {
              id: 'p1',
              name: '改名后的源',
              type: 'dandan-compat',
              url: 'https://dm.example.com/api',
              enabled: false,
              priority: 0,
            },
          ],
          blockedWords: ['剧透', '广告'],
        },
      })
    );

    expect(res.status).toBe(200);
    const saved = state.draft.danmakuConfig.providers[0];
    expect(saved.appSecretEncrypted).toBe('ENC_OLD');
    expect(saved.appSecretMasked).toBe('****old');
    expect(saved.enabled).toBe(false);
    expect(saved.name).toBe('改名后的源');
    expect(state.draft.danmakuConfig.blockedWords).toEqual(['剧透', '广告']);
  });

  it('提供新 AppSecret 时重新加密并更新掩码', async () => {
    const res = await PUT(
      makeRequest({
        danmakuConfig: {
          providers: [
            {
              id: 'p1',
              name: '旧弹幕源',
              type: 'dandan-compat',
              url: 'https://dm.example.com/api',
              appSecret: 'new-secret',
              priority: 0,
            },
          ],
        },
      })
    );

    expect(res.status).toBe(200);
    const saved = state.draft.danmakuConfig.providers[0];
    expect(saved.appSecretEncrypted).toBe('enc:new-secret');
    expect(saved.appSecretMasked).toBe('mask:new-secret');
  });

  it('新增不带 AppSecret 的源时密钥字段为空', async () => {
    const res = await PUT(
      makeRequest({
        danmakuConfig: {
          providers: [
            {
              id: 'p1',
              name: '旧弹幕源',
              type: 'dandan-compat',
              url: 'https://dm.example.com/api',
              priority: 0,
            },
            {
              name: '新增无密钥源',
              type: 'xml-url',
              url: 'https://dm2.example.com/api',
            },
          ],
        },
      })
    );

    expect(res.status).toBe(200);
    const added = state.draft.danmakuConfig.providers.find((p) => p.name === '新增无密钥源');
    expect(added).toBeDefined();
    expect(added?.appSecretEncrypted).toBeUndefined();
    expect(added?.appSecretMasked).toBeUndefined();
  });

  it('url 留空的 dandan-compat 源不被保存流程丢弃（运行时跟随部署环境侧车）', async () => {
    const res = await PUT(
      makeRequest({
        danmakuConfig: {
          providers: [
            {
              id: 'dandan-compat',
              name: '自建弹弹play 兼容源（danmu_api）',
              type: 'dandan-compat',
              url: '',
              priority: 20,
              enabled: true,
            },
            {
              name: '缺少地址的 XML 源',
              type: 'xml-url',
              url: '',
            },
          ],
        },
      })
    );

    expect(res.status).toBe(200);
    const kept = state.draft.danmakuConfig.providers.find((p) => p.id === 'dandan-compat');
    expect(kept).toBeDefined();
    expect(kept?.url).toBe('');
    // 非 dandan-compat 协议仍然必须显式填写地址
    expect(state.draft.danmakuConfig.providers.some((p) => p.name === '缺少地址的 XML 源')).toBe(false);
  });
});
