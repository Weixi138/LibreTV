'use client';

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import dynamic from 'next/dynamic';
import { useQuery } from '@tanstack/react-query';
import { Header } from '@/components/header';
import { SiteFooter } from '@/components/site-footer';
import { DetailModal } from '@/components/detail-modal';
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
import type { DanmakuItem } from '@libretv/shared/danmaku';
import { cn, validateSourceUrl } from '@/lib/utils';
import {
  SHORTS_GENRES,
  buildEpisodeSegments,
  filterShortDramaCatalog,
  filterShortsByGenre,
  formatEpisodeNumber,
  parseEpisodeCount,
  stepEpisodeIndex,
  type ShortsGenre,
} from '@libretv/shared/shorts';
import { aggregateResults } from '@/components/video-card';

const PlayerShell = dynamic(() => import('@/components/player-shell').then((m) => m.PlayerShell), {
  ssr: false,
  loading: () => <LoadingState className="!py-10" />,
});

/** 短剧列表按「短剧」关键词聚合一次，再由本地逻辑保留短剧特征条目 */
const SHORTS_QUERY = '短剧';

/** 海报墙分页步长：手机与桌面共用，避免一次挂满上千张卡片 */
const POSTER_WALL_LIMIT = 24;

/** 桌面 9:16 舞台的高度上限：让悬浮导航与下方信息区始终留出呼吸空间 */
const STAGE_MAX_HEIGHT = 'calc(100vh - 7.5rem)';

/** 桌面断点与 Tailwind 的 lg 保持一致 */
const DESKTOP_MEDIA_QUERY = '(min-width: 1024px)';

function subscribeDesktop(onChange: () => void): () => void {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return () => {};
  const media = window.matchMedia(DESKTOP_MEDIA_QUERY);
  media.addEventListener('change', onChange);
  return () => media.removeEventListener('change', onChange);
}

/**
 * 桌面 / 手机分流。
 * 服务端快照固定为 false（手机端海报墙），水合完成后由 useSyncExternalStore
 * 自动校正为真实视口，既不会闪烁水合告警，也不会在桌面首帧挂载两套舞台。
 */
function useIsDesktop(): boolean {
  return useSyncExternalStore(
    subscribeDesktop,
    () =>
      typeof window !== 'undefined' && typeof window.matchMedia === 'function'
        ? window.matchMedia(DESKTOP_MEDIA_QUERY).matches
        : false,
    () => false
  );
}

