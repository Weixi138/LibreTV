import { checkUpstreamAllowed, runWithSSRFProtection } from './ssrf';
import {
  checkMemberAiQuota,
  decryptApiKey,
  readServerStore,
  recordAiUsage,
  updateServerStore,
  type StoredAiRelay,
  type UserRole,
} from './server-store';

/**
 * AI 中转站池代理与故障转移核心逻辑：
 * - 所有上游请求强制经过 checkUpstreamAllowed + runWithSSRFProtection（防 SSRF / DNS Rebinding）；
 * - 服务端存储的 API Key 仅在此模块内解密使用，严禁返回给前端。
 */

export function normalizeRelayBaseUrl(raw: string): string {
  return raw.trim().replace(/\/+$/, '');
}

export function buildRelayEndpoint(baseUrl: string, suffix: '/models' | '/chat/completions'): string {
  const clean = normalizeRelayBaseUrl(baseUrl);
  if (suffix === '/chat/completions' && clean.endsWith('/chat/completions')) return clean;
  if (suffix === '/models' && clean.endsWith('/models')) return clean;
  return `${clean}${suffix}`;
}

export interface RelayTestResult {
  ok: boolean;
  ms: number;
  models: string[];
  error?: string;
}

export async function fetchRelayModels(
  baseUrl: string,
  apiKey: string,
  timeoutMs = 12_000
): Promise<{ ok: boolean; ms: number; models: string[]; error?: string }> {
  const endpoint = buildRelayEndpoint(baseUrl, '/models');
  const verdict = await checkUpstreamAllowed(endpoint);
  if (!verdict.ok) {
    return { ok: false, ms: 0, models: [], error: verdict.reason };
  }

  const start = Date.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await runWithSSRFProtection({}, () =>
      fetch(endpoint, {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          Accept: 'application/json',
        },
        signal: controller.signal,
      })
    );
    const ms = Date.now() - start;
    if (!res.ok) {
      let detail = `HTTP ${res.status}`;
      try {
        const errJson = (await res.json()) as { error?: { message?: string } };
        if (errJson?.error?.message) detail = `${detail}: ${errJson.error.message}`;
      } catch {
        // 忽略非 JSON 错误体
      }
      return { ok: false, ms, models: [], error: detail };
    }
    const json = (await res.json()) as { data?: Array<{ id?: string }> };
    const models = Array.isArray(json?.data)
      ? json.data
          .map((m) => (typeof m?.id === 'string' ? m.id.trim() : ''))
          .filter(Boolean)
          .sort((a, b) => a.localeCompare(b))
      : [];
    return { ok: true, ms, models };
  } catch (err) {
    const ms = Date.now() - start;
    const msg =
      err instanceof Error
        ? err.name === 'AbortError'
          ? '请求超时'
          : err.message
        : '网络异常';
    return { ok: false, ms, models: [], error: msg };
  } finally {
    clearTimeout(timer);
  }
}

export async function testRelayConnection(
  baseUrl: string,
  apiKey: string
): Promise<RelayTestResult> {
  return fetchRelayModels(baseUrl, apiKey, 10_000);
}

export function getOrderedEnabledRelays(): StoredAiRelay[] {
  const store = readServerStore();
  return store.aiRelays
    .filter((r) => r.enabled && Boolean(r.apiKeyEncrypted))
    .slice()
    .sort((a, b) => {
      if (a.isPrimary !== b.isPrimary) return a.isPrimary ? -1 : 1;
      return a.priority - b.priority;
    });
}

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export interface ProxyChatOptions {
  userId: string;
  role: UserRole;
  messages: ChatMessage[];
  model?: string;
  stream?: boolean;
  temperature?: number;
  maxTokens?: number;
  relayId?: string;
  customRelay?: {
    baseUrl: string;
    apiKey: string;
    model?: string;
  };
  signal?: AbortSignal;
}

export async function proxyAiChat(
  opts: ProxyChatOptions
): Promise<
  | { ok: true; response: Response; relayName: string; model: string }
  | { ok: false; status: number; error: string }
