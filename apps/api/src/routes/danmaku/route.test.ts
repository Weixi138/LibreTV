/**
 * 弹幕聚合接口单测：direct-template 需兼容 JSON / B站 XML 文本，
 * 且模板展开后的最终 URL 与 action=search 的搜索 URL 都必须先过 SSRF 校验。
 * 上游、鉴权与持久化一律 mock，不产生网络请求。
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { GET } from './route';
import type { DanmakuProvider } from '@/lib/server-store';

const state = vi.hoisted(() => ({
  providers: [] as DanmakuProvider[],
  allowed: (() => true) as (url: string) => boolean,
  checkedUrls: [] as string[],
  fetchCalls: [] as string[],
  xmlPayload: '',
}));

vi.mock('@/lib/api-guard', () => ({
  guardRequest: vi.fn(() => null),
}));

vi.mock('@/lib/server-store', () => ({
  readServerStore: () => ({
    danmakuConfig: { providers: state.providers, blockedWords: [] },
  }),
  decryptApiKey: (value: string) => value,
}));

vi.mock('@/lib/ssrf', () => ({
  checkUpstreamAllowed: async (url: string) => {
    state.checkedUrls.push(url);
    return state.allowed(url) ? { ok: true as const } : { ok: false as const, reason: '地址被拒绝' };
  },
}));

vi.mock('@/lib/fetch-utils', () => ({
  fetchUpstream: async (url: string) => {
    state.fetchCalls.push(url);
    return new Response(state.xmlPayload);
  },
  fetchUpstreamJson: async () => {
    throw new Error('unexpected json fetch');
  },
  getCache: () => undefined,
  setCache: vi.fn(),
}));

function get(query: string): Request {
  return new Request(`https://local.test/api/danmaku?${query}`);
}

beforeEach(() => {
  state.providers = [];
  state.allowed = () => true;
  state.checkedUrls = [];
  state.fetchCalls = [];
  state.xmlPayload = '';
});

describe('GET /api/danmaku', () => {
  it('direct-template 能解析 B站 XML 文本', async () => {
    state.providers = [
      {
        id: 'd1',
        name: 'XML',
        type: 'direct-template',
        url: 'https://dm.example.com/{title}/{episode}',
        enabled: true,
        priority: 0,
      },
    ];
    state.xmlPayload = '<i><d p="1.5,1,25,16777215">hello</d></i>';

    const res = await GET(get('title=Test&episode=1'));
    const data = (await res.json()) as { comments: { text: string }[]; diagnostics: unknown[] };

    expect(data.comments).toHaveLength(1);
    expect(data.comments[0].text).toBe('hello');
    expect(state.fetchCalls).toHaveLength(1);
  });

  it('模板展开后的最终 URL 被 SSRF 拦截时不发请求', async () => {
    state.providers = [
      {
        id: 'd2',
        name: 'XML',
        type: 'direct-template',
        url: 'https://dm.example.com/{title}/{episode}',
        enabled: true,
        priority: 0,
      },
    ];
    state.allowed = (url) => !url.includes('secret');
    state.xmlPayload = '<i><d p="1.5,1,25,16777215">hello</d></i>';

    const res = await GET(get('title=secret&episode=1'));
    const data = (await res.json()) as { diagnostics: { error?: string }[] };

    expect(state.fetchCalls).toHaveLength(0);
    expect(data.diagnostics.some((d) => d.error)).toBe(true);
  });

  it('action=search 的搜索 URL 被 SSRF 拦截时返回空列表', async () => {
    state.providers = [
      {
        id: 'd3',
        name: 'Dandan',
        type: 'dandan-compat',
        url: 'https://dm.example.com',
        enabled: true,
        priority: 0,
      },
    ];
    state.allowed = (url) => !url.includes('anime=secret');

    const res = await GET(get('action=search&title=secret'));
    const data = (await res.json()) as { animes: unknown[] };

    expect(data.animes).toEqual([]);
    expect(state.checkedUrls.some((url) => url.includes('anime=secret'))).toBe(true);
  });

  it('action=search 无目录源时返回结构化提示', async () => {
    state.providers = [
      {
        id: 'z1',
        name: 'ZXZ',
        type: 'zxz-danmuku',
        url: 'https://danmu.example.com/',
        enabled: true,
        priority: 0,
      },
    ];

    const res = await GET(get('action=search&title=Test'));
    const data = (await res.json()) as {
      animes: unknown[];
      hint: string;
      meta: { hasPublicCatalogProvider: boolean; enabledProviders: number };
    };

    expect(data.animes).toEqual([]);
    expect(data.hint).toBe('no_catalog_provider');
    expect(data.meta.hasPublicCatalogProvider).toBe(false);
    expect(data.meta.enabledProviders).toBe(1);
  });

  it('仅公共哈希源且未绑定链接时返回 bind_media_url 诊断', async () => {
    state.providers = [
      {
        id: 'z2',
        name: 'ZXZ',
        type: 'zxz-danmuku',
        url: 'https://danmu.example.com/',
        enabled: true,
        priority: 0,
      },
    ];
    state.xmlPayload = '';

    const res = await GET(get('title=Test&episode=1'));
    const data = (await res.json()) as {
      meta: { configuredProviders: number; needBindMediaUrl: boolean; hint: string };
    };

    expect(data.meta.configuredProviders).toBe(1);
    expect(data.meta.needBindMediaUrl).toBe(true);
    expect(data.meta.hint).toBe('bind_media_url');
  });
});
