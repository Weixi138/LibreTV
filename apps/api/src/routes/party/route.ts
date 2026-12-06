import { NextResponse } from 'next/server';
import { guardUserRequest } from '@/lib/api-guard';
import { getClientIp } from '@/lib/auth';
import { partyStore, PartyRateLimiter, type PartyStateInput } from '@/lib/party';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** 创建 / 加入共用一个限流器：按「IP + 动作」分桶 */
const limiter = new PartyRateLimiter();

interface PartyBody {
  action?: 'create' | 'join';
  hostName?: string;
  name?: string;
  roomId?: string;
  state?: PartyStateInput;
}

export async function POST(req: Request) {
  const guarded = guardUserRequest(req);
  if (guarded.error) return guarded.error;
  const session = guarded.session;

  let body: PartyBody;
  try {
    body = (await req.json()) as PartyBody;
  } catch {
    return NextResponse.json({ error: '请求格式错误' }, { status: 400 });
  }

  const ip = getClientIp(req);
  const name = (body.name || body.hostName || session.displayName || session.username || '观众').slice(0, 40);

  if (body.action === 'create') {
    if (!limiter.allow(`create:${ip}`, 5, 60_000)) {
      return NextResponse.json({ error: '创建房间过于频繁，请稍后再试' }, { status: 429 });
    }
    if (!body.state) return NextResponse.json({ error: '缺少播放状态' }, { status: 400 });
    try {
      const { room, hostKey } = partyStore.create({ hostName: name, state: body.state });
      return NextResponse.json({ roomId: room.id, hostKey, snapshot: room.snapshot() });
    } catch (err) {
      return NextResponse.json(
        { error: err instanceof Error ? err.message : '创建房间失败' },
        { status: 400 }
      );
    }
  }

  if (body.action === 'join') {
    if (!limiter.allow(`join:${ip}`, 30, 60_000)) {
      return NextResponse.json({ error: '加入房间过于频繁，请稍后再试' }, { status: 429 });
    }
    const roomId = (body.roomId || '').trim();
    if (!roomId) return NextResponse.json({ error: '缺少房间号' }, { status: 400 });
    const room = partyStore.get(roomId);
    if (!room) return NextResponse.json({ error: '房间不存在或已过期' }, { status: 404 });
    try {
      const member = room.join(name);
      return NextResponse.json({ memberId: member.id, snapshot: room.snapshot() });
    } catch (err) {
      return NextResponse.json(
        { error: err instanceof Error ? err.message : '加入房间失败' },
        { status: 409 }
      );
    }
  }

  return NextResponse.json({ error: '未知操作' }, { status: 400 });
}
