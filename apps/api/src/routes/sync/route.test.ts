/**
 * /api/sync 路由单测：重点覆盖「无实际变更跳过落盘」——
 * 客户端每次进页都会自动同步一次，内容一致时不应重写整个 store 文件。
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';

const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'libretv-sync-route-'));

vi.mock('@/lib/api-guard', () => ({
  guardUserRequest: vi.fn(() => ({ error: null, session: { userId: 'u1', valid: true } })),
}));

import { POST } from './route';
import { readServerStore, resetServerStoreCache, updateServerStore } from '@/lib/server-store';

const storePath = () => path.join(tempRoot, 'libretv-store.json');

const libraryRow = (id: string, updatedAt: number) => ({
  id,
  profileId: 'u1',
  sourceKey: 'src',
  vodId: id,
  title: `影片 ${id}`,
  status: 'watching' as const,
  totalEpisodes: 1,
  watchedEpisode: 0,
  latestEpisode: 1,
  addedAt: updatedAt,
  updatedAt,
});

const payload = (over: Record<string, unknown> = {}) => ({
  profileId: 'u1',
  updatedAt: Date.now(),
  history: [],
  progress: [],
  library: [],
  collections: [],
  bookmarks: [],
  tombstones: [],
  ...over,
});

function post(body: unknown): Request {
  return new Request('https://local.test/api/sync', {
    method: 'POST',
    body: JSON.stringify(body),
  });
}

beforeEach(() => {
  process.env.LIBRETV_DATA_DIR = tempRoot;
  resetServerStoreCache();
  if (fs.existsSync(storePath())) fs.unlinkSync(storePath());
});

afterAll(() => {
  delete process.env.LIBRETV_DATA_DIR;
  resetServerStoreCache();
  fs.rmSync(tempRoot, { recursive: true, force: true });
});

describe('POST /api/sync', () => {
  it('首次同步：内容写入服务端并返回合并结果', async () => {
    const res = await POST(post(payload({ library: [libraryRow('a', 10)] })));
    const data = (await res.json()) as { success: boolean; data: { library: unknown[] } };
    expect(data.success).toBe(true);
    expect(data.data.library).toHaveLength(1);
    expect(readServerStore().userSyncData?.u1?.library).toHaveLength(1);
  });

  it('内容未变化（仅 updatedAt 不同）：跳过写盘，文件内容保持不变', async () => {
    await POST(post(payload({ library: [libraryRow('a', 10)] })));
    const before = fs.readFileSync(storePath(), 'utf8');

    const res = await POST(post(payload({ updatedAt: Date.now() + 5000, library: [libraryRow('a', 10)] })));
    const data = (await res.json()) as { success: boolean; data: { library: unknown[] } };
    expect(data.success).toBe(true);
    expect(data.data.library).toHaveLength(1);
    expect(fs.readFileSync(storePath(), 'utf8')).toBe(before);
  });

  it('服务端已有新记录时正常合并并落盘', async () => {
    updateServerStore((draft) => {
      draft.userSyncData = {
        u1: {
          ...payload({ library: [libraryRow('remote', 10)] }),
          profileId: 'u1',
          updatedAt: 1,
        } as never,
      };
    });

    const res = await POST(post(payload({ library: [libraryRow('local', 20)] })));
    const data = (await res.json()) as { data: { library: Array<{ id: string }> } };
    expect(data.data.library.map((x) => x.id).sort()).toEqual(['local', 'remote']);
    expect(readServerStore().userSyncData?.u1?.library).toHaveLength(2);
  });
});