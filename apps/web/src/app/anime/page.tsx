'use client';

import { Suspense, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { Header } from '@/components/header';
import { SiteFooter } from '@/components/site-footer';
import { SmartImage } from '@/components/smart-image';
import { Icon } from '@/components/icon';
import { api } from '@/lib/client-api';
import { useAppStore } from '@/lib/store';
import { cn } from '@/lib/utils';
import type { DoubanItem } from '@/lib/types';

type AnimeSource = 'bangumi' | 'douban';
type AnimeFilter = 'all' | 'jp' | 'cn' | 'movie' | 'airing' | 'finished';
type AnimeSort = 'hot' | 'rating' | 'latest';

const ANIME_FILTERS: Array<{ id: AnimeFilter; label: string }> = [
  { id: 'all', label: '全部' },
  { id: 'jp', label: '日漫' },
  { id: 'cn', label: '国漫' },
  { id: 'movie', label: '剧场版' },
  { id: 'airing', label: '连载新番' },
  { id: 'finished', label: '高分完结' },
];

const ANIME_SORTS: Array<{ id: AnimeSort; label: string }> = [
  { id: 'hot', label: '热门' },
  { id: 'rating', label: '高分' },
  { id: 'latest', label: '最新' },
];

const DOUBAN_ANIME_TAG: Record<AnimeFilter, string> = {
  all: '日本动画',
  jp: '日本动画',
  cn: '国产动画',
  movie: '动画电影',
  airing: '日本动画',
  finished: '日本动画',
};

const PAGE_SIZE = 30;

export default function AnimePage() {
  return (
    <Suspense>
      <AnimeContent />
    </Suspense>
  );
}

function AnimeContent() {
  const router = useRouter();
  const imageProxyMode = useAppStore((s) => s.imageProxyMode);
  const customImageProxy = useAppStore((s) => s.customImageProxy);

  const [source, setSource] = useState<AnimeSource>('bangumi');
  const [filter, setFilter] = useState<AnimeFilter>('all');
  const [sort, setSort] = useState<AnimeSort>('hot');

  // 本周放送（当季精选新番横向条）
  const calendarQuery = useQuery({
    queryKey: ['bangumi-calendar'],
    queryFn: () => api.bangumiCalendar(),
    staleTime: 30 * 60 * 1000,
  });

  const weeklyHighlights = useMemo(
    () => (calendarQuery.data?.days ?? []).flatMap((d) => d.items).slice(0, 12),
    [calendarQuery.data]
  );

  // Bangumi 放送全量（按每日放送合并）
  const bangumiItems = useMemo<DoubanItem[]>(() => {
    const seen = new Set<string>();
    const out: DoubanItem[] = [];
    for (const day of calendarQuery.data?.days ?? []) {
      for (const item of day.items) {
        if (seen.has(item.id)) continue;
        seen.add(item.id);
        out.push(item);
      }
    }
    return out;
  }, [calendarQuery.data]);

  const doubanSort = sort === 'rating' ? 'S' : sort === 'latest' ? 'R' : undefined;
  const doubanQuery = useInfiniteQuery({
    queryKey: ['anime-douban', filter, sort],
    initialPageParam: 0,
    queryFn: ({ pageParam, signal }) =>
      filter === 'movie'
        ? api.douban('movie', '动画', pageParam, PAGE_SIZE, signal, doubanSort)
        : api.douban('tv', DOUBAN_ANIME_TAG[filter], pageParam, PAGE_SIZE, signal, doubanSort),
    getNextPageParam: (last, pages, offset) => {
      if (last.items.length === 0) return undefined;
      const prevIds = new Set(pages.slice(0, -1).flatMap((p) => p.items.map((i) => i.id)));
      return last.items.some((i) => !prevIds.has(i.id)) ? offset + PAGE_SIZE : undefined;
    },
    staleTime: 5 * 60 * 1000,
    retry: false,
    enabled: source === 'douban',
  });

  const doubanItems = useMemo<DoubanItem[]>(
    () => (doubanQuery.data?.pages ?? []).flatMap((p) => p.items),
    [doubanQuery.data]
  );

  const baseItems = source === 'bangumi' ? bangumiItems : doubanItems;

  const filteredItems = useMemo(() => {
    let list = baseItems;
    // 豆瓣接口已按栏目过滤（国产动画 / 动画电影），标题正则只会误杀真实条目；
    // 只有 Bangumi 全量放送需要靠标题兜底区分国漫 / 剧场版。
    if (source === 'bangumi' && filter === 'cn') {
      list = list.filter((i) => /国|中|大陆|国产/.test(i.title) || /国漫|国产/.test(i.title));
    } else if (source === 'bangumi' && filter === 'movie') {
      const movies = list.filter((i) => /剧场版|电影|劇場版/.test(i.title));
      if (movies.length > 0) list = movies;
    } else if (filter === 'finished') {
      list = [...list].sort(
        (a, b) => (parseFloat(b.rating || '0') || 0) - (parseFloat(a.rating || '0') || 0)
      );
    }
    if (sort === 'rating') {
      list = [...list].sort(
        (a, b) => (parseFloat(b.rating || '0') || 0) - (parseFloat(a.rating || '0') || 0)
      );
    }
    return list;
  }, [baseItems, filter, sort, source]);

  // 动漫专场的站内检索自动优先 anime + general 播放源
  const openAnime = (title: string) =>
    router.push(`/?${new URLSearchParams({ s: title, scope: 'anime' }).toString()}`);

  const isLoading = source === 'bangumi' ? calendarQuery.isLoading : doubanQuery.isLoading;
  const canLoadMore = source === 'douban' && doubanQuery.hasNextPage;

  return (
    <div className="min-h-screen flex flex-col">
      <Header />

      <main className="flex-1 max-w-[1240px] w-full mx-auto px-4 sm:px-6 lg:px-8 py-6 pb-24 md:pb-10 space-y-7">
        {/* 页头 + 数据源切换 */}
        <section aria-label="动漫专场">
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div>
              <h1 className="font-display text-3xl sm:text-[34px] font-bold tracking-tight text-content">
                动漫专场
              </h1>
              <p className="text-sm text-muted mt-1">
                当季新番放送 · 豆瓣高分动画 · 竖版画廊
              </p>
            </div>
            <div className="inline-flex p-1 rounded-full bg-chip">
              <button
                type="button"
                onClick={() => setSource('bangumi')}
                className={cn(
                  'px-4 py-1.5 text-xs font-medium rounded-full transition-colors',
                  source === 'bangumi' ? 'bg-accent text-on-accent' : 'text-muted hover:text-content'
                )}
              >
                Bangumi 放送
              </button>
              <button
                type="button"
                onClick={() => setSource('douban')}
                className={cn(
                  'px-4 py-1.5 text-xs font-medium rounded-full transition-colors',
                  source === 'douban' ? 'bg-accent text-on-accent' : 'text-muted hover:text-content'
                )}
              >
                豆瓣动漫
              </button>
            </div>
          </div>
        </section>

        {/* 当季精选新番横向条 */}
        {weeklyHighlights.length > 0 && (
          <section aria-label="当季精选新番" className="space-y-2">
            <h2 className="text-sm font-semibold text-content">当季精选新番</h2>
            <div className="flex gap-3 overflow-x-auto pb-2 scrollbar-thin">
              {weeklyHighlights.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => openAnime(item.title)}
                  className="shrink-0 w-24 sm:w-28 group text-left"
                >
                  <div className="aspect-[2/3] rounded-[10px] overflow-hidden bg-chip shadow-[0_4px_14px_rgba(17,19,21,0.07)] group-hover:shadow-[0_8px_20px_rgba(17,19,21,0.12)] transition-shadow">
                    <SmartImage
                      url={item.cover}
                      mode={imageProxyMode}
                      customProxy={customImageProxy}
                      alt={item.title}
                      className="w-full h-full object-cover"
                    />
                  </div>
                  <p className="mt-1.5 text-[11px] text-content truncate">{item.title}</p>
                  {item.rating && (
                    <p className="text-[11px] text-rating font-medium tabular-nums">{item.rating}</p>
                  )}
                </button>
              ))}
            </div>
          </section>
        )}

        {/* 筛选胶囊 + 排序 */}
        <section className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-1.5">
            {ANIME_FILTERS.map((f) => (
              <button
                key={f.id}
                type="button"
                onClick={() => {
                  // Bangumi 放送无国漫/剧场版分类，切到豆瓣对应分类才能拿到真实结果
                  if (source === 'bangumi' && (f.id === 'cn' || f.id === 'movie')) {
                    setSource('douban');
                  }
                  setFilter(f.id);
                }}
                className={cn(
                  'px-3.5 py-1.5 rounded-full text-xs font-medium transition-colors whitespace-nowrap',
                  filter === f.id
                    ? 'bg-accent text-on-accent'
                    : 'bg-surface border border-line text-muted hover:text-content hover:bg-hover'
                )}
              >
                {f.label}
              </button>
            ))}
          </div>
          <div className="flex items-center gap-1">
            {ANIME_SORTS.map((s) => (
              <button
                key={s.id}
                type="button"
                onClick={() => setSort(s.id)}
                className={cn(
                  'px-2.5 py-1 rounded-full text-xs font-medium transition-colors whitespace-nowrap',
                  sort === s.id
                    ? 'text-content underline decoration-2 underline-offset-4'
                    : 'text-muted hover:text-content'
                )}
              >
                {s.label}
              </button>
            ))}
          </div>
        </section>

        {/* 2:3 竖版海报网格 */}
        {isLoading ? (
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-x-5 gap-y-7">
            {Array.from({ length: 15 }).map((_, i) => (
              <div key={i} className="space-y-2 animate-pulse">
                <div className="aspect-[2/3] rounded-[12px] bg-chip" />
                <div className="h-4 bg-chip rounded w-3/4" />
              </div>
            ))}
          </div>
        ) : filteredItems.length === 0 ? (
          <div className="rounded-2xl bg-surface border border-line/80 p-12 text-center">
            <p className="text-sm font-medium text-content">当前筛选条件下暂无动漫</p>
            <button
              type="button"
              onClick={() => {
                setSource('douban');
                setFilter('all');
                setSort('hot');
              }}
              className="btn-ghost btn-sm mt-3"
            >
              切换豆瓣动漫
            </button>
          </div>
        ) : (
          <>
            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-x-5 gap-y-7">
              {filteredItems.map((item) => (
                <div key={item.id} className="group">
                  <button
                    type="button"
                    onClick={() => openAnime(item.title)}
                    className="block w-full text-left"
                  >
                    <div className="aspect-[2/3] rounded-[12px] overflow-hidden bg-chip shadow-[0_6px_20px_rgba(17,19,21,0.08)] group-hover:shadow-[0_12px_28px_rgba(17,19,21,0.14)] group-hover:-translate-y-0.5 transition-all">
                      <SmartImage
                        url={item.cover}
                        mode={imageProxyMode}
                        customProxy={customImageProxy}
                        alt={item.title}
                        className="w-full h-full object-cover"
                      />
                    </div>
                  </button>
                  <div className="mt-2 flex items-baseline justify-between gap-2">
                    <button
                      type="button"
                      onClick={() => openAnime(item.title)}
                      className="text-sm font-medium text-content truncate hover:underline text-left"
                    >
                      {item.title}
                    </button>
                    {item.rating && (
                      <span className="text-sm font-medium text-rating tabular-nums shrink-0">
                        {item.rating}
                      </span>
                    )}
                  </div>
                </div>
              ))}
            </div>

            {canLoadMore && (
              <div className="text-center pt-6">
                <button
                  type="button"
                  disabled={doubanQuery.isFetchingNextPage}
                  onClick={() => void doubanQuery.fetchNextPage()}
                  className="btn-ghost btn-sm"
                >
                  <Icon name="chevronDown" className="w-4 h-4" />
                  {doubanQuery.isFetchingNextPage ? '加载中...' : '加载更多动漫'}
                </button>
              </div>
            )}
          </>
        )}
      </main>

      <SiteFooter />
    </div>
  );
}