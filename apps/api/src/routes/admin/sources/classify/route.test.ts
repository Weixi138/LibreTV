import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { POST } from './route';
import { SESSION_COOKIE, signSession } from '@/lib/auth';
import { readServerStore, resetServerStoreCache, updateServerStore } from '@/lib/server-store';

const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'libretv-classify-route-'));

function request(body: unknown, role: 'admin' | 'member' = 'admin'): Request {
  const { token } = signSession({ role, uid: `${role}-1`, username: role });
  return new Request('https://local.test/api/admin/sources/classify', {
    method: 'POST',
    headers: { 'content-type': 'application/json', cookie: `${SESSION_COOKIE}=${token}` },
    body: JSON.stringify(body),
  });
}

function seedSource(): void {
  updateServerStore((draft) => {
    draft.sourcesConfigured = true;
    draft.sources = [
      {
        key: 's1',
        name: '动漫之家',
        url: 'https://anime.example.com/api.php',
        category: 'general',
        tags: [],
        weight: 50,
        healthScore: 100,
        enabled: true,
      },
    ];
  });
}

beforeEach(() => {
  process.env.LIBRETV_DATA_DIR = tempRoot;
  process.env.PASSWORD = 'classify-route-password';
  resetServerStoreCache();
  seedSource();
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('ac=list')) {
        return new Response(JSON.stringify({ class: [{ type_name: '动漫' }, { type_name: '番剧' }] }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      return new Response(
        JSON.stringify({ list: [{ vod_name: '进击的巨人' }, { vod_name: '间谍过家家' }] }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      );
    })
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
});

afterAll(() => {
  delete process.env.LIBRETV_DATA_DIR;
  delete process.env.PASSWORD;
  resetServerStoreCache();
  fs.rmSync(tempRoot, { recursive: true, force: true });
});

describe('POST /api/admin/sources/classify', () => {
  it('仅管理员可调用，返回预览建议', async () => {
    expect((await POST(request({}, 'member'))).status).toBe(403);

    const res = await POST(request({ sourceKeys: ['s1'] }));
    expect(res.status).toBe(200);
    const data = (await res.json()) as {
      suggestions: Array<{ category: string; source: string }>;
      applied: boolean;
    };
    expect(data.suggestions[0].category).toBe('anime');
    expect(data.suggestions[0].source).toBe('heuristic');
    expect(data.applied).toBe(false);
    expect(readServerStore().sources[0].category).toBe('general');
  });

  it('apply 为 true 时一次性写入建议与 AI 元数据', async () => {
    const res = await POST(request({ apply: true }));
    expect(res.status).toBe(200);
    const data = (await res.json()) as { applied: boolean; sources?: Array<{ category: string }> };
    expect(data.applied).toBe(true);
    // 响应内回传最新脱敏源数组，前端据此刷新列表
    expect(Array.isArray(data.sources)).toBe(true);
    expect(data.sources?.[0]?.category).toBe('anime');
    const saved = readServerStore().sources[0];
    expect(saved.category).toBe('anime');
    expect(saved.aiClassified).toBe(true);
    expect(saved.aiConfidence).toBeGreaterThan(0);
  });
});
