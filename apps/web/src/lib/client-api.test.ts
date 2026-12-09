import { afterEach, describe, expect, it, vi } from 'vitest';
import type { MediaCategory } from '@libretv/shared';
import { api } from './client-api';

describe('client-api 流式搜索契约', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('searchStream 透传 categories 且默认携带跨域凭据', async () => {
    const urls: string[] = [];
    const payloads: unknown[] = [];
    const inits: RequestInit[] = [];

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        urls.push(String(input));
        inits.push(init ?? {});
        payloads.push(JSON.parse(String(init?.body ?? '{}')));
        // 单行 NDJSON done 事件即可让 searchStream 正常结算
        return new Response('{"type":"done","list":[],"failures":[]}\n', {
          status: 200,
          headers: { 'content-type': 'application/x-ndjson' },
        });
      })
    );

    const categories: MediaCategory[] = ['anime', 'short'];
    const result = await api.search(
      '测试',
      [{ key: 's1', name: '测试源', url: 'https://example.com/api.php/provide/vod' }],
      false,
      { onSource: () => undefined, categories }
    );

    expect(urls[0]).toContain('/api/search?stream=1');
    expect(payloads[0]).toMatchObject({ wd: '测试', categories: ['anime', 'short'] });
    expect(inits[0]?.credentials).toBe('include');
    expect(result).toEqual({ list: [], failures: [] });
  });
});
