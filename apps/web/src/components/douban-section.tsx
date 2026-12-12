'use client';

import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { api } from '@/lib/client-api';
import { useAppStore } from '@/lib/store';
import { cn } from '@/lib/utils';
import {
  MOVIE_TAGS,
  TV_TAGS,
  normalizeDoubanCategories,
  type DoubanCategory,
} from '@libretv/shared/douban-categories';
import { mergeRecommendationPages, nextRecommendationOffset, RECOMMEND_PAGE_SIZE } from '@libretv/shared/recommendation-pages';
import { DoubanCard } from './video-card';
import { HeroShowcase } from './hero-showcase';
import { SkeletonShimmer, SlidingTabs } from './motion';

type RecommendSource = 'douban' | 'bangumi' | 'hot-list';

/** 前端可选推荐源：Bangumi 已下线，仅保留影视榜单与豆瓣 */
type VisibleRecommendSource = Exclude<RecommendSource, 'bangumi'>;

const SOURCE_TABS: { id: VisibleRecommendSource; label: string }[] = [
  { id: 'hot-list', label: '影视榜单' },
  { id: 'douban', label: '豆瓣' },
];

/**
 * 旧版本地 store 可能残留 recommendSource === 'bangumi'（Bangumi 数据源已下线）。
 * 这里统一回落影视榜单，避免首页推荐区命中已移除的分支而整块报错。
 */
function resolveVisibleSource(source: RecommendSource): VisibleRecommendSource {
  return source === 'bangumi' ? 'hot-list' : source;
}

interface RecommendSectionProps {
  onPick: (title: string) => void;
  activeSourceCount?: number;
  /** 置于 Hero 与推荐榜单之间的插槽（如「继续观看」） */
  middleSlot?: ReactNode;
}

/** 首页发现内容协调器：共享推荐数据驱动 Hero 焦点区与 5 列海报墙，零重复请求 */
export function RecommendSection({
  onPick,
  activeSourceCount = 0,
  middleSlot,
}: RecommendSectionProps) {
  const doubanEnabled = useAppStore((s) => s.doubanEnabled);
  const recommendSource = useAppStore((s) => s.recommendSource);

  if (!doubanEnabled) {
    return <>{middleSlot}</>;
  }

  const source = resolveVisibleSource(recommendSource);
  if (source === 'hot-list') {
    return <HotListView onPick={onPick} activeSourceCount={activeSourceCount} middleSlot={middleSlot} />;
  }
  return <DoubanView onPick={onPick} activeSourceCount={activeSourceCount} middleSlot={middleSlot} />;
}

/** 顶部数据源切换 Tab（影视榜单 / 豆瓣） */
function SourceTabs() {
  const recommendSource = useAppStore((s) => s.recommendSource);
  const updateSettings = useAppStore((s) => s.updateSettings);

  return (
    <SlidingTabs
      items={SOURCE_TABS}
      activeId={resolveVisibleSource(recommendSource)}
      onChange={(id) => updateSettings({ recommendSource: id })}
      layoutId="home-source-tabs"
      ariaLabel="推荐数据源"
      variant="underline"
      className="shrink-0"
    />
  );
}

