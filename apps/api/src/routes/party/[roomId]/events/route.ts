import { guardUserRequest } from '@/lib/api-guard';
import { partyStore, type PartyEvent } from '@/lib/party';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** SSE：加入即推送房间快照，之后逐条广播状态 / 聊天 / 成员变化 */
export async function GET(
  req: Request,
  context: { params: Promise<{ roomId: string }> }
) {
  const guarded = guardUserRequest(req);
  if (guarded.error) return guarded.error;
  const { roomId } = await context.params;
  const room = partyStore.get(roomId);
  if (!room) return new Response('房间不存在或已过期', { status: 404 });

  const encoder = new TextEncoder();
  let cleanup = () => {};

  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      let closed = false;
      const send = (event: PartyEvent) => {
        if (closed) return;
        try {
          controller.enqueue(encoder.encode(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`));
        } catch {
          closed = true;
        }
      };
      send({ type: 'snapshot', room: room.snapshot() });
      const unsubscribe = room.subscribe(send);
      const heartbeat = setInterval(() => {
        if (closed) return;
        try {
          controller.enqueue(encoder.encode(': ping\n\n'));
        } catch {
          closed = true;
        }
      }, 25_000);
      if (typeof heartbeat.unref === 'function') heartbeat.unref();

      const close = () => {
        if (closed) return;
        closed = true;
        clearInterval(heartbeat);
        unsubscribe();
        try {
          controller.close();
        } catch {
          /* 已断开 */
        }
        req.signal.removeEventListener('abort', close);
      };
      cleanup = close;
      req.signal.addEventListener('abort', close);
    },
    cancel() {
      cleanup();
    },
  });

  return new Response(stream, {
    headers: {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    },
  });
}