export default function ShortsPage() {
  const { user, verified } = useAuth();
  const { toast } = useToast();
  const profileId = user?.id || 'single-admin';
  const isDesktop = useIsDesktop();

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
  const [wallLimit, setWallLimit] = useState(POSTER_WALL_LIMIT);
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

  const genreItems = useMemo(() => filterShortsByGenre(catalog, genre), [catalog, genre]);
  const genreGroups = useMemo(() => aggregateResults(genreItems), [genreItems]);
  const wallGroups = genreGroups.slice(0, wallLimit);
  const genreActive = genre !== 'all';

  // 切换题材回到第一页，避免沿用上一个题材的翻页进度
  useEffect(() => {
    setWallLimit(POSTER_WALL_LIMIT);
  }, [genre]);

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

  // 手机沉浸层：锁定页面滚动，让上下滑切集与页面滚动彻底零冲突
  useEffect(() => {
    if (isDesktop || !activeItem) return;
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = previous;
    };
  }, [isDesktop, activeItem]);

  // 手机沉浸层：Esc 关闭（外接键盘 / 平板场景）
  useEffect(() => {
    if (isDesktop || !activeItem) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setActiveItem(null);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isDesktop, activeItem]);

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

  // 上下滑动切集（手机沉浸层）：按舞台区域触摸位移判断方向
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

  const cycleSpeed = useCallback(() => {
    const next = speed >= 2 ? 1.0 : speed >= 1.5 ? 2.0 : speed >= 1.25 ? 1.5 : 1.25;
    setSpeed(next);
  }, [speed]);

  const toggleDanmaku = useCallback(() => {
    updateSettings({ danmakuSettings: { ...danmakuSettings, enabled: !danmakuSettings.enabled } });
  }, [danmakuSettings, updateSettings]);

  const openEpisode = useCallback((index: number) => {
    setEpisodeIndex(index);
    setEpisodePickerOpen(false);
  }, []);

  /** 手机端：点海报进入全屏竖屏沉浸层；桌面端：在左侧舞台就地播放 */
  const openItem = useCallback((item: SearchResultItem) => {
    setActiveItem(item);
    setEpisodePickerOpen(false);
  }, []);

  /** 手机沉浸层里看详情：先关掉 z-[65] 的沉浸层，避免盖住 z-[60] 的详情弹窗 */
  const openDetail = useCallback(
    (item: SearchResultItem) => {
      setActiveItem(null);
      setEpisodePickerOpen(false);
      setDetailItem(item);
    },
    []
  );

  const emptySources = sources.length === 0;
  const firstPlayable = genreGroups[0]?.items[0] ?? catalog[0];

  /** 播放器实例：手机沉浸层与桌面舞台共用同一套参数（含 customSettings 透传） */
  const renderPlayer = () => (
    <PlayerShell
      url={currentUrl}
      title={stageTitle}
      episodeKey={`${activeItem?.sourceKey}:${activeItem?.vodId}:${episodeIndex}`}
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
          ? `${activeItem?.sourceKey}:${activeItem?.vodId}:${episodeIndex + 1}`
          : undefined
      }
      onToggleDanmaku={toggleDanmaku}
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
  );

  const genrePills = (
    <div className="flex flex-wrap gap-1.5">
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
  );

  const wallSection = (
    <section className="min-w-0">
      <div className="flex items-center justify-between gap-3 mb-2.5">
        <h2 className="font-display text-lg sm:text-xl font-bold text-content tracking-tight">热门短剧</h2>
        <span className="text-[11px] text-faint tabular-nums">
          {isStreamingCatalog
            ? `已就绪 ${streamedOutcomes.length}/${sources.length} 源 · ${catalog.length} 部`
            : `${catalog.length} 部`}
        </span>
      </div>

      <div className="mb-4">{genrePills}</div>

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
      ) : wallGroups.length === 0 ? (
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
                onOpen={() => openItem(group.items[0])}
                onDetail={() => setDetailItem(group.items[0])}
                imageProxyMode={imageProxyMode}
                customImageProxy={customImageProxy}
              />
            ))}
          </div>
          {genreGroups.length > wallLimit && (
            <div className="pt-4 text-center">
              <button
                type="button"
                className="btn-ghost btn-sm"
                onClick={() => setWallLimit((limit) => limit + POSTER_WALL_LIMIT)}
              >
                <Icon name="chevronDown" className="w-4 h-4" />
                加载更多（已显示 {wallGroups.length} / {genreGroups.length} 部）
              </button>
            </div>
          )}
        </>
      )}
    </section>
  );

  return (
    <div className="min-h-screen flex flex-col">
      <Header />
      <main className="flex-1 max-w-[1280px] w-full mx-auto px-3 sm:px-6 lg:px-8 pt-3 pb-24 md:pb-10 lg:py-6">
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
              <button
                type="button"
                className="btn-primary btn-sm"
                onClick={() => window.dispatchEvent(new Event('libretv:open-settings'))}
              >
                管理点播源
              </button>
            </div>
          </div>
        ) : isDesktop ? (
          /* 桌面端：左侧 9:16 舞台（限高居中）+ 右侧海报墙分页 */
          <div className="grid grid-cols-1 lg:grid-cols-[minmax(300px,380px)_1fr] gap-5 lg:gap-7 items-start">
            <section className="lg:sticky lg:top-24 min-w-0">
              <div
                className="mx-auto w-full"
                style={{ maxWidth: `min(420px, calc(${STAGE_MAX_HEIGHT} * 9 / 16))` }}
              >
                <div
                  className={cn(
                    'relative mx-auto aspect-[9/16] w-full max-h-[calc(100vh-7.5rem)] overflow-hidden rounded-[24px] bg-black',
                    'shadow-[0_12px_40px_rgba(17,19,21,0.12)]',
                    slideDir === 'up' && 'animate-shorts-up',
                    slideDir === 'down' && 'animate-shorts-down'
                  )}
                  // 与上方 max-w 换算同一把尺子：双保险，矮屏下也不会撑爆视口
                  style={{ maxHeight: STAGE_MAX_HEIGHT }}
                >
                  {activeItem && currentUrl ? (
                    renderPlayer()
                  ) : (
                    <StagePlaceholder
                      loading={Boolean(activeItem) && detailQuery.isLoading}
                      failed={Boolean(activeItem) && !detailQuery.isLoading && !currentUrl}
                      hasDramas={catalog.length > 0}
                      onPickFirst={() => {
                        if (firstPlayable) setActiveItem(firstPlayable);
                      }}
                    />
                  )}

                  {activeItem && currentUrl && (
                    <StageControls
                      episodeIndex={episodeIndex}
                      episodeCount={episodeCount}
                      speed={speed}
                      danmakuOn={danmakuSettings.enabled}
                      inLibrary={inLibrary}
                      onToggleFavorite={() => void toggleFavorite()}
                      onCycleSpeed={cycleSpeed}
                      onToggleDanmaku={toggleDanmaku}
                      onOpenPicker={() => setEpisodePickerOpen((v) => !v)}
                      onNext={() => goEpisode(episodeIndex + 1)}
                      hasNext={episodeIndex < episodeUrls.length - 1}
                    />
                  )}

                  {episodePickerOpen && episodeUrls.length > 0 && (
                    <EpisodePicker
                      variant="desktop"
                      count={episodeUrls.length}
                      current={episodeIndex}
                      columns={6}
                      onSelect={openEpisode}
                      onClose={() => setEpisodePickerOpen(false)}
                    />
                  )}
                </div>
              </div>

              {activeItem ? (
                <div className="mt-3 space-y-2">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <h2 className="text-sm font-semibold text-content truncate">{stageTitle || activeItem.name}</h2>
                      <p className="text-[11px] text-faint mt-0.5 truncate">
                        {activeItem.sourceName}
                        {episodeCount > 0 && ` · 共 ${episodeCount} 集`}
                        {episodeUrls.length > 0 && ` · 第 ${episodeIndex + 1} 集`}
                      </p>
                    </div>
                    <button
                      type="button"
                      className="btn-ghost btn-sm shrink-0"
                      onClick={() => setDetailItem(activeItem)}
                    >
                      详情
                    </button>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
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
              ) : (
                <p className="mt-3 text-[11px] text-faint text-center">
                  从右侧海报墙点选一部短剧，即可在左侧竖屏舞台连续观看
                </p>
              )}
            </section>

            {wallSection}
          </div>
        ) : (
          /* 手机端：题材胶囊 + 2 列 9:16 海报墙，点开即全屏竖屏沉浸层 */
          wallSection
        )}
      </main>

      <SiteFooter />
      <DetailModal item={detailItem} onClose={() => setDetailItem(null)} />

      {/* 手机端全屏竖屏沉浸播放层：z-[65] 盖过悬浮导航，100dvh 填满视口 */}
      {!isDesktop && activeItem && (
        <div
          className="fixed inset-0 z-[65] h-[100dvh] w-full overflow-hidden bg-black"
          role="dialog"
          aria-modal="true"
          aria-label={`${stageTitle || activeItem.name} 沉浸播放`}
        >
          {/* 舞台：touch-action: none 让上下滑切集与页面滚动零冲突 */}
          <div
            className={cn(
              'absolute inset-0 touch-none',
              slideDir === 'up' && 'animate-shorts-up',
              slideDir === 'down' && 'animate-shorts-down'
            )}
            onTouchStart={onStageTouchStart}
            onTouchEnd={onStageTouchEnd}
          >
            {currentUrl ? (
              renderPlayer()
            ) : (
              <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 px-8 text-center">
                {detailQuery.isLoading ? (
                  <>
                    <LoadingState className="!py-0" />
                    <p className="text-xs text-white/60">正在解析剧集列表</p>
                  </>
                ) : (
                  <>
                    <p className="text-sm text-white/80">
                      {detailQuery.isError ? '剧集列表加载失败，换一部试试' : '该短剧暂无可用剧集'}
                    </p>
                    <button
                      type="button"
                      className="rounded-full bg-white px-4 py-1.5 text-xs font-semibold text-[#111315]"
                      onClick={() => setActiveItem(null)}
                    >
                      返回海报墙
                    </button>
                  </>
                )}
              </div>
            )}
          </div>

          {/* 顶部安全区：返回关闭 + 剧名与集数 */}
          <div className="pointer-events-none absolute inset-x-0 top-0 z-20 bg-gradient-to-b from-black/65 to-transparent pt-[max(0.75rem,env(safe-area-inset-top))] pb-6">
            <div className="flex items-center gap-2 px-3">
              <button
                type="button"
                onClick={() => setActiveItem(null)}
                aria-label="返回短剧海报墙"
                className="pointer-events-auto flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-black/45 text-white backdrop-blur-sm transition-colors hover:bg-black/65"
              >
                <Icon name="arrowLeft" className="w-5 h-5" />
              </button>
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium text-white">{stageTitle || activeItem.name}</p>
                <p className="mt-0.5 text-[11px] text-white/65 tabular-nums">
                  {episodeCount > 0
                    ? `第 ${formatEpisodeNumber(episodeIndex)} 集 / 共 ${episodeCount} 集`
                    : `第 ${formatEpisodeNumber(episodeIndex)} 集`}
                </p>
              </div>
            </div>
          </div>

          {/* 右侧悬浮操作栏：bottom-24 抬高，避开 ArtPlayer 底部控制栏 */}
          {currentUrl && (
            <div className="absolute bottom-24 right-3 z-20 flex flex-col items-center gap-3">
              <ImmersiveAction
                icon="check"
                label={inLibrary ? '已收藏' : '收藏'}
                active={inLibrary}
                onClick={() => void toggleFavorite()}
              />
              <ImmersiveAction
                label="倍速"
                text={speed}
                onClick={cycleSpeed}
              />
              <ImmersiveAction
                icon="message"
                label="弹幕"
                active={danmakuSettings.enabled}
                onClick={toggleDanmaku}
              />
              <ImmersiveAction
                icon="menu"
                label="选集"
                active={episodePickerOpen}
                onClick={() => setEpisodePickerOpen((v) => !v)}
              />
              <ImmersiveAction
                icon="eye"
                label="详情"
                onClick={() => openDetail(activeItem)}
              />
              {episodeIndex < episodeUrls.length - 1 && (
                <ImmersiveAction
                  icon="chevronDown"
                  label="下一集"
                  onClick={() => goEpisode(episodeIndex + 1)}
                />
              )}
            </div>
          )}

          {/* 选集抽屉：手机友好 5 列 + 1-50 / 51-100 / 101+ 分段 */}
          {episodePickerOpen && episodeUrls.length > 0 && (
            <div className="absolute inset-x-0 bottom-0 z-30">
              <EpisodePicker
                variant="mobile"
                count={episodeUrls.length}
                current={episodeIndex}
                columns={5}
                onSelect={openEpisode}
                onClose={() => setEpisodePickerOpen(false)}
              />
            </div>
          )}
        </div>
      )}
    </div>
  );
}