/** 豆瓣推荐：影视切换 + 标签筛选；设置里配置了自定义栏目时改为按栏目切换 */
function DoubanView({
  onPick,
  activeSourceCount,
  middleSlot,
}: {
  onPick: (title: string) => void;
  activeSourceCount: number;
  middleSlot?: ReactNode;
}) {
  const rawCategories = useAppStore((s) => s.doubanCategories);
  const categories = useMemo(() => normalizeDoubanCategories(rawCategories), [rawCategories]);
  const custom = categories.length > 0;
  const first = categories[0];
  const [activeId, setActiveId] = useState<string | null>(first?.id ?? null);
  const [type, setType] = useState<'movie' | 'tv'>(first?.type ?? 'movie');
  const [tag, setTag] = useState(first?.tag ?? '热门');
  const loadMoreRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!custom) {
      if (activeId !== null) setActiveId(null);
      return;
    }
    if (!categories.some((c) => c.id === activeId)) {
      const next = categories[0];
      setActiveId(next.id);
      setType(next.type);
      setTag(next.tag);
    }
  }, [custom, categories, activeId]);

  const query = useInfiniteQuery({
    queryKey: ['douban-scroll', type, tag, RECOMMEND_PAGE_SIZE],
    initialPageParam: 0,
    queryFn: ({ pageParam, signal }) => api.douban(type, tag, pageParam, RECOMMEND_PAGE_SIZE, signal),
    getNextPageParam: (last, pages, offset) => nextRecommendationOffset(last, pages, offset),
    retry: false,
  });

  const tags = type === 'movie' ? MOVIE_TAGS : TV_TAGS;
  const items = useMemo(() => mergeRecommendationPages(query.data?.pages ?? []), [query.data]);
  const { hasNextPage, isFetching, isFetchNextPageError, fetchNextPage } = query;

  useEffect(() => {
    const target = loadMoreRef.current;
    if (!target || !hasNextPage || isFetching || isFetchNextPageError || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) void fetchNextPage({ cancelRefetch: false });
      },
      { rootMargin: '600px 0px' }
    );
    observer.observe(target);
    return () => observer.disconnect();
  }, [hasNextPage, isFetching, isFetchNextPageError, fetchNextPage, type, tag]);

  const switchType = (t: 'movie' | 'tv') => {
    if (t === type) return;
    setType(t);
    setTag('热门');
  };

  const selectCategory = (c: DoubanCategory) => {
    if (c.id === activeId) return;
    setActiveId(c.id);
    setType(c.type);
    setTag(c.tag);
  };

  return (
    <>
      <HeroShowcase
        items={items}
        sourceLabel="豆瓣"
        ratingLabel="豆瓣"
        activeSourceCount={activeSourceCount}
        loading={query.isLoading}
        onPlay={onPick}
        onSwitchSource={onPick}
      />

      {middleSlot}

      <section aria-label="影视推荐">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 mb-5">
          <SourceTabs />

          {custom ? (
            <div className="flex flex-wrap items-center gap-1.5">
              {categories.map((c) => (
                <FilterPill key={c.id} active={c.id === activeId} onClick={() => selectCategory(c)}>
                  {c.name}
                </FilterPill>
              ))}
            </div>
          ) : (
            <div className="flex flex-wrap items-center gap-1.5">
              <div className="inline-flex items-center bg-chip rounded-full p-0.5 mr-1">
                <TypeButton active={type === 'movie'} onClick={() => switchType('movie')}>
                  电影
                </TypeButton>
                <TypeButton active={type === 'tv'} onClick={() => switchType('tv')}>
                  剧集
                </TypeButton>
              </div>
              {tags.slice(0, 8).map((t) => (
                <FilterPill key={t} active={t === tag} onClick={() => setTag(t)}>
                  {t}
                </FilterPill>
              ))}
            </div>
          )}
        </div>

        {!custom && tags.length > 8 && (
          <div className="flex flex-wrap items-center gap-1.5 mb-5 -mt-2">
            {tags.slice(8).map((t) => (
              <FilterPill key={t} active={t === tag} onClick={() => setTag(t)}>
                {t}
              </FilterPill>
            ))}
          </div>
        )}

        {query.isError && items.length === 0 ? (
          <div className="text-center text-sm text-faint py-8">
            <p>推荐内容加载失败</p>
            <button className="btn-ghost btn-sm mt-2" onClick={() => void query.refetch()}>
              重试
            </button>
          </div>
        ) : query.isLoading ? (
          <GridSkeleton />
        ) : items.length === 0 ? (
          <p className="text-center text-sm text-faint py-8">该分类暂无推荐内容</p>
        ) : (
          <div
            data-recommendation-grid
            className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-x-5 gap-y-7"
          >
            {items.map((item) => (
              <DoubanCard key={item.id} item={item} onClick={() => onPick(item.title)} />
            ))}
          </div>
        )}

        {items.length > 0 && (
          <div ref={loadMoreRef} data-recommendation-more className="text-center text-sm text-muted py-8">
            {query.isFetchingNextPage ? (
              <p role="status">正在加载更多推荐...</p>
            ) : query.isFetchNextPageError ? (
              <div role="status">
                <p>加载更多失败，已加载内容仍可浏览</p>
                <button
                  className="btn-ghost btn-sm mt-2"
                  onClick={() => void query.fetchNextPage({ cancelRefetch: false })}
                >
                  重试加载更多
                </button>
              </div>
            ) : query.hasNextPage ? (
              <button
                className="btn-ghost btn-sm"
                onClick={() => void query.fetchNextPage({ cancelRefetch: false })}
              >
                加载更多
              </button>
            ) : (
              <p role="status">已显示全部 {items.length} 部推荐</p>
            )}
          </div>
        )}
      </section>
    </>
  );
}

