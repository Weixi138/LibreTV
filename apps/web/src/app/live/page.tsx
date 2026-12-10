'use client';

import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { useQueries } from '@tanstack/react-query';
import { api } from '@/lib/client-api';
import { copyToClipboard } from '@/lib/clipboard';
import { Header } from '@/components/header';
// 播放器（artplayer + hls.js）按需加载：拆出独立 chunk，不占首屏 First Load JS
import dynamic from 'next/dynamic';
const LivePlayer = dynamic(() => import('@/components/live-player').then((m) => m.LivePlayer), {
  ssr: false,
  loading: () => (
    <div className="w-full h-full flex items-center justify-center bg-black">
      <Spinner size="lg" />
    </div>
  ),
});
import { LiveChannelList, type LiveChannelItem } from '@/components/live-channel-list';
import { LiveEpgPanel } from '@/components/live-epg-panel';
import { Spinner } from '@/components/states';
import { useAuth } from '@/components/auth';
import { allLiveSources, useAppStore } from '@/lib/store';
import { cn } from '@/lib/utils';
import { SmartImage } from '@/components/smart-image';
import { findBackupChannels, type BackupChannel } from '@/lib/live-fallback';
import { showLiveActivity, dismissLiveActivity } from '@/lib/live-activity';
import { useToast } from '@/components/toast';

/** 多屏布局：1 全屏 / 2 左右分屏 / 4 田字格 */
type MultiMode = 1 | 2 | 4;

/**
 * 直播页：左侧播放器 + 频道信息 + 节目单；右侧频道侧栏。
 * 状态由 URL 驱动（?url=&name=&group=&tvgId=&epg=），支持频道深链与刷新保持。
 * 换台路径：侧栏点击、全局 ↑↓ 键盘、播放器控制条上一台/下一台（全屏可用）。
 * 移动端侧栏为底部抽屉（右下角 FAB 呼出，选中频道后自动收起）。
 */
export default function LivePage() {
  return (
    <Suspense>
      <LiveContent />
    </Suspense>
  );
}

