'use client';

import { Suspense, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { Header } from '@/components/header';
import { SiteFooter } from '@/components/site-footer';
import { SmartImage } from '@/components/smart-image';
import { Icon } from '@/components/icon';
import { useAuth } from '@/components/auth';
import { api } from '@/lib/client-api';
import { useAppStore } from '@/lib/store';
import { weekdayOf } from '@/lib/weekly';
import { cn } from '@/lib/utils';
import type { DoubanItem } from '@/lib/types';

type AnimeSource = 'bangumi' | 'douban';
type AnimeFilter = 'all' | 'jp' | 'cn' | 'movie' | 'finished';
type AnimeSort = 'hot' | 'rating' | 'latest';

const ANIME_FILTERS: Array<{ id: AnimeFilter; label: string }> = [
  { id: 'all', label: '全部' },
  { id: 'jp', label: '日漫' },
  { id: 'cn', label: '国漫' },
  { id: 'movie', label: '剧场版' },
  { id: 'finished', label: '高分完结' },
];

const ANIME_SORTS: Array<{ id: AnimeSort; label: string }> = [
  { id: 'hot', label: '热门' },
  { id: 'rating', label: '高分' },
  { id: 'latest', label: '最新' },
];

/** 豆瓣动漫筛选 → Rexxar 可用标签；每个按钮都对应真实查询，不再有重复死映射 */
const DOUBAN_ANIME_TAG: Record<AnimeFilter, string> = {
  all: '动画',
  jp: '日本动画',
  cn: '中国大陆,动画',
  movie: '动画',
  finished: '日本动画,经典',
};

const PAGE_SIZE = 30;
const WEEKDAYS = [1, 2, 3, 4, 5, 6, 7] as const;
const WEEK_LABELS = ['周一', '周二', '周三', '周四', '周五', '周六', '周日'];

function ratingValue(item: DoubanItem): number {
  const n = parseFloat(item.rating || '');
  return Number.isFinite(n) ? n : 0;
}

function doubanSortCode(sort: AnimeSort): 'S' | 'R' | undefined {
  return sort === 'rating' ? 'S' : sort === 'latest' ? 'R' : undefined;
}

export default function AnimePage() {
  return (
    <Suspense>
      <AnimeContent />
    </Suspense>
  );
}

function AnimeContent() {
  const router = useRouter();
  const { checked, verified, openLogin } = useAuth();
  const imageProxyMode = useAppStore((s) => s.imageProxyMode);
  const customImageProxy = useAppStore((s) => s.customImageProxy);

  const [source, setSource] = useState<AnimeSource>('bangumi');
  const [filter, setFilter] = useState<AnimeFilter>('all');
  const [sort, setSort] = useState<AnimeSort>('hot');
  const [weekday, setWeekday] = useState<'all' | number>('all');

  const canQuery = checked && verified;
  const todayWeekday = weekdayOf(new Date());

  // Bangumi 当季放送：传 signal 便于切页/卸载时中止，登录态确认后再请求
  const calendarQuery = useQuery({
    queryKey: ['bangumi-calendar'],
    queryFn: ({ signal }) => api.bangumiCalendar(signal),
    staleTime: 30 * 60 * 1000,
    retry: false,
    enabled: canQuery,
  });

  const doubanQuery = useInfiniteQuery({
    queryKey: ['anime-douban', filter, sort],
    initialPageParam: 0,
    queryFn: ({ pageParam, signal }) =>
      api.douban(
        filter === 'movie' ? 'movie' : 'tv',
        DOUBAN_ANIME_TAG[filter],
        pageParam,
        PAGE_SIZE,
        signal,
        doubanSortCode(sort)
      ),
    getNextPageParam: (last, pages, offset) => {
      if (last.items.length === 0) return undefined;
      const prevIds = new Set(pages.slice(0, -1).flatMap((p) => p.items.map((i) => i.id)));
      return last.items.some((i) => !prevIds.has(i.id)) ? offset + PAGE_SIZE : undefined;
    },
    staleTime: 5 * 60 * 1000,
    retry: false,
    enabled: canQuery && source === 'douban',
  });

  // Bangumi 全量按星期计数（重复 id 只计一次）
  const bangumiWeekdayCounts = useMemo(() => {
    const counts: Record<number, number> = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0, 6: 0, 7: 0 };
    for (const day of calendarQuery.data?.days ?? []) {
      const seen = new Set<string>();
      for (const item of day.items) {
        if (seen.has(item.id)) continue;
        seen.add(item.id);
        counts[day.weekday] = (counts[day.weekday] ?? 0) + 1;
      }
    }
    return counts;
  }, [calendarQuery.data]);

  const bangumiAllCount = useMemo(
    () => Object.values(bangumiWeekdayCounts).reduce((sum, n) => sum + n, 0),
    [bangumiWeekdayCounts]
  );

  const bangumiItems = useMemo<DoubanItem[]>(() => {
    const days = calendarQuery.data?.days ?? [];
    const picked =
      weekday === 'all'
        ? days.flatMap((d) => d.items)
        : days.filter((d) => d.weekday === weekday).flatMap((d) => d.items);
    const seen = new Set<string>();
    const out: DoubanItem[] = [];
    for (const item of picked) {
      if (seen.has(item.id)) continue;
      seen.add(item.id);
      out.push(item);
    }
    if (sort === 'rating') {
      out.sort((a, b) => ratingValue(b) - ratingValue(a));
    } else if (sort === 'latest') {
      out.sort(
        (a, b) => (b.air_date || '').localeCompare(a.air_date || '') || ratingValue(b) - ratingValue(a)
      );
    }
    return out;
  }, [calendarQuery.data, weekday, sort]);

  const doubanItems = useMemo<DoubanItem[]>(() => {
    const seen = new Set<string>();
    const out: DoubanItem[] = [];
    for (const page of doubanQuery.data?.pages ?? []) {
      for (const item of page.items) {
        if (seen.has(item.id)) continue;
        seen.add(item.id);
        out.push(item);
      }
    }
    return out;
  }, [doubanQuery.data]);

  const items = source === 'bangumi' ? bangumiItems : doubanItems;

  const changeSource = (next: AnimeSource) => {
    if (next === source) return;
    setSource(next);
    // 豆瓣的日漫/国漫/剧场版筛选不适用于 Bangumi 放送日历，切回时必须重置
    setFilter('all');
    setWeekday('all');
    setSort('hot');
  };

  const openAnime = (title: string) =>
    router.push(`/?${new URLSearchParams({ s: title, scope: 'anime' }).toString()}`);

  const isLoading = !checked || (source === 'bangumi' ? calendarQuery.isLoading : doubanQuery.isLoading);
  const bangumiError = source === 'bangumi' && calendarQuery.isError;
  const doubanError = source === 'douban' && doubanQuery.isError && doubanItems.length === 0;
  const canLoadMore = source === 'douban' && doubanQuery.hasNextPage;

  return (
    <div className="min-h-screen flex flex-col">
      <Header />

      <main className="flex-1 max-w-[1240px] w-full mx-auto px-4 sm:px-6 lg:px-8 py-6 pb-24 md:pb-10 space-y-6">
        <section aria-label="动漫专场" className="space-y-4">
          <div>
            <h1 className="font-display text-3xl sm:text-[34px] font-bold tracking-tight text-content">
              动漫中心
            </h1>
            <p className="text-sm text-muted mt-1">精彩动漫，尽在这里</p>
          </div>

          {/* 数据源分段切换：把两者的定位差异直接写清楚 */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 p-1 rounded-2xl bg-chip/80">
            <SourceOption
              active={source === 'bangumi'}
              title="Bangumi 当季新番放送"
              subtitle="周一至周日每日连载新番时间表"
              onClick={() => changeSource('bangumi')}
            />
            <SourceOption
              active={source === 'douban'}
              title="豆瓣全库动漫"
              subtitle="全历史日漫 · 国漫 · 剧场版 · 高分口碑"
              onClick={() => changeSource('douban')}
            />
          </div>
        </section>

        {/* Bangumi 放送日历：全部 + 周一~周日，带每日计数与北京时间今日高亮 */}
        {source === 'bangumi' ? (
          <section aria-label="Bangumi 放送日历" className="flex flex-wrap items-center gap-1.5">
            <DayPill
              active={weekday === 'all'}
              label="全部"
              count={bangumiAllCount}
              onClick={() => setWeekday('all')}
            />
            {WEEKDAYS.map((w, i) => (
              <DayPill
                key={w}
                active={weekday === w}
                highlight={w === todayWeekday}
                label={w === todayWeekday ? `今天 · ${WEEK_LABELS[i]}` : WEEK_LABELS[i]}
                count={bangumiWeekdayCounts[w]}
                onClick={() => setWeekday(w)}
              />
            ))}
          </section>
        ) : (
          <section aria-label="豆瓣动漫筛选" className="flex flex-wrap items-center gap-1.5">
            {ANIME_FILTERS.map((f) => (
              <button
                key={f.id}
                type="button"
                onClick={() => setFilter(f.id)}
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
          </section>
        )}

        {/* 排序 */}
        <section className="flex items-center justify-end gap-1">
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
        </section>

        {checked && !verified ? (
          <div className="rounded-2xl bg-surface border border-line/80 p-12 text-center">
            <p className="text-sm font-medium text-content">登录后查看动漫中心</p>
            <p className="text-xs text-muted mt-1">新番放送表与豆瓣动漫库需要登录后访问</p>
            <button type="button" onClick={openLogin} className="btn-primary btn-sm mt-4">
              登录
            </button>
          </div>
        ) : isLoading ? (
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-x-5 gap-y-7">
            {Array.from({ length: 15 }).map((_, i) => (
              <div key={i} className="space-y-2 animate-pulse">
                <div className="aspect-[2/3] rounded-[12px] bg-chip" />
                <div className="h-4 bg-chip rounded w-3/4" />
              </div>
            ))}
          </div>
        ) : bangumiError || doubanError ? (
          <div className="rounded-2xl bg-surface border border-line/80 p-12 text-center">
            <p className="text-sm font-medium text-content">
              {source === 'bangumi' ? 'Bangumi 放送表加载失败' : '豆瓣动漫加载失败'}
            </p>
            <p className="text-xs text-muted mt-1">
              {source === 'bangumi'
                ? calendarQuery.error instanceof Error
                  ? calendarQuery.error.message
                  : '服务暂不可用'
                : doubanQuery.error instanceof Error
                  ? doubanQuery.error.message
                  : '请稍后重试'}
            </p>
            <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
              <button
                type="button"
                onClick={() =>
                  source === 'bangumi' ? void calendarQuery.refetch() : void doubanQuery.refetch()
                }
                className="btn-primary btn-sm"
              >
                <Icon name="refresh" className="w-4 h-4" />
                重新加载
              </button>
              <button
                type="button"
                onClick={() => changeSource(source === 'bangumi' ? 'douban' : 'bangumi')}
                className="btn-ghost btn-sm"
              >
                {source === 'bangumi' ? '一键切换豆瓣动漫' : '切换 Bangumi 放送'}
              </button>
            </div>
          </div>
        ) : items.length === 0 ? (
          <div className="rounded-2xl bg-surface border border-line/80 p-12 text-center">
            <p className="text-sm font-medium text-content">当前筛选条件下暂无动漫</p>
            <p className="text-xs text-muted mt-1">试试切换星期、筛选条件或数据源</p>
          </div>
        ) : (
          <>
            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-x-5 gap-y-7">
              {items.map((item) => (
                <div key={item.id} className="group">
                  <button
                    type="button"
                    onClick={() => openAnime(item.title)}
                    className="block w-full text-left"
                  >
                    <AnimePoster
                      url={item.cover}
                      alt={item.title}
                      mode={imageProxyMode}
                      customProxy={customImageProxy}
                    />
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

function SourceOption({
  active,
  title,
  subtitle,
  onClick,
}: {
  active: boolean;
  title: string;
  subtitle: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        'text-left px-4 py-2.5 rounded-xl transition-colors',
        active ? 'bg-accent text-on-accent' : 'text-muted hover:text-content hover:bg-hover'
      )}
    >
      <span className="block text-sm font-semibold">{title}</span>
      <span className={cn('block text-[11px] mt-0.5', active ? 'text-on-accent/70' : 'text-faint')}>
        {subtitle}
      </span>
    </button>
  );
}

function DayPill({
  active,
  highlight,
  label,
  count,
  onClick,
}: {
  active: boolean;
  highlight?: boolean;
  label: string;
  count?: number;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        'flex flex-col items-center px-3 py-1.5 rounded-full text-xs font-medium transition-colors whitespace-nowrap leading-tight',
        active
          ? 'bg-accent text-on-accent'
          : highlight
            ? 'bg-rating/10 text-rating border border-rating/30'
            : 'bg-surface border border-line text-muted hover:text-content hover:bg-hover'
      )}
    >
      <span>{label}</span>
      {typeof count === 'number' && count > 0 && (
        <span
          className={cn(
            'text-[10px] tabular-nums',
            active ? 'text-on-accent/70' : 'text-faint'
          )}
        >
          {count}
        </span>
      )}
    </button>
  );
}

function AnimePoster({
  url,
  alt,
  mode,
  customProxy,
}: {
  url: string;
  alt: string;
  mode: 'direct' | 'proxy' | 'custom';
  customProxy: string;
}) {
  const [exhausted, setExhausted] = useState(false);
  return (
    <div className="aspect-[2/3] rounded-[12px] overflow-hidden bg-chip shadow-[0_6px_20px_rgba(17,19,21,0.08)] group-hover:shadow-[0_12px_28px_rgba(17,19,21,0.14)] group-hover:-translate-y-0.5 transition-all">
      {exhausted || !url ? (
        <div className="w-full h-full flex flex-col items-center justify-center gap-2 text-faint">
          <Icon name="tv" className="w-7 h-7" />
          <span className="text-[11px]">暂无海报</span>
        </div>
      ) : (
        <SmartImage
          url={url}
          mode={mode}
          customProxy={customProxy}
          alt={alt}
          className="w-full h-full object-cover"
          onExhausted={() => setExhausted(true)}
        />
      )}
    </div>
  );
}