> {
  const store = readServerStore();

  // 使用个人自带 Key 路径
  if (opts.customRelay && opts.customRelay.baseUrl && opts.customRelay.apiKey) {
    if (opts.role !== 'admin' && !store.aiPolicy.allowMemberOwnKey) {
      return { ok: false, status: 403, error: '管理员未开启成员自带 API Key 权限' };
    }
    const endpoint = buildRelayEndpoint(opts.customRelay.baseUrl, '/chat/completions');
    const verdict = await checkUpstreamAllowed(endpoint);
    if (!verdict.ok) {
      return { ok: false, status: 400, error: verdict.reason };
    }
    const model = opts.customRelay.model || opts.model || 'gpt-4o-mini';
    try {
      const res = await runWithSSRFProtection({}, () =>
        fetch(endpoint, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${opts.customRelay!.apiKey.trim()}`,
          },
          body: JSON.stringify({
            model,
            messages: opts.messages,
            stream: opts.stream ?? true,
            ...(typeof opts.temperature === 'number' ? { temperature: opts.temperature } : {}),
            ...(typeof opts.maxTokens === 'number' ? { max_tokens: opts.maxTokens } : {}),
          }),
          signal: opts.signal,
        })
      );
      if (!res.ok) {
        const text = await res.text().catch(() => '');
        return {
          ok: false,
          status: res.status,
          error: text ? `上游返回 ${res.status}: ${text.slice(0, 200)}` : `上游返回 ${res.status}`,
        };
      }
      recordAiUsage(opts.userId);
      return { ok: true, response: res, relayName: '个人自带中转站', model };
    } catch (err) {
      return {
        ok: false,
        status: 502,
        error: err instanceof Error ? err.message : '中转站请求失败',
      };
    }
  }

  // 服务端中转站池路径：先校验普通成员每日限额
  const quota = checkMemberAiQuota(opts.userId, opts.role);
  if (!quota.allowed) {
    return {
      ok: false,
      status: 429,
      error: `已达到今日 AI 调用限额（${quota.used}/${quota.limit} 次），明日重置`,
    };
  }

  let candidates = getOrderedEnabledRelays();
  if (opts.relayId) {
    const picked = candidates.find((r) => r.id === opts.relayId);
    if (picked) {
      candidates = [picked, ...candidates.filter((r) => r.id !== picked.id)];
    }
  }

  if (candidates.length === 0) {
    return { ok: false, status: 503, error: '管理员尚未配置可用的 AI 中转站' };
  }

  let lastError = '所有 AI 中转站节点均不可用';
  let lastStatus = 502;

  for (const relay of candidates) {
    const apiKey = decryptApiKey(relay.apiKeyEncrypted, store);
    if (!apiKey) continue;

    const endpoint = buildRelayEndpoint(relay.baseUrl, '/chat/completions');
    const verdict = await checkUpstreamAllowed(endpoint);
    if (!verdict.ok) {
      lastError = verdict.reason;
      lastStatus = 400;
      continue;
    }

    const model = opts.model || relay.defaultModel || relay.models[0] || 'gpt-4o-mini';
    const start = Date.now();

    try {
      const res = await runWithSSRFProtection({}, () =>
        fetch(endpoint, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${apiKey}`,
          },
          body: JSON.stringify({
            model,
            messages: opts.messages,
            stream: opts.stream ?? true,
            ...(typeof opts.temperature === 'number' ? { temperature: opts.temperature } : {}),
            ...(typeof opts.maxTokens === 'number' ? { max_tokens: opts.maxTokens } : {}),
          }),
          signal: opts.signal,
        })
      );
      const ms = Date.now() - start;

      if (res.ok) {
        updateServerStore((draft) => {
          const target = draft.aiRelays.find((x) => x.id === relay.id);
          if (target) {
            target.latencyMs = ms;
            target.lastCheckedAt = Date.now();
            target.lastOk = true;
            target.lastError = undefined;
          }
        });
        recordAiUsage(opts.userId);
        return { ok: true, response: res, relayName: relay.name, model };
      }

      const errText = await res.text().catch(() => '');
      lastStatus = res.status;
      lastError = `节点 ${relay.name} 返回 ${res.status}${errText ? `: ${errText.slice(0, 120)}` : ''}`;

      updateServerStore((draft) => {
        const target = draft.aiRelays.find((x) => x.id === relay.id);
        if (target) {
          target.latencyMs = ms;
          target.lastCheckedAt = Date.now();
          target.lastOk = false;
          target.lastError = lastError;
        }
      });

      // 400/401/403 等客户端参数错误不一定是节点故障，但 429/5xx 触发故障自动切换
      if (res.status < 500 && res.status !== 429 && res.status !== 401 && res.status !== 403) {
        break;
      }
    } catch (err) {
      if (opts.signal?.aborted) {
        return { ok: false, status: 499, error: '请求已取消' };
      }
      lastError = `节点 ${relay.name} 连接失败: ${err instanceof Error ? err.message : '网络异常'}`;
      lastStatus = 502;
      updateServerStore((draft) => {
        const target = draft.aiRelays.find((x) => x.id === relay.id);
        if (target) {
          target.lastCheckedAt = Date.now();
          target.lastOk = false;
          target.lastError = lastError;
        }
      });
    }
  }

  return { ok: false, status: lastStatus, error: lastError };
}