function LiveContent() {
  const searchParams = useSearchParams();
  const router = useRouter();
  // 精确订阅所需字段：任何其他 store 变化（如测活写回）不应触发本组件重渲染
  const liveSelectedUrls = useAppStore((s) => s.liveSelectedUrls);
  const liveEnvSources = useAppStore((s) => s.liveEnvSources);
  const liveSubscriptions = useAppStore((s) => s.liveSubscriptions);
  const liveFavorites = useAppStore((s) => s.liveFavorites);
  const imageProxyMode = useAppStore((s) => s.imageProxyMode);
  const volumeBoost = useAppStore((s) => s.volumeBoost);
  const customImageProxy = useAppStore((s) => s.customImageProxy);
  const { verified } = useAuth();
  const { toast } = useToast();
  const [copied, setCopied] = useState(false);
  // 移动端频道抽屉开合
  const [listOpen, setListOpen] = useState(false);
  const [logoFailed, setLogoFailed] = useState(false);
  /** 侧栏上报的筛选排序结果（键盘换台沿此列表顺序）；ref 存储，不触发重渲染 */
  const filteredRef = useRef<LiveChannelItem[]>([]);
  /** 当前频道镜像：selectChannel 内读取最近一次播放的频道，用于记录"上一个频道" */
  const currentChannelRef = useRef<LiveChannelItem | undefined>(undefined);
  /** 上一个频道：退格键/按钮一键切回（电视遥控器 back 键习惯） */
  const lastChannelRef = useRef<LiveChannelItem | null>(null);
  /**
   * 多屏：mode 由页面状态驱动（不进 URL，切换布局不产生历史记录）；
   * slots 只存地址，频道另用 Map 缓存，避免 URL 变化的瞬间槽位丢台。
   */
  const [multiMode, setMultiMode] = useState<MultiMode>(1);
  const [multiSlots, setMultiSlots] = useState<string[]>([]);
  /** 正在挑选频道的分屏槽位（null=未在挑选） */
  const [slotPicker, setSlotPicker] = useState<number | null>(null);
  /** 当前正在自动切备源的地址集合（防同一分屏重复触发） */
  const switchingRef = useRef(new Set<string>());
  /** 每个地址已试过的备源，避免在同一条坏流上反复循环 */
  const triedBackupsRef = useRef(new Map<string, Set<string>>());

  // 仅聚合已启用的直播源（设置 → 直播源中的勾选状态）
  const sources = useMemo(() => {
    const selected = new Set(liveSelectedUrls);
    return allLiveSources({ liveEnvSources, liveSubscriptions }).filter((s) => selected.has(s.url));
  }, [liveSelectedUrls, liveEnvSources, liveSubscriptions]);

  // 逐源独立拉取 M3U：任一可用源返回后立即展示频道，不被个别慢源/死链拖住整页
  const playlistQueries = useQueries({
    queries: sources.map((source) => ({
      queryKey: ['livePlaylist', source.url],
      queryFn: ({ signal }: { signal: AbortSignal }) => api.livePlaylist(source.url, false, signal),
      enabled: verified,
      staleTime: 10 * 60_000,
      retry: false,
    })),
  });

  const pendingCount = playlistQueries.filter((q) => q.isLoading).length;
  const anyLoading = pendingCount > 0;

  const { channels, groups, failedCount } = useMemo(() => {
    const list: LiveChannelItem[] = [];
    const seen = new Set<string>();
    let failed = 0;
    sources.forEach((source, i) => {
      const q = playlistQueries[i];
      if (!q) return;
      if (q.isError) {
        failed++;
        return;
      }
      if (!q.data) return;
      for (const c of q.data.channels) {
        if (seen.has(c.url)) continue;
        seen.add(c.url);
        list.push({ ...c, epg: source.epg, sourceUrl: source.url });
      }
    });
    const groups = [...new Set(list.map((c) => c.group).filter((g): g is string => Boolean(g)))].sort(
      (a, b) => a.localeCompare(b, 'zh')
    );
    return { channels: list, groups, failedCount: failed };
  }, [sources, playlistQueries]);

  // 当前频道：优先取列表内完整对象（含台标），否则由 URL 参数重建
  const currentUrl = searchParams.get('url') || '';
  const currentChannel = useMemo(() => {
    const found = channels.find((c) => c.url === currentUrl);
    if (found) return found;
    if (!currentUrl) return undefined;
    return {
      id: searchParams.get('tvgId') || currentUrl,
      url: currentUrl,
      name: searchParams.get('name') || '未知频道',
      group: searchParams.get('group') || undefined,
      tvgId: searchParams.get('tvgId') || undefined,
      epg: searchParams.get('epg') || undefined,
    } as LiveChannelItem;
  }, [channels, currentUrl, searchParams]);

  useEffect(() => {
    setLogoFailed(false);
  }, [currentChannel?.url]);
  useEffect(() => {
    currentChannelRef.current = currentChannel;
  }, [currentChannel]);

  // 多屏槽位：第 0 槽跟随当前频道；切布局时从频道列表补足其余槽
  useEffect(() => {
    if (!currentUrl) return;
    setMultiSlots((prev) => {
      const slots = [...prev];
      slots[0] = currentUrl;
      if (multiMode > 1) {
        const used = new Set(slots.slice(0, multiMode));
        const fill = (from: number) => {
          for (let i = from; i < multiMode; i++) {
            if (slots[i]) continue;
            const next = channels.find((c) => c.url && !used.has(c.url));
            if (!next) break;
            slots[i] = next.url;
            used.add(next.url);
          }
        };
        fill(1);
      }
      return slots;
    });
  }, [currentUrl, channels, multiMode]);

  /** 按地址取频道对象（多屏分屏与备源匹配共用） */
  const channelByUrl = useCallback(
    (url: string): LiveChannelItem | undefined =>
      channels.find((c) => c.url === url) ??
      (currentChannel?.url === url ? currentChannel : undefined),
    [channels, currentChannel]
  );

  /** 分屏自动失败处理：切同名备源；没有备源返回 false 让播放器显示错误层 */
  const handleSlotStreamFail = useCallback(
    (slotUrl: string) => {
      if (switchingRef.current.has(slotUrl)) return true;
      const current = channelByUrl(slotUrl);
      const tried = triedBackupsRef.current.get(slotUrl) ?? new Set<string>();
      tried.add(slotUrl);
      const backup = findBackupChannels(current as BackupChannel | undefined, channels as BackupChannel[], tried)[0];
      if (!backup) {
        dismissLiveActivity('live-backup');
        return false;
      }
      const backupItem = backup as LiveChannelItem;
      switchingRef.current.add(slotUrl);
      triedBackupsRef.current.set(slotUrl, tried);
      setMultiSlots((prev) => prev.map((u) => (u === slotUrl ? backup.url : u)));
      toast(`「${current?.name || '频道'}」卡顿/失效，已自动切换备源「${backup.name}」`, 'success');
      showLiveActivity({
        id: 'live-backup',
        kind: 'source',
        title: '已自动切换直播备源',
        detail: `${current?.name || '频道'} → ${backup.name}`,
        autoHideMs: 4000,
      });
      // 第 0 槽同时同步主频道 URL，保证信息条/EPG 跟随
      if (slotUrl === currentUrl) {
        const sp = new URLSearchParams({ url: backup.url, name: backup.name });
        if (backup.group) sp.set('group', backup.group);
        if (backup.tvgId) sp.set('tvgId', backup.tvgId);
        if (backupItem.epg) sp.set('epg', backupItem.epg);
        router.replace(`/live?${sp.toString()}`, { scroll: false });
      }
      setTimeout(() => switchingRef.current.delete(slotUrl), 1500);
      return true;
    },
    [channelByUrl, channels, currentUrl, router, toast]
  );

  /** 布局切换 */
  const setMulti = useCallback((mode: MultiMode) => setMultiMode(mode), []);

  const selectChannel = useCallback(
    (c: LiveChannelItem) => {
      const cur = currentChannelRef.current;
      if (cur && cur.url !== c.url) lastChannelRef.current = cur;
      const sp = new URLSearchParams({ url: c.url, name: c.name });
      if (c.group) sp.set('group', c.group);
      if (c.tvgId) sp.set('tvgId', c.tvgId);
      if (c.epg) sp.set('epg', c.epg);
      router.replace(`/live?${sp.toString()}`, { scroll: false });
      useAppStore.getState().addLiveRecent({
        url: c.url,
        name: c.name,
        logo: c.logo,
        group: c.group,
        tvgId: c.tvgId,
        epg: c.epg,
        sourceUrl: c.sourceUrl,
      });
    },
    [router]
  );

  /** 点副屏：把它推到第 0 槽并同步为当前频道（主频道 URL 留在原槽作副屏） */
  const promoteSlot = useCallback(
    (slot: number) => {
      if (slot === 0) return;
      const target = multiSlots[slot];
      if (!target || target === currentUrl) return;
      setMultiSlots((prev) => {
        const slots = [...prev];
        slots[slot] = currentUrl;
        slots[0] = target;
        return slots;
      });
      const ch = channelByUrl(target);
      if (ch) {
        selectChannel(ch);
        return;
      }
      // 频道不在当前列表（URL 深链重建）时，用通用参数跳转
      const sp = new URLSearchParams({ url: target, name: '直播频道' });
      router.replace(`/live?${sp.toString()}`, { scroll: false });
    },
    [multiSlots, currentUrl, channelByUrl, selectChannel, router]
  );

  const handleFilteredChange = useCallback((list: LiveChannelItem[]) => {
    filteredRef.current = list;
  }, []);

  /** 沿侧栏当前筛选排序的列表顺序切上一台/下一台（循环） */
  const switchChannelByOffset = useCallback(
    (delta: 1 | -1) => {
      const list = filteredRef.current;
      if (list.length === 0) return;
      const nowUrl = new URLSearchParams(window.location.search).get('url') || '';
      const idx = list.findIndex((c) => c.url === nowUrl);
      const next =
        idx === -1 ? (delta === 1 ? 0 : list.length - 1) : (idx + delta + list.length) % list.length;
      selectChannel(list[next]);
    },
    [selectChannel]
  );

  const goPrevChannel = useCallback(() => switchChannelByOffset(-1), [switchChannelByOffset]);
  const goNextChannel = useCallback(() => switchChannelByOffset(1), [switchChannelByOffset]);

  /** 切回上一个频道（Backspace / 信息条按钮） */
  const backToPrevChannel = useCallback(() => {
    const prev = lastChannelRef.current;
    if (!prev) return;
    lastChannelRef.current = null;
    selectChannel(prev);
  }, [selectChannel]);

  // 全局键盘：↑↓ 直接切台，Backspace 切回上一个频道。
  // 输入框/列表光标导航场景让位（列表聚焦时由列表内 ↑↓ 管理光标）
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const isChannelKey = e.key === 'ArrowDown' || e.key === 'ArrowUp' || e.key === 'Backspace';
      if (!isChannelKey) return;
      if (e.repeat || e.altKey || e.ctrlKey || e.metaKey) return;
      const target = e.target as HTMLElement | null;
      if (target) {
        if (target.isContentEditable) return;
        const tag = target.tagName;
        if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
        if (target.closest('[data-channel-list]')) return;
      }
      e.preventDefault();
      if (e.key === 'Backspace') backToPrevChannel();
      else switchChannelByOffset(e.key === 'ArrowDown' ? 1 : -1);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [switchChannelByOffset, backToPrevChannel]);

  const handleSelect = useCallback(
    (c: LiveChannelItem) => {
      selectChannel(c);
      // 移动端抽屉：选中即收起
      setListOpen(false);
    },
    [selectChannel]
  );

  if (!verified) {
    return (
      <div className="min-h-screen flex flex-col">
        <Header />
        <div className="flex-1 flex items-center justify-center">
          <p className="text-faint text-sm">等待访问验证...</p>
        </div>
      </div>
    );
  }

  const logo = currentChannel?.logo;
  const isFavorite = currentChannel ? liveFavorites.includes(currentChannel.url) : false;

  return (
    <div className="min-h-screen flex flex-col">
      <Header showSearch />
      <main className="flex-1 max-w-7xl w-full mx-auto px-4 py-6 pb-24 md:pb-6">
        <div className="grid grid-cols-1 lg:grid-cols-[1fr_320px] gap-4">
          {/* 主栏：播放器 + 信息条 + 节目单 */}
          <div className="min-w-0">
            <div className="aspect-video bg-black rounded-lg overflow-hidden">
              {currentUrl ? (
                multiMode === 1 ? (
                  <LivePlayer
                    url={currentUrl}
                    title={currentChannel?.name || '直播'}
                    onPrevChannel={goPrevChannel}
                    onNextChannel={goNextChannel}
                    volumeBoost={volumeBoost}
                    onStreamFailed={() => handleSlotStreamFail(currentUrl)}
                  />
                ) : (
                  <div
                    className={cn(
                      'grid w-full h-full gap-0.5 bg-black',
                      multiMode === 2 ? 'grid-cols-2' : 'grid-cols-2 grid-rows-2'
                    )}
                  >
                    {Array.from({ length: multiMode }).map((_, slot) => {
                      const slotUrl = slot === 0 ? currentUrl : multiSlots[slot];
                      if (!slotUrl) {
                        return (
                          <button
                            key={slot}
                            type="button"
                            className="flex flex-col items-center justify-center gap-1 bg-white/[0.03] text-white/50 hover:bg-white/[0.06] transition-colors"
                            onClick={() => setSlotPicker(slot)}
                          >
                            <span className="text-lg">＋</span>
                            <span className="text-[11px]">选择频道</span>
                          </button>
                        );
                      }
                      const channel = channelByUrl(slotUrl);
                      return (
                        <div key={slotUrl} className="relative min-h-0 min-w-0 overflow-hidden">
                          <LivePlayer
                            url={slotUrl}
                            title={channel?.name || '直播'}
                            volumeBoost={volumeBoost}
                            muted={slot !== 0}
                            compact
                            onStreamFailed={() => handleSlotStreamFail(slotUrl)}
                          />
                          {/* 分屏头标：点它切换主音；副屏静音标记一眼可辨 */}
                          <div className="absolute top-0 inset-x-0 z-[20] flex items-center gap-1.5 bg-gradient-to-b from-black/70 to-transparent px-2 py-1 pointer-events-none">
                            <button
                              type="button"
                              className={cn(
                                'pointer-events-auto flex items-center gap-1 rounded-full px-1.5 py-0.5 text-[10px] transition-colors',
                                slot === 0
                                  ? 'bg-white text-[#111315] font-semibold'
                                  : 'bg-black/55 text-white/85 hover:bg-black/75'
                              )}
                              onClick={() => promoteSlot(slot)}
                            >
                              <span className="w-1.5 h-1.5 rounded-full bg-current opacity-70" />
                              {slot === 0 ? '主音' : '切为主音'}
                            </button>
                            <span className="min-w-0 truncate text-[11px] text-white/85">
                              {channel?.name || '直播'}
                            </span>
                          </div>

                          {/* 分屏统一操作层：点击切主音/放大单屏，双击也可；controls 在视频底部 */}
                          <button
                            type="button"
                            aria-label={slot === 0 ? '当前主音分屏' : `切到 ${channel?.name || '该频道'} 并放大`}
                            className={cn(
                              'absolute inset-0 z-10 rounded-none transition-colors',
                              slot === 0 ? 'pointer-events-none' : 'cursor-pointer hover:bg-white/[0.02]'
                            )}
                            onClick={() => {
                              promoteSlot(slot);
                              setMulti(1);
                            }}
                          />
                        </div>
                      );
                    })}
                  </div>
                )
              ) : (
                <div className="w-full h-full flex flex-col items-center justify-center gap-2 bg-black">
                  <span className="live-dot" />
                  <p className="text-white/60 text-sm">
                    {sources.length === 0
                      ? liveEnvSources.length + liveSubscriptions.length > 0
                        ? '所有直播源均已停用，请联系管理员在后台启用'
                        : '暂无直播源，请联系管理员在后台 /admin?tab=sources 添加 M3U 订阅'
                      : anyLoading && channels.length === 0
                        ? '频道列表加载中...'
                        : '从右侧选择一个频道开始观看'}
                  </p>
                </div>
              )}
            </div>

            {/* 分屏选台轻弹层：复用同一频道列表数据，不额外请求。
                z-[60]/[61] 与全局抽屉（60）、命令板（65）同一阶梯，压住频道侧栏与顶栏 */}
            {slotPicker !== null && (
              <>
                <div className="fixed inset-0 z-[60] bg-black/30" aria-hidden onClick={() => setSlotPicker(null)} />
                <div className="fixed z-[61] inset-x-3 bottom-[max(1rem,env(safe-area-inset-bottom))] mx-auto max-w-md rounded-2xl bg-surface border border-line shadow-2xl p-3 animate-fade-in">
                  <div className="flex items-center justify-between mb-2">
                    <span className="text-sm font-semibold text-content">
                      为分屏 {slotPicker + 1} 选择频道
                    </span>
                    <button
                      type="button"
                      aria-label="关闭选台"
                      className="p-1 rounded-full text-muted hover:bg-hover"
                      onClick={() => setSlotPicker(null)}
                    >
                      ✕
                    </button>
                  </div>
                  <div className="max-h-64 overflow-y-auto scrollbar-thin grid grid-cols-2 gap-1">
                    {channels
                      .filter((c) => c.url && !multiSlots.includes(c.url))
                      .slice(0, 60)
                      .map((c) => (
                        <button
                          key={c.url}
                          type="button"
                          className="text-left rounded-lg px-2 py-1.5 text-[11px] text-content hover:bg-hover truncate"
                          onClick={() => {
                            setMultiSlots((prev) => {
                              const slots = [...prev];
                              slots[slotPicker] = c.url;
                              return slots;
                            });
                            setSlotPicker(null);
                          }}
                        >
                          {c.name}
                        </button>
                      ))}
                    {channels.filter((c) => c.url && !multiSlots.includes(c.url)).length === 0 && (
                      <p className="col-span-2 text-[11px] text-faint text-center py-4">
                        没有更多可用频道
                      </p>
                    )}
                  </div>
                </div>
              </>
            )}

            {/* 频道信息条 */}
            {currentChannel && (
              <div className="bg-surface-raised border border-line rounded-lg p-3 mt-3 flex flex-wrap items-center gap-2 sm:gap-3">
                <div className="w-10 h-10 shrink-0 rounded bg-chip flex items-center justify-center overflow-hidden">
                  {logo && !logoFailed ? (
                    <SmartImage
                      url={logo}
                      mode={imageProxyMode}
                      customProxy={customImageProxy}
                      alt=""
                      className="w-full h-full object-contain"
                      onExhausted={() => setLogoFailed(true)}
                    />
                  ) : (
                    <span className="text-xs text-faint">{currentChannel.name.slice(0, 1)}</span>
                  )}
                </div>
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="live-dot shrink-0" />
                    <h1 className="text-sm font-semibold text-content truncate">{currentChannel.name}</h1>
                    {currentChannel.group && (
                      <span className="tag bg-chip text-faint shrink-0 hidden sm:inline-flex">
                        {currentChannel.group}
                      </span>
                    )}
                  </div>
                  {/* 手机上不展示完整流地址：占宽且无信息价值，横屏/桌面再显示 */}
                  <p className="text-xs text-faint truncate mt-0.5 hidden sm:block">{currentChannel.url}</p>
                  {currentChannel.group && (
                    <p className="text-xs text-faint truncate mt-0.5 sm:hidden">{currentChannel.group}</p>
                  )}
                </div>
                <div className="flex items-center gap-1 shrink-0">
                  {/* 多屏布局切换：1 / 2 / 4 分屏，低频能力收在信息条一侧 */}
                  <div className="flex items-center rounded-full bg-chip p-0.5 mr-1" role="group" aria-label="多屏布局">
                    {([1, 2, 4] as MultiMode[]).map((mode) => (
                      <button
                        key={mode}
                        type="button"
                        aria-pressed={multiMode === mode}
                        aria-label={mode === 1 ? '单屏' : `${mode} 分屏`}
                        title={mode === 1 ? '单屏' : `${mode} 分屏同看`}
                        className={cn(
                          'px-2 py-0.5 rounded-full text-[10px] font-medium transition-colors',
                          multiMode === mode
                            ? 'bg-accent text-on-accent'
                            : 'text-muted hover:text-content'
                        )}
                        onClick={() => setMulti(mode)}
                      >
                        {mode === 1 ? '单屏' : mode === 2 ? '双屏' : '四屏'}
                      </button>
                    ))}
                  </div>
                  <button
                    className={cn(
                      'rounded-md p-2 transition-colors',
                      lastChannelRef.current
                        ? 'text-muted hover:text-accent hover:bg-hover'
                        : 'text-faint/40 cursor-default'
                    )}
                    aria-label="上一个频道"
                    title={lastChannelRef.current ? `上一个频道：${lastChannelRef.current.name}（Backspace）` : '暂无上一个频道'}
                    onClick={backToPrevChannel}
                  >
                    <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        strokeWidth={2}
                        d="M9 15L4 10l5-5m-5 5h10.5a5.5 5.5 0 015.5 5.5V17"
                      />
                    </svg>
                  </button>
                  <button
                    className="rounded-md p-2 text-muted hover:text-accent hover:bg-hover transition-colors"
                    aria-label="上一台"
                    title="上一台（↑）"
                    onClick={goPrevChannel}
                  >
                    <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        strokeWidth={2}
                        d="M11 19l-7-7 7-7m8 14l-7-7 7-7"
                      />
                    </svg>
                  </button>
                  <button
                    className="rounded-md p-2 text-muted hover:text-accent hover:bg-hover transition-colors"
                    aria-label="下一台"
                    title="下一台（↓）"
                    onClick={goNextChannel}
                  >
                    <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        strokeWidth={2}
                        d="M13 5l7 7-7 7M5 5l7 7-7 7"
                      />
                    </svg>
                  </button>
                  <button
                    className={cn(
                      'rounded-md p-2 transition-colors',
                      isFavorite ? 'text-warning' : 'text-muted hover:text-warning hover:bg-hover'
                    )}
                    aria-label={isFavorite ? '取消收藏' : '收藏'}
                    title={isFavorite ? '取消收藏' : '收藏'}
                    onClick={() => useAppStore.getState().toggleLiveFavorite(currentChannel.url)}
                  >
                    <svg
                      className="w-4 h-4"
                      fill={isFavorite ? 'currentColor' : 'none'}
                      stroke="currentColor"
                      viewBox="0 0 24 24"
                    >
                      <path
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        strokeWidth={2}
                        d="M11.049 2.927c.3-.921 1.603-.921 1.902 0l1.519 4.674a1 1 0 00.95.69h4.915c.969 0 1.371 1.24.588 1.81l-3.976 2.888a1 1 0 00-.363 1.118l1.518 4.674c.3.922-.755 1.688-1.538 1.118l-3.976-2.888a1 1 0 00-1.176 0l-3.976 2.888c-.783.57-1.838-.196-1.538-1.118l1.518-4.674a1 1 0 00-.363-1.118l-3.976-2.888c-.783-.57-.38-1.81.588-1.81h4.914a1 1 0 00.951-.69l1.519-4.674z"
                      />
                    </svg>
                  </button>
                  <button
                    className="rounded-md p-2 text-muted hover:text-accent hover:bg-hover transition-colors"
                    aria-label="复制播放地址"
                    title="复制播放地址"
                    onClick={async () => {
                      const ok = await copyToClipboard(currentChannel.url);
                      if (ok) {
                        setCopied(true);
                        setTimeout(() => setCopied(false), 1500);
                      }
                    }}
                  >
                    {copied ? (
                      <span className="text-[10px] text-success">已复制</span>
                    ) : (
                      <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path
                          strokeLinecap="round"
                          strokeLinejoin="round"
                          strokeWidth={2}
                          d="M8 5H6a2 2 0 00-2 2v12a2 2 0 002 2h8a2 2 0 002-2v-1M8 5a2 2 0 002 2h2a2 2 0 002-2M8 5a2 2 0 012-2h2a2 2 0 012 2m0 0h2a2 2 0 012 2v3"
                        />
                      </svg>
                    )}
                  </button>
                </div>
              </div>
            )}

            {/* 节目单 */}
            {currentChannel && (
              <section className="bg-surface-raised border border-line rounded-lg p-3 mt-3">
                <h2 className="text-sm font-semibold text-content mb-2.5">节目单</h2>
                <LiveEpgPanel
                  epgUrl={currentChannel.epg}
                  tvgId={currentChannel.tvgId}
                  channelName={currentChannel.name}
                  channelUrl={currentChannel.url}
                />
              </section>
            )}
          </div>

          {/* 移动端抽屉遮罩：比纯模态更轻，让上方播放画布保持可辨（边看边选台） */}
          {listOpen && (
            <div
              className="fixed inset-0 z-40 bg-black/30 lg:hidden"
              aria-hidden="true"
              onClick={() => setListOpen(false)}
            />
          )}

          {/* 侧栏：桌面常驻 sticky；移动端底部抽屉 */}
          <aside
            className={cn(
              'bg-surface-raised border border-line flex-col overflow-hidden',
              // 移动端抽屉：58dvh 定高让内部列表可滚动，同时把上方播放画布留给用户（边看直播边选台）
              'fixed inset-x-0 bottom-0 z-50 h-[58dvh] max-h-[58dvh] rounded-t-2xl shadow-2xl',
              listOpen ? 'flex' : 'hidden',
              // 桌面端必须显式重置 inset / bottom / z-50：否则侧栏会压住顶栏（z-40，含用户菜单与公告下拉）、
              // 全局抽屉（z-60）与命令板（z-65）。这里收回到文档流定位并降到 z-10。
              'lg:sticky lg:inset-auto lg:top-[88px] lg:z-10 lg:flex lg:h-[calc(100vh-7rem)] lg:max-h-none lg:rounded-xl lg:shadow-none'
            )}
          >
            {/* 抽屉把手栏（仅移动端） */}
            <div className="flex items-center justify-between px-3 pt-3 pb-1 shrink-0 lg:hidden">
              <span className="text-sm font-semibold text-content">频道列表</span>
              <button
                className="rounded-md p-1.5 text-muted hover:text-content hover:bg-hover transition-colors"
                aria-label="关闭频道列表"
                onClick={() => setListOpen(false)}
              >
                <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                </svg>
              </button>
            </div>
            <div className="flex-1 min-h-0 flex flex-col">
              {anyLoading && channels.length === 0 ? (
                <div className="flex-1 flex items-center justify-center">
                  <Spinner size="lg" />
                </div>
              ) : (
                <LiveChannelList
                  channels={channels}
                  groups={groups}
                  currentUrl={currentUrl}
                  onSelect={handleSelect}
                  onFilteredChange={handleFilteredChange}
                />
              )}
              {(failedCount > 0 || pendingCount > 0 || sources.length === 0) && (
                <p className="text-[10px] text-faint px-3 py-1.5 border-t border-line shrink-0">
                  {sources.length === 0
                    ? liveEnvSources.length + liveSubscriptions.length > 0
                      ? '所有直播源均已停用，请联系管理员在后台启用'
                      : '暂无直播源，请联系管理员在后台 /admin?tab=sources 添加 M3U 订阅'
                    : `${pendingCount > 0 ? `正在拉取其余 ${pendingCount} 个源 · ` : ''}${failedCount > 0 ? `${failedCount} 个订阅拉取失败 · ` : ''}共 ${sources.length} 个已启用源`}
                </p>
              )}
            </div>
          </aside>
        </div>

        {/* 移动端呼出频道列表的悬浮按钮 */}
        {!listOpen && channels.length > 0 && (
          <button
            className="fixed bottom-[calc(4.75rem+env(safe-area-inset-bottom))] right-4 z-[35] flex items-center gap-1.5 rounded-full bg-accent px-4 py-2.5 text-sm text-on-accent shadow-lg lg:hidden"
            onClick={() => setListOpen(true)}
          >
            <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeWidth={2}
                d="M4 6h16M4 12h16M4 18h16"
              />
            </svg>
            频道
          </button>
        )}
      </main>
    </div>
  );
}
