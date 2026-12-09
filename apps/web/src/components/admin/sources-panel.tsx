'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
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
import { useAppStore } from '@/lib/store';
import { adminJson } from './admin-types';
import { cn, hostnameOf } from '@/lib/utils';
import {
  VOD_SOURCE_CATEGORIES,
  VOD_SOURCE_CATEGORY_LABELS,
  type VodSourceCategory,
} from '@libretv/shared';

export function SourcesPanel({
  sources,
  liveSources,
  privateSources = [],
  subscriptions = [],
  focusSignal = 0,
  onChange,
  onProbeAll,
  probing,
}: {
  sources: AdminVodSource[];
  liveSources: AdminLiveSource[];
  privateSources?: PublicPrivateMediaSource[];
  subscriptions?: AdminSubscription[];
  focusSignal?: number;
  onChange: (
    nextVod: AdminVodSource[],
    nextLive: AdminLiveSource[],
    nextPrivate?: PublicPrivateMediaSource[],
    nextSubscriptions?: AdminSubscription[]
  ) => void;
  onProbeAll: () => void;
  probing: boolean;
}) {
  const { toast } = useToast();
  const [saving, setSaving] = useState(false);
  const [importing, setImporting] = useState(false);
  const [syncingSubUrl, setSyncingSubUrl] = useState<string | null>(null);

  // 订阅 / 批量导入
  const [subUrl, setSubUrl] = useState('');
  const [bulkOpen, setBulkOpen] = useState(false);
  const [bulkText, setBulkText] = useState('');

  // 单条添加：影视与短剧源
  const [newName, setNewName] = useState('');
  const [newUrl, setNewUrl] = useState('');
  const [newCategory, setNewCategory] = useState<VodSourceCategory>('general');
  const [newIsAdult, setNewIsAdult] = useState(false);
  const [vodSearch, setVodSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<VodSourceCategory | 'all'>('all');
  const [classifying, setClassifying] = useState(false);
  const [classifyPreview, setClassifyPreview] = useState<SourceClassificationSuggestion[] | null>(null);
  const [selectedSuggestions, setSelectedSuggestions] = useState<Set<string>>(new Set());
  const [monitorConfig, setMonitorConfig] = useState<SourceMonitorConfig | null>(null);
  const [monitorHistory, setMonitorHistory] = useState<SourceMonitorRecord[]>([]);
  const [monitorBusy, setMonitorBusy] = useState(false);

  // 单条添加：IPTV 直播源
  const [newLiveName, setNewLiveName] = useState('');
  const [newLiveUrl, setNewLiveUrl] = useState('');
  const [newLiveEpg, setNewLiveEpg] = useState('');

  // 单条添加：私有 NAS / Alist / WebDAV
  const [privName, setPrivName] = useState('');
  const [privType, setPrivType] = useState<'alist' | 'webdav'>('alist');
  const [privUrl, setPrivUrl] = useState('');
  const [privRoot, setPrivRoot] = useState('/');
  const [privUser, setPrivUser] = useState('');
  const [privSecret, setPrivSecret] = useState('');

  const importInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (focusSignal > 0 && importInputRef.current) {
      importInputRef.current.scrollIntoView({ behavior: 'smooth', block: 'center' });
      importInputRef.current.focus();
    }
  }, [focusSignal]);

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

  // 检测当前浏览器本地设置中已导入、尚未同步至服务端后台的数据源
  const localCustomAPIs = useAppStore((s) => s.customAPIs);
  const localLiveSubs = useAppStore((s) => s.liveSubscriptions);
  const localSubscriptions = useAppStore((s) => s.subscriptions);

  const unsyncedLocal = useMemo(() => {
    const serverVodUrls = new Set(sources.map((s) => s.url.replace(/\/+$/, '')));
    const serverLiveUrls = new Set(liveSources.map((s) => s.url.trim()));
    const serverSubUrls = new Set(subscriptions.map((s) => s.url.replace(/\/+$/, '')));

    const vod = localCustomAPIs.filter((s) => s.url && !serverVodUrls.has(s.url.replace(/\/+$/, '')));
    const live = localLiveSubs.filter((s) => s.url && !serverLiveUrls.has(s.url.trim()));
    const subs = localSubscriptions.filter((s) => s.url && !serverSubUrls.has(s.url.replace(/\/+$/, '')));
    return { vod, live, subs, total: vod.length + live.length + subs.length };
  }, [localCustomAPIs, localLiveSubs, localSubscriptions, sources, liveSources, subscriptions]);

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

  const saveAll = async (
    nextVod: AdminVodSource[],
    nextLive: AdminLiveSource[],
    nextPrivatePayload?: Array<{
      key?: string;
      name: string;
      type: 'alist' | 'webdav';
      baseUrl: string;
      rootPath?: string;
      username?: string;
      secret?: string;
      enabled?: boolean;
    }>,
    nextSubscriptions?: AdminSubscription[],
    successMsg = '已保存并全局下发'
  ) => {
    setSaving(true);
    try {
      const res = await adminJson<{
        sources: AdminVodSource[];
        liveSources: AdminLiveSource[];
        privateSources?: PublicPrivateMediaSource[];
        subscriptions?: AdminSubscription[];
      }>('/api/admin/sources', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sources: nextVod,
          liveSources: nextLive,
          ...(nextPrivatePayload !== undefined ? { privateSources: nextPrivatePayload } : {}),
          ...(nextSubscriptions !== undefined ? { subscriptions: nextSubscriptions } : {}),
        }),
      });
      onChange(res.sources, res.liveSources, res.privateSources, res.subscriptions);
      toast(successMsg, 'success');
    } catch (err) {
      toast(err instanceof Error ? err.message : '保存失败', 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleImportSubscription = async (
    url: string,
    opts: { saveAsSubscription: boolean; importToGlobal: boolean }
  ) => {
    const clean = url.trim();
    if (!/^https?:\/\//.test(clean)) {
      toast('请填写以 http:// 或 https:// 开头的订阅地址', 'error');
      return;
    }
    setImporting(true);
    setSyncingSubUrl(clean);
    try {
      const res = await adminJson<{
        name?: string;
        parsedVod: number;
        parsedLive: number;
        addedVod: number;
        addedLive: number;
        statsSummary?: string;
        sources: AdminVodSource[];
        liveSources: AdminLiveSource[];
        privateSources?: PublicPrivateMediaSource[];
        subscriptions?: AdminSubscription[];
      }>('/api/admin/sources', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          url: clean,
          saveAsSubscription: opts.saveAsSubscription,
          importToGlobal: opts.importToGlobal,
        }),
      });
      onChange(res.sources, res.liveSources, res.privateSources, res.subscriptions);
      setSubUrl('');
      const msg = opts.importToGlobal
        ? `导入成功：新增 ${res.addedVod} 个点播源、${res.addedLive} 个直播源（共解析 ${res.parsedVod}/${res.parsedLive}）`
        : `已添加全局订阅「${res.name || hostnameOf(clean)}」（含 ${res.parsedVod} 点播 / ${res.parsedLive} 直播）`;
      toast(res.statsSummary ? `${msg}；${res.statsSummary}` : msg, 'success');
    } catch (err) {
      toast(err instanceof Error ? err.message : '订阅导入失败', 'error');
    } finally {
      setImporting(false);
      setSyncingSubUrl(null);
    }
  };

  const handleBulkImport = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!bulkText.trim()) {
      toast('请粘贴 JSON 配置或每行「名称,接口地址」文本', 'warning');
      return;
    }
    setImporting(true);
    try {
      const res = await adminJson<{
        parsedVod: number;
        parsedLive: number;
        addedVod: number;
        addedLive: number;
        statsSummary?: string;
        sources: AdminVodSource[];
        liveSources: AdminLiveSource[];
        privateSources?: PublicPrivateMediaSource[];
        subscriptions?: AdminSubscription[];
      }>('/api/admin/sources', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          rawText: bulkText,
          importToGlobal: true,
        }),
      });
      onChange(res.sources, res.liveSources, res.privateSources, res.subscriptions);
      setBulkText('');
      setBulkOpen(false);
      toast(
        `批量导入完成：新增 ${res.addedVod} 个点播源、${res.addedLive} 个直播源`,
        'success'
      );
    } catch (err) {
      toast(err instanceof Error ? err.message : '批量解析失败', 'error');
    } finally {
      setImporting(false);
    }
  };

  const handleSyncLocalToAdmin = async () => {
    const now = Date.now();
    const mergedVod: AdminVodSource[] = [
      ...sources,
      ...unsyncedLocal.vod.map((s, idx): AdminVodSource => ({
        key: `adm_loc_${now}_${idx}`,
        name: s.name,
        url: s.url.replace(/\/+$/, ''),
        detail: s.detail,
        isAdult: Boolean(s.isAdult),
        category: /(短剧|微短剧|竖屏|duanju|short)/i.test(`${s.name}${s.url}`) ? 'short' : 'general',
        tags: [],
        weight: 50,
        healthScore: 100,
        enabled: true,
      })),
    ];
    const mergedLive: AdminLiveSource[] = [
      ...liveSources,
      ...unsyncedLocal.live.map((s, idx): AdminLiveSource => ({
        key: `live_loc_${now}_${idx}`,
        name: s.name || hostnameOf(s.url),
        url: s.url,
        epg: s.epg,
        enabled: true,
      })),
    ];
    const mergedSubs: AdminSubscription[] = [
      ...subscriptions,
      ...unsyncedLocal.subs.map((s): AdminSubscription => ({
        url: s.url,
        name: s.name,
        refreshDays: s.refreshDays ?? 1,
        enabled: s.enabled !== false,
      })),
    ];
    await saveAll(
      mergedVod,
      mergedLive,
      undefined,
      mergedSubs,
      `已同步 ${unsyncedLocal.vod.length} 个点播源、${unsyncedLocal.live.length} 个直播源、${unsyncedLocal.subs.length} 个订阅到后台并全局下发`
    );
  };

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

  const addLiveSource = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newLiveName.trim() || !/^https?:\/\//.test(newLiveUrl.trim())) {
      toast('请填写有效直播源名称与 M3U 地址', 'error');
      return;
    }
    const item: AdminLiveSource = {
      key: `live_${Date.now()}`,
      name: newLiveName.trim(),
      url: newLiveUrl.trim(),
      epg: newLiveEpg.trim() || undefined,
      enabled: true,
    };
    const next = [...liveSources, item];
    setNewLiveName('');
    setNewLiveUrl('');
    setNewLiveEpg('');
    saveAll(sources, next);
  };

  return (
    <div className="space-y-6">
      {/* 检测到浏览器本地源：一键同步到服务端后台 */}
      {unsyncedLocal.total > 0 && (
        <section className="rounded-2xl bg-surface border border-accent/20 p-4 sm:p-5 flex flex-wrap items-center justify-between gap-3 shadow-[0_6px_24px_rgba(17,19,21,0.05)]">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <span className="w-2 h-2 rounded-full bg-success shrink-0" />
              <h2 className="text-sm font-semibold text-content">
                检测到当前浏览器已有本地数据源尚未同步到后台
              </h2>
            </div>
            <p className="text-xs text-muted mt-1">
              可一键将前端设置里添加的{' '}
              <strong className="text-content">{unsyncedLocal.vod.length}</strong> 个点播源、
              <strong className="text-content">{unsyncedLocal.live.length}</strong> 个直播源、
              <strong className="text-content">{unsyncedLocal.subs.length}</strong> 个订阅写入服务端全局下发配置
            </p>
          </div>
          <button
            type="button"
            disabled={saving}
            onClick={() => void handleSyncLocalToAdmin()}
            className="btn-primary h-9 text-xs sm:text-sm shrink-0"
          >
            <Icon name="server" className="w-3.5 h-3.5" />
            {saving ? '同步中...' : '一键同步至后台'}
          </button>
        </section>
      )}

      {/* 1. 数据源订阅与批量导入 */}
      <section className="rounded-2xl bg-surface border border-line/80 p-5 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
          <div>
            <h2 className="text-base font-semibold text-content">数据源订阅与批量导入（全局下发）</h2>
            <p className="text-xs text-muted mt-0.5">
              支持 LibreTV 源列表 JSON、TVBOX 配置 JSON 订阅链接，或直接粘贴 JSON / 文本批量导入点播源与直播源
            </p>
          </div>
          <button
            type="button"
            onClick={() => setBulkOpen((v) => !v)}
            className="btn-sm btn-ghost"
          >
            <Icon name="link" className="w-3.5 h-3.5" />
            {bulkOpen ? '收起文本导入' : 'JSON / 文本批量导入'}
          </button>
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            void handleImportSubscription(subUrl, { saveAsSubscription: true, importToGlobal: true });
          }}
          className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 mb-4 p-3.5 rounded-xl bg-chip/60 border border-line/60"
        >
          <input
            ref={importInputRef}
            type="url"
            value={subUrl}
            onChange={(e) => setSubUrl(e.target.value)}
            placeholder="订阅地址（如 https://raw.githubusercontent.com/.../libretv-sources.json 或 TVBOX JSON）"
            className="input sm:col-span-7 bg-surface"
          />
          <button
            type="submit"
            disabled={importing || saving || !subUrl.trim()}
            className="btn-primary sm:col-span-3 h-10 text-xs sm:text-sm"
          >
            <Icon name="plus" className="w-4 h-4" />
            {importing ? '解析导入中...' : '解析并导入全局源'}
          </button>
          <button
            type="button"
            disabled={importing || saving || !subUrl.trim()}
            onClick={() =>
              void handleImportSubscription(subUrl, { saveAsSubscription: true, importToGlobal: false })
            }
            className="btn-ghost sm:col-span-2 h-10 text-xs bg-surface"
            title="仅保存订阅链接并下发至所有客户端自动拉取"
          >
            仅存为订阅
          </button>
        </form>

        {bulkOpen && (
          <form
            onSubmit={handleBulkImport}
            className="mb-4 p-3.5 rounded-xl bg-chip/50 border border-line/60 space-y-2.5"
          >
            <textarea
              rows={5}
              value={bulkText}
              onChange={(e) => setBulkText(e.target.value)}
              placeholder={'支持直接粘贴 LibreTV-SourceList JSON、TVBOX JSON，或每行一条：\n爱奇艺资源,https://iqiyizyapi.com/api.php/provide/vod\n央视直播,https://example.com/cn.m3u'}
              className="input w-full bg-surface font-mono text-xs leading-relaxed"
            />
            <div className="flex items-center justify-end gap-2">
              <button type="button" onClick={() => setBulkOpen(false)} className="btn-ghost btn-sm">
                取消
              </button>
              <button
                type="submit"
                disabled={importing || !bulkText.trim()}
                className="btn-primary btn-sm"
              >
                {importing ? '解析中...' : '批量解析并导入'}
              </button>
            </div>
          </form>
        )}

        {/* 已保存的全局订阅列表 */}
        <div className="divide-y divide-line/60">
          {subscriptions.length === 0 ? (
            <p className="text-xs text-faint py-3 text-center">
              暂无全局数据源订阅；填入上方 JSON 订阅链接即可一键导入全套点播源与直播源
            </p>
          ) : (
            subscriptions.map((sub) => {
              const busy = syncingSubUrl === sub.url;
              return (
                <div key={sub.url} className="py-3 flex items-center justify-between gap-3">
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <span
                        className={cn(
                          'w-2 h-2 rounded-full shrink-0',
                          sub.enabled ? 'bg-success' : 'bg-faint'
                        )}
                      />
                      <span className="text-sm font-medium text-content truncate">
                        {sub.name || hostnameOf(sub.url)}
                      </span>
                      <span className="text-[11px] px-2 py-0.5 rounded-full bg-chip text-muted">
                        全局订阅
                      </span>
                    </div>
                    <p className="text-xs text-faint mt-0.5 truncate">{sub.url}</p>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      disabled={importing}
                      onClick={() =>
                        void handleImportSubscription(sub.url, {
                          saveAsSubscription: true,
                          importToGlobal: true,
                        })
                      }
                      className="btn-ghost btn-sm text-xs"
                      title="重新拉取该订阅并合并新增源到全局列表"
                    >
                      <Icon name="refresh" className={cn('w-3.5 h-3.5', busy && 'animate-spin')} />
                      同步导入
                    </button>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={sub.enabled}
                      onClick={() => {
                        const next = subscriptions.map((x) =>
                          x.url === sub.url ? { ...x, enabled: !x.enabled } : x
                        );
                        void saveAll(sources, liveSources, undefined, next);
                      }}
                      className={cn(
                        'w-10 h-6 rounded-full p-0.5 transition-colors',
                        sub.enabled ? 'bg-success' : 'bg-chip border border-line'
                      )}
                    >
                      <span
                        className={cn(
                          'block w-5 h-5 rounded-full bg-white shadow transition-transform',
                          sub.enabled ? 'translate-x-4' : 'translate-x-0'
                        )}
                      />
                    </button>
                    <button
                      type="button"
                      aria-label={`删除订阅 ${sub.name || sub.url}`}
                      onClick={() =>
                        void saveAll(
                          sources,
                          liveSources,
                          undefined,
                          subscriptions.filter((x) => x.url !== sub.url)
                        )
                      }
                      className="p-1.5 rounded-full text-faint hover:text-danger hover:bg-danger/10 transition-colors"
                    >
                      <Icon name="trash" className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              );
            })
          )}
        </div>
      </section>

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

      {/* 3. IPTV 直播源 */}
      <section className="rounded-2xl bg-surface border border-line/80 p-5 sm:p-6">
        <div className="flex items-center justify-between gap-2 mb-1">
          <h2 className="text-base font-semibold text-content">IPTV 直播源（M3U + EPG）</h2>
          <span className="text-xs text-muted tabular-nums">共 {liveSources.length} 个</span>
        </div>
        <p className="text-xs text-muted mb-4">下发给 /live 直播页使用的全局频道订阅</p>

        <form onSubmit={addLiveSource} className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 mb-5 p-3.5 rounded-xl bg-chip/60 border border-line/60">
          <input
            type="text"
            value={newLiveName}
            onChange={(e) => setNewLiveName(e.target.value)}
            placeholder="直播源名称"
            className="input sm:col-span-3 bg-surface"
          />
          <input
            type="url"
            value={newLiveUrl}
            onChange={(e) => setNewLiveUrl(e.target.value)}
            placeholder="M3U 订阅地址"
            className="input sm:col-span-4 bg-surface"
          />
          <input
            type="url"
            value={newLiveEpg}
            onChange={(e) => setNewLiveEpg(e.target.value)}
            placeholder="可选 EPG XMLTV 地址"
            className="input sm:col-span-3 bg-surface"
          />
          <button type="submit" disabled={saving} className="btn-primary sm:col-span-2 h-10">
            <Icon name="plus" className="w-4 h-4" />
            添加
          </button>
        </form>

        <div className="divide-y divide-line/60">
          {liveSources.length === 0 ? (
            <p className="text-sm text-muted py-4 text-center">暂无自定义直播源（可在上方订阅导入或手动添加）</p>
          ) : (
            liveSources.map((s) => (
              <div key={s.key} className="py-3 flex items-center justify-between gap-3">
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <span
                      className={cn(
                        'w-2 h-2 rounded-full shrink-0',
                        s.lastOk === false ? 'bg-danger' : s.enabled ? 'bg-success' : 'bg-faint'
                      )}
                    />
                    <span className="text-sm font-medium text-content truncate">{s.name}</span>
                  </div>
                  <p className="text-xs text-faint mt-0.5 truncate tabular-nums">
                    {s.url}
                    {typeof s.latencyMs === 'number' && ` · ${s.latencyMs}ms`}
                    {s.lastError && ` · ${s.lastError}`}
                  </p>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    role="switch"
                    aria-checked={s.enabled}
                    onClick={() => {
                      const next = liveSources.map((x) => (x.key === s.key ? { ...x, enabled: !x.enabled } : x));
                      void saveAll(sources, next);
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
                    onClick={() => void saveAll(sources, liveSources.filter((x) => x.key !== s.key))}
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

      {/* 4. 私有 NAS / Alist / WebDAV 混合源 */}
      <section className="rounded-2xl bg-surface border border-line/80 p-5 sm:p-6">
        <div className="mb-4">
          <div className="flex items-center gap-2">
            <h2 className="text-base font-semibold text-content">私有 NAS / Alist / WebDAV 私人源</h2>
            <span className="text-[11px] font-medium px-2 py-0.5 rounded-full bg-accent text-on-accent">
              最高优先级
            </span>
          </div>
          <p className="text-xs text-muted mt-0.5">
            接入个人 Alist 或 WebDAV 媒体目录，聚合搜索时私有真 4K 置顶秒播，无命中时无缝回落公网采集站；凭据加密存服务端，永不下发前端。
          </p>
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!privName.trim() || !/^https?:\/\//.test(privUrl.trim())) {
              toast('请填写有效名称和 http(s):// 服务地址', 'error');
              return;
            }
            const nextPayload = [
              ...privateSources.map((p) => ({
                key: p.key,
                name: p.name,
                type: p.type,
                baseUrl: p.baseUrl,
                rootPath: p.rootPath,
                username: p.username,
                enabled: p.enabled,
              })),
              {
                key: `priv_${Date.now()}`,
                name: privName.trim(),
                type: privType,
                baseUrl: privUrl.trim().replace(/\/+$/, ''),
                rootPath: privRoot.trim() || '/',
                username: privUser.trim() || undefined,
                secret: privSecret.trim() || undefined,
                enabled: true,
              },
            ];
            setPrivName('');
            setPrivUrl('');
            setPrivRoot('/');
            setPrivUser('');
            setPrivSecret('');
            void saveAll(sources, liveSources, nextPayload);
          }}
          className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 mb-5 p-3.5 rounded-xl bg-chip/60 border border-line/60"
        >
          <input
            type="text"
            value={privName}
            onChange={(e) => setPrivName(e.target.value)}
            placeholder="名称（如 客厅 NAS · 真4K）"
            className="input sm:col-span-3 bg-surface"
          />
          <select
            value={privType}
            onChange={(e) => setPrivType(e.target.value as 'alist' | 'webdav')}
            className="input sm:col-span-2 bg-surface"
          >
            <option value="alist">Alist</option>
            <option value="webdav">WebDAV</option>
          </select>
          <input
            type="url"
            value={privUrl}
            onChange={(e) => setPrivUrl(e.target.value)}
            placeholder="http://192.168.1.10:5244"
            className="input sm:col-span-4 bg-surface"
          />
          <input
            type="text"
            value={privRoot}
            onChange={(e) => setPrivRoot(e.target.value)}
            placeholder="根目录 /movies"
            className="input sm:col-span-3 bg-surface"
          />
          <input
            type="text"
            value={privUser}
            onChange={(e) => setPrivUser(e.target.value)}
            placeholder="用户名（WebDAV 可选）"
            className="input sm:col-span-4 bg-surface"
          />
          <input
            type="password"
            value={privSecret}
            onChange={(e) => setPrivSecret(e.target.value)}
            placeholder="Token 或密码（仅服务端加密保存）"
            className="input sm:col-span-6 bg-surface"
          />
          <button type="submit" disabled={saving} className="btn-primary sm:col-span-2 h-10">
            <Icon name="plus" className="w-4 h-4" />
            添加
          </button>
        </form>

        <div className="divide-y divide-line/60">
          {privateSources.length === 0 ? (
            <p className="text-sm text-muted py-4 text-center">暂无私有 NAS/Alist 源，当前仅使用公网采集站</p>
          ) : (
            privateSources.map((p) => (
              <div key={p.key} className="py-3 flex items-center justify-between gap-3">
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <span
                      className={cn(
                        'w-2 h-2 rounded-full shrink-0',
                        p.lastOk === false ? 'bg-danger' : p.enabled ? 'bg-success' : 'bg-faint'
                      )}
                    />
                    <span className="text-sm font-medium text-content truncate">{p.name}</span>
                    <span className="text-[11px] px-2 py-0.5 rounded-full bg-chip text-muted border border-line uppercase">
                      {p.type}
                    </span>
                    {p.hasSecret && (
                      <span className="text-[11px] px-2 py-0.5 rounded-full bg-chip text-faint">
                        密钥 {p.secretMasked}
                      </span>
                    )}
                  </div>
                  <p className="text-xs text-faint mt-0.5 truncate tabular-nums">
                    {p.baseUrl} · 目录 {p.rootPath}
                    {typeof p.latencyMs === 'number' && ` · ${p.latencyMs}ms`}
                  </p>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    role="switch"
                    aria-checked={p.enabled}
                    onClick={() => {
                      const nextPayload = privateSources.map((x) => ({
                        key: x.key,
                        name: x.name,
                        type: x.type,
                        baseUrl: x.baseUrl,
                        rootPath: x.rootPath,
                        username: x.username,
                        enabled: x.key === p.key ? !x.enabled : x.enabled,
                      }));
                      void saveAll(sources, liveSources, nextPayload);
                    }}
                    className={cn(
                      'w-10 h-6 rounded-full p-0.5 transition-colors',
                      p.enabled ? 'bg-success' : 'bg-chip border border-line'
                    )}
                  >
                    <span
                      className={cn(
                        'block w-5 h-5 rounded-full bg-white shadow transition-transform',
                        p.enabled ? 'translate-x-4' : 'translate-x-0'
                      )}
                    />
                  </button>
                  <button
                    type="button"
                    aria-label={`删除 ${p.name}`}
                    onClick={() => {
                      const nextPayload = privateSources
                        .filter((x) => x.key !== p.key)
                        .map((x) => ({
                          key: x.key,
                          name: x.name,
                          type: x.type,
                          baseUrl: x.baseUrl,
                          rootPath: x.rootPath,
                          username: x.username,
                          enabled: x.enabled,
                        }));
                      void saveAll(sources, liveSources, nextPayload);
                    }}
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
    </div>
  );
}