/** 手机沉浸层右侧圆形操作钮（图标或文字，可选小标题） */
function ImmersiveAction({
  icon,
  label,
  text,
  active,
  onClick,
}: {
  icon?: 'check' | 'message' | 'menu' | 'eye' | 'chevronDown';
  label: string;
  text?: number;
  active?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={text !== undefined ? `${label} ${text}x` : label}
      className="flex flex-col items-center gap-1 focus-visible:outline-none"
    >
      <span
        className={cn(
          'flex h-11 w-11 items-center justify-center rounded-full backdrop-blur-sm transition-colors',
          active ? 'bg-white text-[#111315]' : 'bg-black/45 text-white hover:bg-black/65'
        )}
      >
        {icon ? (
          <Icon name={icon} className="w-[18px] h-[18px]" />
        ) : (
          <span className="text-[11px] font-semibold tabular-nums">{text}x</span>
        )}
      </span>
      <span className="text-[10px] text-white/80">{label}</span>
    </button>
  );
}

/** 桌面舞台内浮层：顶部集数胶囊 + 右侧操作 + 底部细进度条 */
function StageControls({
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
      <div className="pointer-events-none absolute inset-x-3 top-3 z-20 flex items-start gap-2">
        <span className="min-w-0 flex-1 truncate rounded-full bg-black/45 px-2.5 py-1 text-[11px] text-white/90 backdrop-blur-sm tabular-nums">
          {formatEpisodeNumber(episodeIndex)}
          {episodeCount > 0 && ` / ${episodeCount}`}
        </span>
      </div>

      <div className="absolute bottom-16 right-2.5 z-20 flex flex-col items-center gap-2">
        <button
          type="button"
          onClick={onToggleFavorite}
          aria-label={inLibrary ? '取消收藏' : '收藏'}
          className={cn(
            'flex h-9 w-9 items-center justify-center rounded-full backdrop-blur-sm transition-colors',
            inLibrary ? 'bg-white text-[#111315]' : 'bg-black/45 text-white hover:bg-black/65'
          )}
        >
          <Icon name="check" className="w-4 h-4" />
        </button>
        <button
          type="button"
          onClick={onCycleSpeed}
          aria-label={`倍速 ${speed}x`}
          className="flex h-9 w-9 items-center justify-center rounded-full bg-black/45 text-[11px] font-semibold tabular-nums text-white backdrop-blur-sm hover:bg-black/65"
        >
          {speed}x
        </button>
        <button
          type="button"
          onClick={onToggleDanmaku}
          aria-label={danmakuOn ? '关闭弹幕' : '开启弹幕'}
          className={cn(
            'flex h-9 w-9 items-center justify-center rounded-full backdrop-blur-sm transition-colors',
            danmakuOn ? 'bg-white text-[#111315]' : 'bg-black/45 text-white hover:bg-black/65'
          )}
        >
          <Icon name="message" className="w-4 h-4" />
        </button>
        <button
          type="button"
          onClick={onOpenPicker}
          aria-label="选集"
          className="flex h-9 w-9 items-center justify-center rounded-full bg-black/45 text-white backdrop-blur-sm hover:bg-black/65"
        >
          <Icon name="menu" className="w-4 h-4" />
        </button>
        {hasNext && (
          <button
            type="button"
            onClick={onNext}
            aria-label="下一集"
            className="flex h-9 w-9 items-center justify-center rounded-full bg-black/45 text-white backdrop-blur-sm hover:bg-black/65"
          >
            <Icon name="chevronDown" className="w-4 h-4" />
          </button>
        )}
      </div>

      <div className="pointer-events-none absolute inset-x-0 bottom-0 z-20">
        <div className="h-[3px] bg-white/15">
          <div
            className="h-full bg-white/80 transition-all"
            style={{ width: episodeCount > 0 ? `${((episodeIndex + 1) / episodeCount) * 100}%` : '0%' }}
          />
        </div>
      </div>
    </>
  );
}

