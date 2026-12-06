import crypto from 'node:crypto';
import { NextResponse } from 'next/server';
import { guardUserRequest } from '@/lib/api-guard';
import { hashUserPassword, updateServerStore } from '@/lib/server-store';
import type { CollectionItem } from '@/lib/db';

export const runtime = 'nodejs';

export async function POST(req: Request) {
  const guard = guardUserRequest(req);
  if (guard.error) return guard.error;
  const { userId, displayName, username } = guard.session;

  let body: {
    token?: string;
    name?: string;
    description?: string;
    items?: CollectionItem[];
    password?: string;
  };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: '请求格式错误' }, { status: 400 });
  }

  const name = String(body.name || '').trim();
  if (!name) {
    return NextResponse.json({ error: '片单名称不能为空' }, { status: 400 });
  }
  const items = Array.isArray(body.items) ? body.items : [];
  const token = body.token && /^[a-zA-Z0-9_-]{8,32}$/.test(body.token)
    ? body.token
    : crypto.randomBytes(8).toString('base64url');
  const password = String(body.password || '').trim();
  const now = Date.now();

  let forbidden = false;
  updateServerStore((draft) => {
    if (!draft.sharedCollections) draft.sharedCollections = {};
    const existing = draft.sharedCollections[token];
    if (existing && existing.ownerUserId !== userId) {
      forbidden = true;
      return;
    }
    draft.sharedCollections[token] = {
      token,
      ownerUserId: userId,
      ownerName: displayName || username || '影迷',
      name,
      description: body.description?.trim() || undefined,
      items,
      passwordHash: password ? hashUserPassword(password) : undefined,
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
    };
  });

  if (forbidden) {
    return NextResponse.json({ error: '无权修改他人分享的片单' }, { status: 403 });
  }

  return NextResponse.json({
    success: true,
    token,
    hasPassword: Boolean(password),
  });
}

export async function DELETE(req: Request) {
  const guard = guardUserRequest(req);
  if (guard.error) return guard.error;
  const { userId } = guard.session;

  const url = new URL(req.url);
  const token = url.searchParams.get('token') || '';
  if (!token) {
    return NextResponse.json({ error: '缺少 token' }, { status: 400 });
  }

  updateServerStore((draft) => {
    if (!draft.sharedCollections) return;
    const existing = draft.sharedCollections[token];
    if (existing && existing.ownerUserId === userId) {
      delete draft.sharedCollections[token];
    }
  });

  return NextResponse.json({ success: true });
}
