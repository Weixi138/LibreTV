'use client';

import { useState } from 'react';
import type { AdminLiveSource, AdminVodSource } from '@/lib/admin-dto';
import { Icon } from '@/components/icon';
import { useToast } from '@/components/toast';
import { cn } from '@/lib/utils';
import type { SaveAll } from './types';

/** IPTV 直播源区块：M3U + EPG 单条维护与启停 */
export function LiveSourcesSection({
  sources,
  liveSources,
  saving,
  saveAll,
}: {
  sources: AdminVodSource[];
  liveSources: AdminLiveSource[];
  saving: boolean;
  saveAll: SaveAll;
}) {
  const { toast } = useToast();

  // 单条添加：IPTV 直播源
  const [newLiveName, setNewLiveName] = useState('');
  const [newLiveUrl, setNewLiveUrl] = useState('');
  const [newLiveEpg, setNewLiveEpg] = useState('');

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
    <>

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
    </>
  );
}
