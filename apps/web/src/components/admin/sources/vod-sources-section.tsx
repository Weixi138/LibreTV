'use client';

import { useEffect, useMemo, useState } from 'react';
import type {
  AdminLiveSource,
  AdminSubscription,
  AdminVodSource,
  PublicPrivateMediaSource,
  SourceClassificationSuggestion,
  SourceMonitorConfig,
  SourceMonitorRecord,
} from '@/lib/admin-dto';
import { Icon } from '@/components/icon';
import { useToast } from '@/components/toast';
import { adminJson } from '../admin-types';
import { cn } from '@/lib/utils';
import {
  VOD_SOURCE_CATEGORIES,
  VOD_SOURCE_CATEGORY_LABELS,
  type VodSourceCategory,
} from '@libretv/shared';
import type { SaveAll } from './types';

/** 点播与短剧采集源区块：自动巡检、AI 分类识别、分类筛选与单条源维护 */
export function VodSourcesSection({
  sources,
  liveSources,
  saving,
  classifying,
  setClassifying,
  onProbeAll,
  probing,
  onChange,
  saveAll,
}: {
  sources: AdminVodSource[];
  liveSources: AdminLiveSource[];
  onChange: (
    nextVod: AdminVodSource[],
    nextLive: AdminLiveSource[],
    nextPrivate?: PublicPrivateMediaSource[],
    nextSubscriptions?: AdminSubscription[]
  ) => void;
  saving: boolean;
  classifying: boolean;
  setClassifying: (busy: boolean) => void;
  onProbeAll: () => void;
  probing: boolean;
  saveAll: SaveAll;
}) {
  const { toast } = useToast();

  // 单条添加：影视与短剧源
  const [newName, setNewName] = useState('');
  const [newUrl, setNewUrl] = useState('');
  const [newCategory, setNewCategory] = useState<VodSourceCategory>('general');
  const [newIsAdult, setNewIsAdult] = useState(false);
  const [vodSearch, setVodSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<VodSourceCategory | 'all'>('all');
  const [classifyPreview, setClassifyPreview] = useState<SourceClassificationSuggestion[] | null>(null);
  const [selectedSuggestions, setSelectedSuggestions] = useState<Set<string>>(new Set());
  const [monitorConfig, setMonitorConfig] = useState<SourceMonitorConfig | null>(null);
  const [monitorHistory, setMonitorHistory] = useState<SourceMonitorRecord[]>([]);
  const [monitorBusy, setMonitorBusy] = useState(false);

  const loadMonitor = async () => {
    try {
      const data = await adminJson<{ config: SourceMonitorConfig; history: SourceMonitorRecord[] }>(
        '/api/admin/sources/monitor'
      );
      setMonitorConfig(data.config);
      setMonitorHistory(data.history);
    } catch {
      // 巡检配置读取失败时保留当前视图，不阻塞源管理
    }
  };

  useEffect(() => {
    void loadMonitor();
  }, []);

  const runClassify = async () => {
    if (sources.length === 0) {
      toast('请先添加需要识别的播放源', 'warning');
      return;
    }
    setClassifying(true);
    try {
      const data = await adminJson<{ suggestions: SourceClassificationSuggestion[] }>(
        '/api/admin/sources/classify',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ sourceKeys: sources.map((s) => s.key) }),
        }
      );
      setClassifyPreview(data.suggestions);
      setSelectedSuggestions(new Set(data.suggestions.map((s) => s.key)));
    } catch (err) {
      toast(err instanceof Error ? err.message : '智能识别失败', 'error');
    } finally {
      setClassifying(false);
    }
  };

  const applyClassify = async () => {
    if (!classifyPreview) return;
    const keys = sources.filter((s) => selectedSuggestions.has(s.key)).map((s) => s.key);
    if (keys.length === 0) {
      toast('请至少勾选一条建议', 'warning');
      return;
    }
    setClassifying(true);
    try {
      const data = await adminJson<{ sources?: AdminVodSource[] }>(
        '/api/admin/sources/classify',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ sourceKeys: keys, apply: true }),
        }
      );
      if (Array.isArray(data.sources)) onChange(data.sources, liveSources);
      setClassifyPreview(null);
      toast(`已写入 ${keys.length} 条分类建议`, 'success');
    } catch (err) {
      toast(err instanceof Error ? err.message : '写入分类失败', 'error');
    } finally {
      setClassifying(false);
    }
  };

  const triggerMonitor = async (action: 'run' | 'clear' | 'disable') => {
    setMonitorBusy(true);
    try {
      const data = await adminJson<{
        summary?: { checked: number; ok: number; failed: number };
        affected?: number;
        sources: AdminVodSource[];
        config: SourceMonitorConfig;
        history: SourceMonitorRecord[];
      }>('/api/admin/sources/monitor', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action }),
      });
      onChange(data.sources, liveSources);
      setMonitorConfig(data.config);
      setMonitorHistory(data.history);
      toast(
        action === 'run'
          ? `巡检完成：检查 ${data.summary?.checked ?? 0} 个源，健康 ${data.summary?.ok ?? 0} 个`
          : `已处理 ${data.affected ?? 0} 个失效源`,
        'success'
      );
    } catch (err) {
      toast(err instanceof Error ? err.message : '巡检操作失败', 'error');
    } finally {
      setMonitorBusy(false);
    }
  };

  const updateMonitor = async (patch: Partial<SourceMonitorConfig>) => {
    if (!monitorConfig) return;
    const next = { ...monitorConfig, ...patch };
    setMonitorConfig(next);
    try {
      await adminJson('/api/admin/sources/monitor', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ config: next }),
      });
      toast('巡检策略已更新', 'success');
    } catch (err) {
      toast(err instanceof Error ? err.message : '策略更新失败', 'error');
    }
  };

  const filteredVodSources = useMemo(() => {
    const q = vodSearch.trim().toLowerCase();
    return sources.filter((s) => {
      if (categoryFilter !== 'all' && s.category !== categoryFilter) return false;
      if (!q) return true;
      return s.name.toLowerCase().includes(q) || s.url.toLowerCase().includes(q);
    });
  }, [sources, vodSearch, categoryFilter]);

  const offlineVodCount = useMemo(
    () => sources.filter((s) => s.lastOk === false).length,
    [sources]
  );

  const addVodSource = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newName.trim() || !/^https?:\/\//.test(newUrl.trim())) {
      toast('请填写有效名称和 http(s):// 接口地址', 'error');
      return;
    }
    const item: AdminVodSource = {
      key: `adm_${Date.now()}`,
      name: newName.trim(),
      url: newUrl.trim().replace(/\/+$/, ''),
      category: newCategory,
      isAdult: newIsAdult,
      tags: [],
      weight: 50,
      healthScore: 100,
      enabled: true,
    };
    const next = [...sources, item];
    setNewName('');
    setNewUrl('');
    setNewIsAdult(false);
    saveAll(next, liveSources);
  };

  return (
    <>
      {/* 2. 点播与短剧源 */}
      <section className="rounded-2xl bg-surface border border-line/80 p-5 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
          <div>
            <div className="flex items-center gap-2">
              <h2 className="text-base font-semibold text-content">影视与短剧采集源（全局下发）</h2>
              <span className="text-xs text-muted tabular-nums">
                共 {sources.length} 个 · 已启用 {sources.filter((s) => s.enabled).length}
              </span>
            </div>
            <p className="text-xs text-muted mt-0.5">启用后的源站将作为默认源下发至所有成员端，支持 Apple CMS / 短剧专线</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {sources.length > 0 && (
              <>
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => {
                    const allOn = sources.every((s) => s.enabled);
                    void saveAll(
                      sources.map((s) => ({ ...s, enabled: !allOn })),
                      liveSources
                    );
                  }}
                  className="btn-sm btn-ghost"
                >
                  {sources.every((s) => s.enabled) ? '全部停用' : '全部启用'}
                </button>
                {offlineVodCount > 0 && (
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() =>
                      void saveAll(
                        sources.filter((s) => s.lastOk !== false),
                        liveSources,
                        undefined,
                        undefined,
                        `已移除 ${offlineVodCount} 个测活离线源`
                      )
                    }
                    className="btn-sm btn-ghost text-danger"
                  >
                    清除离线源 ({offlineVodCount})
                  </button>
                )}
              </>
            )}
            <button type="button" onClick={onProbeAll} disabled={probing} className="btn-sm btn-ghost">
              <Icon name="refresh" className={cn('w-3.5 h-3.5', probing && 'animate-spin')} />
              {probing ? '测活中...' : '一键全量测活'}
            </button>
            <button type="button" onClick={() => void triggerMonitor('run')} disabled={monitorBusy} className="btn-sm btn-ghost">
              <Icon name="bolt" className={cn('w-3.5 h-3.5', monitorBusy && 'animate-spin')} />
              立即全量巡检
            </button>
            <button type="button" onClick={() => void runClassify()} disabled={classifying || sources.length === 0} className="btn-primary btn-sm">
              <Icon name="cpu" className="w-3.5 h-3.5" />
              {classifying ? '识别中...' : 'AI 智能识别分类'}
            </button>
          </div>
        </div>

        {monitorConfig && (
          <div className="mb-4 rounded-xl bg-chip/60 border border-line/60 p-3.5 flex flex-wrap items-center gap-x-5 gap-y-3 text-xs">
            <span className="font-medium text-content">自动巡检</span>
            <label className="flex items-center gap-1.5 text-muted cursor-pointer">
              <input
                type="checkbox"
                checked={monitorConfig.enabled}
                onChange={(e) => void updateMonitor({ enabled: e.target.checked })}
                className="rounded border-line accent-accent"
              />
              启用
            </label>
            <label className="flex items-center gap-1.5 text-muted">
              间隔
              <select
                value={monitorConfig.intervalMinutes}
                onChange={(e) =>
                  void updateMonitor({ intervalMinutes: Number(e.target.value) as SourceMonitorConfig['intervalMinutes'] })
                }
                className="input h-8 py-0 text-xs"
              >
                {[15, 30, 60, 180, 360].map((value) => (
                  <option key={value} value={value}>{value} 分钟</option>
                ))}
              </select>
            </label>
            <label className="flex items-center gap-1.5 text-muted tabular-nums">
              失败阈值
              <input
                type="number"
                min={1}
                max={20}
                value={monitorConfig.failThreshold}
                onChange={(e) => void updateMonitor({ failThreshold: Number(e.target.value) })}
                className="input h-8 w-16 py-0 text-xs"
              />
            </label>
            <label className="flex items-center gap-1.5 text-muted cursor-pointer">
              <input
                type="checkbox"
                checked={monitorConfig.deepProbeM3u8}
                onChange={(e) => void updateMonitor({ deepProbeM3u8: e.target.checked })}
                className="rounded border-line accent-accent"
              />
              深度探测 m3u8
            </label>
            <label className="flex items-center gap-1.5 text-muted cursor-pointer">
              <input
                type="checkbox"
                checked={monitorConfig.autoRecover}
                onChange={(e) => void updateMonitor({ autoRecover: e.target.checked })}
                className="rounded border-line accent-accent"
              />
              半开自动恢复
            </label>
            <span className="text-faint tabular-nums">最近记录 {monitorHistory.length}/20</span>
            <button type="button" disabled={monitorBusy} onClick={() => void triggerMonitor('disable')} className="btn-ghost btn-sm">
              停用全部失效源
            </button>
            <button type="button" disabled={monitorBusy} onClick={() => void triggerMonitor('clear')} className="btn-ghost btn-sm text-danger">
              清理失效源
            </button>
          </div>
        )}

        <div className="mb-4 flex flex-wrap items-center gap-1.5">
          <span className="text-xs text-faint mr-1">分类筛选:</span>
          <button
            type="button"
            onClick={() => setCategoryFilter('all')}
            className={cn(
              'px-2.5 py-1 rounded-full text-xs font-medium transition-colors',
              categoryFilter === 'all' ? 'bg-accent text-on-accent' : 'bg-chip text-muted hover:text-content'
            )}
          >
            全部 {sources.length}
          </button>
          {VOD_SOURCE_CATEGORIES.map((category) => {
            const count = sources.filter((s) => s.category === category).length;
            return (
              <button
                key={category}
                type="button"
                onClick={() => setCategoryFilter(category)}
                className={cn(
                  'px-2.5 py-1 rounded-full text-xs font-medium transition-colors tabular-nums',
                  categoryFilter === category ? 'bg-accent text-on-accent' : 'bg-chip text-muted hover:text-content'
                )}
              >
                {VOD_SOURCE_CATEGORY_LABELS[category]} {count}
              </button>
            );
          })}
        </div>

        <form onSubmit={addVodSource} className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 mb-4 p-3.5 rounded-xl bg-chip/60 border border-line/60">
          <input
            type="text"
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            placeholder="源站名称（如 极速蓝光源）"
            className="input sm:col-span-3 bg-surface"
          />
          <input
            type="url"
            value={newUrl}
            onChange={(e) => setNewUrl(e.target.value)}
            placeholder="https://example.com/api.php/provide/vod"
            className="input sm:col-span-5 bg-surface"
          />
          <select
            value={newCategory}
            onChange={(e) => setNewCategory(e.target.value as VodSourceCategory)}
            className="input sm:col-span-2 bg-surface"
          >
            <option value="general">综合源</option>
            <option value="movie_tv">影视源</option>
            <option value="anime">动漫源</option>
            <option value="short">短剧源</option>
            <option value="variety_doc">综艺纪录片</option>
            <option value="private">私有库</option>
          </select>
          <button type="submit" disabled={saving} className="btn-primary sm:col-span-2 h-10">
            <Icon name="plus" className="w-4 h-4" />
            添加
          </button>
          <label className="sm:col-span-12 flex items-center gap-2 text-xs text-muted cursor-pointer">
            <input
              type="checkbox"
              checked={newIsAdult}
              onChange={(e) => setNewIsAdult(e.target.checked)}
              className="rounded border-line accent-accent"
            />
            标记为成人敏感源（青少年模式将自动屏蔽）
          </label>
        </form>

        {sources.length > 6 && (
          <div className="mb-3">
            <input
              type="search"
              value={vodSearch}
              onChange={(e) => setVodSearch(e.target.value)}
              placeholder={`搜索已配置的 ${sources.length} 个点播源（按名称或域名）...`}
              className="input w-full text-xs"
            />
          </div>
        )}

        <div className="divide-y divide-line/60 max-h-[520px] overflow-y-auto scrollbar-thin pr-1">
          {sources.length === 0 ? (
            <p className="text-sm text-muted py-6 text-center">暂无配置，可在上方导入订阅链接或手动添加单个点播源</p>
          ) : filteredVodSources.length === 0 ? (
            <p className="text-sm text-muted py-6 text-center">没有匹配「{vodSearch}」的点播源</p>
          ) : (
            filteredVodSources.map((s) => (
              <div key={s.key} className="py-3.5 flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span
                      className={cn(
                        'w-2 h-2 rounded-full shrink-0',
                        s.autoDisabled ? 'bg-danger' : s.lastOk === false ? 'bg-warning' : s.enabled ? 'bg-success' : 'bg-faint'
                      )}
                    />
                    <span className="text-sm font-medium text-content truncate">{s.name}</span>
                    <span className="text-[11px] px-2 py-0.5 rounded-full bg-chip text-muted">
                      {VOD_SOURCE_CATEGORY_LABELS[s.category]}
                    </span>
                    {typeof s.aiConfidence === 'number' && (
                      <span className="text-[11px] px-2 py-0.5 rounded-full bg-info/10 text-info tabular-nums">
                        AI 识别 {s.aiConfidence}%
                      </span>
                    )}
                    {s.autoDisabled && (
                      <span className="text-[11px] px-2 py-0.5 rounded-full bg-danger/10 text-danger">
                        自动熔断
                      </span>
                    )}
                    {s.isAdult && (
                      <span className="text-[11px] px-2 py-0.5 rounded-full bg-warning/15 text-warning">
                        分级限制
                      </span>
                    )}
                  </div>
                  <p className="text-xs text-faint mt-0.5 truncate tabular-nums">
                    {s.url}
                    {typeof s.latencyMs === 'number' && ` · ${s.latencyMs}ms`}
                    {s.lastError && ` · ${s.lastError}`}
                  </p>
                  <div className="mt-2 flex items-center gap-2 max-w-sm">
                    <div className="h-1.5 flex-1 rounded-full bg-chip overflow-hidden">
                      <div
                        className={cn(
                          'h-full rounded-full',
                          s.healthScore >= 80 ? 'bg-success' : s.healthScore >= 50 ? 'bg-warning' : 'bg-danger'
                        )}
                        style={{ width: `${Math.max(0, Math.min(100, s.healthScore))}%` }}
                      />
                    </div>
                    <span className="text-[11px] text-muted tabular-nums">健康 {s.healthScore} 分</span>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <select
                    aria-label={`${s.name} 分类`}
                    value={s.category}
                    onChange={(e) =>
                      void saveAll(
                        sources.map((x) =>
                          x.key === s.key ? { ...x, category: e.target.value as VodSourceCategory } : x
                        ),
                        liveSources
                      )
                    }
                    className="input h-8 py-0 text-xs"
                  >
                    {VOD_SOURCE_CATEGORIES.map((category) => (
                      <option key={category} value={category}>{VOD_SOURCE_CATEGORY_LABELS[category]}</option>
                    ))}
                  </select>
                  <input
                    aria-label={`${s.name} 标签`}
                    key={`${s.key}-tags-${s.tags.join(',')}`}
                    defaultValue={s.tags.join(', ')}
                    onBlur={(e) =>
                      void saveAll(
                        sources.map((x) =>
                          x.key === s.key
                            ? {
                                ...x,
                                tags: e.target.value
                                  .split(/[,，]/)
                                  .map((tag) => tag.trim())
                                  .filter(Boolean),
                              }
                            : x
                        ),
                        liveSources
                      )
                    }
                    placeholder="标签，逗号分隔"
                    className="input h-8 w-32 py-0 text-xs"
                  />
                  <input
                    aria-label={`${s.name} 权重`}
                    key={`${s.key}-weight-${s.weight}`}
                    type="number"
                    min={1}
                    max={100}
                    defaultValue={s.weight}
                    onBlur={(e) =>
                      void saveAll(
                        sources.map((x) =>
                          x.key === s.key
                            ? { ...x, weight: Math.min(100, Math.max(1, Number(e.target.value) || 50)) }
                            : x
                        ),
                        liveSources
                      )
                    }
                    className="input h-8 w-16 py-0 text-xs tabular-nums"
                  />
                  <button
                    type="button"
                    role="switch"
                    aria-checked={s.enabled}
                    onClick={() => {
                      const next = sources.map((x) => (x.key === s.key ? { ...x, enabled: !x.enabled } : x));
                      void saveAll(next, liveSources);
                    }}
                    className={cn(
                      'w-10 h-6 rounded-full p-0.5 transition-colors',
                      s.enabled ? 'bg-success' : 'bg-chip border border-line'
                    )}
                  >
                    <span
                      className={cn(
                        'block w-5 h-5 rounded-full bg-white shadow transition-transform',
                        s.enabled ? 'translate-x-4' : 'translate-x-0'
                      )}
                    />
                  </button>
                  <button
                    type="button"
                    aria-label={`删除 ${s.name}`}
                    onClick={() => void saveAll(sources.filter((x) => x.key !== s.key), liveSources)}
                    className="p-1.5 rounded-full text-faint hover:text-danger hover:bg-danger/10 transition-colors"
                  >
                    <Icon name="trash" className="w-4 h-4" />
                  </button>
                </div>
              </div>
            ))
          )}
        </div>
      </section>
      {classifyPreview && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/25 backdrop-blur-sm px-4" role="dialog" aria-modal="true" aria-label="AI 智能识别分类预览">
          <div className="w-full max-w-2xl max-h-[80vh] overflow-y-auto rounded-2xl bg-surface border border-line shadow-[0_24px_72px_rgba(17,19,21,0.16)] p-5 sm:p-6">
            <div className="flex items-start justify-between gap-3 mb-4">
              <div>
                <h2 className="text-base font-semibold text-content">AI 智能识别分类预览</h2>
                <p className="text-xs text-muted mt-1">勾选需要写入的建议，原分类将替换为建议分类并保留置信度与理由</p>
              </div>
              <button
                type="button"
                onClick={() => setClassifyPreview(null)}
                aria-label="关闭预览"
                className="p-1.5 rounded-full text-faint hover:text-content hover:bg-hover"
              >
                <Icon name="close" className="w-4 h-4" />
              </button>
            </div>
            <div className="space-y-2">
              {classifyPreview.map((item) => (
                <label
                  key={item.key}
                  className="flex items-start gap-3 rounded-xl bg-chip/50 border border-line/60 p-3 cursor-pointer"
                >
                  <input
                    type="checkbox"
                    checked={selectedSuggestions.has(item.key)}
                    onChange={() =>
                      setSelectedSuggestions((prev) => {
                        const next = new Set(prev);
                        if (next.has(item.key)) next.delete(item.key);
                        else next.add(item.key);
                        return next;
                      })
                    }
                    className="mt-1 rounded border-line accent-accent"
                  />
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2 text-sm">
                      <span className="font-medium text-content">{item.name}</span>
                      <span className="text-xs text-muted">
                        {VOD_SOURCE_CATEGORY_LABELS[item.originalCategory]} 转为{' '}
                        <strong className="text-content">{VOD_SOURCE_CATEGORY_LABELS[item.category]}</strong>
                      </span>
                      <span className="text-[11px] px-2 py-0.5 rounded-full bg-info/10 text-info tabular-nums">
                        置信度 {item.confidence}%
                      </span>
                      <span className="text-[11px] px-2 py-0.5 rounded-full bg-chip text-muted">
                        {item.source === 'ai' ? 'AI 识别' : '内置规则'}
                      </span>
                    </div>
                    <p className="text-xs text-muted mt-1">{item.summary}</p>
                    {item.tags.length > 0 && (
                      <p className="text-[11px] text-faint mt-1">建议标签：{item.tags.join('、')}</p>
                    )}
                  </div>
                </label>
              ))}
            </div>
            <div className="mt-5 flex justify-end gap-2">
              <button type="button" onClick={() => setClassifyPreview(null)} className="btn-ghost btn-sm">
                取消
              </button>
              <button type="button" disabled={classifying} onClick={() => void applyClassify()} className="btn-primary btn-sm">
                {classifying ? '写入中...' : '一键写入所选'}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
