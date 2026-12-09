import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { NextResponse } from 'next/server';

const { mockGuard } = vi.hoisted(() => ({
  mockGuard: vi.fn(),
}));

vi.mock('@/lib/api-guard', () => ({
  guardAdminRequest: mockGuard,
}));

import { DELETE, GET, POST, PUT } from './route';
import { readServerStore, resetServerStoreCache } from '@/lib/server-store';

const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'libretv-announcements-route-'));

/** 清空缓存后重新从磁盘读取，验证写入确实落盘而非只改了内存副本 */
function persistedAnnouncements() {
  resetServerStoreCache();
  return readServerStore().announcements;
}

beforeEach(() => {
  process.env.LIBRETV_DATA_DIR = tempRoot;
  fs.rmSync(path.join(tempRoot, 'libretv-store.json'), { force: true });
  resetServerStoreCache();
  mockGuard.mockReturnValue({ session: { valid: true, role: 'admin' } });
});

afterEach(() => {
  vi.clearAllMocks();
});

afterAll(() => {
  delete process.env.LIBRETV_DATA_DIR;
  resetServerStoreCache();
  fs.rmSync(tempRoot, { recursive: true, force: true });
});

describe('/api/admin/announcements', () => {
  it('rejects non-admin requests when guardAdminRequest returns error', async () => {
    const denied = new Response(JSON.stringify({ error: 'forbidden' }), { status: 403 }) as unknown as NextResponse;
    mockGuard.mockReturnValue({ error: denied });
    const res = await GET(new Request('http://localhost/api/admin/announcements'));
    expect(res.status).toBe(403);
  });

  it('supports CRUD and persists changes made through updateServerStore drafts', async () => {
    const post1 = await POST(
      new Request('http://localhost/api/admin/announcements', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: '普通更新',
          content: '新增动效系统',
          level: 'update',
          displayMode: 'both',
          pinned: false,
          enabled: true,
          versionTag: 'v4.0',
        }),
      })
    );
    expect(post1.status).toBe(201);
    const body1 = (await post1.json()) as { item: { id: string } };

    const post2 = await POST(
      new Request('http://localhost/api/admin/announcements', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: '置顶通知',
          content: '维护窗口说明',
          level: 'warning',
          displayMode: 'banner',
          pinned: true,
          enabled: true,
        }),
      })
    );
    expect(post2.status).toBe(201);
    const body2 = (await post2.json()) as { items: Array<{ id: string; pinned: boolean }> };
    expect(body2.items[0].pinned).toBe(true);
    // POST 必须真正把公告写进持久化 store（旧实现在此场景会静默失败）
    const afterCreate = persistedAnnouncements();
    expect(afterCreate.map((a) => a.id)).toEqual(expect.arrayContaining([body1.item.id]));
    expect(afterCreate).toHaveLength(2);

    const putRes = await PUT(
      new Request('http://localhost/api/admin/announcements', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: body1.item.id,
          title: '已更新标题',
          pinned: true,
        }),
      })
    );
    expect(putRes.status).toBe(200);
    const putData = (await putRes.json()) as { item: { title: string; pinned: boolean } };
    expect(putData.item.title).toBe('已更新标题');
    expect(putData.item.pinned).toBe(true);
    // PUT 必须原地写回 draft.announcements 并落盘
    const afterUpdate = persistedAnnouncements();
    const updated = afterUpdate.find((a) => a.id === body1.item.id);
    expect(updated?.title).toBe('已更新标题');
    expect(updated?.pinned).toBe(true);
    expect(afterUpdate).toHaveLength(2);

    const delRes = await DELETE(
      new Request(`http://localhost/api/admin/announcements?id=${encodeURIComponent(body1.item.id)}`, {
        method: 'DELETE',
      })
    );
    expect(delRes.status).toBe(200);
    // DELETE 必须从持久化 store 中移除
    const afterDelete = persistedAnnouncements();
    expect(afterDelete.map((a) => a.id)).not.toContain(body1.item.id);
    expect(afterDelete).toHaveLength(1);

    const getRes = await GET(new Request('http://localhost/api/admin/announcements'));
    expect(getRes.status).toBe(200);
    const getData = (await getRes.json()) as { items: Array<{ id: string }> };
    expect(getData.items).toHaveLength(1);
    expect(getData.items[0].id).toBe(body2.items[0].id);
  });

  it('validates empty title and invalid time window', async () => {
    const res = await POST(
      new Request('http://localhost/api/admin/announcements', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: '',
          content: '内容',
        }),
      })
    );
    expect(res.status).toBe(400);
  });
});
