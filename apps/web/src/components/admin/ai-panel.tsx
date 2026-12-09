'use client';

import { useEffect, useRef, useState } from 'react';
import type { AiPolicy, AiUsageState, PublicAiRelay } from '@/lib/admin-dto';
import { Icon } from '@/components/icon';
import { useToast } from '@/components/toast';
import { adminJson } from './admin-types';
import { cn } from '@/lib/utils';

export function AiPoolPanel({
  relays,
  policy,
  usage,
  focusSignal = 0,
  onReload,
}: {
  relays: PublicAiRelay[];
  policy: AiPolicy;
  usage: AiUsageState;
  focusSignal?: number;
  onReload: () => void;
}) {
  const { toast } = useToast();
  const nameInputRef = useRef<HTMLInputElement>(null);
  const [name, setName] = useState('');
  const [baseUrl, setBaseUrl] = useState('');
  const [apiKey, setApiKey] = useState('');
  const [defaultModel, setDefaultModel] = useState('gpt-4o-mini');
  const [models, setModels] = useState<string[]>([]);
  const [fetchingModels, setFetchingModels] = useState(false);
  const [saving, setSaving] = useState(false);
  const [testingId, setTestingId] = useState<string | null>(null);

  const [limitInput, setLimitInput] = useState(String(policy.memberDailyLimit));
  const [extraPromptInput, setExtraPromptInput] = useState(policy.extraCinemaPrompt || '');

  // 顶部「新增接口 / 中转站」按钮在 AI Tab 下触发：滚动并聚焦新增表单
  useEffect(() => {
    if (focusSignal > 0 && nameInputRef.current) {
      nameInputRef.current.scrollIntoView({ behavior: 'smooth', block: 'center' });
      nameInputRef.current.focus();
    }
  }, [focusSignal]);

  const fetchModelsForDraft = async () => {
    if (!baseUrl.trim() || !apiKey.trim()) {
      toast('请先填写 Base URL 和 API Key', 'error');
      return;
    }
    setFetchingModels(true);
    try {
      const res = await adminJson<{ models: string[]; ms: number }>('/api/ai/models', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ baseUrl: baseUrl.trim(), apiKey: apiKey.trim() }),
      });
      setModels(res.models);
      if (res.models.length > 0 && !res.models.includes(defaultModel)) {
        setDefaultModel(res.models[0]);
      }
      toast(`拉取到 ${res.models.length} 个模型（${res.ms}ms）`, 'success');
    } catch (err) {
      toast(err instanceof Error ? err.message : '拉取模型失败', 'error');
    } finally {
      setFetchingModels(false);
    }
  };

  const addRelay = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim() || !baseUrl.trim() || !apiKey.trim()) {
      toast('请填写名称、Base URL 与 API Key', 'error');
      return;
    }
    setSaving(true);
    try {
      await adminJson('/api/admin/ai', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: name.trim(),
          baseUrl: baseUrl.trim(),
          apiKey: apiKey.trim(),
          models,
          defaultModel: defaultModel.trim() || 'gpt-4o-mini',
          enabled: true,
        }),
      });
      setName('');
      setBaseUrl('');
      setApiKey('');
      setModels([]);
      toast('AI 中转站已加密保存（Key 仅存服务端）', 'success');
      onReload();
    } catch (err) {
      toast(err instanceof Error ? err.message : '保存失败', 'error');
    } finally {
      setSaving(false);
    }
  };

  const testRelay = async (relayId: string) => {
    setTestingId(relayId);
    try {
      const res = await adminJson<{ ok: boolean; ms: number; modelsCount: number; error?: string }>(
        '/api/ai/test',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ relayId }),
        }
      );
      if (res.ok) {
        toast(`连通成功 · ${res.ms}ms（${res.modelsCount} 个模型）`, 'success');
      } else {
        toast(`测活失败：${res.error || '不可达'}`, 'error');
      }
      onReload();
    } catch (err) {
      toast(err instanceof Error ? err.message : '测活失败', 'error');
    } finally {
      setTestingId(null);
    }
  };

  const setPrimary = async (relayId: string) => {
    try {
      await adminJson('/api/admin/ai', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ primaryRelayId: relayId }),
      });
      toast('已设为默认主力中转站', 'success');
      onReload();
    } catch (err) {
      toast(err instanceof Error ? err.message : '操作失败', 'error');
    }
  };

  const toggleRelay = async (relay: PublicAiRelay) => {
    try {
      await adminJson('/api/admin/ai', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: relay.id,
          name: relay.name,
          baseUrl: relay.baseUrl,
          enabled: !relay.enabled,
        }),
      });
      onReload();
    } catch (err) {
      toast(err instanceof Error ? err.message : '操作失败', 'error');
    }
  };

  const deleteRelay = async (id: string) => {
    try {
      await adminJson('/api/admin/ai', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id }),
      });
      toast('已删除中转站', 'info');
      onReload();
    } catch (err) {
      toast(err instanceof Error ? err.message : '删除失败', 'error');
    }
  };

  const updatePolicy = async (patch: Partial<AiPolicy>) => {
    try {
      await adminJson('/api/admin/ai', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(patch),
      });
      toast('配额与安全策略已更新', 'success');
      onReload();
    } catch (err) {
      toast(err instanceof Error ? err.message : '更新失败', 'error');
    }
  };

  return (
    <div className="space-y-6">
      {/* 新增中转站 */}
      <section className="rounded-2xl bg-surface border border-line/80 p-5 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
          <div>
            <h2 className="text-base font-semibold text-content">添加 OpenAI 兼容中转站</h2>
            <p className="text-xs text-muted mt-0.5">
              支持 OneAPI / NewAPI / DeepSeek / OpenAI 官方等端点，API Key 使用 AES-256-GCM 仅在服务端落盘，永不下发前端
            </p>
          </div>
          <span className="text-xs text-muted tabular-nums">
            今日调用 {usage.totalCalls} 次
          </span>
        </div>

        <form onSubmit={addRelay} className="grid grid-cols-1 sm:grid-cols-12 gap-3">
          <input
            ref={nameInputRef}
            type="text"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="节点名称（如 OneAPI 主力）"
            className="input sm:col-span-4 bg-surface"
          />
          <input
            type="url"
            value={baseUrl}
            onChange={(e) => setBaseUrl(e.target.value)}
            placeholder="Base URL（如 https://api.relay.example/v1）"
            className="input sm:col-span-8 bg-surface"
          />
          <input
            type="password"
            value={apiKey}
            onChange={(e) => setApiKey(e.target.value)}
            placeholder="API Key（sk-...）"
            className="input sm:col-span-5 bg-surface"
          />
          {models.length > 0 ? (
            <select
              value={defaultModel}
              onChange={(e) => setDefaultModel(e.target.value)}
              className="input sm:col-span-3 bg-surface"
            >
              {models.map((m) => (
                <option key={m} value={m}>
                  {m}
                </option>
              ))}
            </select>
          ) : (
            <input
              type="text"
              value={defaultModel}
              onChange={(e) => setDefaultModel(e.target.value)}
              placeholder="默认模型（如 gpt-4o-mini）"
              className="input sm:col-span-3 bg-surface"
            />
          )}
          <button
            type="button"
            onClick={fetchModelsForDraft}
            disabled={fetchingModels}
            className="btn-ghost sm:col-span-2 h-10"
          >
            {fetchingModels ? '拉取中...' : '拉取模型'}
          </button>
          <button type="submit" disabled={saving} className="btn-primary sm:col-span-2 h-10">
            {saving ? '保存中...' : '保存节点'}
          </button>
        </form>
      </section>

      {/* 节点池列表与配额 */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <section className="lg:col-span-7 rounded-2xl bg-surface border border-line/80 p-5 sm:p-6">
          <h3 className="text-base font-semibold text-content mb-3">中转站节点池（故障自动切换）</h3>
          {relays.length === 0 ? (
            <p className="text-sm text-muted py-6 text-center">暂无 AI 中转站节点</p>
          ) : (
            <div className="space-y-3">
              {relays.map((r) => (
                <div
                  key={r.id}
                  className={cn(
                    'rounded-xl border p-4 transition-colors',
                    r.isPrimary ? 'border-success/60 bg-success/[0.03]' : 'border-line/80 bg-card'
                  )}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <span
                        className={cn(
                          'w-2.5 h-2.5 rounded-full shrink-0',
                          r.lastOk === false ? 'bg-danger' : r.enabled ? 'bg-success' : 'bg-faint'
                        )}
                      />
                      <span className="text-sm font-semibold text-content truncate">
                        {r.isPrimary ? '主力 · ' : '备用 · '}
                        {r.name}
                      </span>
                      {typeof r.latencyMs === 'number' && (
                        <span className="text-xs text-muted tabular-nums">{r.latencyMs}ms</span>
                      )}
                    </div>
                    <div className="flex items-center gap-1.5">
                      {!r.isPrimary && (
                        <button
                          type="button"
                          onClick={() => setPrimary(r.id)}
                          className="btn-sm btn-ghost"
                        >
                          设为主力
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => testRelay(r.id)}
                        disabled={testingId === r.id}
                        className="btn-sm btn-ghost"
                      >
                        {testingId === r.id ? '测活中...' : '测试连通'}
                      </button>
                      <button
                        type="button"
                        role="switch"
                        aria-checked={r.enabled}
                        onClick={() => toggleRelay(r)}
                        className={cn(
                          'w-9 h-5 rounded-full p-0.5 transition-colors ml-1',
                          r.enabled ? 'bg-success' : 'bg-chip border border-line'
                        )}
                      >
                        <span
                          className={cn(
                            'block w-4 h-4 rounded-full bg-white shadow transition-transform',
                            r.enabled ? 'translate-x-4' : 'translate-x-0'
                          )}
                        />
                      </button>
                      <button
                        type="button"
                        aria-label={`删除 ${r.name}`}
                        onClick={() => deleteRelay(r.id)}
                        className="p-1.5 rounded-full text-faint hover:text-danger hover:bg-danger/10"
                      >
                        <Icon name="trash" className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                  <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted">
                    <span className="truncate">{r.baseUrl}</span>
                    <span className="font-mono text-faint">{r.apiKeyMasked}</span>
                    <span>默认模型: {r.defaultModel}</span>
                    {r.lastError && <span className="text-danger">{r.lastError}</span>}
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>

        <section className="lg:col-span-5 rounded-2xl bg-surface border border-line/80 p-5 sm:p-6 space-y-4">
          <h3 className="text-base font-semibold text-content">配额与安全策略</h3>

          <div className="flex items-center justify-between gap-3 py-2 border-b border-line/60">
            <div>
              <p className="text-sm font-medium text-content">普通成员每日 AI 限额</p>
              <p className="text-xs text-muted">0 表示不限制；管理员不受限</p>
            </div>
            <div className="flex items-center gap-1.5">
              <input
                type="number"
                min={0}
                max={9999}
                value={limitInput}
                onChange={(e) => setLimitInput(e.target.value)}
                className="input w-20 text-center tabular-nums"
              />
              <button
                type="button"
                onClick={() => updatePolicy({ memberDailyLimit: Number(limitInput) || 0 })}
                className="btn-sm btn-primary"
              >
                保存
              </button>
            </div>
          </div>

          <div className="flex items-center justify-between gap-3 py-2 border-b border-line/60">
            <div>
              <p className="text-sm font-medium text-content">允许成员自带个人 Key</p>
              <p className="text-xs text-muted">开启后成员可在客户端传入自有中转站代理调用</p>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={policy.allowMemberOwnKey}
              onClick={() => updatePolicy({ allowMemberOwnKey: !policy.allowMemberOwnKey })}
              className={cn(
                'w-10 h-6 rounded-full p-0.5 transition-colors shrink-0',
                policy.allowMemberOwnKey ? 'bg-success' : 'bg-chip border border-line'
              )}
            >
              <span
                className={cn(
                  'block w-5 h-5 rounded-full bg-white shadow transition-transform',
                  policy.allowMemberOwnKey ? 'translate-x-4' : 'translate-x-0'
                )}
              />
            </button>
          </div>

          <div className="space-y-2 border-t border-line/60 pt-3">
            <div className="flex items-center justify-between gap-3">
              <div>
                <p className="text-sm font-medium text-content">系统提示词安全边界</p>
                <p className="text-xs text-muted">影视范围锁定与反越狱规则只读，管理员不可关闭</p>
              </div>
              <span className="inline-flex items-center gap-1 rounded-full bg-chip px-3 py-1 text-xs text-muted border border-line">
                <Icon name="shield" className="w-3.5 h-3.5 text-success" />
                强制启用
              </span>
            </div>
            <textarea
              value={extraPromptInput}
              onChange={(e) => setExtraPromptInput(e.target.value)}
              maxLength={500}
              rows={3}
              placeholder="可选：追加合规观影偏好，例如优先推荐豆瓣 7.5 分以上影片"
              className="input w-full resize-none text-sm"
            />
            <div className="flex items-center justify-between gap-3">
              <span className="text-xs text-muted tabular-nums">
                已拦截越狱或非法场景 {policy.blockedAttempts || 0} 次
              </span>
              <button
                type="button"
                onClick={() => updatePolicy({ extraCinemaPrompt: extraPromptInput })}
                className="btn-sm btn-primary"
              >
                保存追加规则
              </button>
            </div>
          </div>

          <div className="flex items-center justify-between gap-3 py-2">
            <div>
              <p className="text-sm font-medium text-content">隐藏 API Key 仅服务端转发</p>
              <p className="text-xs text-muted">所有 AI Key 永不下发至浏览器端</p>
            </div>
            <span className="inline-flex items-center gap-1 rounded-full bg-chip px-3 py-1 text-xs text-muted border border-line">
              <Icon name="shield" className="w-3.5 h-3.5 text-success" />
              强制启用
            </span>
          </div>
        </section>
      </div>
    </div>
  );
}
