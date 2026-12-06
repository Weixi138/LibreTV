'use client';

import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { api } from '@/lib/client-api';
import { useAppStore } from '@/lib/store';
import { cn } from '@/lib/utils';
import type { DoubanItem } from '@/lib/types';
import {
  MOVIE_TAGS,
  TV_TAGS,
  normalizeDoubanCategories,
  type DoubanCategory,
} from '@/lib/douban-categories';
import { mergeRecommendationPages, nextRecommendationOffset, RECOMMEND_PAGE_SIZE } from '@/lib/recommendation-pages';
import { DoubanCard } from './video-card';
import { HeroShowcase } from './hero-showcase';

type RecommendSource = 'douban' | 'bangumi' | 'hot-list';

const WEEKDAYS = ['周一', '周二', '周三', '周四', '周五', '周六', '周日'];

const SOURCE_TABS: { id: RecommendSource; label: string }[] = [
  { id: 'hot-list', label: '影视榜单' },
  { id: 'douban', label: '豆瓣' },
  { id: 'bangumi', label: 'Bangumi' },
];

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

  if (recommendSource === 'bangumi') {
    return <BangumiView onPick={onPick} activeSourceCount={activeSourceCount} middleSlot={middleSlot} />;
  }
  if (recommendSource === 'hot-list') {
    return <HotListView onPick={onPick} activeSourceCount={activeSourceCount} middleSlot={middleSlot} />;
  }
  return <DoubanView onPick={onPick} activeSourceCount={activeSourceCount} middleSlot={middleSlot} />;
}

/** 顶部数据源切换 Tab（影视榜单 / 豆瓣 / Bangumi） */
function SourceTabs() {
  const recommendSource = useAppStore((s) => s.recommendSource);
  const updateSettings = useAppStore((s) => s.updateSettings);

  return (
    <div className="flex items-center gap-6 shrink-0" role="tablist" aria-label="推荐数据源">
      {SOURCE_TABS.map((tab) => {
        const active = recommendSource === tab.id;
        return (
          <button
            key={tab.id}
            type="button"
            role="tab"
            aria-selected={active}
            onClick={() => updateSettings({ recommendSource: tab.id })}
            className={cn(
              'relative pb-1 text-base transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/40 rounded',
              active
                ? 'font-semibold text-content after:content-[""] after:absolute after:left-0 after:right-0 after:-bottom-0.5 after:h-[2px] after:bg-content after:rounded-full'
                : 'font-medium text-muted hover:text-content'
            )}
          >
            {tab.label}
          </button>
        );
      })}
    </div>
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

/** Bangumi 每日放送：星期筛选，一次拉全量无分页 */
function BangumiView({
  onPick,
  activeSourceCount,
  middleSlot,
}: {
  onPick: (title: string) => void;
  activeSourceCount: number;
  middleSlot?: ReactNode;
}) {
  const [weekday, setWeekday] = useState<number | 'all'>('all');

  const query = useQuery({
    queryKey: ['bangumi-calendar'],
    queryFn: ({ signal }) => api.bangumiCalendar(signal),
  });

  let items: DoubanItem[] = [];
  if (query.data) {
    items =
      weekday === 'all'
        ? query.data.days.flatMap((d) => d.items)
        : (query.data.days.find((d) => d.weekday === weekday)?.items ?? []);
  }

  return (
    <>
      <HeroShowcase
        items={items}
        sourceLabel="Bangumi"
        ratingLabel="评分"
        activeSourceCount={activeSourceCount}
        loading={query.isLoading}
        onPlay={onPick}
        onSwitchSource={onPick}
      />

      {middleSlot}

      <section aria-label="新番放送推荐">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 mb-5">
          <SourceTabs />
          <div className="flex flex-wrap items-center gap-1.5">
            <FilterPill active={weekday === 'all'} onClick={() => setWeekday('all')}>
              全部
            </FilterPill>
            {WEEKDAYS.map((name, i) => (
              <FilterPill key={name} active={weekday === i + 1} onClick={() => setWeekday(i + 1)}>
                {name}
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
          <div className="aspect-[2/3] rounded-[12px] bg-chip animate-pulse" />
          <div className="h-4 mt-2.5 w-3/4 rounded bg-chip animate-pulse" />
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
