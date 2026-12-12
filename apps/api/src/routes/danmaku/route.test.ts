/**
 * 弹幕聚合接口单测：
 * - direct-template 需兼容 JSON / B站 XML 文本，模板展开后的最终 URL 与 action=search
 *   的搜索 URL 都必须先过 SSRF 校验；
 * - 内部侧车（DANMAKU_INTERNAL_URL 精确 origin）才允许带 allowPrivate 放行，
 *   其它任何地址依旧走严格口径；
 * - 多源聚合统一走 dedupeDanmaku 去重，并保留上游平台标识汇总到 sources；
 * - 绑定外部平台链接时并行跑内置 B站直链解析，并把 mediaUrl 透传给 dandan-compat 匹配。
 * 上游、鉴权与持久化一律 mock，不产生网络请求。
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';
import crypto from 'node:crypto';
import { GET } from './route';
import type { DanmakuProvider } from '@/lib/server-store';
import { clearBilibiliCidCache } from '@/lib/danmaku-platforms';

interface RecordedFetch {
  url: string;
  allowPrivate?: boolean;
  method?: string;
  headers?: Record<string, string>;
}

const state = vi.hoisted(() => ({
  providers: [] as DanmakuProvider[],
  allowed: (() => true) as (url: string) => boolean,
  /** 内部侧车白名单（模拟 DANMAKU_INTERNAL_URL 精确匹配） */
  internalAllowed: (() => false) as (url: string) => boolean,
  checkedUrls: [] as string[],
  internalChecked: [] as string[],
  fetchCalls: [] as string[],
  fetchOptions: [] as RecordedFetch[],
  textRoutes: [] as Array<{ match: string; body: string }>,
  jsonRoutes: [] as Array<{ match: string; body: unknown }>,
  defaultText: '',
}));

vi.mock('@/lib/api-guard', () => ({
  guardRequest: vi.fn(() => null),
}));

vi.mock('@/lib/server-store', () => ({
  readServerStore: () => ({
    danmakuConfig: { providers: state.providers, blockedWords: [] },
  }),
  // 回落地址的注入逻辑在 server-store.test.ts 里单独覆盖，这里直接透传
  getEffectiveDanmakuProviders: () => state.providers,
  decryptApiKey: (value: string) => value,
}));

vi.mock('@/lib/ssrf', () => ({
  checkUpstreamAllowed: async (url: string) => {
    state.checkedUrls.push(url);
    return state.allowed(url) ? { ok: true as const } : { ok: false as const, reason: '地址被拒绝' };
  },
  isAllowedInternalDanmakuUrl: (url: string) => {
    state.internalChecked.push(url);
    return state.internalAllowed(url);
  },
}));

vi.mock('@/lib/fetch-utils', () => ({
  fetchUpstream: async (url: string, options: RecordedFetch = { url }) => {
    state.fetchCalls.push(url);
    state.fetchOptions.push({ url, allowPrivate: options.allowPrivate, method: options.method, headers: options.headers });
    const route = state.textRoutes.find((item) => url.includes(item.match));
    return new Response(route ? route.body : state.defaultText);
  },
  fetchUpstreamJson: async (url: string, options: RecordedFetch = { url }) => {
    state.fetchCalls.push(url);
    state.fetchOptions.push({ url, allowPrivate: options.allowPrivate });
    const route = state.jsonRoutes.find((item) => url.includes(item.match));
    if (!route) throw new Error(`unexpected json fetch: ${url}`);
    return route.body;
  },
  getCache: () => undefined,
  setCache: vi.fn(),
}));

function get(query: string): Request {
  return new Request(`https://local.test/api/danmaku?${query}`);
}

interface CommentsPayload {
  comments: { text: string; source?: string }[];
  sources: string[];
  diagnostics: { providerName: string; ok: boolean; count: number; error?: string }[];
  totalRaw: number;
  totalDeduped: number;
  meta: {
    configuredProviders: number;
    enabledProviders: number;
    hasPublicCatalogProvider: boolean;
    needBindMediaUrl: boolean;
    hint?: string;
  };
}

