import { NextResponse } from 'next/server';
import { guardUserRequest } from '@/lib/api-guard';
import { testRelayConnection } from '@/lib/ai-relay';
import { decryptApiKey, readServerStore, updateServerStore } from '@/lib/server-store';

export const runtime = 'nodejs';

/**
 * POST /api/ai/test
 * 一键测活 OpenAI 兼容中转站，返回连通状态与延迟 ms（Key 仅服务端解密，永不返回）。
 */
export async function POST(req: Request) {
  const auth = guardUserRequest(req);
  if (auth.error) return auth.error;

  let body: { relayId?: string; baseUrl?: string; apiKey?: string };
  try {
    body = (await req.json()) as typeof body;
  } catch {
    return NextResponse.json({ error: '请求格式错误' }, { status: 400 });
  }

  const store = readServerStore();

  if (body.relayId && !body.apiKey) {
    if (auth.session.role !== 'admin') {
      return NextResponse.json({ error: '仅管理员可测活服务端节点' }, { status: 403 });
    }
    const relay = store.aiRelays.find((r) => r.id === body.relayId);
    if (!relay) {
      return NextResponse.json({ error: '未找到该中转站节点' }, { status: 404 });
    }
    const key = decryptApiKey(relay.apiKeyEncrypted, store);
    const result = await testRelayConnection(relay.baseUrl, key);
    updateServerStore((draft) => {
      const target = draft.aiRelays.find((r) => r.id === relay.id);
      if (target) {
        target.latencyMs = result.ms;
        target.lastCheckedAt = Date.now();
        target.lastOk = result.ok;
        target.lastError = result.error;
        if (result.ok && result.models.length > 0 && target.models.length === 0) {
          target.models = result.models;
          if (!target.defaultModel) target.defaultModel = result.models[0];
        }
      }
    });
    return NextResponse.json({
      ok: result.ok,
      ms: result.ms,
      modelsCount: result.models.length,
      models: result.models,
      error: result.error,
    });
  }

  if (auth.session.role !== 'admin' && !store.aiPolicy.allowMemberOwnKey) {
    return NextResponse.json({ error: '未开启自定义中转站权限' }, { status: 403 });
  }
  const baseUrl = String(body.baseUrl ?? '').trim();
  const apiKey = String(body.apiKey ?? '').trim();
  if (!baseUrl || !apiKey) {
    return NextResponse.json({ error: '请填写 Base URL 和 API Key' }, { status: 400 });
  }

  const result = await testRelayConnection(baseUrl, apiKey);
  return NextResponse.json({
    ok: result.ok,
    ms: result.ms,
    modelsCount: result.models.length,
    models: result.models,
    error: result.error,
  });
}
