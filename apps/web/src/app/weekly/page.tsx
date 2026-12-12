'use client';

import { Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useInfiniteQuery } from '@tanstack/react-query';
import { Header } from '@/components/header';
import { SiteFooter } from '@/components/site-footer';
import { SmartImage } from '@/components/smart-image';
import { Icon } from '@/components/icon';
import { useToast } from '@/components/toast';
import { api } from '@/lib/client-api';
import { useAppStore } from '@/lib/store';
import { weekdayOf } from '@libretv/shared/weekly';
import { buildWatchUrl, cn } from '@/lib/utils';
import type { WeeklyChannel, WeeklyItem, WeeklyResponse, WeeklySort } from '@/lib/types';

const FOLLOWED_KEY = 'libretv-followed-shows';
const PAGE_SIZE = 30;

type DayFilter = 'all' | 'today' | number;

const CHANNEL_OPTIONS: Array<{ id: WeeklyChannel; label: string }> = [
  { id: 'all', label: '全部' },
  { id: 'tv', label: '热播剧集' },
  { id: 'anime', label: '番剧动漫' },
  { id: 'movie', label: '最新电影' },
  { id: 'variety', label: '综艺纪录' },
  { id: 'short', label: '热门短剧' },
];

const SORT_OPTIONS: Array<{ id: WeeklySort; label: string }> = [
  { id: 'hot', label: '综合排序' },
  { id: 'latest', label: '最新更新' },
  { id: 'rating', label: '高分优先' },
];

const ORIGIN_LABELS: Record<WeeklyItem['origin'], string> = {
  cms: 'CMS 实时更新',
  // Bangumi 放送表已从 /api/weekly 移除，旧缓存/旧客户端仍可能带 origin=bangumi，兜底文案统一为「番剧更新」
  bangumi: '番剧更新',
  douban: '豆瓣热榜',
};

const WEEKDAYS = [1, 2, 3, 4, 5, 6, 7] as const;
const WEEK_LABELS = ['周一', '周二', '周三', '周四', '周五', '周六', '周日'];

function parseDayParam(raw: string | null): DayFilter {
  if (raw === 'today') return 'today';
  const n = Number(raw);
  return Number.isInteger(n) && n >= 1 && n <= 7 ? n : 'all';
}

/** 追更标题统一大小写与空白，避免同一条目因全半角/大小写差异失效 */
function normalizeFollowTitle(title: string): string {
  return title.trim().toLowerCase();
}

export default function WeeklyPage() {
  return (
    <Suspense>
      <WeeklyContent />
    </Suspense>
  );
}

function WeeklyContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { toast } = useToast();
  const imageProxyMode = useAppStore((s) => s.imageProxyMode);
  const customImageProxy = useAppStore((s) => s.customImageProxy);

  const [day, setDay] = useState<DayFilter>(() => parseDayParam(searchParams.get('day')));
  const [channel, setChannel] = useState<WeeklyChannel>('all');
  const [sort, setSort] = useState<WeeklySort>('hot');
  const [onlyFollowed, setOnlyFollowed] = useState(false);
  const [keyword, setKeyword] = useState('');
  const [followed, setFollowed] = useState<string[]>([]);

  useEffect(() => {
    try {
      const raw = JSON.parse(localStorage.getItem(FOLLOWED_KEY) || '[]');
      if (Array.isArray(raw)) setFollowed(raw);
    } catch {
      // ignore storage errors
    }
  }, []);

  const weeklyQuery = useInfiniteQuery<WeeklyResponse>({
    queryKey: ['weekly', day, channel, sort],
    initialPageParam: 1,
    queryFn: ({ pageParam, signal }) =>
      api.weekly({
        day,
        channel,
        sort,
        page: pageParam as number,
        pageSize: PAGE_SIZE,
        signal,
      }),
    getNextPageParam: (last) => (last.hasMore ? last.page + 1 : undefined),
    staleTime: 5 * 60 * 1000,
    retry: false,
  });

  // 跨页按 key 去重：合并/分页边界偶尔会返回同一条目
  const allItems = useMemo(() => {
    const seen = new Set<string>();
    const out: WeeklyItem[] = [];
    for (const page of weeklyQuery.data?.pages ?? []) {
      for (const item of page.items) {
        const key = item.key || `${item.origin}:${item.title}`;
        if (seen.has(key)) continue;
        seen.add(key);
        out.push(item);
      }
    }
    return out;
  }, [weeklyQuery.data]);

  const followedSet = useMemo(
    () => new Set(followed.map((title) => normalizeFollowTitle(title))),
    [followed]
  );

  const visibleItems = useMemo(() => {
    const kw = keyword.trim().toLowerCase();
    return allItems.filter((item) => {
      if (onlyFollowed && !followedSet.has(normalizeFollowTitle(item.title))) return false;
      if (kw && !item.title.toLowerCase().includes(kw)) return false;
      return true;
    });
  }, [allItems, followedSet, onlyFollowed, keyword]);

  const toggleFollow = useCallback(
    (title: string) => {
      const norm = normalizeFollowTitle(title);
      setFollowed((prev) => {
        const exists = prev.some((t) => normalizeFollowTitle(t) === norm);
        const next = exists ? prev.filter((t) => normalizeFollowTitle(t) !== norm) : [...prev, title];
        try {
          localStorage.setItem(FOLLOWED_KEY, JSON.stringify(next));
        } catch {
          // ignore
        }
        toast(exists ? `已取消追更「${title}」` : `已加入追更「${title}」`, exists ? 'info' : 'success');
        return next;
      });
    },
    [toast]
  );

  const changeDay = useCallback(
    (next: DayFilter) => {
      setDay(next);
      const params = new URLSearchParams(searchParams.toString());
      if (next === 'all') params.delete('day');
      else params.set('day', String(next));
      const qs = params.toString();
      router.replace(qs ? `/weekly?${qs}` : '/weekly', { scroll: false });
    },
    [router, searchParams]
  );

  /** 一键重置全部筛选：星期、频道、排序、追更开关与页内关键词 */
  const resetFilters = useCallback(() => {
    setOnlyFollowed(false);
    setKeyword('');
    setChannel('all');
    setSort('hot');
    changeDay('all');
  }, [changeDay]);

  const openItem = useCallback(
    (item: WeeklyItem) => {
      if (item.sourceKey && item.vodId) {
        router.push(
          buildWatchUrl({
            sourceKey: item.sourceKey,
            vodId: item.vodId,
            title: item.title,
          })
        );
        return;
      }
      const params = new URLSearchParams({ s: item.title });
      // 番剧/ Bangumi 条目进入站内搜索时优先动漫源
      if (item.channel === 'anime' || item.origin === 'bangumi') params.set('scope', 'anime');
      router.push(`/?${params.toString()}`);
    },
    [router]
  );

  const total = weeklyQuery.data?.pages[0]?.total ?? 0;
  const dayCounts = weeklyQuery.data?.pages[0]?.dayCounts;
  const currentDay = weekdayOf(new Date());
  const activeDay = day === 'today' ? currentDay : day;

  return (
    <div className="min-h-screen flex flex-col">
      <Header />

      <main className="flex-1 max-w-[1240px] w-full mx-auto px-4 sm:px-6 lg:px-8 py-6 pb-24 md:pb-10 space-y-5">
        {/* 标题 + 时间维度胶囊 */}
        <section aria-label="本周更新" className="space-y-4">
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div>
              <h1 className="font-display text-3xl sm:text-[34px] font-bold tracking-tight text-content">
                本周更新
              </h1>
              <p className="text-sm text-muted mt-1">
                北京时间同步 · 采集站 7 日实时更新 · 热播周榜 · 共 {total} 部
              </p>
            </div>
            <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
              <DayPill
                active={day === 'all'}
                label="本周全部"
                count={dayCounts?.all}
                onClick={() => changeDay('all')}
              />
              {WEEKDAYS.map((w, i) => (
                <DayPill
                  key={w}
                  active={activeDay === w}
                  highlight={currentDay === w}
                  label={currentDay === w ? `今天 · ${WEEK_LABELS[i]}` : WEEK_LABELS[i]}
                  count={currentDay === w ? dayCounts?.today : dayCounts?.days[w]}
                  onClick={() => changeDay(currentDay === w ? 'today' : w)}
                />
              ))}
            </div>
          </div>

          {/* 频道筛选 + 排序 + 追更开关 + 关键词 */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-1.5">
              {CHANNEL_OPTIONS.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => setChannel(c.id)}
                  className={cn(
                    'px-3.5 py-1.5 rounded-full text-xs font-medium transition-colors whitespace-nowrap',
                    channel === c.id
                      ? 'bg-accent text-on-accent'
                      : 'bg-surface border border-line text-muted hover:text-content hover:bg-hover'
                  )}
                >
                  {c.label}
                </button>
              ))}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <div className="flex items-center gap-1">
                {SORT_OPTIONS.map((s) => (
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
              <span className="h-4 w-px bg-line hidden sm:block" aria-hidden />
              <label className="flex items-center gap-2 text-xs text-muted cursor-pointer select-none">
                仅看我的追更
                <button
                  type="button"
                  role="switch"
                  aria-checked={onlyFollowed}
                  onClick={() => setOnlyFollowed((v) => !v)}
                  className={cn(
                    'relative w-9 h-5 rounded-full transition-colors',
                    onlyFollowed ? 'bg-success' : 'bg-chip border border-line'
                  )}
                >
                  <span
                    className={cn(
                      'absolute top-0.5 w-4 h-4 rounded-full bg-white shadow transition-transform',
                      onlyFollowed ? 'translate-x-4 left-0.5' : 'left-0.5'
                    )}
                  />
                </button>
              </label>
              <div className="relative">
                <Icon
                  name="search"
                  className="w-3.5 h-3.5 text-faint absolute left-2.5 top-1/2 -translate-y-1/2"
                />
                <input
                  type="text"
                  value={keyword}
                  onChange={(e) => setKeyword(e.target.value)}
                  placeholder="页内过滤"
                  className="h-8 w-28 sm:w-36 pl-8 pr-2 rounded-full bg-chip/80 text-xs text-content placeholder:text-faint focus:outline-none focus:ring-1 focus:ring-content/15"
                />
              </div>
            </div>
          </div>
        </section>

        {/* 5 列 2:3 画廊海报墙 */}
        {weeklyQuery.isLoading ? (
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-x-5 gap-y-7">
            {Array.from({ length: 15 }).map((_, i) => (
              <div key={i} className="space-y-2 animate-pulse">
                <div className="aspect-[2/3] rounded-[12px] bg-chip" />
                <div className="h-4 bg-chip rounded w-3/4" />
                <div className="h-3 bg-chip rounded w-1/2" />
              </div>
            ))}
          </div>
        ) : weeklyQuery.isError ? (
          <div className="rounded-2xl bg-surface border border-line/80 p-12 text-center">
            <p className="text-sm font-medium text-content">本周更新加载失败</p>
            <p className="text-xs text-muted mt-1">
              {weeklyQuery.error instanceof Error ? weeklyQuery.error.message : '请稍后重试'}
            </p>
            <button
              type="button"
              onClick={() => void weeklyQuery.refetch()}
              className="btn-primary btn-sm mt-4"
            >
              重试
            </button>
          </div>
        ) : visibleItems.length === 0 ? (
          <div className="rounded-2xl bg-surface border border-line/80 p-12 text-center">
            <p className="text-sm font-medium text-content">当前筛选条件下暂无更新</p>
            <p className="text-xs text-muted mt-1">
              {onlyFollowed
                ? '已加载结果中没有匹配的追更条目，可关闭「仅看我的追更」，或继续加载后续更新排查'
                : '当前星期与频道暂无更新，可切换其他星期或查看「全部」'}
            </p>
            <div className="mt-4 flex flex-wrap items-center justify-center gap-2.5">
              <button type="button" onClick={resetFilters} className="btn-primary btn-sm">
                重置筛选，查看全部
              </button>
              {onlyFollowed && (
                <button
                  type="button"
                  onClick={() => setOnlyFollowed(false)}
                  className="btn-ghost btn-sm"
                >
                  关闭「仅看我的追更」
                </button>
              )}
              {weeklyQuery.hasNextPage && (
                <button
                  type="button"
                  disabled={weeklyQuery.isFetchingNextPage}
                  onClick={() => void weeklyQuery.fetchNextPage()}
                  className="btn-ghost btn-sm"
                >
                  <Icon name="chevronDown" className="w-4 h-4" />
                  {weeklyQuery.isFetchingNextPage ? '加载中...' : '加载更多排查后续更新'}
                </button>
              )}
            </div>
          </div>
        ) : (
          <>
            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-x-5 gap-y-7">
              {visibleItems.map((item) => {
                const isFollowed = followedSet.has(normalizeFollowTitle(item.title));
                return (
                  <div key={item.key || `${item.origin}-${item.vodId ?? item.title}`} className="group">
                    <button
                      type="button"
                      onClick={() => openItem(item)}
                      className="block w-full text-left"
                    >
                      <WeeklyPoster
                        url={item.cover}
                        alt={item.title}
                        mode={imageProxyMode}
                        customProxy={customImageProxy}
                      />
                    </button>
                    <div className="mt-2 flex items-baseline justify-between gap-2">
                      <button
                        type="button"
                        onClick={() => openItem(item)}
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
                    <div className="mt-1.5 flex items-center justify-between gap-2">
                      <span className="text-[10px] px-1.5 py-0.5 rounded-full bg-chip text-muted whitespace-nowrap">
                        {ORIGIN_LABELS[item.origin]}
                      </span>
                      <button
                        type="button"
                        onClick={() => toggleFollow(item.title)}
                        className={cn(
                          'px-2 py-0.5 rounded-full text-[11px] font-medium border transition-colors shrink-0',
                          isFollowed
                            ? 'bg-accent text-on-accent border-accent'
                            : 'bg-surface text-muted border-line hover:text-content hover:bg-hover'
                        )}
                      >
                        {isFollowed ? '已追更' : '追更'}
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>

            {weeklyQuery.hasNextPage && (
              <div className="text-center pt-6">
                <button
                  type="button"
                  disabled={weeklyQuery.isFetchingNextPage}
                  onClick={() => void weeklyQuery.fetchNextPage()}
                  className="btn-ghost btn-sm"
                >
                  <Icon name="chevronDown" className="w-4 h-4" />
                  {weeklyQuery.isFetchingNextPage
                    ? '加载中...'
                    : `加载更多（已加载 ${allItems.length} / ${total} 部，筛选后 ${visibleItems.length} 部）`}
                </button>
              </div>
            )}
          </>
        )}

        <div className="pt-2 text-center">
          <Link href="/discover" className="text-xs text-muted hover:text-content transition-colors">
            前往分类发现 · 按地区与题材精准筛选
          </Link>
        </div>
      </main>

      <SiteFooter />
    </div>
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
        <span className={cn('text-[10px] tabular-nums', active ? 'text-on-accent/70' : 'text-faint')}>
          {count}
        </span>
      )}
    </button>
  );
}

function WeeklyPoster({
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
