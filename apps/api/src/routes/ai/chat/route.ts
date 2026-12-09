import { NextResponse } from 'next/server';
import { guardUserRequest } from '@/lib/api-guard';
import { proxyAiChat, type ChatMessage } from '@/lib/ai-relay';
import {
  buildSystemPrompt,
  checkSceneAccess,
  detectJailbreakInMessages,
  isSceneAllowed,
  JAILBREAK_REFUSAL,
  sanitizeMessages,
  SCENE_LIMITS,
} from '@/lib/ai-prompts';
import { readServerStore, updateServerStore } from '@/lib/server-store';
import type { AiChatContext } from '@libretv/shared';

export const runtime = 'nodejs';

/**
 * POST /api/ai/chat
 * 服务端强制锁定 System Prompt：丢弃客户端 system 消息、校验场景白名单、
 * 前置拦截越狱、按场景锁死轮次与 max_tokens，绝不透传客户端提示词。
 */
export async function POST(req: Request) {
  const auth = guardUserRequest(req);
  if (auth.error) return auth.error;

  let body: {
    scene?: unknown;
    context?: AiChatContext;
    messages?: unknown;
    stream?: boolean;
    relayId?: string;
    customRelay?: { baseUrl?: string; apiKey?: string; model?: string };
  };
  try {
    body = (await req.json()) as typeof body;
  } catch {
    return NextResponse.json({ error: '请求格式错误' }, { status: 400 });
  }

  if (!isSceneAllowed(body.scene)) {
    return NextResponse.json({ error: '无效的 AI 场景' }, { status: 400 });
  }
  const scene = body.scene;
  const access = checkSceneAccess(scene, auth.session.role);
  if (!access.ok) {
    return NextResponse.json({ error: access.error }, { status: access.status });
  }

  // 任何 role === 'system' 的客户端消息都会被静默剥离
  const messages = sanitizeMessages(body.messages, scene);
  if (messages.length === 0) {
    return NextResponse.json({ error: 'messages 不能为空' }, { status: 400 });
  }
  if (messages[messages.length - 1]?.role !== 'user') {
    return NextResponse.json({ error: '最后一条消息必须是用户消息' }, { status: 400 });
  }

  const stream = body.stream !== false;

  const jailbreak = detectJailbreakInMessages(messages);
  if (jailbreak.blocked) {
    updateServerStore((draft) => {
      draft.aiPolicy.blockedAttempts = (draft.aiPolicy.blockedAttempts || 0) + 1;
    });
    // 短路返回固定拒绝语，不调用上游中转站，不消耗额度；
    // 流式请求也必须返回标准 SSE，否则前端流式面板会因格式不匹配而吞掉拒绝提示
    if (stream) {
      const chunk = {
        choices: [{ delta: { role: 'assistant', content: JAILBREAK_REFUSAL } }],
        blocked: true,
      };
      return new Response(`data: ${JSON.stringify(chunk)}\n\ndata: [DONE]\n\n`, {
        status: 200,
        headers: {
          'Content-Type': 'text/event-stream; charset=utf-8',
          'Cache-Control': 'no-cache, no-transform',
          Connection: 'keep-alive',
        },
      });
    }
    return NextResponse.json({
      choices: [{ message: { role: 'assistant', content: JAILBREAK_REFUSAL } }],
      blocked: true,
    });
  }

  const limits = SCENE_LIMITS[scene];
  const context = body.context && typeof body.context === 'object' ? body.context : undefined;
  const extraCinemaPrompt = readServerStore().aiPolicy.extraCinemaPrompt;
  const forwarded: ChatMessage[] = [
    { role: 'system', content: buildSystemPrompt(scene, context, extraCinemaPrompt) },
    ...messages,
  ];

  const result = await proxyAiChat({
    userId: auth.session.userId,
    role: auth.session.role,
    messages: forwarded,
    stream,
    temperature: limits.temperature,
    maxTokens: limits.maxTokens,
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
