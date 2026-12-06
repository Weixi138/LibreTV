import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GET, POST, PUT } from './route';
import { SESSION_COOKIE, signSession } from '@/lib/auth';
import { readServerStore, resetServerStoreCache, updateServerStore } from '@/lib/server-store';

const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'libretv-monitor-route-'));

function request(method: string, body?: unknown, role: 'admin' | 'member' = 'admin'): Request {
  const { token } = signSession({ role, uid: `${role}-1`, username: role });
  return new Request('https://local.test/api/admin/sources/monitor', {
    method,
    headers: { 'content-type': 'application/json', cookie: `${SESSION_COOKIE}=${token}` },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

function seedSource(): void {
  updateServerStore((draft) => {
    draft.sourcesConfigured = true;
    draft.sources = [
      {
        key: 'bad',
        name: '失效源',
        url: 'https://bad.example.com/api.php',
        category: 'general',
        tags: [],
        weight: 50,
        healthScore: 0,
        enabled: true,
        autoDisabled: true,
      },
    ];
  });
}

beforeEach(() => {
  process.env.LIBRETV_DATA_DIR = tempRoot;
  process.env.PASSWORD = 'monitor-route-password';
  resetServerStoreCache();
  const file = path.join(tempRoot, 'libretv-store.json');
  if (fs.existsSync(file)) fs.unlinkSync(file);
  seedSource();
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response(JSON.stringify({ class: [{ type_name: '电影' }] }), { status: 200 }))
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

describe('/api/admin/sources/monitor', () => {
  it('鉴权：非管理员 403', async () => {
    expect((await GET(request('GET', undefined, 'member'))).status).toBe(403);
    expect((await PUT(request('PUT', {}, 'member'))).status).toBe(403);
    expect((await POST(request('POST', {}, 'member'))).status).toBe(403);
  });

  it('GET 返回默认策略与历史，PUT 校验并持久化策略', async () => {
    const initial = (await (await GET(request('GET'))).json()) as { config: { intervalMinutes: number } };
    expect(initial.config.intervalMinutes).toBe(60);

    const res = await PUT(request('PUT', { config: { intervalMinutes: 15, failThreshold: 5, enabled: false } }));
    const data = (await res.json()) as {
      config: { intervalMinutes: number; failThreshold: number; enabled: boolean };
    };
    expect(data.config).toMatchObject({ intervalMinutes: 15, failThreshold: 5, enabled: false });
  });

  it('POST run 立即巡检，clear 清理失效源', async () => {
    const runRes = await POST(request('POST', { action: 'run' }));
    expect(runRes.status).toBe(200);
    const summary = ((await runRes.json()) as { summary: { checked: number; recovered: number } }).summary;
    expect(summary.checked).toBe(1);
    expect(summary.recovered).toBe(1);
    expect(readServerStore().sourceMonitorHistory).toHaveLength(1);

    seedSource();
    const clearRes = await POST(request('POST', { action: 'clear' }));
    const data = (await clearRes.json()) as { affected: number; sources: unknown[] };
    expect(data.affected).toBe(1);
    expect(data.sources).toHaveLength(0);
  });
});
