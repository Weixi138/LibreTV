'use client';

import { Suspense, useEffect, useMemo, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import { Header } from '@/components/header';
import { RecommendSection } from '@/components/douban-section';
import { ContinueWatching } from '@/components/continue-watching';
import { DetailModal } from '@/components/detail-modal';
import { AggregatedCard, aggregateResults, type AggregatedGroup } from '@/components/video-card';
import { useAppStore, resolveSource, isInDisabledSubscription, isSourceDisabled } from '@/lib/store';
import { api } from '@/lib/client-api';
import type { SearchResultItem, SourceSearchOutcome } from '@/lib/types';
import { addSearchHistory } from '@/lib/db';
import { buildWatchUrl, cn, formatDisableTtl, validateSourceUrl } from '@/lib/utils';
import {
  extractLatestEpisodeScore,
  getItemQualityHeight,
  matchesQualityTier,
  type QualityTier,
  type SearchSortMode,
} from '@/lib/title-normalize';
import { useToast } from '@/components/toast';
import { EmptyState } from '@/components/states';
import { Icon } from '@/components/icon';
import { SiteFooter } from '@/components/site-footer';

/** 搜索结果分批渲染的批大小：一次挂载上千张卡片会明显掉帧 */
const RESULT_PAGE_SIZE = 60;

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

  const customAPIs = useAppStore((s) => s.customAPIs);
  const envSources = useAppStore((s) => s.envSources);
  const selectedKeys = useAppStore((s) => s.selectedKeys);
  const yellowFilter = useAppStore((s) => s.yellowFilter);
  const sourceHealth = useAppStore((s) => s.sourceHealth);
  const subscriptions = useAppStore((s) => s.subscriptions);
  const doubanEnabled = useAppStore((s) => s.doubanEnabled);
  const qualityMap = useAppStore((s) => s.qualityMap);

  const [detailItem, setDetailItem] = useState<SearchResultItem | null>(null);
  const [streamedOutcomes, setStreamedOutcomes] = useState<SourceSearchOutcome[]>([]);
  const [qualityTier, setQualityTier] = useState<QualityTier>('all');
  const [sortMode, setSortMode] = useState<SearchSortMode>('quality');
  const [smartPlaying, setSmartPlaying] = useState(false);

  const sourceName = (key: string) =>
    customAPIs.find((a) => a.key === key)?.name ??
    envSources.find((a) => a.key === key)?.name ??
    key;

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
      .filter((s) => !isInDisabledSubscription({ subscriptions }, s.key));
  }, [customAPIs, envSources, selectedKeys, sourceHealth, subscriptions]);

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

  const searchQuery = useQuery({
    queryKey: ['search', urlQuery, selectedKeys, yellowFilter],
    queryFn: ({ signal }) => {
      setStreamedOutcomes([]);
      return api.search(urlQuery.slice(0, 100), selectedSources, yellowFilter, {
        signal,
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
    enabled: Boolean(urlQuery) && selectedSources.length > 0,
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
    router.push(`/?s=${encodeURIComponent(query)}`, { scroll: false });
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
  const groups = useMemo(() => aggregateResults(list), [list]);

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

      if (sortMode === 'quality') {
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
  }, [groups, qualityMap, qualityTier, sortMode, sourceLatencies]);

  const [visibleCount, setVisibleCount] = useState(RESULT_PAGE_SIZE);
  const visibleGroups = useMemo(
    () => filteredAndSortedGroups.slice(0, visibleCount),
    [filteredAndSortedGroups, visibleCount]
  );
  useEffect(() => setVisibleCount(RESULT_PAGE_SIZE), [filteredAndSortedGroups]);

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

            {/* 画质筛选 + 排序 + 健康状态条 */}
            {list.length > 0 && (
              <div className="mb-4 rounded-2xl bg-surface border border-line/80 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2.5">
                <div className="flex flex-wrap items-center gap-1.5">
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
                        // 画质筛选依赖已探测结果：仍在探测中时给出轻微提示
                        if (q.id !== 'all') {
                          const pending = groups.some(
                            (g) => g.items.some((i) => !qualityMap[`${i.sourceKey}:${i.vodId}`])
                          );
                          if (pending) toast('正在补测剩余源画质，稍候即会显示 4K/1080P 结果', 'info');
                        }
                      }}
                      className={cn(
                        'px-2.5 py-1 rounded-full text-xs font-medium transition-colors',
                        qualityTier === q.id
                          ? 'bg-accent text-on-accent'
                          : 'bg-chip text-muted hover:text-content'
                      )}
                    >
                      {q.label}
                    </button>
                  ))}

                  <span className="hidden sm:inline-block h-3.5 w-px bg-line mx-1.5" aria-hidden />
                  <span className="text-xs text-faint mr-1">排序:</span>
                  {(
                    [
                      { id: 'quality', label: '画质优先' },
                      { id: 'speed', label: '速度最快' },
                      { id: 'latest', label: '更新最新' },
                    ] as const
                  ).map((s) => (
                    <button
                      key={s.id}
                      type="button"
                      onClick={() => setSortMode(s.id)}
                      className={cn(
                        'px-2.5 py-1 rounded-full text-xs font-medium transition-colors',
                        sortMode === s.id
                          ? 'bg-accent text-on-accent'
                          : 'bg-chip text-muted hover:text-content'
                      )}
                    >
                      {s.label}
                    </button>
                  ))}
                </div>

                <span className="inline-flex items-center gap-1.5 text-[11px] px-2.5 py-1 rounded-full bg-success/10 text-success tabular-nums">
                  <span className="w-1.5 h-1.5 rounded-full bg-success" />
                  {Math.max(0, selectedSources.length - failures.length)}/{selectedSources.length} 源健康在线
                </span>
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
          <div className="w-[105px] sm:w-[120px] shrink-0 bg-chip animate-pulse" />
          <div className="flex-1 p-2.5 space-y-2">
            <div className="h-4 w-3/4 rounded bg-chip animate-pulse" />
            <div className="h-3 w-1/2 rounded bg-chip animate-pulse" />
            <div className="h-3 w-full rounded bg-chip animate-pulse" />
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
            LibreTV 不内置任何采集站。点击右上角「设置 → 添加 API」，填入一个
            Apple CMS 采集站地址（如 <code className="text-content text-xs font-mono">https://example.com/api.php/provide/vod</code>），
            勾选后即可开始搜索。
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
