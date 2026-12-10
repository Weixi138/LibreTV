'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import { useQuery } from '@tanstack/react-query';
import { Header } from '@/components/header';
import { SiteFooter } from '@/components/site-footer';
import { DetailModal } from '@/components/detail-modal';
import { AggregatedCard, aggregateResults } from '@/components/video-card';
import { SmartImage } from '@/components/smart-image';
import { EmptyState, LoadingState } from '@/components/states';
import { Icon } from '@/components/icon';
import {
  removeLibraryEntry,
  getProfileLibrary,
  saveProgress,
  upsertHistory,
  upsertLibraryEntry,
} from '@/lib/db';
import { useAuth } from '@/components/auth';
import { useToast } from '@/components/toast';
import { api, STATUS_QUERY_KEY } from '@/lib/client-api';
import {
  isInDisabledSubscription,
  isSourceDisabled,
  resolveSource,
  useAppStore,
} from '@/lib/store';
import type { SearchResultItem, SourceSearchOutcome, VideoDetail } from '@/lib/types';
import type { DanmakuItem } from '@/lib/danmaku';
import { cn, validateSourceUrl } from '@/lib/utils';
import {
  SHORTS_GENRES,
  filterShortDramaCatalog,
  filterShortsByGenre,
  formatEpisodeNumber,
  parseEpisodeCount,
  stepEpisodeIndex,
  type ShortsGenre,
} from '@/lib/shorts';

const PlayerShell = dynamic(() => import('@/components/player-shell').then((m) => m.PlayerShell), {
  ssr: false,
  loading: () => <LoadingState className="!py-10" />,
});

/** 短剧列表按「短剧」关键词聚合一次，再由本地逻辑保留短剧特征条目 */
const SHORTS_QUERY = '短剧';

/** 桌面海报墙一次最多展示的条目数：会上千张卡片的场景交给翻页，避免整页挂满 */
const POSTER_WALL_LIMIT = 24;