beforeEach(() => {
  state.providers = [];
  state.allowed = () => true;
  state.internalAllowed = () => false;
  state.checkedUrls = [];
  state.internalChecked = [];
  state.fetchCalls = [];
  state.fetchOptions = [];
  state.textRoutes = [];
  state.jsonRoutes = [];
  state.defaultText = '';
  clearBilibiliCidCache();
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
    state.defaultText = '<i><d p="1.5,1,25,16777215">hello</d></i>';

    const res = await GET(get('title=Test&episode=1'));
    const data = (await res.json()) as CommentsPayload;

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
    state.defaultText = '<i><d p="1.5,1,25,16777215">hello</d></i>';

    const res = await GET(get('title=secret&episode=1'));
    const data = (await res.json()) as CommentsPayload;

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
    state.defaultText = '';

    const res = await GET(get('title=Test&episode=1'));
    const data = (await res.json()) as CommentsPayload;

    expect(data.meta.configuredProviders).toBe(1);
    expect(data.meta.needBindMediaUrl).toBe(true);
    expect(data.meta.hint).toBe('bind_media_url');
  });
});

describe('内部弹幕侧车放行口径', () => {
  it('精确命中 DANMAKU_INTERNAL_URL 的侧车才带 allowPrivate 放行', async () => {
    state.providers = [
      {
        id: 'dandan-compat',
        name: '自建弹弹play 兼容源（danmu_api）',
        type: 'dandan-compat',
        url: 'http://danmu-api:9321',
        enabled: true,
        priority: 0,
      },
    ];
    // 只放行这一个 origin，其余内网地址一律不命中
    state.internalAllowed = (url) => url.startsWith('http://danmu-api:9321');
    // 侧车地址本身在全局尺子下会被判成解析到私网，因此 checkUpstreamAllowed 必须拒绝：
    // 一旦代码误用全局尺子，这条用例会立刻变红
    state.allowed = (url) => !url.startsWith('http://danmu-api:9321');
    state.jsonRoutes = [
      {
        match: 'api/v2/search/episodes',
        body: { animes: [{ animeId: 1, animeTitle: '葬送的芙莉莲', episodes: [{ episodeId: 7, episodeTitle: '第1话' }] }] },
      },
      {
        match: 'api/v2/comment/7',
        body: { comments: [{ p: '3.0,1,16777215,[BiliBili]uid,0', m: '侧车弹幕' }] },
      },
    ];

    const res = await GET(get('title=Frieren&episode=1'));
    const data = (await res.json()) as CommentsPayload;

    expect(data.comments).toHaveLength(1);
    expect(data.comments[0].text).toBe('侧车弹幕');
    expect(data.meta.hasPublicCatalogProvider).toBe(true);
    expect(data.meta.hint).toBe('ok');
    // 每一次真正发往侧车的请求都必须显式带 allowPrivate
    const sidecarFetches = state.fetchOptions.filter((item) => item.url.startsWith('http://danmu-api:9321'));
    expect(sidecarFetches.length).toBeGreaterThan(0);
    expect(sidecarFetches.every((item) => item.allowPrivate === true)).toBe(true);
  });

  it('非白名单内网地址不得因 allowPrivate 被顺带放行', async () => {
    state.providers = [
      {
        id: 'dandan-compat',
        name: '伪装侧车',
        type: 'dandan-compat',
        url: 'http://danmu-api:9322',
        enabled: true,
        priority: 0,
      },
    ];
    // 端口不同，白名单不命中
    state.internalAllowed = (url) => url.startsWith('http://danmu-api:9321');
    state.allowed = (url) => !url.includes('danmu-api');

    const res = await GET(get('title=Test&episode=1'));
    const data = (await res.json()) as CommentsPayload;

    expect(state.fetchCalls).toHaveLength(0);
    expect(data.comments).toHaveLength(0);
    expect(data.diagnostics.some((d) => d.error)).toBe(true);
  });

  it('公网弹幕源永远不会被塞进 allowPrivate', async () => {
    state.providers = [
      {
        id: 'pub',
        name: '公网 XML',
        type: 'direct-template',
        url: 'https://dm.example.com/{title}/{episode}',
        enabled: true,
        priority: 0,
      },
    ];
    state.defaultText = '<i><d p="1.5,1,25,16777215">hello</d></i>';

    await GET(get('title=Test&episode=1'));

    expect(state.fetchOptions).toHaveLength(1);
    expect(state.fetchOptions[0].allowPrivate).toBe(false);
  });
});

