'use client';

import { useMemo } from 'react';
import type { AdminLiveSource, AdminSubscription, AdminVodSource } from '@/lib/admin-dto';
import { Icon } from '@/components/icon';
import { useAppStore } from '@/lib/store';
import { hostnameOf } from '@/lib/utils';
import type { SaveAll } from './types';

/** 检测浏览器本地设置中已导入、尚未同步至服务端后台的数据源，并提供一键同步 */
export function LocalSyncBanner({
  sources,
  liveSources,
  subscriptions,
  saving,
  saveAll,
}: {
  sources: AdminVodSource[];
  liveSources: AdminLiveSource[];
  subscriptions: AdminSubscription[];
  saving: boolean;
  saveAll: SaveAll;
}) {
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

  return (
    <>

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
    </>
  );
}