export default function ShortsPage() {
  const { user, verified } = useAuth();
  const { toast } = useToast();
  const profileId = user?.id || 'single-admin';

  const incognitoMode = useAppStore((s) => s.incognitoMode);
  const customAPIs = useAppStore((s) => s.customAPIs);
  const envSources = useAppStore((s) => s.envSources);
  const selectedKeys = useAppStore((s) => s.selectedKeys);
  const yellowFilter = useAppStore((s) => s.yellowFilter);
  const sourceHealth = useAppStore((s) => s.sourceHealth);
  const subscriptions = useAppStore((s) => s.subscriptions);
  const autoplayNext = useAppStore((s) => s.autoplayNext);
  const adFilter = useAppStore((s) => s.adFilter);
  const volumeBoost = useAppStore((s) => s.volumeBoost);
  const miniProgressBar = useAppStore((s) => s.miniProgressBar);
  const autoSkipSegments = useAppStore((s) => s.autoSkipSegments);
  const playbackRate = useAppStore((s) => s.playbackRate);
  const danmakuSettings = useAppStore((s) => s.danmakuSettings);
  const subtitleSettings = useAppStore((s) => s.subtitleSettings);
  const imageProxyMode = useAppStore((s) => s.imageProxyMode);
  const customImageProxy = useAppStore((s) => s.customImageProxy);
  const playerCustomSettings = useAppStore((s) => s.playerCustomSettings);
  const updateSettings = useAppStore((s) => s.updateSettings);

  const [genre, setGenre] = useState<ShortsGenre>('all');
  const [activeItem, setActiveItem] = useState<SearchResultItem | null>(null);
  const [detailItem, setDetailItem] = useState<SearchResultItem | null>(null);
  const [episodeIndex, setEpisodeIndex] = useState(0);
  const [episodePickerOpen, setEpisodePickerOpen] = useState(false);
  const [speed, setSpeed] = useState(playbackRate && playbackRate > 1 ? playbackRate : 1.25);
  const [inLibrary, setInLibrary] = useState(false);
  const [danmakuComments, setDanmakuComments] = useState<DanmakuItem[]>([]);
  const [slideDir, setSlideDir] = useState<'up' | 'down' | null>(null);
  const [streamedOutcomes, setStreamedOutcomes] = useState<SourceSearchOutcome[]>([]);
  const touchStartYRef = useRef<number | null>(null);

  const statusQuery = useQuery({
    queryKey: STATUS_QUERY_KEY,
    queryFn: () => api.status(),
    staleTime: 5 * 60_000,
  });

  // 短剧专场优先检索后台标记为 short 的源，其余源作为兜底
  const sources = useMemo(() => {
    const seen = new Set<string>();
    const categoryOf = (key: string) =>
      statusQuery.data?.vodSources?.find((source) => source.key === key)?.category;
    return selectedKeys
      .map((key) => resolveSource({ customAPIs, envSources }, key))
      .filter((s): s is NonNullable<typeof s> => {
        if (!s || !validateSourceUrl(s.url) || seen.has(s.key)) return false;
        seen.add(s.key);
        return true;
      })
      .filter((s) => !isSourceDisabled({ sourceHealth }, s.key))
      .filter((s) => !isInDisabledSubscription({ subscriptions }, s.key))
      .sort((a, b) => Number(categoryOf(b.key) === 'short') - Number(categoryOf(a.key) === 'short'));
  }, [customAPIs, envSources, selectedKeys, sourceHealth, subscriptions, statusQuery.data]);

  const searchQuery = useQuery({
    queryKey: ['shorts-catalog-v2', sources.map((s) => s.key).join('|'), yellowFilter],
    queryFn: ({ signal }) => {
      setStreamedOutcomes([]);
      return api.search(SHORTS_QUERY, sources, yellowFilter, {
        signal,
        mode: 'short',
        onSource: (outcome) => {
          setStreamedOutcomes((prev) => [...prev, outcome]);
        },
      });
    },
    enabled: sources.length > 0,
    staleTime: 5 * 60_000,
  });

  // 专用短剧源的 key：这些源返回的条目全部视为短剧
  const shortSourceKeys = useMemo(
    () =>
      new Set(
        sources
          .filter(
            (s) =>
              statusQuery.data?.vodSources?.find((source) => source.key === s.key)?.category === 'short' ||
              /(短剧|微短剧|竖屏|duanju|short)/i.test(`${s.name}${s.url}`)
          )
          .map((s) => s.key)
      ),
    [sources, statusQuery.data]
  );

  const isStreamingCatalog = searchQuery.isFetching && !searchQuery.data;
  const rawShortItems = useMemo(() => {
    if (searchQuery.data?.list) return searchQuery.data.list;
    const seen = new Set<string>();
    return streamedOutcomes.flatMap((o) => o.list).filter((item) => {
      const k = `${item.sourceKey}_${item.vodId}`;
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    });
  }, [searchQuery.data, streamedOutcomes]);

  const catalog = useMemo(
    () => filterShortDramaCatalog(rawShortItems, shortSourceKeys),
    [rawShortItems, shortSourceKeys]
  );

  const groups = useMemo(() => aggregateResults(catalog), [catalog]);
  const genreItems = useMemo(() => filterShortsByGenre(catalog, genre), [catalog, genre]);
  const genreGroups = useMemo(() => aggregateResults(genreItems), [genreItems]);
  const wallGroups = genreGroups.slice(0, POSTER_WALL_LIMIT);
  const genreActive = genre !== 'all';

  // 当前舞台剧目的详情（剧集列表）
  const stageSource = activeItem
    ? resolveSource(useAppStore.getState(), activeItem.sourceKey, {
        url: activeItem.sourceUrl,
        detail: undefined,
        name: activeItem.sourceName,
      })
    : undefined;
  const detailQuery = useQuery({
    queryKey: ['shorts-detail', activeItem?.sourceKey, activeItem?.vodId, stageSource?.url],
    queryFn: ({ signal }) => api.detail(activeItem!.vodId, stageSource!, signal),
    enabled: Boolean(activeItem && stageSource),
    staleTime: 5 * 60_000,
  });

  const detail: VideoDetail | undefined = detailQuery.data;
  const episodeUrls = detail?.episodes ?? [];
  const episodeCount = episodeUrls.length || parseEpisodeCount(activeItem?.remarks);
  const currentUrl = activeItem ? episodeUrls[episodeIndex] : '';
  const stageTitle = detail?.videoInfo?.title || activeItem?.name || '';

  // 换剧目时重置集数与选集面板
  useEffect(() => {
    setEpisodeIndex(0);
    setEpisodePickerOpen(false);
  }, [activeItem?.sourceKey, activeItem?.vodId]);

  // 收藏状态
  const libraryEntries = useQuery({
    queryKey: ['shorts-library', profileId],
    queryFn: () => getProfileLibrary(profileId),
    enabled: Boolean(profileId),
  });
  useEffect(() => {
    const found = libraryEntries.data?.find(
      (e) => e.sourceKey === activeItem?.sourceKey && e.vodId === activeItem?.vodId
    );
    setInLibrary(Boolean(found));
  }, [libraryEntries.data, activeItem?.sourceKey, activeItem?.vodId]);

  // 拉取当前集弹幕：与播放页共用同一聚合接口，失败静默（无弹幕不影响观看）
  useEffect(() => {
    if (!verified || !activeItem) {
      setDanmakuComments([]);
      return;
    }
    const controller = new AbortController();
    const title = stageTitle || activeItem.name;
    const params = new URLSearchParams({ title, episode: String(episodeIndex + 1) });
    fetch(`/api/danmaku?${params.toString()}`, { signal: controller.signal })
      .then((r) => (r.ok ? r.json() : null))
      .then((data: { comments?: DanmakuItem[] } | null) => {
        if (data?.comments) setDanmakuComments(data.comments);
      })
      .catch(() => {})
      .finally(() => {
        if (controller.signal.aborted) setDanmakuComments([]);
      });
    return () => controller.abort();
  }, [verified, activeItem, stageTitle, episodeIndex]);

  const toggleFavorite = useCallback(async () => {
    if (!activeItem) return;
    if (inLibrary) {
      await removeLibraryEntry(activeItem.sourceKey, activeItem.vodId, profileId);
      setInLibrary(false);
      toast('已从片库移除', 'info');
      void libraryEntries.refetch();
      return;
    }
    await upsertLibraryEntry({
      profileId,
      sourceKey: activeItem.sourceKey,
      sourceUrl: activeItem.sourceUrl,
      vodId: activeItem.vodId,
      title: activeItem.name,
      pic: activeItem.pic,
      typeName: activeItem.typeName,
      year: activeItem.year,
      area: activeItem.area,
      status: 'watching',
      totalEpisodes: episodeCount,
      watchedEpisode: episodeIndex,
      latestEpisode: episodeCount,
    });
    setInLibrary(true);
    toast('已加入片库', 'success');
    void libraryEntries.refetch();
  }, [activeItem, inLibrary, profileId, episodeCount, episodeIndex, libraryEntries, toast]);

  // 当前剧目写入观看历史（无痕模式跳过）
  useEffect(() => {
    if (incognitoMode || !activeItem || !stageTitle) return;
    const timer = setTimeout(() => {
      upsertHistory({
        profileId,
        sourceKey: activeItem.sourceKey,
        sourceUrl: activeItem.sourceUrl,
        vodId: activeItem.vodId,
        title: stageTitle,
        pic: activeItem.pic,
        episodeIndex,
        totalEpisodes: episodeUrls.length,
        playbackPosition: 0,
        duration: 0,
        timestamp: Date.now(),
      }).catch(() => {});
    }, 1500);
    return () => clearTimeout(timer);
  }, [incognitoMode, activeItem, stageTitle, episodeIndex, episodeUrls.length, profileId]);

  const handleProgress = useCallback(
    (position: number, duration: number) => {
      if (incognitoMode || !activeItem) return;
      saveProgress(activeItem.sourceKey, activeItem.vodId, episodeIndex, position, duration).catch(() => {});
    },
    [incognitoMode, activeItem, episodeIndex]
  );

  // 上下滑动切集（移动端）：按舞台区域触摸位移判断方向
  const goEpisode = useCallback(
    (target: number) => {
      if (!activeItem) return;
      if (target === episodeIndex) return;
      const next = stepEpisodeIndex(episodeIndex, episodeUrls.length, target > episodeIndex ? 1 : -1);
      if (next === episodeIndex) return;
      setSlideDir(target > episodeIndex ? 'up' : 'down');
      setEpisodeIndex(next);
      setTimeout(() => setSlideDir(null), 280);
    },
    [activeItem, episodeIndex, episodeUrls.length]
  );

  const onStageTouchStart = (e: React.TouchEvent) => {
    touchStartYRef.current = e.touches[0]?.clientY ?? null;
  };
  const onStageTouchEnd = (e: React.TouchEvent) => {
    const startY = touchStartYRef.current;
    touchStartYRef.current = null;
    if (startY == null) return;
    const endY = e.changedTouches[0]?.clientY ?? startY;
    const delta = startY - endY;
    if (Math.abs(delta) < 56) return;
    if (delta > 0) goEpisode(episodeIndex + 1);
    else goEpisode(episodeIndex - 1);
  };

  // 当前剧的 9:16 海报墙卡片
  const stageGroup = activeItem
    ? groups.find((g) => g.items.some((i) => i.sourceKey === activeItem.sourceKey && i.vodId === activeItem.vodId))
    : undefined;

  const emptySources = sources.length === 0;

  return (
    <div className="min-h-screen flex flex-col">
      <Header />
      <main className="flex-1 max-w-[1280px] w-full mx-auto px-3 sm:px-6 lg:px-8 py-4 pb-24 md:pb-10">
        {/* 页头 */}
        <div className="flex items-end justify-between gap-3 mb-4">
          <div className="min-w-0">
            <h1 className="font-display text-2xl sm:text-3xl font-bold text-content tracking-tight">短剧专场</h1>
            <p className="text-xs sm:text-sm text-muted mt-1">
              9:16 竖屏沉浸连播 · 自动聚合启用源中的短剧与微短剧
            </p>
          </div>
          {incognitoMode && (
            <span className="chip bg-chip text-muted shrink-0" title="无痕观影：不写入历史与进度">
              <Icon name="eyeOff" className="w-3 h-3" />
              无痕
            </span>
          )}
        </div>

        {emptySources ? (
          <div className="rounded-2xl bg-surface border border-line/80 p-8 sm:p-12 text-center">
            <EmptyState
              variant="plain"
              title="还没有可用的点播源"
              description="请在设置中添加或勾选点播源；若已有短剧专用源，请优先启用，短剧专场会自动聚合。"
              className="!py-2"
            />
            <div className="mt-4 flex items-center justify-center gap-2.5">
              <button type="button" className="btn-primary btn-sm" onClick={() => window.dispatchEvent(new Event('libretv:open-settings'))}>
                管理点播源
              </button>
            </div>
          </div>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-[minmax(300px,420px)_1fr] gap-5 lg:gap-6 items-start">
            {/* 左列：9:16 竖屏沉浸舞台 */}
            <section className="lg:sticky lg:top-20">
              <div
                className="relative mx-auto w-full max-w-[420px] lg:max-w-none"
              >
                {/* 低透明度模糊光学背光：只在舞台后，不抢主体 */}
                <div
                  aria-hidden
                  className="absolute inset-x-4 top-6 bottom-0 rounded-[32px] bg-content/[0.04] blur-2xl"
                  style={activeItem?.pic ? { backgroundImage: `url(${activeItem.pic})`, backgroundSize: 'cover', opacity: 0.12 } : undefined}
                />
                <div
                  className={cn(
                    'relative aspect-[9/16] w-full overflow-hidden rounded-[24px] bg-black',
                    'shadow-[0_12px_40px_rgba(17,19,21,0.12)]',
                    slideDir === 'up' && 'animate-shorts-up',
                    slideDir === 'down' && 'animate-shorts-down'
                  )}
                  onTouchStart={onStageTouchStart}
                  onTouchEnd={onStageTouchEnd}
                >
                  {activeItem && currentUrl ? (
                    <PlayerShell
                      url={currentUrl}
                      title={stageTitle}
                      episodeKey={`${activeItem.sourceKey}:${activeItem.vodId}:${episodeIndex}`}
                      adFilter={adFilter}
                      autoplayNext={false}
                      autoSkipSegments={autoSkipSegments}
                      volumeBoost={volumeBoost}
                      miniProgressBar={miniProgressBar}
                      pendingStart={null}
                      onPendingStart={() => {}}
                      enableGestures={false}
                      onTimeUpdate={handleProgress}
                      playbackRate={speed}
                      onPlaybackRateChange={setSpeed}
                      danmakuComments={danmakuComments}
                      danmakuSettings={danmakuSettings}
                      nextUrl={episodeUrls[episodeIndex + 1]}
                      nextEpisodeKey={
                        episodeUrls[episodeIndex + 1]
                          ? `${activeItem.sourceKey}:${activeItem.vodId}:${episodeIndex + 1}`
                          : undefined
                      }
                      onToggleDanmaku={() =>
                        updateSettings({
                          danmakuSettings: { ...danmakuSettings, enabled: !danmakuSettings.enabled },
                        })
                      }
                      subtitleSettings={subtitleSettings}
                      onToggleSubtitle={() =>
                        updateSettings({
                          subtitleSettings: { ...subtitleSettings, enabled: !subtitleSettings.enabled },
                        })
                      }
                      hasPrevEpisode={episodeIndex > 0}
                      hasNextEpisode={episodeIndex < episodeUrls.length - 1}
                      onPrevEpisode={() => goEpisode(episodeIndex - 1)}
                      onNextEpisode={() => goEpisode(episodeIndex + 1)}
                      onEnded={() => {
                        if (autoplayNext && episodeIndex < episodeUrls.length - 1) goEpisode(episodeIndex + 1);
                      }}
                      // 与播放页共用同一套三套主题与画面偏好，否则短剧舞台会退回默认蓝色控制条
                      customSettings={playerCustomSettings}
                    />
                  ) : (
                    <ShortsStagePlaceholder
                      loading={detailQuery.isLoading}
                      hasDramas={groups.length > 0}
                      onPickFirst={() => {
                        const first = groups[0];
                        if (first) setActiveItem(first.items[0]);
                      }}
                    />
                  )}

                  {/* 舞台内极简浮层：收藏 / 倍速 / 弹幕 / 选集 / 下一集 */}
                  {activeItem && currentUrl && (
                    <ShortsStageControls
                      title={stageTitle}
                      episodeIndex={episodeIndex}
                      episodeCount={episodeCount}
                      speed={speed}
                      danmakuOn={danmakuSettings.enabled}
                      inLibrary={inLibrary}
                      onToggleFavorite={() => void toggleFavorite()}
                      onCycleSpeed={() => {
                        const next = speed >= 2 ? 1.0 : speed >= 1.5 ? 2.0 : speed >= 1.25 ? 1.5 : 1.25;
                        setSpeed(next);
                      }}
                      onToggleDanmaku={() =>
                        updateSettings({
                          danmakuSettings: { ...danmakuSettings, enabled: !danmakuSettings.enabled },
                        })
                      }
                      onOpenPicker={() => setEpisodePickerOpen((v) => !v)}
                      onNext={() => goEpisode(episodeIndex + 1)}
                      hasNext={episodeIndex < episodeUrls.length - 1}
                    />
                  )}
                </div>

                {/* 选集面板 */}
                {episodePickerOpen && episodeUrls.length > 0 && (
                  <div className="absolute inset-x-3 bottom-3 z-[30] rounded-2xl bg-[#111315]/90 backdrop-blur-md border border-white/10 p-3 animate-fade-in">
                    <div className="flex items-center justify-between mb-2">
                      <span className="text-xs font-semibold text-white">选集</span>
                      <button
                        type="button"
                        className="text-[11px] text-white/60 hover:text-white"
                        onClick={() => setEpisodePickerOpen(false)}
                      >
                        收起
                      </button>
                    </div>
                    <div className="grid grid-cols-6 gap-1.5 max-h-36 overflow-y-auto scrollbar-thin">
                      {episodeUrls.map((_, i) => (
                        <button
                          key={i}
                          type="button"
                          onClick={() => {
                            setEpisodeIndex(i);
                            setEpisodePickerOpen(false);
                          }}
                          className={cn(
                            'rounded-lg py-1.5 text-[11px] tabular-nums transition-colors',
                            i === episodeIndex
                              ? 'bg-white text-[#111315] font-semibold'
                              : 'bg-white/10 text-white/80 hover:bg-white/20'
                          )}
                        >
                          {formatEpisodeNumber(i)}
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </div>

              {activeItem && (
                <div className="mt-3 flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <h2 className="text-sm font-semibold text-content truncate">{stageTitle || activeItem.name}</h2>
                    <p className="text-[11px] text-faint mt-0.5">
                      {activeItem.sourceName}
                      {episodeCount > 0 && ` · 共 ${episodeCount} 集`}
                      {episodeIndex >= 0 && episodeUrls.length > 0 && ` · 第 ${episodeIndex + 1} 集`}
                    </p>
                  </div>
                  <button type="button" className="btn-ghost btn-sm shrink-0" onClick={() => setDetailItem(activeItem)}>
                    详情
                  </button>
                </div>
              )}
            </section>

            {/* 右列：热门短剧 + 题材筛选 + 当前剧目快捷卡 + 海报墙 */}
            <section className="min-w-0">
              <div className="flex items-center justify-between gap-3 mb-2.5">
                <h2 className="font-display text-xl font-bold text-content tracking-tight">热门短剧</h2>
                <span className="text-[11px] text-faint tabular-nums">
                  {isStreamingCatalog
                    ? `已就绪 ${streamedOutcomes.length}/${sources.length} 源 · ${catalog.length} 部`
                    : `${catalog.length} 部`}
                </span>
              </div>

              {/* 题材筛选胶囊 */}
              <div className="flex flex-wrap gap-1.5 mb-4">
                {SHORTS_GENRES.map((option) => {
                  const active = option.key === genre;
                  return (
                    <button
                      key={option.key}
                      type="button"
                      className={cn(
                        'chip px-2.5 py-1 text-[11px]',
                        active
                          ? 'bg-accent text-on-accent'
                          : 'bg-chip text-muted hover:text-content hover:bg-hover border border-line/60'
                      )}
                      onClick={() => setGenre(option.key)}
                    >
                      {option.label}
                    </button>
                  );
                })}
              </div>

              {searchQuery.isLoading && catalog.length === 0 ? (
                <LoadingState className="!py-8" />
              ) : catalog.length === 0 ? (
                <div className="rounded-2xl bg-surface border border-line/80 p-6 text-center">
                  <EmptyState
                    variant="plain"
                    title="暂未聚合到短剧条目"
                    description="当前启用的点播源没有返回短剧内容。可尝试添加短剧专用源，或在分类/搜索中查找。"
                    className="!py-2"
                  />
                </div>
              ) : (
                <>
                  {/* 当前剧目快捷选集卡（有剧目时显示；桌面舞台下已有选集，这里补自动连播/倍速） */}
                  {activeItem && episodeUrls.length > 0 && stageGroup && (
                    <div className="rounded-2xl bg-surface border border-line/80 p-3 mb-4">
                      <div className="flex items-center gap-2.5">
                        <div className="w-10 h-14 rounded-lg bg-chip overflow-hidden shrink-0">
                          {activeItem.pic && (
                            <SmartImage
                              url={activeItem.pic}
                              mode={imageProxyMode}
                              customProxy={customImageProxy}
                              alt=""
                              className="w-full h-full object-cover"
                            />
                          )}
                        </div>
                        <div className="min-w-0 flex-1">
                          <p className="text-xs font-semibold text-content truncate">{stageTitle || activeItem.name}</p>
                          <p className="text-[11px] text-faint">{episodeCount > 0 ? `共 ${episodeCount} 集` : '持续更新'}</p>
                        </div>
                        <span className="text-[11px] text-faint tabular-nums">
                          {formatEpisodeNumber(episodeIndex)}
                        </span>
                      </div>
                      <div className="mt-2 grid grid-cols-8 gap-1.5 max-h-24 overflow-y-auto scrollbar-thin">
                        {episodeUrls.slice(0, 80).map((_, i) => (
                          <button
                            key={i}
                            type="button"
                            onClick={() => setEpisodeIndex(i)}
                            className={cn(
                              'rounded-lg py-1 text-[11px] tabular-nums border transition-colors',
                              i === episodeIndex
                                ? 'episode-active'
                                : 'bg-chip border-line text-content hover:bg-hover'
                            )}
                          >
                            {formatEpisodeNumber(i)}
                          </button>
                        ))}
                      </div>
                      <div className="mt-2 flex flex-wrap items-center gap-1.5">
                        <label className="flex items-center gap-1.5 text-[11px] text-muted cursor-pointer mr-1">
                          <input
                            type="checkbox"
                            className="h-3.5 w-3.5 accent-content"
                            checked={autoplayNext}
                            onChange={(e) => updateSettings({ autoplayNext: e.target.checked })}
                          />
                          自动连播
                        </label>
                        {[1.0, 1.25, 1.5, 2.0].map((rate) => (
                          <button
                            key={rate}
                            type="button"
                            onClick={() => setSpeed(rate)}
                            className={cn(
                              'rounded-full px-2 py-0.5 text-[11px] tabular-nums transition-colors',
                              speed === rate ? 'bg-accent text-on-accent' : 'bg-chip text-muted hover:bg-hover'
                            )}
                          >
                            {rate}x
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  {wallGroups.length === 0 ? (
                    <div className="rounded-2xl bg-surface border border-line/80 p-6 text-center">
                      <p className="text-sm text-muted">「{SHORTS_GENRES.find((g) => g.key === genre)?.label}」暂无短剧</p>
                      {genreActive && (
                        <button type="button" className="btn-ghost btn-sm mt-3" onClick={() => setGenre('all')}>
                          查看全部
                        </button>
                      )}
                    </div>
                  ) : (
                    <>
                      {/* 9:16 四列海报墙 */}
                      <div className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-4 gap-2.5 sm:gap-3">
                        {wallGroups.map((group) => (
                          <ShortsPosterCard
                            key={group.key}
                            title={group.name}
                            pic={group.pic}
                            remarks={group.remarks}
                            year={group.year}
                            sourceCount={group.items.length}
                            active={
                              Boolean(activeItem) &&
                              group.items.some(
                                (i) => i.sourceKey === activeItem?.sourceKey && i.vodId === activeItem?.vodId
                              )
                            }
                            onOpen={() => setActiveItem(group.items[0])}
                            onDetail={() => setDetailItem(group.items[0])}
                            imageProxyMode={imageProxyMode}
                            customImageProxy={customImageProxy}
                          />
                        ))}
                      </div>
                      {genreGroups.length > POSTER_WALL_LIMIT && (
                        <div className="mt-4 card p-3">
                          <p className="text-xs text-faint mb-2.5">还有更多短剧，用聚合卡片浏览：</p>
                          <div className="grid grid-cols-1 gap-3">
                            {genreGroups.slice(POSTER_WALL_LIMIT, POSTER_WALL_LIMIT + 6).map((group) => (
                              <AggregatedCard
                                key={group.key}
                                group={group}
                                onOpen={(item) => {
                                  setActiveItem(item);
                                  window.scrollTo({ top: 0, behavior: 'smooth' });
                                }}
                              />
                            ))}
                          </div>
                        </div>
                      )}
                    </>
                  )}
                </>
              )}
            </section>
          </div>
        )}
      </main>
      <SiteFooter />
      <DetailModal item={detailItem} onClose={() => setDetailItem(null)} />
    </div>
  );
}

function ShortsStagePlaceholder({
  loading,
  hasDramas,
  onPickFirst,
}: {
  loading: boolean;
  hasDramas: boolean;
  onPickFirst: () => void;
}) {
  return (
    <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 px-6 text-center">
      {loading ? (
        <LoadingState className="!py-0" />
      ) : (
        <>
          <div className="w-12 h-12 rounded-full bg-white/10 flex items-center justify-center">
            <Icon name="playSolid" className="w-5 h-5 text-white/80" />
          </div>
          <p className="text-sm text-white/70">
            {hasDramas ? '从右侧选一部短剧，开始 9:16 竖屏沉浸观看' : '暂未聚合到短剧内容'}
          </p>
          {hasDramas && (
            <button type="button" className="rounded-full bg-white text-[#111315] px-4 py-1.5 text-xs font-semibold" onClick={onPickFirst}>
              播放第一部
            </button>
          )}
        </>
      )}
    </div>
  );
}

function ShortsStageControls({
  title,
  episodeIndex,
  episodeCount,
  speed,
  danmakuOn,
  inLibrary,
  onToggleFavorite,
  onCycleSpeed,
  onToggleDanmaku,
  onOpenPicker,
  onNext,
  hasNext,
}: {
  title: string;
  episodeIndex: number;
  episodeCount: number;
  speed: number;
  danmakuOn: boolean;
  inLibrary: boolean;
  onToggleFavorite: () => void;
  onCycleSpeed: () => void;
  onToggleDanmaku: () => void;
  onOpenPicker: () => void;
  onNext: () => void;
  hasNext: boolean;
}) {
  return (
    <>
      {/* 顶部：剧目名 + 集数 */}
      <div className="absolute inset-x-3 top-3 z-20 flex items-start gap-2 pointer-events-none">
        <span className="flex-1 min-w-0 rounded-full bg-black/45 backdrop-blur-sm px-2.5 py-1 text-[11px] text-white/90 truncate">
          {title}
          {episodeCount > 0 && ` · ${formatEpisodeNumber(episodeIndex)}/${episodeCount}`}
        </span>
      </div>

      {/* 右侧竖排极简控制 */}
      <div className="absolute right-2.5 bottom-14 z-20 flex flex-col items-center gap-2">
        <button
          type="button"
          onClick={onToggleFavorite}
          aria-label={inLibrary ? '取消收藏' : '收藏'}
          className={cn(
            'w-9 h-9 rounded-full backdrop-blur-sm flex items-center justify-center transition-colors',
            inLibrary ? 'bg-white text-[#111315]' : 'bg-black/45 text-white hover:bg-black/65'
          )}
        >
          <Icon name="check" className="w-4 h-4" />
        </button>
        <button
          type="button"
          onClick={onCycleSpeed}
          aria-label={`倍速 ${speed}x`}
          className="w-9 h-9 rounded-full bg-black/45 backdrop-blur-sm text-white text-[11px] font-semibold tabular-nums flex items-center justify-center hover:bg-black/65"
        >
          {speed}x
        </button>
        <button
          type="button"
          onClick={onToggleDanmaku}
          aria-label={danmakuOn ? '关闭弹幕' : '开启弹幕'}
          className={cn(
            'w-9 h-9 rounded-full backdrop-blur-sm flex items-center justify-center transition-colors',
            danmakuOn ? 'bg-white text-[#111315]' : 'bg-black/45 text-white hover:bg-black/65'
          )}
        >
          <Icon name="message" className="w-4 h-4" />
        </button>
        <button
          type="button"
          onClick={onOpenPicker}
          aria-label="选集"
          className="w-9 h-9 rounded-full bg-black/45 backdrop-blur-sm text-white flex items-center justify-center hover:bg-black/65"
        >
          <Icon name="menu" className="w-4 h-4" />
        </button>
        {hasNext && (
          <button
            type="button"
            onClick={onNext}
            aria-label="下一集"
            className="w-9 h-9 rounded-full bg-black/45 backdrop-blur-sm text-white flex items-center justify-center hover:bg-black/65"
          >
            <Icon name="chevronDown" className="w-4 h-4" />
          </button>
        )}
      </div>

      {/* 底部细进度条 + 上下滑提示 */}
      <div className="absolute inset-x-0 bottom-0 z-20 pointer-events-none">
        <div className="h-[3px] bg-white/15">
          <div
            className="h-full bg-white/80 transition-all"
            style={{ width: episodeCount > 0 ? `${((episodeIndex + 1) / episodeCount) * 100}%` : '0%' }}
          />
        </div>
        <p className="absolute inset-x-0 bottom-2 text-center text-[10px] text-white/45 sm:hidden">
          上下滑动切集
        </p>
      </div>
    </>
  );
}

function ShortsPosterCard({
  title,
  pic,
  remarks,
  year,
  sourceCount,
  active,
  onOpen,
  onDetail,
  imageProxyMode,
  customImageProxy,
}: {
  title: string;
  pic?: string;
  remarks?: string;
  year?: string;
  sourceCount: number;
  active: boolean;
  onOpen: () => void;
  onDetail: () => void;
  imageProxyMode: 'direct' | 'proxy' | 'custom';
  customImageProxy: string;
}) {
  const [failed, setFailed] = useState(false);
  return (
    <div
      className={cn(
        'group relative rounded-2xl overflow-hidden bg-chip border transition-all',
        active ? 'border-accent ring-1 ring-accent/30' : 'border-line/70 hover:border-line'
      )}
    >
      <button
        type="button"
        onClick={onOpen}
        className="block w-full aspect-[9/16] text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/50 focus-visible:ring-inset"
        aria-label={`播放 ${title}`}
      >
        {pic && !failed ? (
          <SmartImage
            url={pic}
            mode={imageProxyMode}
            customProxy={customImageProxy}
            alt=""
            loading="lazy"
            className="w-full h-full object-cover"
            onExhausted={() => setFailed(true)}
          />
        ) : (
          <div className="w-full h-full flex items-center justify-center bg-chip">
            <Icon name="playSolid" className="w-6 h-6 text-faint" />
          </div>
        )}
        <span className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/70 via-black/25 to-transparent px-2 pt-6 pb-2">
          <span className="block text-[11px] font-medium text-white leading-snug line-clamp-2">{title}</span>
          {(remarks || year) && (
            <span className="block text-[10px] text-white/65 truncate mt-0.5">
              {[year, remarks].filter(Boolean).join(' · ')}
            </span>
          )}
        </span>
        {sourceCount > 1 && (
          <span className="absolute top-1.5 right-1.5 rounded-full bg-black/55 px-1.5 py-0.5 text-[10px] text-white/85 backdrop-blur-sm">
            {sourceCount} 源
          </span>
        )}
        {active && (
          <span className="absolute top-1.5 left-1.5 rounded-full bg-white text-[#111315] px-1.5 py-0.5 text-[10px] font-semibold">
            播放中
          </span>
        )}
      </button>
      <button
        type="button"
        onClick={onDetail}
        className="absolute bottom-1.5 right-1.5 rounded-full bg-black/50 px-1.5 py-0.5 text-[10px] text-white/85 opacity-0 group-hover:opacity-100 focus-visible:opacity-100 transition-opacity"
        aria-label={`查看 ${title} 详情`}
      >
        详情
      </button>
    </div>
  );
}