/** 桌面舞台空态：未选剧 / 正在解析剧集 / 该剧无可用剧集 */
function StagePlaceholder({
  loading,
  failed,
  hasDramas,
  onPickFirst,
}: {
  loading: boolean;
  failed: boolean;
  hasDramas: boolean;
  onPickFirst: () => void;
}) {
  return (
    <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 px-6 text-center">
      {loading ? (
        <LoadingState className="!py-0" />
      ) : (
        <>
          <div className="flex h-12 w-12 items-center justify-center rounded-full bg-white/10">
            <Icon name="playSolid" className="w-5 h-5 text-white/80" />
          </div>
          <p className="text-sm text-white/70">
            {failed
              ? '该短剧暂无可用剧集，换一部试试'
              : hasDramas
                ? '从右侧海报墙点选一部短剧，开始 9:16 竖屏沉浸观看'
                : '暂未聚合到短剧内容'}
          </p>
          {hasDramas && !failed && (
            <button
              type="button"
              className="rounded-full bg-white px-4 py-1.5 text-xs font-semibold text-[#111315]"
              onClick={onPickFirst}
            >
              播放第一部
            </button>
          )}
        </>
      )}
    </div>
  );
}

/** 选集面板：桌面为舞台内浮层，手机为底部抽屉 */
function EpisodePicker({
  variant,
  count,
  current,
  columns,
  onSelect,
  onClose,
}: {
  variant: 'mobile' | 'desktop';
  count: number;
  current: number;
  columns: 5 | 6;
  onSelect: (index: number) => void;
  onClose: () => void;
}) {
  return (
    <div
      className={cn(
        'z-30 animate-fade-in border-white/10 bg-[#111315]/95 backdrop-blur-md',
        variant === 'mobile'
          ? 'w-full rounded-t-2xl border-t px-3 pt-3 pb-[max(1rem,env(safe-area-inset-bottom))]'
          : 'absolute inset-x-3 bottom-3 rounded-2xl border p-3'
      )}
    >
      <div className="mb-2 flex items-center justify-between">
        <span className="text-xs font-semibold text-white">选集</span>
        <button
          type="button"
          className="text-[11px] text-white/60 transition-colors hover:text-white"
          onClick={onClose}
        >
          收起
        </button>
      </div>
      <EpisodeGrid count={count} current={current} columns={columns} onSelect={onSelect} />
    </div>
  );
}