describe('多源聚合与去重', () => {
  it('两个源返回同一条弹幕时只保留一条，且 sources 汇总平台标识', async () => {
    state.providers = [
      {
        id: 'p1',
        name: '源甲',
        type: 'direct-template',
        url: 'https://a.example.com/{title}/{episode}',
        enabled: true,
        priority: 0,
      },
      {
        id: 'p2',
        name: '源乙',
        type: 'direct-template',
        url: 'https://b.example.com/{title}/{episode}',
        enabled: true,
        priority: 10,
      },
    ];
    state.defaultText = '<i><d p="1.5,1,25,16777215">同名弹幕</d></i>';

    const res = await GET(get('title=Test&episode=1'));
    const data = (await res.json()) as CommentsPayload;

    expect(state.fetchCalls).toHaveLength(2);
    expect(data.totalRaw).toBe(2);
    expect(data.totalDeduped).toBe(1);
    expect(data.comments).toHaveLength(1);
    expect(data.sources).toContain('源甲');
    expect(data.sources).toContain('源乙');
    expect(data.meta.hint).toBe('ok');
  });

  it('保留 dandan-compat 上游携带的平台标识并汇总到 sources', async () => {
    state.providers = [
      {
        id: 'dandan-compat',
        name: 'danmu_api',
        type: 'dandan-compat',
        url: 'https://dm.example.com',
        enabled: true,
        priority: 0,
      },
    ];
    state.jsonRoutes = [
      {
        match: 'api/v2/search/episodes',
        body: { animes: [{ animeId: 1, animeTitle: '庆余年', episodes: [{ episodeId: 5, episodeTitle: '第1集' }] }] },
      },
      {
        match: 'api/v2/comment/5',
        body: {
          comments: [
            { p: '1.0,1,16777215,[Tencent]uid,0', m: '腾讯来的' },
            { p: '2.0,1,16777215,[Youku]uid,0', m: '优酷来的' },
          ],
        },
      },
    ];

    const res = await GET(get('title=庆余年&episode=1'));
    const data = (await res.json()) as CommentsPayload;

    expect(data.comments).toHaveLength(2);
    expect(data.sources).toContain('danmu_api');
    expect(data.sources).toContain('Tencent');
    expect(data.sources).toContain('Youku');
  });
});

