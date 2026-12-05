import { NextResponse } from 'next/server';
import { checkRateLimit, clearRateLimit } from '@/lib/auth';
import { readServerStore, verifyUserPassword } from '@/lib/server-store';

export const runtime = 'nodejs';

export async function GET(
  _req: Request,
  context: { params: Promise<{ token: string }> }
) {
  const { token } = await context.params;
  const store = readServerStore();
  const record = store.sharedCollections?.[token];
  if (!record) {
    return NextResponse.json({ error: '分享链接不存在或已失效' }, { status: 404 });
  }

  const hasPassword = Boolean(record.passwordHash);
  return NextResponse.json({
    success: true,
    collection: {
      token: record.token,
      name: record.name,
      description: record.description,
      ownerName: record.ownerName,
      itemCount: record.items.length,
      hasPassword,
      updatedAt: record.updatedAt,
      items: hasPassword ? undefined : record.items,
    },
  });
}

export async function POST(
  req: Request,
  context: { params: Promise<{ token: string }> }
) {
  const { token } = await context.params;
  const store = readServerStore();
  const record = store.sharedCollections?.[token];
  if (!record) {
    return NextResponse.json({ error: '分享链接不存在或已失效' }, { status: 404 });
  }

  if (record.passwordHash) {
    const ip = req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || 'unknown';
    const rateKey = `share:${token}:${ip}`;
    if (!checkRateLimit(rateKey)) {
      return NextResponse.json({ error: '尝试次数过多，请稍后再试' }, { status: 429 });
    }
    let password = '';
    try {
      const body = (await req.json()) as { password?: string };
      password = String(body.password || '');
    } catch {
      return NextResponse.json({ error: '请求格式错误' }, { status: 400 });
    }
    if (!verifyUserPassword(password, record.passwordHash)) {
      return NextResponse.json({ error: '访问密码错误' }, { status: 403 });
    }
    clearRateLimit(rateKey);
  }

  return NextResponse.json({
    success: true,
    collection: {
      token: record.token,
      name: record.name,
      description: record.description,
      ownerName: record.ownerName,
      itemCount: record.items.length,
      hasPassword: Boolean(record.passwordHash),
      updatedAt: record.updatedAt,
      items: record.items,
    },
  });
}
