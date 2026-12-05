import { NextResponse } from 'next/server';
import { guardUserRequest } from '@/lib/api-guard';
import { fetchRelayModels } from '@/lib/ai-relay';
import { decryptApiKey, readServerStore } from '@/lib/server-store';

export const runtime = 'nodejs';

/**
 * POST /api/ai/models
 * 拉取 OpenAI 兼容中转站的 /v1/models 列表（带 SSRF 防护）。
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

  // 情况 1：通过已保存的 relayId 拉取（仅使用服务端解密后的 Key）
  if (body.relayId && !body.apiKey) {
    if (auth.session.role !== 'admin') {
      return NextResponse.json({ error: '仅管理员可刷新服务端节点模型' }, { status: 403 });
    }
    const relay = store.aiRelays.find((r) => r.id === body.relayId);
    if (!relay) {
      return NextResponse.json({ error: '未找到该中转站节点' }, { status: 404 });
    }
    const key = decryptApiKey(relay.apiKeyEncrypted, store);
    const res = await fetchRelayModels(relay.baseUrl, key);
    if (!res.ok) {
      return NextResponse.json({ error: res.error || '拉取模型失败', ms: res.ms }, { status: 502 });
    }
    return NextResponse.json({ models: res.models, ms: res.ms });
  }

  // 情况 2：传入 baseUrl + apiKey（管理员新建节点或成员 BYOK）
  if (auth.session.role !== 'admin' && !store.aiPolicy.allowMemberOwnKey) {
    return NextResponse.json({ error: '未开启自定义中转站权限' }, { status: 403 });
  }
  const baseUrl = String(body.baseUrl ?? '').trim();
  const apiKey = String(body.apiKey ?? '').trim();
  if (!baseUrl || !apiKey) {
    return NextResponse.json({ error: '请填写 Base URL 和 API Key' }, { status: 400 });
  }

  const res = await fetchRelayModels(baseUrl, apiKey);
  if (!res.ok) {
    return NextResponse.json({ error: res.error || '拉取模型失败', ms: res.ms }, { status: 502 });
  }
  return NextResponse.json({ models: res.models, ms: res.ms });
}