describe('内置 B站直链解析', () => {
  it('从 /video/BV 链接解析 cid 并拉取 comment.bilibili.com XML', async () => {
    state.providers = [];
    state.jsonRoutes = [
      {
        match: 'x/web-interface/view',
        body: { data: { cid: 777, pages: [{ cid: 777 }] } },
      },
    ];
    state.textRoutes = [
      { match: 'comment.bilibili.com/777.xml', body: '<i><d p="12.5,1,25,16777215">B站直链弹幕</d></i>' },
    ];

    const res = await GET(
      get(`title=Test&episode=1&mediaUrl=${encodeURIComponent('https://www.bilibili.com/video/BV1xx411c7mD')}`)
    );
    const data = (await res.json()) as CommentsPayload;

    expect(data.comments).toHaveLength(1);
    expect(data.comments[0].text).toBe('B站直链弹幕');
    expect(data.comments[0].source).toBe('B站');
    expect(data.sources).toContain('B站');
    const diagnostic = data.diagnostics.find((d) => d.providerName.includes('B站直链'));
    expect(diagnostic?.ok).toBe(true);
    expect(diagnostic?.count).toBe(1);
    // 所有出网请求都必须先过全局 SSRF 校验
    expect(state.checkedUrls.some((url) => url.includes('x/web-interface/view'))).toBe(true);
    expect(state.checkedUrls.some((url) => url.includes('comment.bilibili.com/777.xml'))).toBe(true);
  });

  it('/bangumi/play/ep 链接走番剧 season 接口解析 cid', async () => {
    state.providers = [];
    state.jsonRoutes = [
      {
        match: 'pgc/view/web/season',
        body: { result: { episodes: [{ ep_id: 301, cid: 9001 }] } },
      },
    ];
    state.textRoutes = [{ match: 'comment.bilibili.com/9001.xml', body: '<i><d p="1,1,25,16777215">番剧弹幕</d></i>' }];

    const res = await GET(
      get(`title=番剧&episode=1&mediaUrl=${encodeURIComponent('https://www.bilibili.com/bangumi/play/ep301')}`)
    );
    const data = (await res.json()) as CommentsPayload;

    expect(data.comments).toHaveLength(1);
    expect(data.comments[0].text).toBe('番剧弹幕');
    expect(state.checkedUrls.some((url) => url.includes('pgc/view/web/season'))).toBe(true);
  });

  it('cid 解析失败时给出明确渠道诊断且不影响其它源', async () => {
    state.providers = [
      {
        id: 'p1',
        name: '源甲',
        type: 'direct-template',
        url: 'https://a.example.com/{title}/{episode}',
        enabled: true,
        priority: 0,
      },
    ];
    state.defaultText = '<i><d p="1.5,1,25,16777215">其它源弹幕</d></i>';
    state.jsonRoutes = [{ match: 'x/web-interface/view', body: { code: -404 } }];

    const res = await GET(
      get(`title=Test&episode=1&mediaUrl=${encodeURIComponent('https://www.bilibili.com/video/BV1xx411c7mD')}`)
    );
    const data = (await res.json()) as CommentsPayload;

    expect(data.comments).toHaveLength(1);
    const diagnostic = data.diagnostics.find((d) => d.providerName.includes('B站直链'));
    expect(diagnostic?.ok).toBe(false);
    expect(diagnostic?.error).toContain('cid');
  });
});

