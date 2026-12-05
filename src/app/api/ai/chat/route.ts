import { NextResponse } from 'next/server';
import { guardUserRequest } from '@/lib/api-guard';
import { proxyAiChat, type ChatMessage } from '@/lib/ai-relay';

export const runtime = 'nodejs';

/**
 * POST /api/ai/chat
 * 支持 SSE 流式透传 + SSRF 校验 + 故障自动切换 + 普通成员每日限额。
 */
export async function POST(req: Request) {
  const auth = guardUserRequest(req);
  if (auth.error) return auth.error;

  let body: {
    messages?: ChatMessage[];
    model?: string;
    stream?: boolean;
    temperature?: number;
    max_tokens?: number;
    relayId?: string;
    customRelay?: { baseUrl?: string; apiKey?: string; model?: string };
  };
  try {
    body = (await req.json()) as typeof body;
  } catch {
    return NextResponse.json({ error: '请求格式错误' }, { status: 400 });
  }

  if (!Array.isArray(body.messages) || body.messages.length === 0) {
    return NextResponse.json({ error: 'messages 不能为空' }, { status: 400 });
  }

  const messages: ChatMessage[] = body.messages
    .filter((m) => m && typeof m.content === 'string' && ['system', 'user', 'assistant'].includes(m.role))
    .slice(-30);

  if (messages.length === 0) {
    return NextResponse.json({ error: 'messages 格式无效' }, { status: 400 });
  }

  const stream = body.stream !== false;
  const result = await proxyAiChat({
    userId: auth.session.userId,
    role: auth.session.role,
    messages,
    model: typeof body.model === 'string' ? body.model.trim() : undefined,
    stream,
    temperature: typeof body.temperature === 'number' ? body.temperature : undefined,
    maxTokens: typeof body.max_tokens === 'number' ? body.max_tokens : undefined,
    relayId: typeof body.relayId === 'string' ? body.relayId : undefined,
    customRelay:
      body.customRelay?.baseUrl && body.customRelay?.apiKey
        ? {
            baseUrl: body.customRelay.baseUrl,
            apiKey: body.customRelay.apiKey,
            model: body.customRelay.model,
          }
        : undefined,
    signal: req.signal,
  });

  if (!result.ok) {
    return NextResponse.json({ error: result.error }, { status: result.status });
  }

  if (stream && result.response.body) {
    return new Response(result.response.body, {
      status: 200,
      headers: {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
        Connection: 'keep-alive',
        'X-LibreTV-Relay': encodeURIComponent(result.relayName),
        'X-LibreTV-Model': encodeURIComponent(result.model),
      },
    });
  }

  const data = await result.response.json().catch(() => ({}));
  return NextResponse.json(data);
}
