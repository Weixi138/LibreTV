import crypto from 'node:crypto';
import { NextResponse } from 'next/server';
import { guardAdminRequest } from '@/lib/api-guard';
import { normalizeRelayBaseUrl } from '@/lib/ai-relay';
import {
  encryptApiKey,
  maskApiKey,
  readServerStore,
  toPublicAiRelay,
  updateServerStore,
  type AiPolicy,
} from '@/lib/server-store';

export const runtime = 'nodejs';

/** GET /api/admin/ai：返回脱敏后的中转站池、策略与今日统计 */
export async function GET(req: Request) {
  const auth = guardAdminRequest(req);
  if (auth.error) return auth.error;

  const store = readServerStore();
  return NextResponse.json({
    relays: store.aiRelays.map(toPublicAiRelay),
    policy: store.aiPolicy,
    usage: store.aiUsage,
  });
}

/** POST /api/admin/ai：新增或编辑中转站节点（API Key 服务端加密落盘） */
export async function POST(req: Request) {
  const auth = guardAdminRequest(req);
  if (auth.error) return auth.error;

  let body: {
    id?: string;
    name?: string;
    baseUrl?: string;
    apiKey?: string;
    models?: string[];
    defaultModel?: string;
    enabled?: boolean;
    isPrimary?: boolean;
    priority?: number;
  };
  try {
    body = (await req.json()) as typeof body;
  } catch {
    return NextResponse.json({ error: '请求格式错误' }, { status: 400 });
  }

  const name = String(body.name ?? '').trim();
  const baseUrl = normalizeRelayBaseUrl(String(body.baseUrl ?? ''));
  if (!name || !/^https?:\/\//.test(baseUrl)) {
    return NextResponse.json({ error: '请填写有效的节点名称与 Base URL' }, { status: 400 });
  }

  const rawKey = typeof body.apiKey === 'string' ? body.apiKey.trim() : '';

  const { store } = updateServerStore((draft) => {
    const existing = body.id ? draft.aiRelays.find((r) => r.id === body.id) : undefined;

    if (body.isPrimary) {
      for (const r of draft.aiRelays) r.isPrimary = false;
    }

    if (existing) {
      existing.name = name;
      existing.baseUrl = baseUrl;
      if (rawKey) {
        existing.apiKeyEncrypted = encryptApiKey(rawKey, draft);
        existing.apiKeyMasked = maskApiKey(rawKey);
      }
      if (Array.isArray(body.models)) existing.models = body.models.filter(Boolean);
      if (typeof body.defaultModel === 'string') existing.defaultModel = body.defaultModel.trim();
      if (typeof body.enabled === 'boolean') existing.enabled = body.enabled;
      if (typeof body.isPrimary === 'boolean') existing.isPrimary = body.isPrimary;
      if (typeof body.priority === 'number') existing.priority = body.priority;
    } else {
      if (!rawKey) {
        throw new Error('新增中转站必须填写 API Key');
      }
      const models = Array.isArray(body.models) ? body.models.filter(Boolean) : [];
      draft.aiRelays.push({
        id: crypto.randomUUID(),
        name,
        baseUrl,
        apiKeyEncrypted: encryptApiKey(rawKey, draft),
        apiKeyMasked: maskApiKey(rawKey),
        models,
        defaultModel: typeof body.defaultModel === 'string' && body.defaultModel.trim()
          ? body.defaultModel.trim()
          : models[0] || 'gpt-4o-mini',
        enabled: body.enabled !== false,
        isPrimary: body.isPrimary ?? draft.aiRelays.length === 0,
        priority: typeof body.priority === 'number' ? body.priority : draft.aiRelays.length,
      });
    }
  });

  return NextResponse.json({
    success: true,
    relays: store.aiRelays.map(toPublicAiRelay),
  });
}

/** PUT /api/admin/ai：更新 AI 配额与安全策略 */
export async function PUT(req: Request) {
  const auth = guardAdminRequest(req);
  if (auth.error) return auth.error;

  let body: Partial<AiPolicy> & { primaryRelayId?: string };
  try {
    body = (await req.json()) as typeof body;
  } catch {
    return NextResponse.json({ error: '请求格式错误' }, { status: 400 });
  }

  const { store } = updateServerStore((draft) => {
    if (typeof body.memberDailyLimit === 'number' && body.memberDailyLimit >= 0) {
      draft.aiPolicy.memberDailyLimit = Math.floor(body.memberDailyLimit);
    }
    if (typeof body.allowMemberOwnKey === 'boolean') {
      draft.aiPolicy.allowMemberOwnKey = body.allowMemberOwnKey;
    }
    if (typeof body.hideServerKey === 'boolean') {
      draft.aiPolicy.hideServerKey = body.hideServerKey;
    }
    if (typeof body.extraCinemaPrompt === 'string') {
      // 仅管理员可达；内容在 ai-prompts 中永远追加于核心安全边界之后
      draft.aiPolicy.extraCinemaPrompt = body.extraCinemaPrompt.trim().slice(0, 500);
    }
    if (body.primaryRelayId) {
      for (const r of draft.aiRelays) {
        r.isPrimary = r.id === body.primaryRelayId;
      }
    }
  });

  return NextResponse.json({
    success: true,
    policy: store.aiPolicy,
    relays: store.aiRelays.map(toPublicAiRelay),
  });
}

/** DELETE /api/admin/ai：删除指定中转站节点 */
export async function DELETE(req: Request) {
  const auth = guardAdminRequest(req);
  if (auth.error) return auth.error;

  let id = '';
  try {
    const body = (await req.json()) as { id?: string };
    id = String(body.id ?? '').trim();
  } catch {
    return NextResponse.json({ error: '请求格式错误' }, { status: 400 });
  }
  if (!id) return NextResponse.json({ error: '缺少 id' }, { status: 400 });

  const { store } = updateServerStore((draft) => {
    draft.aiRelays = draft.aiRelays.filter((r) => r.id !== id);
    if (draft.aiRelays.length > 0 && !draft.aiRelays.some((r) => r.isPrimary)) {
      draft.aiRelays[0].isPrimary = true;
    }
  });

  return NextResponse.json({
    success: true,
    relays: store.aiRelays.map(toPublicAiRelay),
  });
}