describe('mediaUrl 透传给 dandan-compat 匹配能力', () => {
  it('腾讯视频链接先走 /api/v2/match 命中 episodeId，不再按片名搜索', async () => {
    state.providers = [
      {
        id: 'dandan-compat',
        name: 'danmu_api',
        type: 'dandan-compat',
        url: 'https://dm.example.com',
        enabled: true,
        priority: 0,
      },
    ];
    state.textRoutes = [
      {
        match: 'api/v2/match',
        body: JSON.stringify({ isMatched: true, matches: [{ episodeId: 42, animeTitle: '庆余年', episodeTitle: '第1集' }] }),
      },
    ];
    state.jsonRoutes = [
      {
        match: 'api/v2/comment/42',
        body: { comments: [{ p: '5.0,1,16777215,[Tencent]uid,0', m: '腾讯透传' }] },
      },
    ];

    const res = await GET(
      get(`title=庆余年&episode=1&mediaUrl=${encodeURIComponent('https://v.qq.com/x/cover/abc.html')}`)
    );
    const data = (await res.json()) as CommentsPayload;

    const matched = state.fetchOptions.find((item) => item.url.includes('api/v2/match'));
    expect(matched?.method).toBe('POST');
    // 命中后不应再发按片名的搜索请求
    expect(state.fetchCalls.some((url) => url.includes('search/episodes'))).toBe(false);
    expect(data.comments).toHaveLength(1);
    expect(data.comments[0].text).toBe('腾讯透传');
    expect(data.sources).toContain('Tencent');
  });

  it('配了 appId + AppSecret 的源，/api/v2/match 必须带弹弹play 鉴权头', async () => {
    state.providers = [
      {
        id: 'dandan-compat',
        name: 'danmu_api',
        type: 'dandan-compat',
        url: 'https://dm.example.com',
        enabled: true,
        priority: 0,
        appId: 'libretv-app',
        appSecretEncrypted: 'test-app-secret-9f3c',
      },
    ];
    state.textRoutes = [
      {
        match: 'api/v2/match',
        body: JSON.stringify({ isMatched: true, matches: [{ episodeId: 7, animeTitle: '片名', episodeTitle: '第1集' }] }),
      },
    ];
    state.jsonRoutes = [
      { match: 'api/v2/comment/7', body: { comments: [{ p: '1.0,1,16777215,[Tencent]uid,0', m: '鉴权通过' }] } },
    ];

    const res = await GET(
      get(`title=片名&episode=1&mediaUrl=${encodeURIComponent('https://v.qq.com/x/cover/auth.html')}`)
    );
    const data = (await res.json()) as CommentsPayload;

    const matched = state.fetchOptions.find((item) => item.url.includes('api/v2/match'));
    expect(matched).toBeTruthy();
    const headers = matched?.headers ?? {};
    expect(headers['X-AppId']).toBe('libretv-app');
    expect(headers['X-Timestamp']).toMatch(/^\d{10}$/);
    expect(headers['X-Signature']).toBeTruthy();
    // 签名必须是明文的 SHA256(AppId+ts+path+secret) base64，漏传密钥或路径会算出不同值
    const expected = crypto
      .createHash('sha256')
      .update(`libretv-app${headers['X-Timestamp']}/api/v2/match${'test-app-secret-9f3c'}`, 'utf8')
      .digest('base64');
    expect(headers['X-Signature']).toBe(expected);
    expect(data.comments).toHaveLength(1);
    expect(data.comments[0].text).toBe('鉴权通过');
  });

  it('未配 appId 时不伪造鉴权头（自建 danmu_api 免签兼容）', async () => {
    state.providers = [
      {
        id: 'dandan-compat',
        name: 'danmu_api',
        type: 'dandan-compat',
        url: 'https://dm.example.com',
        enabled: true,
        priority: 0,
      },
    ];
    state.textRoutes = [
      {
        match: 'api/v2/match',
        body: JSON.stringify({ isMatched: true, matches: [{ episodeId: 9, animeTitle: '片名', episodeTitle: '第1集' }] }),
      },
    ];

    await GET(get(`title=片名&episode=1&mediaUrl=${encodeURIComponent('https://v.qq.com/x/cover/noauth.html')}`));

    const matched = state.fetchOptions.find((item) => item.url.includes('api/v2/match'));
    const headers = matched?.headers ?? {};
    expect(headers['X-AppId']).toBeUndefined();
    expect(headers['X-Signature']).toBeUndefined();
  });
});

describe('meta.hint 返回态', () => {
  it('未配置任何源时返回 no_catalog_provider', async () => {
    const res = await GET(get('title=Test&episode=1'));
    const data = (await res.json()) as CommentsPayload;

    expect(data.comments).toEqual([]);
    expect(data.meta.configuredProviders).toBe(0);
    expect(data.meta.enabledProviders).toBe(0);
    expect(data.meta.hasPublicCatalogProvider).toBe(false);
    expect(data.meta.hint).toBe('no_catalog_provider');
  });

  it('已接入聚合源但未匹配到剧集时返回 no_results', async () => {
    state.providers = [
      {
        id: 'dandan-compat',
        name: 'danmu_api',
        type: 'dandan-compat',
        url: 'https://dm.example.com',
        enabled: true,
        priority: 0,
      },
    ];
    state.jsonRoutes = [{ match: 'api/v2/search/episodes', body: { animes: [] } }];

    const res = await GET(get('title=不存在的剧&episode=1'));
    const data = (await res.json()) as CommentsPayload;

    expect(data.comments).toEqual([]);
    expect(data.meta.hasPublicCatalogProvider).toBe(true);
    expect(data.meta.hint).toBe('no_results');
  });

  it('拿到弹幕时返回 ok', async () => {
    state.providers = [
      {
        id: 'p1',
        name: '源甲',
        type: 'direct-template',
        url: 'https://a.example.com/{title}/{episode}',
        enabled: true,
        priority: 0,
      },
    ];
    state.defaultText = '<i><d p="1.5,1,25,16777215">有弹幕</d></i>';

    const res = await GET(get('title=Test&episode=1'));
    const data = (await res.json()) as CommentsPayload;

    expect(data.meta.hint).toBe('ok');
    expect(data.totalDeduped).toBe(1);
  });
});