const HOT_LISTS = [
  { id: 'douban_movie_weekly', label: '电影周榜' },
  { id: 'douban_tv_chinese', label: '国产剧周榜' },
  { id: 'douban_tv_global', label: '海外剧周榜' },
  { id: 'douban_show_chinese', label: '国内综艺' },
  { id: 'douban_show_global', label: '海外综艺' },
  { id: 'baidu_teleplay', label: '百度热播剧' },
];

/** 影视热榜（60s API）：豆瓣五个周榜 + 百度热播剧，chips 切换 */
function HotListView({
  onPick,
  activeSourceCount,
  middleSlot,
}: {
  onPick: (title: string) => void;
  activeSourceCount: number;
  middleSlot?: ReactNode;
}) {
  const [listId, setListId] = useState(HOT_LISTS[0].id);

  const query = useQuery({
    queryKey: ['hot-list', listId],
    queryFn: ({ signal }) => api.hotList(listId, signal),
  });

  const items = query.data?.items ?? [];

  return (
    <>
      <HeroShowcase
        items={items}
        sourceLabel="影视榜单"
        ratingLabel="豆瓣"
        activeSourceCount={activeSourceCount}
        loading={query.isLoading}
        onPlay={onPick}
        onSwitchSource={onPick}
      />

      {middleSlot}

      <section aria-label="影视榜单推荐">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 mb-5">
          <SourceTabs />
          <div className="flex flex-wrap items-center gap-1.5">
            {HOT_LISTS.map((l) => (
              <FilterPill key={l.id} active={listId === l.id} onClick={() => setListId(l.id)}>
                {l.label}
              </FilterPill>
            ))}
          </div>
        </div>

        {query.isError ? (
          <p className="text-center text-sm text-faint py-8">推荐内容加载失败，可稍后重试或在设置中关闭</p>
        ) : query.isLoading ? (
          <GridSkeleton />
        ) : (
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-x-5 gap-y-7">
            {items.map((item) => (
              <DoubanCard key={item.id} item={item} onClick={() => onPick(item.title)} />
            ))}
          </div>
        )}
      </section>
    </>
  );
}

function GridSkeleton() {
  return (
    <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-x-5 gap-y-7">
      {Array.from({ length: 10 }).map((_, i) => (
        <div key={i}>
          <SkeletonShimmer className="aspect-[2/3] rounded-[12px]" />
          <SkeletonShimmer className="h-4 mt-2.5 w-3/4 rounded" />
        </div>
      ))}
    </div>
  );
}

function FilterPill({ active, onClick, children }: { active: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      className={cn(
        'px-3.5 py-1 rounded-full text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/40',
        active ? 'bg-accent text-on-accent' : 'text-muted hover:text-content hover:bg-hover'
      )}
      onClick={onClick}
    >
      {children}
    </button>
  );
}

function TypeButton({ active, onClick, children }: { active: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      className={cn(
        'px-3 py-1 rounded-full text-xs font-medium transition-colors',
        active ? 'bg-accent text-on-accent' : 'text-muted hover:text-content'
      )}
      onClick={onClick}
      aria-pressed={active}
    >
      {children}
    </button>
  );
}
