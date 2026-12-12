'use client';

import { Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import { Header } from '@/components/header';
import { RecommendSection } from '@/components/douban-section';
import { ContinueWatching } from '@/components/continue-watching';
import { DetailModal } from '@/components/detail-modal';
import { AggregatedCard, aggregateResults, type AggregatedGroup } from '@/components/video-card';
import { useAppStore, resolveSource, isInDisabledSubscription, isSourceDisabled } from '@/lib/store';
import { api, STATUS_QUERY_KEY } from '@/lib/client-api';
import type { AiSearchIntent, QualityEntry, SearchResultItem, SourceSearchOutcome } from '@/lib/types';
import {
  MEDIA_CATEGORIES,
  MEDIA_CATEGORY_LABELS,
  VOD_SOURCE_CATEGORIES,
  VOD_SOURCE_CATEGORY_LABELS,
  normalizeMediaCategory,
  type MediaCategory,
  type VodSourceCategory,
} from '@libretv/shared';
import { addSearchHistory } from '@/lib/db';
import { buildWatchUrl, cn, formatDisableTtl, validateSourceUrl } from '@/lib/utils';
import {
  extractLatestEpisodeScore,
  getItemQualityHeight,
  matchesQualityTier,
  type QualityTier,
  type SearchSortMode,
} from '@libretv/shared/title-normalize';
import { useToast } from '@/components/toast';
import { EmptyState } from '@/components/states';
import { Icon } from '@/components/icon';
import { SiteFooter } from '@/components/site-footer';
import { SkeletonShimmer, SlidingTabs } from '@/components/motion';

/** 搜索结果分批渲染的批大小：一次挂载上千张卡片会明显掉帧 */
const RESULT_PAGE_SIZE = 60;

/** 普通浏览态的稳定空引用：selector 每次返回同一对象，画质写入不触发首页重渲染 */
const EMPTY_QUALITY_MAP: Record<string, QualityEntry> = {};

export default function HomePage() {
  return (
    <Suspense>
      <HomeContent />
    </Suspense>
  );
}

function HomeContent() {
  const searchParams = useSearchParams();
  const router = useRouter();
  const { toast } = useToast();
  const urlQuery = searchParams.get('s') || '';
  const urlScopeParam = searchParams.get('scope');
  const urlScope = (MEDIA_CATEGORIES as readonly string[]).includes(urlScopeParam || '')
    ? (urlScopeParam as MediaCategory)
    : 'all';
  const aiMode = searchParams.get('ai') === '1';

  const customAPIs = useAppStore((s) => s.customAPIs);
  const envSources = useAppStore((s) => s.envSources);
  const selectedKeys = useAppStore((s) => s.selectedKeys);
  const yellowFilter = useAppStore((s) => s.yellowFilter);
  const sourceHealth = useAppStore((s) => s.sourceHealth);
  const subscriptions = useAppStore((s) => s.subscriptions);
  const doubanEnabled = useAppStore((s) => s.doubanEnabled);

  const [detailItem, setDetailItem] = useState<SearchResultItem | null>(null);
  const [streamedOutcomes, setStreamedOutcomes] = useState<SourceSearchOutcome[]>([]);
  const [qualityTier, setQualityTier] = useState<QualityTier>('all');
  const [sortMode, setSortMode] = useState<SearchSortMode>('smart');
  const [mediaFilter, setMediaFilter] = useState<MediaCategory | 'all'>(urlScope);
  const [vodCategoryFilter, setVodCategoryFilter] = useState<VodSourceCategory | 'all'>('all');
  const [yearFilter, setYearFilter] = useState<string>('all');
  const [aiIntent, setAiIntent] = useState<AiSearchIntent | null>(null);
  const [aiIntentFor, setAiIntentFor] = useState('');
  const [aiLoading, setAiLoading] = useState(false);
  const [aiExpanded, setAiExpanded] = useState(true);
  const [smartPlaying, setSmartPlaying] = useState(false);

  /**
   * 只有用户主动选择「画质筛选」或「画质优先」排序时才订阅整份 qualityMap；
   * 普通浏览态返回稳定空对象，单张卡片各自订阅自身 qualityMap[key]，
   * 探测结果到达时只重渲染那张卡片，绝不触发整个结果列表重排。
   */
  const qualitySortingActive = qualityTier !== 'all' || sortMode === 'quality';
  const qualityMap = useAppStore((s) => (qualitySortingActive ? s.qualityMap : EMPTY_QUALITY_MAP));

  const sourceName = (key: string) =>
    customAPIs.find((a) => a.key === key)?.name ??
    envSources.find((a) => a.key === key)?.name ??
    key;

  useEffect(() => {
    setMediaFilter(urlScope);
    setYearFilter('all');
    setVodCategoryFilter('all');
  }, [urlScope, urlQuery]);

  const statusQuery = useQuery({
    queryKey: STATUS_QUERY_KEY,
    queryFn: () => api.status(),
    staleTime: 5 * 60_000,
  });

  const sourceMeta = useMemo(() => {
    const map = new Map<string, { category: VodSourceCategory; weight: number; healthScore: number }>();
    for (const source of statusQuery.data?.vodSources ?? []) {
      map.set(source.key, {
        category: source.category,
        weight: source.weight ?? 50,
        healthScore: source.healthScore ?? 100,
      });
    }
    return map;
  }, [statusQuery.data]);

  const scopedSourceCategories = useMemo(() => {
    const categories = new Set<VodSourceCategory>();
    if (urlScope === 'anime') {
      categories.add('anime');
      categories.add('general');
    }
    if (urlScope === 'short') categories.add('short');
    if (urlScope === 'variety' || urlScope === 'documentary') categories.add('variety_doc');
    for (const category of aiIntent?.sourceCategories ?? []) categories.add(category);
    return categories.size > 0 ? [...categories] : undefined;
  }, [urlScope, aiIntent]);

  const selectedSources = useMemo(() => {
    const seen = new Set<string>();
    return selectedKeys
      .map((key) => resolveSource({ customAPIs, envSources }, key))
      .filter((s): s is NonNullable<typeof s> => {
        if (!s || !validateSourceUrl(s.url) || seen.has(s.key)) return false;
        seen.add(s.key);
        return true;
      })
      .filter((s) => !isSourceDisabled({ sourceHealth }, s.key))
      .filter((s) => !isInDisabledSubscription({ subscriptions }, s.key))
      .filter((s) => {
        if (!scopedSourceCategories) return true;
        const category = sourceMeta.get(s.key)?.category;
        return category ? scopedSourceCategories.includes(category) : true;
      });
  }, [customAPIs, envSources, selectedKeys, sourceHealth, subscriptions, scopedSourceCategories, sourceMeta]);

  const disabledSources = useMemo(
    () => selectedKeys.filter((key) => isSourceDisabled({ sourceHealth }, key)),
    [selectedKeys, sourceHealth]
  );
  const offSubscriptionSources = useMemo(
    () =>
      selectedKeys.filter(
        (key) => !isSourceDisabled({ sourceHealth }, key) && isInDisabledSubscription({ subscriptions }, key)
      ),
    [selectedKeys, sourceHealth, subscriptions]
  );

  const aiReady = aiMode && aiIntentFor === urlQuery;
  const effectiveQuery = aiReady && aiIntent?.name ? aiIntent.name : urlQuery;

  useEffect(() => {
    if (!aiMode || !urlQuery || aiIntentFor === urlQuery) return;
    let cancelled = false;
    setAiLoading(true);
    api
      .aiSearchIntent(urlQuery)
      .then((intent) => {
        if (cancelled) return;
        setAiIntent(intent);
        setAiIntentFor(urlQuery);
        if (intent?.categories.length) setMediaFilter(intent.categories[0]);
      })
      .catch(() => {
        if (!cancelled) setAiIntentFor(urlQuery);
      })
      .finally(() => {
        if (!cancelled) setAiLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [aiMode, urlQuery, aiIntentFor]);

  const searchQuery = useQuery({
    queryKey: ['search', effectiveQuery, selectedKeys, yellowFilter, aiReady ? aiIntent?.aliases : undefined],
    queryFn: ({ signal }) => {
      setStreamedOutcomes([]);
      const aliases =
        aiReady && aiIntent
          ? [aiIntent.name, ...aiIntent.aliases].filter((term) => term !== effectiveQuery)
          : [];
      return api.search(effectiveQuery.slice(0, 100), selectedSources, yellowFilter, {
        signal,
        ...(aliases.length > 0 ? { mode: 'ai' as const, aliases } : {}),
        onSource: (outcome) => {
          setStreamedOutcomes((prev) => [...prev, outcome]);
          for (const ev of useAppStore.getState().recordSourceHealth([outcome])) {
            toast(
              ev.permanent
                ? `「${sourceName(ev.key)}」多次失败，已停止参与搜索，可在设置中恢复`
                : `「${sourceName(ev.key)}」连续超时/失败，已停用 ${formatDisableTtl(ev.ttlMs ?? 0)}`,
              'warning'
            );
          }
        },
      });
    },
    enabled: Boolean(effectiveQuery) && selectedSources.length > 0,
    staleTime: 300_000,
  });

  const runSearch = (q: string) => {
    const query = q.trim().slice(0, 100);
    if (!query) {
      toast('请输入搜索内容', 'info');
      return;
    }
    if (selectedSources.length === 0) {
      toast('请先在设置中添加并勾选点播源', 'warning');
      return;
    }
    const params = new URLSearchParams({ s: query });
    if (urlScope !== 'all') params.set('scope', urlScope);
    if (aiMode) params.set('ai', '1');
    router.push(`/?${params.toString()}`, { scroll: false });
    if (!useAppStore.getState().incognitoMode) addSearchHistory(query).catch(() => {});
  };

  const isSearching = Boolean(urlQuery) && searchQuery.isFetching && !searchQuery.data;
  const streamedList = useMemo(
    () => streamedOutcomes.flatMap((o) => o.list),
    [streamedOutcomes]
  );
  const list = useMemo(
    () => searchQuery.data?.list ?? (isSearching ? streamedList : []),
    [searchQuery.data, isSearching, streamedList]
  );
  const failures =
    searchQuery.data?.failures ??
    streamedOutcomes
      .filter((o) => !o.ok)
      .map((o) => ({ sourceKey: o.sourceKey, error: o.error || '请求失败', timedOut: o.timedOut }));
  const itemCategory = useCallback(
    (item: SearchResultItem): MediaCategory =>
      normalizeMediaCategory(item.typeName, item.remarks, sourceMeta.get(item.sourceKey)?.category),
    [sourceMeta]
  );
  const itemSourceCategory = useCallback(
    (item: SearchResultItem): VodSourceCategory | undefined => sourceMeta.get(item.sourceKey)?.category,
    [sourceMeta]
  );

  const categoryCounts = useMemo(() => {
    const counts: Record<MediaCategory, number> = {
      movie: 0, tv: 0, anime: 0, variety: 0, documentary: 0, short: 0,
    };
    for (const item of list) counts[itemCategory(item)] += 1;
    return counts;
  }, [list, itemCategory]);

  const yearOptions = useMemo(() => {
    const years = new Set<string>();
    for (const item of list) {
      const match = item.year?.match(/(19|20)\d{2}/);
      if (match) years.add(match[0]);
    }
    return [...years].sort((a, b) => b.localeCompare(a)).slice(0, 8);
  }, [list]);

  const filteredItems = useMemo(
    () =>
      list.filter((item) => {
        if (mediaFilter !== 'all' && itemCategory(item) !== mediaFilter) return false;
        if (vodCategoryFilter !== 'all' && itemSourceCategory(item) !== vodCategoryFilter) return false;
        if (yearFilter !== 'all' && !item.year?.includes(yearFilter)) return false;
        return true;
      }),
    [list, mediaFilter, vodCategoryFilter, yearFilter, itemCategory, itemSourceCategory]
  );

  const groups = useMemo(() => aggregateResults(filteredItems), [filteredItems]);

  const sourceLatencies = useMemo(() => {
    const map: Record<string, number> = {};
    for (const o of streamedOutcomes) {
      if (o.ok && typeof o.ms === 'number') {
        map[o.sourceKey] = o.ms;
      }
    }
    return map;
  }, [streamedOutcomes]);

  const filteredAndSortedGroups = useMemo(() => {
    const filtered = groups.filter((g) => matchesQualityTier(g.items, qualityTier, qualityMap));
    const sorted = [...filtered];
    sorted.sort((a, b) => {
      // 私有 NAS/Alist 源始终优先置顶
      const aPriv = a.hasPrivate ? 0 : 1;
      const bPriv = b.hasPrivate ? 0 : 1;
      if (aPriv !== bPriv) return aPriv - bPriv;

      if (sortMode === 'smart') {
        const score = (g: AggregatedGroup) => {
          const best = [...g.items].sort((x, y) => (x.matchRank ?? 9) - (y.matchRank ?? 9))[0];
          if (!best) return 0;
          const meta = sourceMeta.get(best.sourceKey);
          return (
            (best.isPrivate ? 10_000 : 0) -
            (best.matchRank ?? 9) * 1000 +
            (meta?.weight ?? 50) * 2 +
            (meta?.healthScore ?? 100) +
            getItemQualityHeight(best, qualityMap) / 100 -
            (sourceLatencies[best.sourceKey] ?? 9999) / 100
          );
        };
        const aScore = score(a);
        const bScore = score(b);
        if (aScore !== bScore) return bScore - aScore;
      } else if (sortMode === 'quality') {
        const aMax = Math.max(0, ...a.items.map((i) => getItemQualityHeight(i, qualityMap)));
        const bMax = Math.max(0, ...b.items.map((i) => getItemQualityHeight(i, qualityMap)));
        if (aMax !== bMax) return bMax - aMax;
      } else if (sortMode === 'speed') {
        const aMinMs = Math.min(...a.items.map((i) => sourceLatencies[i.sourceKey] ?? 99999));
        const bMinMs = Math.min(...b.items.map((i) => sourceLatencies[i.sourceKey] ?? 99999));
        if (aMinMs !== bMinMs) return aMinMs - bMinMs;
      } else if (sortMode === 'latest') {
        const aLatest = Math.max(0, ...a.items.map((i) => extractLatestEpisodeScore(i.remarks)));
        const bLatest = Math.max(0, ...b.items.map((i) => extractLatestEpisodeScore(i.remarks)));
        if (aLatest !== bLatest) return bLatest - aLatest;
      }
      return b.items.length - a.items.length;
    });
    return sorted;
  }, [groups, qualityMap, qualityTier, sortMode, sourceLatencies, sourceMeta]);

  const [visibleCount, setVisibleCount] = useState(RESULT_PAGE_SIZE);
  const visibleGroups = useMemo(
    () => filteredAndSortedGroups.slice(0, visibleCount),
    [filteredAndSortedGroups, visibleCount]
  );
  // 只在搜索词或筛选条件变化时重置分页：过滤/排序结果的引用变化（如画质探测
  // 写入、流式搜索源陆续返回）不应把用户已「加载更多」展开的结果重置回 60。
  const filterSignature = `${effectiveQuery}|${mediaFilter}|${vodCategoryFilter}|${yearFilter}|${qualityTier}`;
  useEffect(() => setVisibleCount(RESULT_PAGE_SIZE), [filterSignature]);

  const handleSmartPlay = async (group: AggregatedGroup) => {
    if (smartPlaying) return;
    const priv = group.items.find((i) => i.isPrivate && i.directPlayUrl);
    if (priv) {
      toast(`正在从私人源「${priv.sourceName}」秒播…`, 'success');
      router.push(
        buildWatchUrl({
          sourceKey: priv.sourceKey,
          sourceUrl: priv.sourceUrl,
          vodId: priv.vodId,
          index: 0,
          title: priv.name,
          episodeUrl: priv.directPlayUrl,
        })
      );
      return;
    }

    setSmartPlaying(true);
    toast(`正在为「${group.name}」并行测速优选最快最高清源…`, 'info');
    try {
      const candidates = [...group.items]
        .sort((a, b) => {
          const qa = getItemQualityHeight(a, qualityMap);
          const qb = getItemQualityHeight(b, qualityMap);
          if (qa !== qb) return qb - qa;
          return (sourceLatencies[a.sourceKey] ?? 9999) - (sourceLatencies[b.sourceKey] ?? 9999);
        })
        .slice(0, 4);

      const winner = await Promise.any(
        candidates.map(async (item) => {
          const src = resolveSource({ customAPIs, envSources }, item.sourceKey, {
            url: item.sourceUrl,
            name: item.sourceName,
          });
          if (!src) throw new Error('no source');
          const detail = await api.detail(item.vodId, src);
          if (!detail.episodes || detail.episodes.length === 0) throw new Error('no episodes');
          return { item, detail };
        })
      );

      router.push(
        buildWatchUrl({
          sourceKey: winner.item.sourceKey,
          sourceUrl: winner.item.sourceUrl,
          vodId: winner.item.vodId,
          index: 0,
          title: winner.detail.videoInfo?.title || winner.item.name,
        })
      );
    } catch {
      // 并行秒播未命中时回落到详情弹窗手动选集
      setDetailItem(group.items[0]);
    } finally {
      setSmartPlaying(false);
    }
  };

  return (
    <div className="min-h-screen flex flex-col">
      <Header initialQuery={urlQuery} />

      <main className="relative flex-1 max-w-[1160px] w-full mx-auto px-4 sm:px-6 lg:px-8 py-6 pb-24 md:pb-6">
        {urlQuery ? (
          <section aria-label="搜索结果" className="mb-10 pt-2">
            <h1 className="sr-only">LibreTV 视频搜索</h1>
            <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
              <div>
                <h1 className="text-lg sm:text-xl font-bold text-content">
                  「{urlQuery}」聚合搜索结果
                </h1>
                <p className="text-xs text-muted mt-0.5 tabular-nums">
                  {isSearching ? (
                    <>已就绪 {streamedOutcomes.length}/{selectedSources.length} 个源…</>
                  ) : (
                    searchQuery.data && (
                      <>
                        共聚合 {groups.length} 部归并影片 · {list.length} 条源站结果
                        {failures.length > 0 && ` · ${failures.length} 个源超时/失败`}
                      </>
                    )
                  )}
                </p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  aria-pressed={aiMode}
                  onClick={() => {
                    const params = new URLSearchParams(searchParams.toString());
                    if (aiMode) params.delete('ai');
                    else params.set('ai', '1');
                    router.replace(`/?${params.toString()}`, { scroll: false });
                  }}
                  title="AI 聚合搜：按语义解析片名与别名并路由多源"
                  className={cn(
                    'inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-medium transition-colors',
                    aiMode
                      ? 'bg-accent text-on-accent'
                      : 'border border-line text-muted hover:text-content hover:bg-hover'
                  )}
                >
                  <Icon name="sparkles" className="w-3.5 h-3.5" />
                  AI 聚合搜
                </button>
                {filteredAndSortedGroups.length > 0 && (
                  <button
                    type="button"
                    disabled={smartPlaying}
                    onClick={() => void handleSmartPlay(filteredAndSortedGroups[0])}
                    className="btn-primary btn-sm"
                  >
                    <Icon name="playSolid" className="w-3.5 h-3.5" />
                    {smartPlaying ? '测速优选...' : '智能一键秒播'}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => router.push('/', { scroll: false })}
                  className="btn-ghost btn-sm"
                >
                  返回发现
                </button>
              </div>
            </div>

            {aiMode && (aiIntent || aiLoading) && (
              <div className="mb-4 rounded-2xl bg-surface/85 border border-line/80 backdrop-blur-xl px-4 py-3.5 shadow-[0_10px_36px_rgba(17,19,21,0.05)]">
                <button
                  type="button"
                  onClick={() => setAiExpanded((v) => !v)}
                  className="w-full flex items-center justify-between gap-3 text-left"
                >
                  <span className="flex items-center gap-2 text-sm font-medium text-content">
                    <Icon name="cpu" className="w-4 h-4 text-accent" />
                    AI 语义理解与路由
                  </span>
                  <Icon
                    name="chevronDown"
                    className={cn('w-4 h-4 text-faint transition-transform', aiExpanded && 'rotate-180')}
                  />
                </button>
                {aiExpanded && (
                  <div className="mt-3 text-xs text-muted leading-relaxed space-y-1.5">
                    {aiLoading ? (
                      <p>正在解析搜索意图并路由播放源…</p>
                    ) : aiIntent ? (
                      <>
                        <p>
                          识别片名 <strong className="text-content">{aiIntent.name}</strong>
                          {aiIntent.aliases.length > 0 && ` · 扩展别名：${aiIntent.aliases.join(' / ')}`}
                        </p>
                        <p>
                          推荐分类 {aiIntent.categories.map((c) => MEDIA_CATEGORY_LABELS[c]).join(' / ') || '不限'}
                          {aiIntent.sourceCategories.length > 0 &&
                            ` · 目标源组：${aiIntent.sourceCategories.map((c) => VOD_SOURCE_CATEGORY_LABELS[c]).join(' / ')}`}
                        </p>
                        <p className="text-faint">已并发检索多别名并按相关度、私有库、源权重健康分与画质聚合去重。</p>
                      </>
                    ) : (
                      <p>AI 未返回可用结构，已使用原始关键词搜索。</p>
                    )}
                  </div>
                )}
              </div>
            )}

            {/* 双层精细筛选：内容分类 + 源类型 / 年份 / 画质 / 排序 */}
            {list.length > 0 && (
              <div className="mb-4 space-y-2.5">
                <div className="rounded-2xl bg-surface border border-line/80 px-3.5 py-2.5 flex flex-wrap items-center gap-1.5">
                  <span className="text-xs text-faint mr-1">内容类型:</span>
                  <SlidingTabs
                    layoutId="search-media-category-tabs"
                    ariaLabel="内容类型筛选"
                    size="xs"
                    activeId={mediaFilter}
                    onChange={(id) => setMediaFilter(id)}
                    items={[
                      { id: 'all' as const, label: `全部 ${list.length}` },
                      ...MEDIA_CATEGORIES.map((category) => ({
                        id: category,
                        label: `${MEDIA_CATEGORY_LABELS[category]} ${categoryCounts[category]}`,
                      })),
                    ]}
                    tabClassName="tabular-nums"
                  />
                </div>

                <div className="rounded-2xl bg-surface border border-line/80 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2.5">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-xs text-faint mr-1">来源:</span>
                    <button
                      type="button"
                      onClick={() => setVodCategoryFilter('all')}
                      className={cn(
                        'px-2.5 py-1 rounded-full text-xs font-medium transition-colors',
                        vodCategoryFilter === 'all' ? 'bg-accent text-on-accent' : 'bg-chip text-muted hover:text-content'
                      )}
                    >
                      全部源
                    </button>
                    {VOD_SOURCE_CATEGORIES.map((category) => (
                      <button
                        key={category}
                        type="button"
                        onClick={() => setVodCategoryFilter(category)}
                        className={cn(
                          'px-2.5 py-1 rounded-full text-xs font-medium transition-colors',
                          vodCategoryFilter === category ? 'bg-accent text-on-accent' : 'bg-chip text-muted hover:text-content'
                        )}
                      >
                        {VOD_SOURCE_CATEGORY_LABELS[category]}
                      </button>
                    ))}

                    <span className="hidden sm:inline-block h-3.5 w-px bg-line mx-1.5" aria-hidden />
                    <select
                      aria-label="年份筛选"
                      value={yearFilter}
                      onChange={(e) => setYearFilter(e.target.value)}
                      className="h-7 rounded-full bg-chip px-2.5 text-xs text-muted focus:outline-none"
                    >
                      <option value="all">全部年份</option>
                      {yearOptions.map((year) => (
                        <option key={year} value={year}>{year}</option>
                      ))}
                    </select>

                    <span className="hidden sm:inline-block h-3.5 w-px bg-line mx-1.5" aria-hidden />
                    <span className="text-xs text-faint mr-1">画质:</span>
                    {(
                      [
                        { id: 'all', label: '全部' },
                        { id: '4k', label: '4K' },
                        { id: '1080p', label: '1080P' },
                        { id: '720p', label: '720P' },
                      ] as const
                    ).map((q) => (
                      <button
                        key={q.id}
                        type="button"
                        onClick={() => {
                          setQualityTier(q.id);
                          if (q.id !== 'all') {
                            const pending = groups.some(
                              (g) => g.items.some((i) => !qualityMap[`${i.sourceKey}:${i.vodId}`])
                            );
                            if (pending) toast('正在补测剩余源画质，稍候即会显示 4K/1080P 结果', 'info');
                          }
                        }}
                        className={cn(
                          'px-2.5 py-1 rounded-full text-xs font-medium transition-colors',
                          qualityTier === q.id ? 'bg-accent text-on-accent' : 'bg-chip text-muted hover:text-content'
                        )}
                      >
                        {q.label}
                      </button>
                    ))}
                  </div>

                  <div className="flex items-center gap-1.5">
                    <span className="text-xs text-faint">排序:</span>
                    <select
                      aria-label="排序方式"
                      value={sortMode}
                      onChange={(e) => setSortMode(e.target.value as SearchSortMode)}
                      className="h-7 rounded-full bg-chip px-2.5 text-xs text-muted focus:outline-none"
                    >
                      <option value="smart">智能推荐</option>
                      <option value="quality">画质优先</option>
                      <option value="speed">测速最快</option>
                      <option value="latest">最新更新</option>
                    </select>
                    <span className="inline-flex items-center gap-1.5 text-[11px] px-2.5 py-1 rounded-full bg-success/10 text-success tabular-nums">
                      <span className="w-1.5 h-1.5 rounded-full bg-success" />
                      {Math.max(0, selectedSources.length - failures.length)}/{selectedSources.length} 源健康在线
                    </span>
                  </div>
                </div>
              </div>
            )}

            {failures.length > 0 && (
              <div className="mb-3 text-xs bg-chip rounded-xl px-3.5 py-2.5 flex flex-wrap gap-x-3 gap-y-1">
                <span className="text-faint">{isSearching ? '以下源暂时无响应：' : '部分点播源请求失败：'}</span>
                {failures.map((f) => (
                  <span key={f.sourceKey} className={f.timedOut ? 'text-warning' : 'text-faint'}>
                    <Icon name={f.timedOut ? 'clock' : 'close'} className="w-3 h-3 inline mr-0.5" />
                    {' '}
                    {sourceName(f.sourceKey)}
                    {f.timedOut ? ' 超时' : ''}
                  </span>
                ))}
              </div>
            )}

            {disabledSources.length > 0 && (
              <div className="mb-3 text-xs text-faint bg-chip rounded-xl px-3.5 py-2.5">
                {disabledSources.length} 个源因连续超时/失败已暂停参与搜索（临时停用的到期自动恢复，
                长期停用的需在设置中手动恢复）：{disabledSources.map((key) => sourceName(key)).join('、')}
              </div>
            )}

            {offSubscriptionSources.length > 0 && (
              <div className="mb-3 text-xs text-faint bg-chip rounded-xl px-3.5 py-2.5">
                {offSubscriptionSources.length} 个源所属的订阅已停用，未参与本次搜索（在设置 → 数据源订阅中可重新启用）：
                {offSubscriptionSources.map((key) => sourceName(key)).join('、')}
              </div>
            )}

            {selectedSources.length === 0 ? (
              <NoSourceGuide hasSources={customAPIs.length > 0 || envSources.length > 0} />
            ) : list.length > 0 ? (
              <>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5 items-start">
                  {visibleGroups.map((group) => (
                    <AggregatedCard
                      key={group.key}
                      group={group}
                      sources={selectedSources}
                      sourceLatencies={sourceLatencies}
                      onSmartPlay={(g) => void handleSmartPlay(g)}
                      onOpen={(item) => setDetailItem(item)}
                    />
                  ))}
                </div>
                {filteredAndSortedGroups.length === 0 && (
                  <div className="rounded-2xl bg-surface border border-line/80 p-8 text-center">
                    <p className="text-sm text-muted">当前画质筛选下暂无匹配影片，试试切换为「全部」画质</p>
                    <button type="button" onClick={() => setQualityTier('all')} className="btn-ghost btn-sm mt-3">
                      查看全部画质
                    </button>
                  </div>
                )}
                {filteredAndSortedGroups.length > visibleCount && (
                  <div className="flex justify-center mt-6">
                    <button
                      className="btn-ghost btn-sm"
                      onClick={() => setVisibleCount((v) => v + RESULT_PAGE_SIZE)}
                    >
                      加载更多（还有 {filteredAndSortedGroups.length - visibleCount} 部）
                    </button>
                  </div>
                )}
                {!isSearching && <SearchFallbackBar query={urlQuery} onResearch={runSearch} />}
              </>
            ) : isSearching ? (
              <ResultsSkeleton />
            ) : (
              <div className="space-y-4">
                <EmptyState
                  icon="search"
                  title="没有找到匹配的结果"
                  description="可能存在错别字、译名差异，或当前源站暂未收录"
                  className="!py-12"
                />
                <SearchFallbackBar query={urlQuery} onResearch={runSearch} prominent />
              </div>
            )}
          </section>
        ) : (
          <>
            <RecommendSection
              activeSourceCount={selectedSources.length}
              onPick={runSearch}
              middleSlot={<ContinueWatching />}
            />
            {!doubanEnabled && (
              <div className="py-16 text-center">
                <Icon name="search" className="w-8 h-8 text-faint mx-auto mb-3 opacity-60" />
                <p className="text-sm text-muted">推荐榜单已关闭，可在顶部搜索栏输入片名或按下 ⌘K 开始搜索</p>
              </div>
            )}
          </>
        )}
      </main>

      <SiteFooter />

      <DetailModal item={detailItem} onClose={() => setDetailItem(null)} />
    </div>
  );
}

function ResultsSkeleton() {
  return (
    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5">
      {Array.from({ length: 6 }).map((_, i) => (
        <div key={i} className="card flex h-28 overflow-hidden">
          <SkeletonShimmer className="w-[105px] sm:w-[120px] shrink-0 rounded-none" />
          <div className="flex-1 p-2.5 space-y-2">
            <SkeletonShimmer className="h-4 w-3/4 rounded" />
            <SkeletonShimmer className="h-3 w-1/2 rounded" />
            <SkeletonShimmer className="h-3 w-full rounded" />
          </div>
        </div>
      ))}
    </div>
  );
}

/** 无点播源 / 未勾选点播源时的引导（替代旧版首屏静默空白） */
function NoSourceGuide({ hasSources = false }: { hasSources?: boolean }) {
  return (
    <div className="border border-dashed border-line rounded-2xl p-10 text-center max-w-lg mx-auto">
      <h3 className="text-content font-medium mb-2">{hasSources ? '尚未勾选点播源' : '先添加一个点播源'}</h3>
      <p className="text-sm text-muted leading-relaxed">
        {hasSources ? (
          <>点击右上角「设置」，勾选要参与搜索的点播源后重新搜索。</>
        ) : (
          <>
            LibreTV 不内置任何采集站。请联系管理员在管理后台（
            <code className="text-content text-xs font-mono">/admin?tab=sources</code>
            ）添加 Apple CMS 采集站接口（如{' '}
            <code className="text-content text-xs font-mono">https://example.com/api.php/provide/vod</code>
            ），添加完成后即可开始搜索。
          </>
        )}
      </p>
    </div>
  );
}

/** 搜不到 / 兜底：AI 识别正确片名 + 向管理员求片 */
function SearchFallbackBar({
  query,
  onResearch,
  prominent = false,
}: {
  query: string;
  onResearch: (q: string) => void;
  prominent?: boolean;
}) {
  const { toast } = useToast();
  const [aiLoading, setAiLoading] = useState(false);
  const [suggestions, setSuggestions] = useState<string[]>([]);
  const [requestOpen, setRequestOpen] = useState(false);
  const [requestNote, setRequestNote] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const handleAiFixTitle = async () => {
    setAiLoading(true);
    setSuggestions([]);
    try {
      const res = await fetch('/api/ai/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          stream: false,
          scene: 'search_intent',
          context: { query },
          messages: [{ role: 'user', content: query }],
        }),
      });
      if (!res.ok) {
        const d = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(d.error || 'AI 识别失败');
      }
      const data = (await res.json()) as { choices?: Array<{ message?: { content?: string } }> };
      const content = data.choices?.[0]?.message?.content ?? '';
      let candidates: string[] = [];
      try {
        const parsed = JSON.parse(content.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '').trim()) as {
          name?: string;
          aliases?: string[];
        };
        candidates = [parsed.name, ...(Array.isArray(parsed.aliases) ? parsed.aliases : [])].filter(
          (v): v is string => typeof v === 'string'
        );
      } catch {
        candidates = content.split(/[,，、\n]+/);
      }
      const list = candidates
        .map((s) => s.replace(/^[\d.\-*《》「」\s]+|[《》「」\s]+$/g, '').trim())
        .filter((s) => s.length > 0 && s.length <= 40);
      if (list.length === 0) {
        toast('AI 暂未识别出更合适的片名，建议直接向管理员求片', 'info');
      } else {
        setSuggestions(list.slice(0, 3));
      }
    } catch (err) {
      toast(err instanceof Error ? err.message : 'AI 识别片名失败，请检查 AI 中转站配置', 'warning');
    } finally {
      setAiLoading(false);
    }
  };

  const handleSubmitRequest = async () => {
    setSubmitting(true);
    try {
      await api.submitFeedback({
        type: 'request',
        title: `求片：${query}`,
        detail: requestNote.trim() || `搜索「${query}」未命中理想片源，申请补源或入库。`,
      });
      toast('已提交至管理员求片待办队列', 'success');
      setRequestOpen(false);
      setRequestNote('');
    } catch (err) {
      toast(err instanceof Error ? err.message : '求片提交失败，请先登录', 'error');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className={cn(
        'mt-6 rounded-2xl bg-surface border border-line/80 p-4 sm:p-5',
        prominent ? 'max-w-2xl mx-auto shadow-[0_6px_24px_rgba(17,19,21,0.05)]' : ''
      )}
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="text-sm font-medium text-content">没找到想要的片源或版本？</p>
          <p className="text-xs text-muted mt-0.5">可用 AI 纠正错字/别名重搜，或一键向管理员提交求片</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void handleAiFixTitle()}
            disabled={aiLoading}
            className="btn-primary btn-sm"
          >
            <Icon name="cpu" className={cn('w-3.5 h-3.5', aiLoading && 'animate-spin')} />
            {aiLoading ? 'AI 识别中...' : '让 AI 帮你识别正确片名'}
          </button>
          <button
            type="button"
            onClick={() => setRequestOpen((v) => !v)}
            className="btn-ghost btn-sm"
          >
            <Icon name="message" className="w-3.5 h-3.5" />
            向管理员求片
          </button>
        </div>
      </div>

      {suggestions.length > 0 && (
        <div className="mt-3 pt-3 border-t border-line/60 flex flex-wrap items-center gap-2">
          <span className="text-xs text-muted">AI 识别建议：</span>
          {suggestions.map((s) => (
            <button
              key={s}
              type="button"
              onClick={() => onResearch(s)}
              className="px-3 py-1 rounded-full bg-chip hover:bg-hover border border-line text-xs font-medium text-content transition-colors"
            >
              搜「{s}」
            </button>
          ))}
        </div>
      )}

      {requestOpen && (
        <div className="mt-3 pt-3 border-t border-line/60 flex flex-col sm:flex-row gap-2">
          <input
            type="text"
            value={requestNote}
            onChange={(e) => setRequestNote(e.target.value)}
            placeholder={`补充年份/版本要求（如：求「${query}」4K 原盘或国语配音）`}
            className="input flex-1 text-xs"
          />
          <button
            type="button"
            disabled={submitting}
            onClick={() => void handleSubmitRequest()}
            className="btn-primary btn-sm shrink-0"
          >
            {submitting ? '提交中...' : '提交求片'}
          </button>
        </div>
      )}
    </div>
  );
}
