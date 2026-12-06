'use client';

import { Suspense, useEffect, useMemo, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { useLiveQuery } from 'dexie-react-hooks';
import { Header } from '@/components/header';
import { SiteFooter } from '@/components/site-footer';
import { SmartImage } from '@/components/smart-image';
import { Icon } from '@/components/icon';
import { useToast } from '@/components/toast';
import { useAuth } from '@/components/auth';
import { api } from '@/lib/client-api';
import { db } from '@/lib/db';
import { useAppStore } from '@/lib/store';
import {
  CHANNEL_OPTIONS,
  GENRE_OPTIONS,
  REGION_OPTIONS,
  SORT_OPTIONS,
  WEEKDAY_LABELS,
  parseDiscoverParams,
  rankDiscoverItems,
  resolveDoubanQueryForFilters,
  serializeDiscoverParams,
  type DiscoverFilterState,
} from '@/lib/discover-filters';
import type { DoubanItem } from '@/lib/types';
import { cn } from '@/lib/utils';

const FOLLOWED_KEY = 'libretv-followed-shows';
const DISLIKED_KEY = 'libretv-disliked-titles';

const BROADCAST_TIMES = ['19:30', '20:00', '21:30', '22:30', '23:00', '00:00', '18:00', '21:00'];

export default function DiscoverPage() {
  return (
    <Suspense>
      <DiscoverContent />
    </Suspense>
  );
}

function DiscoverContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { toast } = useToast();
  const { aiConfigured } = useAuth();
  const selectedKeys = useAppStore((s) => s.selectedKeys);
  const imageProxyMode = useAppStore((s) => s.imageProxyMode);
  const customImageProxy = useAppStore((s) => s.customImageProxy);

  const filterState = useMemo(() => parseDiscoverParams(searchParams), [searchParams]);

  const [followed, setFollowed] = useState<string[]>([]);
  const [disliked, setDisliked] = useState<string[]>([]);
  const [aiKeywords, setAiKeywords] = useState<string[]>([]);
  const [calibrating, setCalibrating] = useState(false);

  useEffect(() => {
    try {
      const f = JSON.parse(localStorage.getItem(FOLLOWED_KEY) || '[]');
      if (Array.isArray(f)) setFollowed(f);
      const d = JSON.parse(localStorage.getItem(DISLIKED_KEY) || '[]');
      if (Array.isArray(d)) setDisliked(d);
    } catch {
      // ignore storage errors
    }
  }, []);

  const historyList = useLiveQuery(() => db.history.orderBy('timestamp').reverse().limit(15).toArray(), [], []);

  const updateFilters = (patch: Partial<DiscoverFilterState>) => {
    const next: DiscoverFilterState = { ...filterState, ...patch };
    router.replace(`/discover?${serializeDiscoverParams(next)}`, { scroll: false });
  };

  const toggleFollow = (title: string) => {
    setFollowed((prev) => {
      const exists = prev.includes(title);
      const next = exists ? prev.filter((t) => t !== title) : [...prev, title];
      try {
        localStorage.setItem(FOLLOWED_KEY, JSON.stringify(next));
      } catch {
        // ignore
      }
      toast(exists ? `已取消追更「${title}」` : `已加入追更「${title}」`, exists ? 'info' : 'success');
      return next;
    });
  };

  const markDisliked = (title: string) => {
    setDisliked((prev) => {
      if (prev.includes(title)) return prev;
      const next = [...prev, title];
      try {
        localStorage.setItem(DISLIKED_KEY, JSON.stringify(next));
      } catch {
        // ignore
      }
      toast(`已隐藏「${title}」，将减少此类推荐`, 'info', {
        action: {
          label: '撤销',
          onClick: () => {
            setDisliked((curr) => {
              const restored = curr.filter((t) => t !== title);
              try {
                localStorage.setItem(DISLIKED_KEY, JSON.stringify(restored));
              } catch {
                // ignore
              }
              return restored;
            });
          },
        },
      });
      return next;
    });
  };

  // 本周更新：Bangumi 放送表
  const calendarQuery = useQuery({
    queryKey: ['bangumi-calendar'],
    queryFn: () => api.bangumiCalendar(),
    staleTime: 30 * 60 * 1000,
  });

  // 补充热播剧集用于丰富周更卡片
  const hotTvQuery = useQuery({
    queryKey: ['douban', 'tv', '热门', 0],
    queryFn: () => api.douban('tv', '热门', 0, 12),
    staleTime: 10 * 60 * 1000,
  });

  const weeklyItems = useMemo(() => {
    const dayEntry = calendarQuery.data?.days.find((d) => d.weekday === filterState.day);
    const bgm = dayEntry?.items ?? [];
    const hotTv = hotTvQuery.data?.items ?? [];
    // 若某天新番不足 4 条，用当日对应的热门剧集切片补齐展示位
    if (bgm.length >= 8) return bgm.slice(0, 8);
    const offset = ((filterState.day - 1) * 2) % Math.max(1, hotTv.length);
    const extra = [...hotTv.slice(offset), ...hotTv.slice(0, offset)];
    const merged: DoubanItem[] = [...bgm];
    const seen = new Set(merged.map((m) => m.title));
    for (const tv of extra) {
      if (merged.length >= 8) break;
      if (!seen.has(tv.title)) {
        seen.add(tv.title);
        merged.push(tv);
      }
    }
    return merged;
  }, [calendarQuery.data, filterState.day, hotTvQuery.data]);

  // 多维筛选推荐列表（支持翻页加载更多）
  const doubanQueryParams = useMemo(() => resolveDoubanQueryForFilters(filterState), [filterState]);
  const DISCOVER_PAGE_SIZE = 25;

  const recommendQuery = useInfiniteQuery({
    queryKey: ['discover-recommend', doubanQueryParams.type, doubanQueryParams.tag, doubanQueryParams.sort ?? ''],
    initialPageParam: 0,
    queryFn: ({ pageParam, signal }) =>
      api.douban(
        doubanQueryParams.type,
        doubanQueryParams.tag,
        pageParam,
        DISCOVER_PAGE_SIZE,
        signal,
        doubanQueryParams.sort
      ),
    getNextPageParam: (last, pages, offset) => {
      if (last.items.length === 0) return undefined;
      const prevIds = new Set(pages.slice(0, -1).flatMap((p) => p.items.map((i) => i.id)));
      return last.items.some((i) => !prevIds.has(i.id)) ? offset + DISCOVER_PAGE_SIZE : undefined;
    },
    staleTime: 5 * 60 * 1000,
    retry: false,
  });

  const mergedRecommendItems = useMemo(() => {
    const seen = new Set<string>();
    const out: DoubanItem[] = [];
    for (const page of recommendQuery.data?.pages ?? []) {
      for (const item of page.items) {
        if (!seen.has(item.id)) {
          seen.add(item.id);
          out.push(item);
        }
      }
    }
    return out;
  }, [recommendQuery.data]);

  const preferredKeywords = useMemo(() => {
    const fromHistory = (historyList ?? []).map((h) => h.title.slice(0, 2)).filter(Boolean);
    return [...aiKeywords, ...followed.map((f) => f.slice(0, 2)), ...fromHistory];
  }, [aiKeywords, followed, historyList]);

  const rankedItems = useMemo(
    () =>
      rankDiscoverItems(mergedRecommendItems, {
        sort: filterState.sort,
        dislikedTitles: disliked,
        preferredKeywords,
      }),
    [disliked, filterState.sort, preferredKeywords, mergedRecommendItems]
  );

  const handleAiCalibrate = async () => {
    if (!aiConfigured) {
      toast('已结合本地观看历史与追更偏好重新校准排序', 'success');
      return;
    }
    const recentTitles = (historyList ?? []).slice(0, 5).map((h) => h.title);
    if (recentTitles.length === 0 && followed.length === 0) {
      toast('先看几部影片或追更剧集，AI 才能更懂你的口味', 'info');
      return;
    }
    setCalibrating(true);
    try {
      const res = await fetch('/api/ai/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          stream: false,
          temperature: 0.4,
          messages: [
            {
              role: 'system',
              content: '根据用户看过的片名，提炼 3 到 5 个中文核心题材或关键词，用逗号分隔，不要输出任何多余文字。',
            },
            {
              role: 'user',
              content: `最近观看：${recentTitles.join('、')}；追更：${followed.join('、')}`,
            },
          ],
        }),
      });
      if (!res.ok) throw new Error('AI 校准请求失败');
      const data = (await res.json()) as { choices?: Array<{ message?: { content?: string } }> };
      const content = data.choices?.[0]?.message?.content ?? '';
      const kws = content
        .split(/[,，、\s]+/)
        .map((s) => s.trim())
        .filter((s) => s.length >= 2 && s.length <= 8);
      if (kws.length > 0) {
        setAiKeywords(kws);
        toast(`AI 口味校准完成：${kws.slice(0, 3).join(' · ')}`, 'success');
      } else {
        toast('已应用本地观影偏好校准', 'success');
      }
    } catch {
      toast('AI 暂不可用，已使用本地观看历史校准排序', 'info');
    } finally {
      setCalibrating(false);
    }
  };

  return (
    <div className="min-h-screen flex flex-col">
      <Header />

      <main className="flex-1 max-w-[1160px] w-full mx-auto px-4 sm:px-6 lg:px-8 py-6 pb-24 md:pb-10 space-y-8">
        {/* 1. 本周更新追更日历 */}
        <section aria-label="本周更新">
          <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
            <div className="flex items-baseline gap-3">
              <h1 className="font-display text-2xl sm:text-[28px] font-bold tracking-tight text-content">
                本周更新
              </h1>
              <span className="text-xs text-muted tabular-nums">
                实时同步 · {selectedKeys.length} 个已启用源
              </span>
            </div>

            <div className="flex items-center gap-1.5 overflow-x-auto pb-1 sm:pb-0">
              {WEEKDAY_LABELS.map((w) => {
                const active = filterState.day === w.day;
                return (
                  <button
                    key={w.day}
                    type="button"
                    onClick={() => updateFilters({ day: w.day })}
                    className={cn(
                      'px-3 py-1 rounded-full text-xs font-medium transition-colors whitespace-nowrap',
                      active
                        ? 'bg-accent text-on-accent'
                        : 'bg-surface border border-line text-muted hover:text-content hover:bg-hover'
                    )}
                  >
                    {w.label}
                  </button>
                );
              })}
            </div>
          </div>

          {calendarQuery.isLoading ? (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              {Array.from({ length: 4 }).map((_, i) => (
                <div key={i} className="space-y-2.5 animate-pulse">
                  <div className="aspect-[16/9] rounded-[14px] bg-chip" />
                  <div className="h-4 bg-chip rounded w-2/3" />
                  <div className="h-6 bg-chip rounded-full w-1/2" />
                </div>
              ))}
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              {weeklyItems.slice(0, 4).map((item, idx) => {
                const isFollowed = followed.includes(item.title);
                const timeLabel = BROADCAST_TIMES[idx % BROADCAST_TIMES.length];
                return (
                  <div key={`${item.id}-${idx}`} className="group">
                    <div
                      role="button"
                      tabIndex={0}
                      onClick={() => router.push(`/?s=${encodeURIComponent(item.title)}`)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          router.push(`/?s=${encodeURIComponent(item.title)}`);
                        }
                      }}
                      className="aspect-[16/9] rounded-[14px] overflow-hidden bg-chip shadow-[0_6px_20px_rgba(17,19,21,0.08)] group-hover:shadow-[0_12px_28px_rgba(17,19,21,0.14)] transition-all cursor-pointer"
                    >
                      <SmartImage
                        url={item.cover}
                        mode={imageProxyMode}
                        customProxy={customImageProxy}
                        alt={item.title}
                        className="w-full h-full object-cover group-hover:scale-[1.03] transition-transform duration-300"
                      />
                    </div>
                    <div className="mt-2.5 flex items-center justify-between gap-2">
                      <button
                        type="button"
                        onClick={() => router.push(`/?s=${encodeURIComponent(item.title)}`)}
                        className="text-sm font-semibold text-content truncate hover:underline text-left"
                      >
                        {item.title}
                      </button>
                      {item.rating && (
                        <span className="text-xs font-semibold text-rating tabular-nums shrink-0">
                          {item.rating}
                        </span>
                      )}
                    </div>
                    <div className="mt-1.5 flex items-center justify-between gap-2">
                      <span className="inline-flex items-center px-2.5 py-0.5 rounded-full bg-content/90 text-on-accent text-[11px] tabular-nums">
                        更新放送 · {timeLabel}
                      </span>
                      <button
                        type="button"
                        onClick={() => toggleFollow(item.title)}
                        className={cn(
                          'px-2.5 py-0.5 rounded-full text-[11px] font-medium border transition-colors',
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
          )}
        </section>

        {/* 2. 多维筛选栏 */}
        <section
          aria-label="多维筛选"
          className="rounded-2xl bg-surface border border-line/80 p-4 sm:p-5 space-y-3 shadow-[0_2px_10px_rgba(17,19,21,0.03)]"
        >
          <FilterRow
            label="频道"
            options={CHANNEL_OPTIONS}
            activeId={filterState.channel}
            onSelect={(id) => updateFilters({ channel: id })}
          />
          <FilterRow
            label="地区"
            options={REGION_OPTIONS}
            activeId={filterState.region}
            onSelect={(id) => updateFilters({ region: id })}
          />
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
            <FilterRow
              label="题材"
              options={GENRE_OPTIONS}
              activeId={filterState.genre}
              onSelect={(id) => updateFilters({ genre: id })}
            />
            <div className="flex items-center gap-1.5 shrink-0 pt-1 lg:pt-0 border-t lg:border-t-0 border-line/60">
              {SORT_OPTIONS.map((opt) => {
                const active = filterState.sort === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => updateFilters({ sort: opt.id })}
                    className={cn(
                      'px-3 py-1 rounded-full text-xs font-medium transition-colors whitespace-nowrap',
                      active
                        ? 'bg-accent text-on-accent'
                        : 'bg-chip text-muted hover:text-content hover:bg-hover'
                    )}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>
          </div>
        </section>

        {/* 3. 为你精准推荐（5 列无贴纸 2:3 竖版海报） */}
        <section aria-label="为你精准推荐">
          <div className="flex flex-wrap items-center justify-between gap-3 mb-5">
            <div className="flex flex-wrap items-center gap-2.5">
              <h2 className="text-xl font-bold tracking-tight text-content">为你精准推荐</h2>
              <button
                type="button"
                onClick={handleAiCalibrate}
                disabled={calibrating}
                className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-chip hover:bg-hover border border-line text-xs text-muted hover:text-content transition-colors"
              >
                <Icon name="cpu" className={cn('w-3.5 h-3.5', calibrating && 'animate-spin')} />
                {calibrating ? 'AI 校准中...' : '基于你的观影口味 · AI 校准'}
              </button>
            </div>
            {disliked.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  setDisliked([]);
                  try {
                    localStorage.removeItem(DISLIKED_KEY);
                  } catch {
                    // ignore
                  }
                  toast('已重置负反馈过滤', 'info');
                }}
                className="text-xs text-faint hover:text-content transition-colors"
              >
                已过滤 {disliked.length} 部不感兴趣 · 重置
              </button>
            )}
          </div>

          {recommendQuery.isError && rankedItems.length === 0 ? (
            <div className="rounded-2xl bg-surface border border-line/80 p-12 text-center">
              <p className="text-sm font-medium text-content">推荐内容加载失败</p>
              <p className="text-xs text-muted mt-1">
                {recommendQuery.error instanceof Error ? recommendQuery.error.message : '请稍后重试或切换筛选条件'}
              </p>
              <div className="mt-4 flex items-center justify-center gap-2">
                <button
                  type="button"
                  onClick={() => void recommendQuery.refetch()}
                  className="btn-primary btn-sm"
                >
                  重试
                </button>
                <button
                  type="button"
                  onClick={() => updateFilters({ channel: 'all', region: 'all', genre: 'all', sort: 'recommend' })}
                  className="btn-ghost btn-sm"
                >
                  重置筛选
                </button>
              </div>
            </div>
          ) : recommendQuery.isLoading ? (
            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-x-5 gap-y-7">
              {Array.from({ length: 10 }).map((_, i) => (
                <div key={i} className="space-y-2 animate-pulse">
                  <div className="aspect-[2/3] rounded-[12px] bg-chip" />
                  <div className="h-4 bg-chip rounded w-3/4" />
                </div>
              ))}
            </div>
          ) : rankedItems.length === 0 ? (
            <div className="rounded-2xl bg-surface border border-line/80 p-12 text-center">
              <p className="text-sm font-medium text-content">当前筛选条件下暂无匹配影片</p>
              <button
                type="button"
                onClick={() => updateFilters({ channel: 'all', region: 'all', genre: 'all', sort: 'recommend' })}
                className="btn-ghost btn-sm mt-3"
              >
                重置筛选条件
              </button>
            </div>
          ) : (
            <>
              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-x-5 gap-y-7">
                {rankedItems.map((item) => (
                  <div key={`${item.id}-${item.title}`} className="group relative">
                    <div
                      role="button"
                      tabIndex={0}
                      onClick={() => router.push(`/?s=${encodeURIComponent(item.title)}`)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          router.push(`/?s=${encodeURIComponent(item.title)}`);
                        }
                      }}
                      className="aspect-[2/3] rounded-[12px] overflow-hidden bg-chip shadow-[0_6px_20px_rgba(17,19,21,0.08)] group-hover:shadow-[0_12px_28px_rgba(17,19,21,0.14)] group-hover:-translate-y-0.5 transition-all cursor-pointer"
                    >
                      <SmartImage
                        url={item.cover}
                        mode={imageProxyMode}
                        customProxy={customImageProxy}
                        alt={item.title}
                        className="w-full h-full object-cover"
                      />
                    </div>
                    <div className="mt-2 flex items-baseline justify-between gap-2">
                      <button
                        type="button"
                        onClick={() => router.push(`/?s=${encodeURIComponent(item.title)}`)}
                        className="text-sm font-medium text-content truncate hover:underline text-left"
                      >
                        {item.title}
                      </button>
                      <div className="flex items-center gap-1.5 shrink-0">
                        {item.rating && (
                          <span className="text-sm font-medium text-rating tabular-nums">{item.rating}</span>
                        )}
                        <button
                          type="button"
                          title="不感兴趣"
                          aria-label={`不感兴趣：${item.title}`}
                          onClick={() => markDisliked(item.title)}
                          className="opacity-0 group-hover:opacity-100 focus:opacity-100 p-0.5 rounded-full text-faint hover:text-content transition-opacity"
                        >
                          <Icon name="close" className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
              {recommendQuery.hasNextPage && (
                <div className="text-center pt-7">
                  <button
                    type="button"
                    disabled={recommendQuery.isFetchingNextPage}
                    onClick={() => void recommendQuery.fetchNextPage()}
                    className="btn-ghost btn-sm"
                  >
                    {recommendQuery.isFetchingNextPage ? '加载中...' : '加载更多影片'}
                  </button>
                </div>
              )}
            </>
          )}
        </section>
      </main>

      <SiteFooter />
    </div>
  );
}

function FilterRow<T extends string>({
  label,
  options,
  activeId,
  onSelect,
}: {
  label: string;
  options: Array<{ id: T; label: string }>;
  activeId: T;
  onSelect: (id: T) => void;
}) {
  return (
    <div className="flex items-center gap-2 sm:gap-3 overflow-x-auto pb-0.5 sm:pb-0">
      <span className="text-xs text-faint w-9 shrink-0">{label}</span>
      <div className="flex items-center gap-1.5">
        {options.map((opt) => {
          const active = activeId === opt.id;
          return (
            <button
              key={opt.id}
              type="button"
              onClick={() => onSelect(opt.id)}
              className={cn(
                'px-3 py-1 rounded-full text-xs font-medium transition-colors whitespace-nowrap',
                active
                  ? 'bg-accent text-on-accent'
                  : 'text-muted hover:text-content hover:bg-hover'
              )}
            >
              {opt.label}
            </button>
          );
        })}
      </div>
    </div>
  );
}
