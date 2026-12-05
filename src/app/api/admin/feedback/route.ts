import { NextResponse } from 'next/server';
import { guardAdminRequest } from '@/lib/api-guard';
import { readServerStore, updateServerStore, type FeedbackItem } from '@/lib/server-store';

export const runtime = 'nodejs';

/** GET /api/admin/feedback */
export async function GET(req: Request) {
  const auth = guardAdminRequest(req);
  if (auth.error) return auth.error;

  const store = readServerStore();
  return NextResponse.json({ items: store.feedbackQueue });
}

/** PATCH /api/admin/feedback：处理求片/报修待办 */
export async function PATCH(req: Request) {
  const auth = guardAdminRequest(req);
  if (auth.error) return auth.error;

  let body: {
    id?: string;
    status?: FeedbackItem['status'];
    adminNote?: string;
  };
  try {
    body = (await req.json()) as typeof body;
  } catch {
    return NextResponse.json({ error: '请求格式错误' }, { status: 400 });
  }

  const id = String(body.id ?? '').trim();
  if (!id) return NextResponse.json({ error: '缺少 id' }, { status: 400 });

  const { store } = updateServerStore((draft) => {
    const target = draft.feedbackQueue.find((f) => f.id === id);
    if (!target) return;
    if (body.status === 'pending' || body.status === 'resolved' || body.status === 'dismissed') {
      target.status = body.status;
    }
    if (typeof body.adminNote === 'string') {
      target.adminNote = body.adminNote.trim().slice(0, 300);
    }
    target.updatedAt = Date.now();
  });

  return NextResponse.json({ success: true, items: store.feedbackQueue });
}

/** DELETE /api/admin/feedback */
export async function DELETE(req: Request) {
  const auth = guardAdminRequest(req);
  if (auth.error) return auth.error;

  let id = '';
  try {
    const body = (await req.json()) as { id?: string };
    id = String(body.id ?? '').trim();
  } catch {
    return NextResponse.json({ error: '请求格式错误' }, { status: 400 });
  }
  if (!id) return NextResponse.json({ error: '缺少 id' }, { status: 400 });

  const { store } = updateServerStore((draft) => {
    draft.feedbackQueue = draft.feedbackQueue.filter((f) => f.id !== id);
  });

  return NextResponse.json({ success: true, items: store.feedbackQueue });
}
