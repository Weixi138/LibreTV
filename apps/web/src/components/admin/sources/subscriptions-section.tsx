'use client';

import { useEffect, useRef, useState } from 'react';
import type {
  AdminLiveSource,
  AdminSubscription,
  AdminVodSource,
  PublicPrivateMediaSource,
} from '@/lib/admin-dto';
import { Icon } from '@/components/icon';
import { useToast } from '@/components/toast';
import { adminJson } from '../admin-types';
import { cn, hostnameOf } from '@/lib/utils';
import type { SaveAll } from './types';

/** 全局数据源订阅与批量导入区块：订阅地址解析、JSON/文本批量导入与已保存订阅管理 */
export function SubscriptionsSection({
  sources,
  liveSources,
  subscriptions,
  focusSignal = 0,
  saving,
  onChange,
  saveAll,
}: {
  sources: AdminVodSource[];
  liveSources: AdminLiveSource[];
  subscriptions: AdminSubscription[];
  focusSignal?: number;
  saving: boolean;
  onChange: (
    nextVod: AdminVodSource[],
    nextLive: AdminLiveSource[],
    nextPrivate?: PublicPrivateMediaSource[],
    nextSubscriptions?: AdminSubscription[]
  ) => void;
  saveAll: SaveAll;
}) {
  const { toast } = useToast();
  const [importing, setImporting] = useState(false);
  const [syncingSubUrl, setSyncingSubUrl] = useState<string | null>(null);
  const [subUrl, setSubUrl] = useState('');
  const [bulkOpen, setBulkOpen] = useState(false);
  const [bulkText, setBulkText] = useState('');
  const importInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (focusSignal > 0 && importInputRef.current) {
      importInputRef.current.scrollIntoView({ behavior: 'smooth', block: 'center' });
      importInputRef.current.focus();
    }
  }, [focusSignal]);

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

  return (
    <>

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
    </>
  );
}
