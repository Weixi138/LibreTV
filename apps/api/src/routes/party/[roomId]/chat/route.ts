import { NextResponse } from 'next/server';
import { guardUserRequest } from '@/lib/api-guard';
import { getClientIp } from '@/lib/auth';
import { partyStore, PartyRateLimiter } from '@/lib/party';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const limiter = new PartyRateLimiter();

interface ChatBody {
  memberId?: string;
  name?: string;
  text?: string;
}

/** 极简聊天：文本截断 200 字，房间内保留最近 50 条 */
export async function POST(
  req: Request,
  context: { params: Promise<{ roomId: string }> }
) {
  const guarded = guardUserRequest(req);
  if (guarded.error) return guarded.error;
  const { roomId } = await context.params;
  if (!limiter.allow(`chat:${getClientIp(req)}`, 30, 60_000)) {
    return NextResponse.json({ error: '发言过于频繁，请稍后再试' }, { status: 429 });
  }

  let body: ChatBody;
  try {
    body = (await req.json()) as ChatBody;
  } catch {
    return NextResponse.json({ error: '请求格式错误' }, { status: 400 });
  }
  const room = partyStore.get(roomId);
  if (!room) return NextResponse.json({ error: '房间不存在或已过期' }, { status: 404 });
  const text = (body.text || '').trim();
  if (!text) return NextResponse.json({ error: '消息不能为空' }, { status: 400 });
  const memberId = (body.memberId || '').trim();
  if (!memberId) return NextResponse.json({ error: '缺少成员标识' }, { status: 400 });

  const message = room.addMessage(memberId, body.name || '观众', text);
  if (!message) return NextResponse.json({ error: '消息无效' }, { status: 400 });
  return NextResponse.json({ message });
}