/** 分集网格：1-50 / 51-100 / 101+ 分段切换，无任何集数上限截断 */
function EpisodeGrid({
  count,
  current,
  columns,
  onSelect,
}: {
  count: number;
  current: number;
  columns: 5 | 6;
  onSelect: (index: number) => void;
}) {
  const segments = useMemo(() => buildEpisodeSegments(count), [count]);
  const currentSegment = Math.max(
    0,
    segments.findIndex((segment) => current >= segment.start && current < segment.end)
  );
  const [segmentIndex, setSegmentIndex] = useState(currentSegment);

  // 滑到别的分段（或换剧目）时自动把分页切到当前集所在段
  useEffect(() => {
    setSegmentIndex(currentSegment);
  }, [currentSegment]);

  const segment = segments[Math.min(segmentIndex, segments.length - 1)];
  if (!segment) return null;

  return (
    <div className="space-y-2">
      {segments.length > 1 && (
        <div className="flex items-center gap-1.5 overflow-x-auto scrollbar-thin">
          {segments.map((item, index) => (
            <button
              key={item.key}
              type="button"
              onClick={() => setSegmentIndex(index)}
              className={cn(
                'shrink-0 rounded-full px-2.5 py-1 text-[11px] tabular-nums transition-colors',
                index === segmentIndex
                  ? 'bg-white font-semibold text-[#111315]'
                  : 'bg-white/10 text-white/70 hover:bg-white/20'
              )}
            >
              {item.label}
            </button>
          ))}
        </div>
      )}
      <div
        className={cn(
          'grid max-h-40 gap-1.5 overflow-y-auto scrollbar-thin',
          columns === 5 ? 'grid-cols-5' : 'grid-cols-6'
        )}
      >
        {Array.from({ length: segment.end - segment.start }, (_, offset) => {
          const index = segment.start + offset;
          return (
            <button
              key={index}
              type="button"
              onClick={() => onSelect(index)}
              className={cn(
                'rounded-lg py-1.5 text-[11px] tabular-nums transition-colors',
                index === current
                  ? 'bg-white font-semibold text-[#111315]'
                  : 'bg-white/10 text-white/80 hover:bg-white/20'
              )}
            >
              {formatEpisodeNumber(index)}
            </button>
          );
        })}
      </div>
    </div>
  );
}

