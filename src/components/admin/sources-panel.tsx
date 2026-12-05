'use client';

import { useState } from 'react';
import type { AdminLiveSource, AdminVodSource } from '@/lib/server-store';
import { Icon } from '@/components/icon';
import { useToast } from '@/components/toast';
import { adminJson } from './admin-types';
import { cn } from '@/lib/utils';

export function SourcesPanel({
  sources,
  liveSources,
  onChange,
  onProbeAll,
  probing,
}: {
  sources: AdminVodSource[];
  liveSources: AdminLiveSource[];
  onChange: (nextVod: AdminVodSource[], nextLive: AdminLiveSource[]) => void;
  onProbeAll: () => void;
  probing: boolean;
}) {
  const { toast } = useToast();
  const [saving, setSaving] = useState(false);
  const [newName, setNewName] = useState('');
  const [newUrl, setNewUrl] = useState('');
  const [newCategory, setNewCategory] = useState<'vod' | 'short'>('vod');
  const [newIsAdult, setNewIsAdult] = useState(false);

  const [newLiveName, setNewLiveName] = useState('');
  const [newLiveUrl, setNewLiveUrl] = useState('');
  const [newLiveEpg, setNewLiveEpg] = useState('');

  const saveAll = async (nextVod: AdminVodSource[], nextLive: AdminLiveSource[]) => {
    setSaving(true);
    try {
      const res = await adminJson<{ sources: AdminVodSource[]; liveSources: AdminLiveSource[] }>(
        '/api/admin/sources',
        {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ sources: nextVod, liveSources: nextLive }),
        }
      );
      onChange(res.sources, res.liveSources);
      toast('已保存并全局下发', 'success');
    } catch (err) {
      toast(err instanceof Error ? err.message : '保存失败', 'error');
    } finally {
      setSaving(false);
    }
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
      {/* 点播与短剧源 */}
      <section className="rounded-2xl bg-surface border border-line/80 p-5 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
          <div>
            <h2 className="text-base font-semibold text-content">影视与短剧采集源（全局下发）</h2>
            <p className="text-xs text-muted mt-0.5">启用后的源站将作为默认源下发至所有成员端，支持 Apple CMS / 短剧专线</p>
          </div>
          <div className="flex items-center gap-2">
            <button type="button" onClick={onProbeAll} disabled={probing} className="btn-sm btn-ghost">
              <Icon name="refresh" className={cn('w-3.5 h-3.5', probing && 'animate-spin')} />
              {probing ? '测活中...' : '一键全量测活'}
            </button>
          </div>
        </div>

        <form onSubmit={addVodSource} className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 mb-5 p-3.5 rounded-xl bg-chip/60 border border-line/60">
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
            onChange={(e) => setNewCategory(e.target.value as 'vod' | 'short')}
            className="input sm:col-span-2 bg-surface"
          >
            <option value="vod">综合影视</option>
            <option value="short">短剧专线</option>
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

        <div className="divide-y divide-line/60">
          {sources.length === 0 ? (
            <p className="text-sm text-muted py-6 text-center">暂无配置，当前将回落读取环境变量 DEFAULT_SOURCES</p>
          ) : (
            sources.map((s) => (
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
                    <span className="text-[11px] px-2 py-0.5 rounded-full bg-chip text-muted">
                      {s.category === 'short' ? '短剧' : '影视'}
                    </span>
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
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    role="switch"
                    aria-checked={s.enabled}
                    onClick={() => {
                      const next = sources.map((x) => (x.key === s.key ? { ...x, enabled: !x.enabled } : x));
                      saveAll(next, liveSources);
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
                    onClick={() => saveAll(sources.filter((x) => x.key !== s.key), liveSources)}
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

      {/* IPTV 直播源 */}
      <section className="rounded-2xl bg-surface border border-line/80 p-5 sm:p-6">
        <h2 className="text-base font-semibold text-content mb-1">IPTV 直播源（M3U + EPG）</h2>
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
            <p className="text-sm text-muted py-4 text-center">暂无自定义直播源（将回落读取 DEFAULT_LIVE_SOURCES）</p>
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
                  </p>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    role="switch"
                    aria-checked={s.enabled}
                    onClick={() => {
                      const next = liveSources.map((x) => (x.key === s.key ? { ...x, enabled: !x.enabled } : x));
                      saveAll(sources, next);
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
                    onClick={() => saveAll(sources, liveSources.filter((x) => x.key !== s.key))}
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
    </div>
  );
}
