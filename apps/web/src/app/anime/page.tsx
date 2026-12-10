'use client';

import { Suspense, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useInfiniteQuery } from '@tanstack/react-query';
import { Header } from '@/components/header';
import { SiteFooter } from '@/components/site-footer';
import { SmartImage } from '@/components/smart-image';
import { DetailModal } from '@/components/detail-modal';
import { Icon } from '@/components/icon';
import { useAuth } from '@/components/auth';
import { api } from '@/lib/client-api';
import { useAppStore } from '@/lib/store';
import { cn } from '@/lib/utils';
import type { AnimeItem, AnimeResponse, AnimeSort, AnimeSub, SearchResultItem } from '@/lib/types';

const PAGE_SIZE = 30;

const SUB_OPTIONS: Array<{ id: AnimeSub; label: string }> = [
  { id: 'all', label: '全部' },
  { id: 'cn', label: '国漫' },
  { id: 'jp', label: '日漫' },
  { id: 'west', label: '欧美' },
  { id: 'movie', label: '剧场版' },
  { id: 'ongoing', label: '连载' },
];

const SORT_OPTIONS: Array<{ id: AnimeSort; label: string }> = [
  { id: 'latest', label: '最新更新' },
  { id: 'hot', label: '热门' },
];

/** 动漫目录条目 → DetailModal 需要的搜索结果结构（播放源由前端按 sourceKey 解析） */
function toSearchResult(item: AnimeItem): SearchResultItem | null {
  if (!item.sourceKey || !item.vodId) return null;
  return {
    sourceKey: item.sourceKey,
    sourceName: item.sourceName || '动漫源',
    vodId: item.vodId,
    name: item.title,
    pic: item.cover,
    typeName: item.typeName,
    year: item.year,
    area: item.area,
    remarks: item.remarks,
    updatedAt: item.updatedAt,
  };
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

  const [sub, setSub] = useState<AnimeSub>('all');
  const [sort, setSort] = useState<AnimeSort>('latest');
  const [detailItem, setDetailItem] = useState<SearchResultItem | null>(null);

  const canQuery = checked && verified;

  const query = useInfiniteQuery<AnimeResponse>({
    queryKey: ['anime', sub, sort],
    initialPageParam: 1,
    queryFn: ({ pageParam, signal }) =>
      api.anime({ sub, sort, page: pageParam as number, pageSize: PAGE_SIZE, signal }),
    getNextPageParam: (last) => (last.hasMore ? last.page + 1 : undefined),
    staleTime: 5 * 60 * 1000,
    retry: false,
    enabled: canQuery,
  });

  // 分页边界可能重复返回同一条目，按 key 去重
  const items = useMemo(() => {
    const seen = new Set<string>();
    const out: AnimeItem[] = [];
    for (const page of query.data?.pages ?? []) {
      for (const item of page.items) {
        if (seen.has(item.key)) continue;
        seen.add(item.key);
        out.push(item);
      }
    }
    return out;
  }, [query.data]);

  const total = query.data?.pages[0]?.total ?? 0;
  const sourceStats = query.data?.pages[0]?.sourceStats;
  const hasNoSources = sourceStats?.configured === 0;
  const hasNoAnimeSource = (sourceStats?.configured ?? 0) > 0 && (sourceStats?.anime ?? 0) === 0;

  const openItem = (item: AnimeItem) => {
    const result = toSearchResult(item);
    if (result) {
      setDetailItem(result);
      return;
    }
    // 极端兜底：条目缺少播放源定位信息时回到站内聚合搜索
    router.push(`/?${new URLSearchParams({ s: item.title, scope: 'anime' }).toString()}`);
  };

  const resetFilters = () => {
    setSub('all');
    setSort('latest');
  };

  return (
    <div className="min-h-screen flex flex-col">
      <Header />

      <main className="flex-1 max-w-[1240px] w-full mx-auto px-4 sm:px-6 lg:px-8 py-6 pb-24 md:pb-10 space-y-5">
        <section aria-label="动漫中心" className="space-y-4">
          <div>
            <h1 className="font-display text-3xl sm:text-[34px] font-bold tracking-tight text-content">
              动漫中心
            </h1>
            <p className="text-sm text-muted mt-1">
              跨源聚合动漫目录 · 国创与番剧实时收录
              {total > 0 ? ` · 共 ${total} 部` : ''}
            </p>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-1.5">
              {SUB_OPTIONS.map((option) => (
                <button
                  key={option.id}
                  type="button"
                  onClick={() => setSub(option.id)}
                  aria-pressed={sub === option.id}
                  className={cn(
                    'px-3.5 py-1.5 rounded-full text-xs font-medium transition-colors whitespace-nowrap',
                    sub === option.id
                      ? 'bg-accent text-on-accent'
                      : 'bg-surface border border-line text-muted hover:text-content hover:bg-hover'
                  )}
                >
                  {option.label}
                </button>
              ))}
            </div>

            <div className="flex items-center gap-1">
              {SORT_OPTIONS.map((option) => (
                <button
                  key={option.id}
                  type="button"
                  onClick={() => setSort(option.id)}
                  aria-pressed={sort === option.id}
                  className={cn(
                    'px-2.5 py-1 rounded-full text-xs font-medium transition-colors whitespace-nowrap',
                    sort === option.id
                      ? 'text-content underline decoration-2 underline-offset-4'
                      : 'text-muted hover:text-content'
                  )}
                >
                  {option.label}
                </button>
              ))}
            </div>
          </div>
        </section>

        {checked && !verified ? (
          <div className="rounded-2xl bg-surface border border-line/80 p-12 text-center">
            <p className="text-sm font-medium text-content">登录后查看动漫中心</p>
            <p className="text-xs text-muted mt-1">动漫目录来自站内已启用点播源，需要登录后访问</p>
            <button type="button" onClick={openLogin} className="btn-primary btn-sm mt-4">
              登录
            </button>
          </div>
        ) : query.isLoading ? (
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-x-5 gap-y-7">
            {Array.from({ length: 15 }).map((_, index) => (
              <div key={index} className="space-y-2 animate-pulse">
                <div className="aspect-[2/3] rounded-[12px] bg-chip" />
                <div className="h-4 bg-chip rounded w-3/4" />
              </div>
            ))}
          </div>
        ) : query.isError ? (
          <div className="rounded-2xl bg-surface border border-line/80 p-12 text-center">
            <p className="text-sm font-medium text-content">动漫目录加载失败</p>
            <p className="text-xs text-muted mt-1">
              {query.error instanceof Error ? query.error.message : '服务暂不可用，请稍后重试'}
            </p>
            <button type="button" onClick={() => void query.refetch()} className="btn-primary btn-sm mt-4">
              <Icon name="refresh" className="w-4 h-4" />
              重新加载
            </button>
          </div>
        ) : items.length === 0 ? (
          <section className="rounded-2xl bg-surface border border-line/80 p-12 text-center">
            {hasNoSources ? (
              <>
                <p className="text-sm font-medium text-content">还没有可用的点播源</p>
                <p className="text-xs text-muted mt-1 leading-relaxed">
                  动漫目录由站内已启用的采集源提供。请管理员在后台「播放源」中添加动漫源或综合源后再来。
                </p>
                <a href="/admin?tab=sources" className="btn-primary btn-sm mt-4 inline-flex">
                  <Icon name="server" className="w-4 h-4" />
                  前往后台配置播放源
                </a>
              </>
            ) : hasNoAnimeSource ? (
              <>
                <p className="text-sm font-medium text-content">当前没有可用的动漫源</p>
                <p className="text-xs text-muted mt-1 leading-relaxed">
                  已启用的综合源里没有探测到动漫分类。建议在后台把采集源分类设为「动漫源」，或启用带动漫分类的综合源。
                </p>
                <a href="/admin?tab=sources" className="btn-primary btn-sm mt-4 inline-flex">
                  <Icon name="server" className="w-4 h-4" />
                  前往后台配置动漫源
                </a>
              </>
            ) : sub !== 'all' ? (
              <>
                <p className="text-sm font-medium text-content">当前分类下暂无可播动漫</p>
                <p className="text-xs text-muted mt-1">换个分类看看，或回到「全部」浏览整个动漫目录。</p>
                <button type="button" onClick={resetFilters} className="btn-ghost btn-sm mt-4">
                  查看全部动漫
                </button>
              </>
            ) : (
              <>
                <p className="text-sm font-medium text-content">动漫目录暂无内容</p>
                <p className="text-xs text-muted mt-1">已启用的源暂时没有返回动漫条目，稍后刷新重试即可。</p>
                <button type="button" onClick={() => void query.refetch()} className="btn-ghost btn-sm mt-4">
                  <Icon name="refresh" className="w-4 h-4" />
                  重新加载
                </button>
              </>
            )}
          </section>
        ) : (
          <>
            <div
              data-anime-grid
              className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-x-5 gap-y-7"
            >
              {items.map((item) => (
                <div key={item.key} className="group">
                  <button
                    type="button"
                    onClick={() => openItem(item)}
                    aria-label={`查看 ${item.title} 的选集`}
                    className="block w-full text-left rounded-[12px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/40"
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
                      onClick={() => openItem(item)}
                      className="text-sm font-medium text-content truncate hover:underline text-left"
                    >
                      {item.title}
                    </button>
                    {item.remarks && (
                      <span className="text-xs text-faint tabular-nums shrink-0 max-w-[45%] truncate">
                        {item.remarks}
                      </span>
                    )}
                  </div>
                </div>
              ))}
            </div>

            <div className="text-center pt-6">
              {query.hasNextPage ? (
                <button
                  type="button"
                  disabled={query.isFetchingNextPage}
                  onClick={() => void query.fetchNextPage({ cancelRefetch: false })}
                  className="btn-ghost btn-sm"
                >
                  <Icon name="chevronDown" className="w-4 h-4" />
                  {query.isFetchingNextPage ? '加载中...' : '加载更多'}
                </button>
              ) : (
                <p className="text-xs text-faint" role="status">
                  已显示全部 {items.length} 部动漫
                </p>
              )}
            </div>
          </>
        )}
      </main>

      <SiteFooter />

      <DetailModal item={detailItem} onClose={() => setDetailItem(null)} />
    </div>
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