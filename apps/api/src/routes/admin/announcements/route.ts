import crypto from 'node:crypto';
import { NextResponse } from 'next/server';
import type { AnnouncementItem } from '@libretv/shared';
import { guardAdminRequest } from '@/lib/api-guard';
import {
  getAllAdminAnnouncements,
  updateServerStore,
} from '@/lib/server-store';

export const runtime = 'nodejs';

const VALID_LEVELS = new Set<AnnouncementItem['level']>(['info', 'update', 'warning']);
const VALID_MODES = new Set<AnnouncementItem['displayMode']>(['banner', 'modal', 'both']);

function parseOptionalTime(value: unknown): number | undefined {
  if (value === undefined || value === null || value === '') return undefined;
  if (typeof value === 'number' && Number.isFinite(value) && value > 0) return Math.round(value);
  if (typeof value === 'string') {
    const parsed = Date.parse(value);
    if (Number.isFinite(parsed) && parsed > 0) return parsed;
  }
  return undefined;
}

function sanitizeInput(raw: Record<string, unknown>, partial = false): {
  error?: string;
  data?: Partial<Omit<AnnouncementItem, 'id' | 'createdAt' | 'updatedAt'>>;
} {
  const title = typeof raw.title === 'string' ? raw.title.trim().slice(0, 80) : undefined;
  const content = typeof raw.content === 'string' ? raw.content.trim().slice(0, 2000) : undefined;

  if (!partial) {
    if (!title) return { error: '公告标题不能为空' };
    if (!content) return { error: '公告内容不能为空' };
  } else {
    if (raw.title !== undefined && !title) return { error: '公告标题不能为空' };
    if (raw.content !== undefined && !content) return { error: '公告内容不能为空' };
  }

  const level =
    typeof raw.level === 'string' && VALID_LEVELS.has(raw.level as AnnouncementItem['level'])
      ? (raw.level as AnnouncementItem['level'])
      : partial
        ? undefined
        : 'info';

  const displayMode =
    typeof raw.displayMode === 'string' && VALID_MODES.has(raw.displayMode as AnnouncementItem['displayMode'])
      ? (raw.displayMode as AnnouncementItem['displayMode'])
      : partial
        ? undefined
        : 'banner';

  const pinned = typeof raw.pinned === 'boolean' ? raw.pinned : partial ? undefined : false;
  const enabled = typeof raw.enabled === 'boolean' ? raw.enabled : partial ? undefined : true;
  const versionTag =
    raw.versionTag === undefined
      ? undefined
      : typeof raw.versionTag === 'string'
        ? raw.versionTag.trim().slice(0, 24) || undefined
        : undefined;

  const startsAt = raw.startsAt === undefined ? undefined : parseOptionalTime(raw.startsAt);
  const endsAt = raw.endsAt === undefined ? undefined : parseOptionalTime(raw.endsAt);

  if (startsAt !== undefined && endsAt !== undefined && endsAt < startsAt) {
    return { error: '结束时间不能早于开始时间' };
  }

  return {
    data: {
      ...(title !== undefined ? { title } : {}),
      ...(content !== undefined ? { content } : {}),
      ...(level !== undefined ? { level } : {}),
      ...(displayMode !== undefined ? { displayMode } : {}),
      ...(pinned !== undefined ? { pinned } : {}),
      ...(enabled !== undefined ? { enabled } : {}),
      ...(raw.startsAt !== undefined ? { startsAt } : {}),
      ...(raw.endsAt !== undefined ? { endsAt } : {}),
      ...(raw.versionTag !== undefined ? { versionTag } : {}),
    },
  };
}

/** GET /api/admin/announcements */
export async function GET(req: Request) {
  const auth = guardAdminRequest(req);
  if (auth.error) return auth.error;

  return NextResponse.json({ items: getAllAdminAnnouncements() });
}

/** POST /api/admin/announcements */
export async function POST(req: Request) {
  const auth = guardAdminRequest(req);
  if (auth.error) return auth.error;

  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: '请求格式错误' }, { status: 400 });
  }

  const parsed = sanitizeInput(body, false);
  if (parsed.error || !parsed.data) {
    return NextResponse.json({ error: parsed.error || '参数无效' }, { status: 400 });
  }

  const now = Date.now();
  const item: AnnouncementItem = {
    id: `ann_${crypto.randomBytes(6).toString('hex')}`,
    title: parsed.data.title!,
    content: parsed.data.content!,
    level: parsed.data.level ?? 'info',
    displayMode: parsed.data.displayMode ?? 'banner',
    pinned: Boolean(parsed.data.pinned),
    enabled: parsed.data.enabled ?? true,
    startsAt: parsed.data.startsAt,
    endsAt: parsed.data.endsAt,
    versionTag: parsed.data.versionTag,
    createdAt: now,
    updatedAt: now,
  };

  updateServerStore((store) => ({
    ...store,
    announcements: [item, ...store.announcements],
  }));

  return NextResponse.json({ item, items: getAllAdminAnnouncements() }, { status: 201 });
}

/** PUT /api/admin/announcements */
export async function PUT(req: Request) {
  const auth = guardAdminRequest(req);
  if (auth.error) return auth.error;

  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: '请求格式错误' }, { status: 400 });
  }

  const id = typeof body.id === 'string' ? body.id.trim() : '';
  if (!id) {
    return NextResponse.json({ error: '缺少公告 id' }, { status: 400 });
  }

  const parsed = sanitizeInput(body, true);
  if (parsed.error || !parsed.data) {
    return NextResponse.json({ error: parsed.error || '参数无效' }, { status: 400 });
  }

  let updated: AnnouncementItem | null = null;
  updateServerStore((store) => {
    const idx = store.announcements.findIndex((a) => a.id === id);
    if (idx < 0) return store;
    const prev = store.announcements[idx];
    const next: AnnouncementItem = {
      ...prev,
      ...parsed.data,
      id: prev.id,
      createdAt: prev.createdAt,
      updatedAt: Date.now(),
    };
    if (next.startsAt !== undefined && next.endsAt !== undefined && next.endsAt < next.startsAt) {
      return store;
    }
    updated = next;
    const copy = [...store.announcements];
    copy[idx] = next;
    return { ...store, announcements: copy };
  });

  if (!updated) {
    return NextResponse.json({ error: '公告不存在或时间范围无效' }, { status: 404 });
  }

  return NextResponse.json({ item: updated, items: getAllAdminAnnouncements() });
}

/** DELETE /api/admin/announcements */
export async function DELETE(req: Request) {
  const auth = guardAdminRequest(req);
  if (auth.error) return auth.error;

  const url = new URL(req.url);
  let id = url.searchParams.get('id')?.trim() || '';
  if (!id) {
    try {
      const body = (await req.json()) as { id?: string };
      id = typeof body.id === 'string' ? body.id.trim() : '';
    } catch {
      // ignore
    }
  }
  if (!id) {
    return NextResponse.json({ error: '缺少公告 id' }, { status: 400 });
  }

  let removed = false;
  updateServerStore((store) => {
    const filtered = store.announcements.filter((a) => a.id !== id);
    removed = filtered.length !== store.announcements.length;
    return removed ? { ...store, announcements: filtered } : store;
  });

  if (!removed) {
    return NextResponse.json({ error: '公告不存在' }, { status: 404 });
  }

  return NextResponse.json({ ok: true, items: getAllAdminAnnouncements() });
}