/** 9:16 短剧海报卡：详情入口常驻可见（不再依赖无法在手机上触发的 hover） */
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
  const meta = [year, remarks].filter(Boolean).join(' · ');
  return (
    <div
      className={cn(
        'relative overflow-hidden rounded-2xl border bg-chip transition-all',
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
          <div className="flex h-full w-full items-center justify-center bg-chip">
            <Icon name="playSolid" className="w-6 h-6 text-faint" />
          </div>
        )}
        <span className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/70 via-black/25 to-transparent px-2 pb-2 pt-8">
          <span className="line-clamp-2 block text-[11px] font-medium leading-snug text-white">{title}</span>
          {(meta || sourceCount > 1) && (
            <span className="mt-0.5 flex items-center gap-1 text-[10px] text-white/65">
              {meta && <span className="truncate">{meta}</span>}
              {sourceCount > 1 && <span className="shrink-0 tabular-nums">{sourceCount} 源</span>}
            </span>
          )}
        </span>
        {active && (
          <span className="absolute left-1.5 top-1.5 rounded-full bg-white px-1.5 py-0.5 text-[10px] font-semibold text-[#111315]">
            播放中
          </span>
        )}
      </button>
      <button
        type="button"
        onClick={onDetail}
        className="absolute right-1.5 top-1.5 rounded-full bg-black/55 px-2 py-0.5 text-[10px] text-white/90 backdrop-blur-sm transition-colors hover:bg-black/70"
        aria-label={`查看 ${title} 详情`}
      >
        详情
      </button>
    </div>
  );
}
