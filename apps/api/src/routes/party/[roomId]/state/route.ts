import { NextResponse } from 'next/server';
import { guardUserRequest } from '@/lib/api-guard';
import { getClientIp } from '@/lib/auth';
import { partyStore, PartyRateLimiter, type PartyStateInput } from '@/lib/party';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const limiter = new PartyRateLimiter();

interface StateBody {
  hostKey?: string;
  state?: PartyStateInput;
}

/** 房主写播放状态：hostKey 不匹配直接 403，成员无法劫持播放 */
export async function POST(
  req: Request,
  context: { params: Promise<{ roomId: string }> }
) {
  const guarded = guardUserRequest(req);
  if (guarded.error) return guarded.error;
  const { roomId } = await context.params;
  if (!limiter.allow(`state:${getClientIp(req)}`, 120, 60_000)) {
    return NextResponse.json({ error: '状态同步过于频繁' }, { status: 429 });
  }

  let body: StateBody;
  try {
    body = (await req.json()) as StateBody;
  } catch {
    return NextResponse.json({ error: '请求格式错误' }, { status: 400 });
  }
  const room = partyStore.get(roomId);
  if (!room) return NextResponse.json({ error: '房间不存在或已过期' }, { status: 404 });
  if (!body.hostKey) return NextResponse.json({ error: '缺少房主凭证' }, { status: 403 });
  if (!body.state) return NextResponse.json({ error: '缺少播放状态' }, { status: 400 });

  try {
    const state = room.updateState(body.hostKey, body.state);
    if (!state) return NextResponse.json({ error: '只有房主可以同步播放状态' }, { status: 403 });
    return NextResponse.json({ state });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : '状态无效' },
      { status: 400 }
    );
  }
}
