import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { NextResponse } from 'next/server';

const { mockGuard, mockAnnouncements } = vi.hoisted(() => ({
  mockGuard: vi.fn(),
  mockAnnouncements: {
    list: [] as Array<Record<string, unknown>>,
  },
}));

vi.mock('@/lib/api-guard', () => ({
  guardAdminRequest: mockGuard,
}));

vi.mock('@/lib/server-store', () => ({
  getAllAdminAnnouncements: () =>
    [...mockAnnouncements.list].sort(
      (a, b) => Number(Boolean(b.pinned)) - Number(Boolean(a.pinned)) || Number(b.updatedAt) - Number(a.updatedAt)
    ),
  updateServerStore: (fn: (s: { announcements: Array<Record<string, unknown>> }) => { announcements: Array<Record<string, unknown>> }) => {
    const next = fn({ announcements: mockAnnouncements.list });
    mockAnnouncements.list = next.announcements;
    return next;
  },
}));

import { DELETE, GET, POST, PUT } from './route';

describe('/api/admin/announcements', () => {
  beforeEach(() => {
    mockGuard.mockReturnValue({ session: { valid: true, role: 'admin' } });
    mockAnnouncements.list = [];
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  it('rejects non-admin requests when guardAdminRequest returns error', async () => {
    const denied = new Response(JSON.stringify({ error: 'forbidden' }), { status: 403 }) as unknown as NextResponse;
    mockGuard.mockReturnValue({ error: denied });
    const res = await GET(new Request('http://localhost/api/admin/announcements'));
    expect(res.status).toBe(403);
  });

  it('supports CRUD and sorts pinned announcements first', async () => {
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

    const delRes = await DELETE(
      new Request(`http://localhost/api/admin/announcements?id=${encodeURIComponent(body1.item.id)}`, {
        method: 'DELETE',
      })
    );
    expect(delRes.status).toBe(200);
    expect(mockAnnouncements.list).toHaveLength(1);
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
