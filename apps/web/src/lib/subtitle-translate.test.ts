import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SubtitleCue } from './subtitle';

const getSubtitleCacheMock = vi.fn();
const saveSubtitleCacheMock = vi.fn();

vi.mock('./db', () => ({
  getSubtitleCache: (...args: unknown[]) => getSubtitleCacheMock(...args),
  saveSubtitleCache: (...args: unknown[]) => saveSubtitleCacheMock(...args),
}));

import { hashSubtitleCues, translateSubtitleCuesWithAi } from './subtitle';

const sampleCues: SubtitleCue[] = [
  { start: 0, end: 2.5, text: 'Hello world' },
  { start: 3, end: 5.5, text: 'Good morning' },
];

describe('translateSubtitleCuesWithAi', () => {
  beforeEach(() => {
    getSubtitleCacheMock.mockReset();
    saveSubtitleCacheMock.mockReset();
    getSubtitleCacheMock.mockResolvedValue(undefined);
    saveSubtitleCacheMock.mockResolvedValue(undefined);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it('命中 IndexedDB 缓存时直接返回缓存结果，不发起 fetch 并回调进度', async () => {
    const cachedCues: SubtitleCue[] = [
      { start: 0, end: 2.5, text: 'Hello world', translated: '你好世界' },
      { start: 3, end: 5.5, text: 'Good morning', translated: '早上好' },
    ];
    getSubtitleCacheMock.mockResolvedValueOnce({
      id: `v1:zh:${hashSubtitleCues(sampleCues)}`,
      targetLang: 'zh',
      cues: cachedCues,
      updatedAt: 1700000000000,
    });
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const onProgress = vi.fn();

    const result = await translateSubtitleCuesWithAi(sampleCues, {
      videoKey: 'v1',
      onProgress,
    });

    expect(result).toEqual({ cues: cachedCues, fromCache: true });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(saveSubtitleCacheMock).not.toHaveBeenCalled();
    expect(onProgress).toHaveBeenCalledWith(2, 2);
  });

  it('解析代码块包裹的 JSON 数组响应，携带 credentials: include 并写入缓存', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        choices: [
          {
            message: {
              content: '```json\n["你好，世界", "早上好"]\n```',
            },
          },
        ],
      }),
    });
    vi.stubGlobal('fetch', fetchMock);
    const onProgress = vi.fn();

    const result = await translateSubtitleCuesWithAi(sampleCues, {
      videoKey: 'v2',
      targetLang: 'zh',
      onProgress,
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('/api/ai/chat');
    expect(init.method).toBe('POST');
    expect(init.credentials).toBe('include');
    expect(result.fromCache).toBe(false);
    expect(result.cues.map((c) => c.translated)).toEqual(['你好，世界', '早上好']);
    expect(onProgress).toHaveBeenCalledWith(2, 2);
    expect(saveSubtitleCacheMock).toHaveBeenCalledTimes(1);
    expect(saveSubtitleCacheMock).toHaveBeenCalledWith(
      expect.objectContaining({
        id: `v2:zh:${hashSubtitleCues(sampleCues)}`,
        targetLang: 'zh',
        cues: result.cues,
      })
    );
  });

  it('设置 NEXT_PUBLIC_API_BASE 时走 apiPath 拼接分域地址并携带 credentials: include', async () => {
    vi.stubEnv('NEXT_PUBLIC_API_BASE', 'https://api.example.com/');
    vi.resetModules();

    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        choices: [{ message: { content: '["你好", "早安"]' } }],
      }),
    });
    vi.stubGlobal('fetch', fetchMock);

    const { translateSubtitleCuesWithAi: translateSplitOrigin } = await import('./subtitle');
    const result = await translateSplitOrigin(sampleCues, {
      videoKey: 'v-split',
      targetLang: 'zh',
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://api.example.com/api/ai/chat');
    expect(init.method).toBe('POST');
    expect(init.credentials).toBe('include');
    expect(result.cues.map((c) => c.translated)).toEqual(['你好', '早安']);
  });

  it('非 JSON 响应时按行回退解析编号译文并写入 translated', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        choices: [{ message: { content: '0: 你好\n1: 世界' } }],
      }),
    });
    vi.stubGlobal('fetch', fetchMock);

    const result = await translateSubtitleCuesWithAi(sampleCues, {
      videoKey: 'v3',
    });

    expect(result.fromCache).toBe(false);
    expect(result.cues.map((c) => c.translated)).toEqual(['你好', '世界']);
    expect(saveSubtitleCacheMock).toHaveBeenCalledTimes(1);
  });

  it('上游返回 401 时抛出包含后端错误文案的异常且不写缓存', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: false,
      status: 401,
      json: async () => ({ error: '未登录' }),
    });
    vi.stubGlobal('fetch', fetchMock);

    await expect(
      translateSubtitleCuesWithAi(sampleCues, {
        videoKey: 'v4',
      })
    ).rejects.toThrow('未登录');

    expect(saveSubtitleCacheMock).not.toHaveBeenCalled();
  });

  it('传入已中止的 AbortSignal 时直接抛出 AbortError，不发起 fetch 且不写缓存', async () => {
    const controller = new AbortController();
    controller.abort();
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    await expect(
      translateSubtitleCuesWithAi(sampleCues, {
        videoKey: 'v5',
        signal: controller.signal,
      })
    ).rejects.toMatchObject({ name: 'AbortError' });

    expect(fetchMock).not.toHaveBeenCalled();
    expect(saveSubtitleCacheMock).not.toHaveBeenCalled();
  });
});
