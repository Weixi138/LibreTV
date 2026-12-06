import { NextResponse } from 'next/server';
import { guardUserRequest } from '@/lib/api-guard';
import { addFeedbackItem } from '@/lib/server-store';

export const runtime = 'nodejs';

/** POST /api/feedback：成员一键提交「求片 / 报修」直达管理员后台待办队列 */
export async function POST(req: Request) {
  const auth = guardUserRequest(req);
  if (auth.error) return auth.error;

  let body: {
    type?: 'request' | 'repair';
    title?: string;
    detail?: string;
    sourceKey?: string;
  };
  try {
    body = (await req.json()) as typeof body;
  } catch {
    return NextResponse.json({ error: '请求格式错误' }, { status: 400 });
  }

  const title = String(body.title ?? '').trim();
  const detail = String(body.detail ?? '').trim();
  if (!title) {
    return NextResponse.json({ error: '请填写片名或问题标题' }, { status: 400 });
  }

  const item = addFeedbackItem({
    type: body.type === 'repair' ? 'repair' : 'request',
    title,
    detail,
    sourceKey: typeof body.sourceKey === 'string' ? body.sourceKey : undefined,
    submittedBy: auth.session.displayName || auth.session.username || '成员',
  });

  return NextResponse.json({ success: true, item });
}
