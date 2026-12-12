'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { useLiveQuery } from 'dexie-react-hooks';
import { api } from '@/lib/client-api';
import type { SearchResultItem, VideoDetail } from '@/lib/types';
import { buildWatchUrl, cn } from '@/lib/utils';
import { formatRemarks } from '@/lib/remarks';
// 简介类字段兜底清洗：接口已清洗，本地缓存的旧详情仍可能是原始富文本
import { sanitizeVodText } from '@libretv/shared/cms-parser';
import { SmartImage } from './smart-image';
import { useAppStore, resolveSource } from '@/lib/store';
import { useToast } from './toast';
import { useAuth } from './auth';
import {
  addItemToCollection,
  addSearchHistory,
  createCollection,
  getLibraryEntry,
  getProfileCollections,
  getProfileHistory,
  getProfileLibrary,
  MAX_HISTORY,
  removeLibraryEntry,
  restoreLibraryEntry,
  upsertLibraryEntry,
  type LibraryStatus,
} from '@/lib/db';
import { scheduleSync } from '@/lib/sync-client';
import { copyToClipboard } from '@/lib/clipboard';
import { findSeriesNeighbors, isEpisodeSpoilerProtected, parsePeopleTags } from '@/lib/series-link';
import { EmptyState, ErrorState, LoadingState } from './states';
import { useFocusTrap } from './use-focus-trap';
import { Icon } from './icon';

const STATUS_OPTIONS: { key: LibraryStatus; label: string }[] = [
  { key: 'watching', label: '在看' },
  { key: 'wish', label: '想看' },
  { key: 'watched', label: '已看' },
];

/**
 * 详情弹窗：导演/主演直搜、收藏与加入片单、剧透防火墙、同系列串联、剧集列表与复制链接。
 * 未选中影片时直接不挂载内部组件：4 个 useLiveQuery 与 store/详情请求
 * 不应在没有弹窗时后台常驻。
 */
export function DetailModal({ item, onClose }: { item: SearchResultItem | null; onClose: () => void }) {
  if (!item) return null;
  return <DetailModalInner item={item} onClose={onClose} />;
}

function DetailModalInner({ item, onClose }: { item: SearchResultItem; onClose: () => void }) {
  // 精准 selector：整份 useAppStore() 会让弹窗在搜索健康度、测活写回等
  // 任意 store 变化时重渲染（弹窗打开期间尤其明显）
  const imageProxyMode = useAppStore((s) => s.imageProxyMode);
  const customImageProxy = useAppStore((s) => s.customImageProxy);
  const incognitoMode = useAppStore((s) => s.incognitoMode);
  const customAPIs = useAppStore((s) => s.customAPIs);
  const envSources = useAppStore((s) => s.envSources);
  const router = useRouter();
  const { toast } = useToast();
  const { user } = useAuth();
  const profileId = user?.id || 'single-admin';

  const [detail, setDetail] = useState<VideoDetail | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [reversed, setReversed] = useState(false);
  const [posterFailed, setPosterFailed] = useState(false);
  const [colMenuOpen, setColMenuOpen] = useState(false);
  const [newColName, setNewColName] = useState('');
  const [spoilerRevealed, setSpoilerRevealed] = useState(false);
  const abortRef = useRef<AbortController | null>(null);
  const panelRef = useRef<HTMLDivElement>(null);

  useFocusTrap(true, panelRef);

  const libraryEntry = useLiveQuery(
    () => getLibraryEntry(item.sourceKey, item.vodId, profileId),
    [item.sourceKey, item.vodId, profileId]
  );
  const collections = useLiveQuery(() => getProfileCollections(profileId), [profileId], []);
  const allLibrary = useLiveQuery(() => getProfileLibrary(profileId), [profileId], []);
  const allHistory = useLiveQuery(() => getProfileHistory(MAX_HISTORY, profileId), [profileId], []);

  useEffect(() => {
    setPosterFailed(false);
    setColMenuOpen(false);
    setSpoilerRevealed(false);
  }, [item.pic, item.vodId, imageProxyMode, customImageProxy]);

  useEffect(() => {
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prev;
    };
  }, []);

  useEffect(() => {
    if (item.isPrivate && item.directPlayUrl) {
      setLoading(false);
      setError('');
      setDetail({
        episodes: [item.directPlayUrl],
        videoInfo: {
          title: item.name,
          cover: item.pic,
          typeName: item.typeName || '私人 NAS',
          year: item.year,
          remarks: item.remarks,
          sourceKey: item.sourceKey,
          sourceName: item.sourceName,
        },
      });
      return;
    }
    const source = resolveSource({ customAPIs, envSources }, item.sourceKey, {
      url: item.sourceUrl,
      name: item.sourceName,
    });
    if (!source) {
      setError('点播源配置不存在（可能已被删除），请在设置中重新添加');
      return;
    }
    setLoading(true);
    setError('');
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    api
      .detail(item.vodId, source, controller.signal)
      .then((d) => setDetail(d))
      .catch((err) => {
        if (err instanceof DOMException && err.name === 'AbortError') return;
        setError(err instanceof Error ? err.message : '获取详情失败');
      })
      .finally(() => setLoading(false));
    return () => controller.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [item]);

  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [onClose]);

  const seriesNeighbors = useMemo(() => {
    const candidates = [
      ...allLibrary.map((l) => ({
        sourceKey: l.sourceKey,
        vodId: l.vodId,
        title: l.title,
        pic: l.pic,
        sourceUrl: l.sourceUrl,
        year: l.year,
      })),
      ...allHistory.map((h) => ({
        sourceKey: h.sourceKey,
        vodId: h.vodId,
        title: h.title,
        pic: h.pic,
        sourceUrl: h.sourceUrl,
      })),
    ];
    return findSeriesNeighbors(item.name, candidates, item.vodId);
  }, [item, allLibrary, allHistory]);

  const episodes = detail ? (reversed ? [...detail.episodes].reverse() : detail.episodes) : [];
  const info = detail?.videoInfo;
  // 渲染与入库共用同一份清洗结果，避免两处口径不一致
  const desc = sanitizeVodText(info?.desc);
  const directors = parsePeopleTags(sanitizeVodText(info?.director));
  const actors = parsePeopleTags(sanitizeVodText(info?.actor));
  const antiSpoilerEnabled = Boolean(libraryEntry?.status === 'watching' && (libraryEntry.antiSpoiler ?? true));
  const watchedEp = libraryEntry?.watchedEpisode ?? 0;

  const play = (index: number) => {
    if (!detail || !detail.episodes[index]) return;
    if (!incognitoMode) addSearchHistory(item.name).catch(() => {});
    router.push(
      buildWatchUrl({
        sourceKey: item.sourceKey,
        vodId: item.vodId,
        index,
        title: item.name,
        sourceUrl: item.sourceUrl,
      })
    );
  };

  const copyLinks = async () => {
    if (!detail) return;
    const ok = await copyToClipboard(detail.episodes.join('\n'));
    if (ok) toast('播放链接已复制', 'success');
    else toast('复制失败，请检查浏览器权限', 'error');
  };

  const handleToggleLibrary = async (status: LibraryStatus) => {
    if (libraryEntry?.status === status) {
      const removed = await removeLibraryEntry(item.sourceKey, item.vodId, profileId);
      scheduleSync(profileId);
      if (removed) {
        toast(`已从片库移除「${item.name}」`, 'info', {
          duration: 5000,
          action: {
            label: '撤销',
            onClick: () => {
              void restoreLibraryEntry(removed).then(() => scheduleSync(profileId));
            },
          },
        });
      }
      return;
    }

    await upsertLibraryEntry({
      profileId,
      sourceKey: item.sourceKey,
      sourceUrl: item.sourceUrl,
      vodId: item.vodId,
      title: item.name,
      pic: info?.cover || item.pic,
      typeName: info?.typeName || item.typeName,
      year: info?.year || item.year,
      area: info?.area || item.area,
      director: sanitizeVodText(info?.director),
      actor: sanitizeVodText(info?.actor),
      desc,
      status,
      totalEpisodes: detail?.episodes.length ?? libraryEntry?.totalEpisodes ?? 1,
      watchedEpisode: libraryEntry?.watchedEpisode ?? 0,
      latestEpisode: detail?.episodes.length ?? libraryEntry?.latestEpisode ?? 1,
    });
    scheduleSync(profileId);
    const label = STATUS_OPTIONS.find((s) => s.key === status)?.label || status;
    toast(`已标记为「${label}」`, 'success');
  };

  const handleToggleAntiSpoiler = async () => {
    if (!libraryEntry) return;
    const next = !antiSpoilerEnabled;
    await upsertLibraryEntry({ ...libraryEntry, antiSpoiler: next });
    scheduleSync(profileId);
    toast(next ? '已开启剧透防火墙' : '已关闭剧透防火墙', 'info');
  };

  const handleSearchPerson = (name: string) => {
    onClose();
    router.push(`/?s=${encodeURIComponent(name)}`);
  };

  const remarks = formatRemarks(sanitizeVodText(info?.remarks));
  const metaChips = [info?.typeName, info?.year, info?.area, remarks].filter(Boolean) as string[];

  return (
    <div
      className="fixed inset-0 z-[60] flex items-end sm:items-start justify-center sm:overflow-y-auto bg-black/35 backdrop-blur-sm sm:py-10 px-0 sm:px-4 animate-fade-in"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        ref={panelRef}
        tabIndex={-1}
        className="bg-surface border border-line/80 rounded-t-2xl sm:rounded-2xl w-full max-w-3xl shadow-2xl animate-slide-up outline-none max-h-[92dvh] sm:max-h-none flex flex-col"
        role="dialog"
        aria-modal="true"
        aria-label={`${item.name} 详情`}
      >
        <div className="flex items-start justify-between gap-4 p-5 pb-3 border-b border-line shrink-0">
          <div className="min-w-0">
            <h2 className="font-display text-xl font-bold text-content break-words">{item.name}</h2>
            <div className="flex flex-wrap items-center gap-2 mt-1 text-xs text-faint">
              <span>{item.sourceName}</span>
              {metaChips.map((chip) => (
                <span key={chip} className="px-2 py-0.5 rounded-full bg-chip text-muted">
                  {chip}
                </span>
              ))}
            </div>
          </div>
          <button
            className="p-1.5 rounded-full text-muted hover:text-content hover:bg-hover shrink-0"
            onClick={onClose}
            aria-label="关闭"
          >
            <Icon name="close" className="w-5 h-5" />
          </button>
        </div>

        <div className="p-5 pt-4 pb-[calc(1.25rem_+_env(safe-area-inset-bottom))] sm:pb-5 flex-1 min-h-0 overflow-y-auto overscroll-contain scrollbar-thin space-y-5">
          {loading && <LoadingState label="正在获取剧集信息..." />}

          {!loading && error && <ErrorState message={error || '获取失败'} />}

          {!loading && !error && detail && (
            <>
              <div className="flex gap-4">
                {(info?.cover || item.pic) && !posterFailed && (
                  <SmartImage
                    url={info?.cover || item.pic || ''}
                    mode={imageProxyMode}
                    customProxy={customImageProxy}
                    alt={item.name}
                    className="w-24 sm:w-32 aspect-[2/3] object-cover rounded-[12px] bg-chip shrink-0 self-start shadow-[0_6px_20px_rgba(17,19,21,0.08)]"
                    loading="eager"
                    onExhausted={() => setPosterFailed(true)}
                  />
                )}
                <div className="min-w-0 flex-1 space-y-3">
                  {/* 片库状态一键切换 + 加入片单 */}
                  <div className="flex flex-wrap items-center gap-1.5 relative">
                    {STATUS_OPTIONS.map((opt) => {
                      const active = libraryEntry?.status === opt.key;
                      return (
                        <button
                          key={opt.key}
                          type="button"
                          onClick={() => void handleToggleLibrary(opt.key)}
                          className={cn(
                            'px-3 py-1 rounded-full text-xs font-medium transition-colors',
                            active
                              ? 'bg-accent text-on-accent'
                              : 'bg-chip text-muted hover:text-content'
                          )}
                        >
                          {active ? `✓ ${opt.label}` : opt.label}
                        </button>
                      );
                    })}

                    <div className="relative">
                      <button
                        type="button"
                        onClick={() => setColMenuOpen((v) => !v)}
                        className="px-3 py-1 rounded-full text-xs font-medium bg-chip text-muted hover:text-content transition-colors"
                      >
                        + 加入片单
                      </button>
                      {colMenuOpen && (
                        <div className="absolute left-0 top-full mt-1.5 w-56 rounded-2xl bg-surface-raised border border-line shadow-xl p-2.5 z-20 space-y-2">
                          {collections.length > 0 && (
                            <div className="max-h-36 overflow-y-auto space-y-1">
                              {collections.map((col) => {
                                const exists = col.items.some(
                                  (x) => x.sourceKey === item.sourceKey && x.vodId === item.vodId
                                );
                                return (
                                  <button
                                    key={col.id}
                                    type="button"
                                    onClick={async () => {
                                      await addItemToCollection(col.id, {
                                        sourceKey: item.sourceKey,
                                        sourceUrl: item.sourceUrl,
                                        vodId: item.vodId,
                                        title: item.name,
                                        pic: info?.cover || item.pic,
                                        typeName: info?.typeName || item.typeName,
                                        year: info?.year || item.year,
                                      });
                                      scheduleSync(profileId);
                                      setColMenuOpen(false);
                                      toast(`已加入片单「${col.name}」`, 'success');
                                    }}
                                    className="w-full text-left px-2.5 py-1.5 rounded-lg text-xs hover:bg-hover flex items-center justify-between"
                                  >
                                    <span className="truncate">{col.name}</span>
                                    {exists && <span className="text-faint">已加入</span>}
                                  </button>
                                );
                              })}
                            </div>
                          )}
                          <form
                            onSubmit={async (e) => {
                              e.preventDefault();
                              if (!newColName.trim()) return;
                              const created = await createCollection(newColName, undefined, profileId);
                              await addItemToCollection(created.id, {
                                sourceKey: item.sourceKey,
                                sourceUrl: item.sourceUrl,
                                vodId: item.vodId,
                                title: item.name,
                                pic: info?.cover || item.pic,
                                typeName: info?.typeName || item.typeName,
                                year: info?.year || item.year,
                              });
                              scheduleSync(profileId);
                              setNewColName('');
                              setColMenuOpen(false);
                              toast(`已创建片单「${created.name}」并加入`, 'success');
                            }}
                            className="flex items-center gap-1 pt-1 border-t border-line/70"
                          >
                            <input
                              className="input flex-1 text-xs py-1"
                              placeholder="新建片单..."
                              value={newColName}
                              onChange={(e) => setNewColName(e.target.value)}
                            />
                            <button type="submit" className="btn-primary btn-sm rounded-full !px-2.5">
                              +
                            </button>
                          </form>
                        </div>
                      )}
                    </div>
                  </div>

                  {/* 导演 & 主演可点击标签 */}
                  {(directors.length > 0 || actors.length > 0) && (
                    <div className="space-y-1.5 text-xs">
                      {directors.length > 0 && (
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="text-faint">导演</span>
                          {directors.map((d) => (
                            <button
                              key={d}
                              type="button"
                              onClick={() => handleSearchPerson(d)}
                              className="px-2 py-0.5 rounded-full bg-chip text-content hover:bg-hover transition-colors"
                              title={`搜索导演「${d}」的作品`}
                            >
                              {d}
                            </button>
                          ))}
                        </div>
                      )}
                      {actors.length > 0 && (
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="text-faint">主演</span>
                          {actors.map((a) => (
                            <button
                              key={a}
                              type="button"
                              onClick={() => handleSearchPerson(a)}
                              className="px-2 py-0.5 rounded-full bg-chip text-content hover:bg-hover transition-colors"
                              title={`搜索演员「${a}」的作品`}
                            >
                              {a}
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  )}

                  {/* 简介（支持剧透防火墙轻度模糊） */}
                  {desc && (
                    <p
                      onClick={() => antiSpoilerEnabled && setSpoilerRevealed((v) => !v)}
                      className={cn(
                        'text-sm text-muted leading-relaxed line-clamp-3 transition-all',
                        antiSpoilerEnabled &&
                          !spoilerRevealed &&
                          'blur-[3px] hover:blur-none cursor-pointer select-none'
                      )}
                      title={antiSpoilerEnabled && !spoilerRevealed ? '剧透防火墙已开启：悬停或点击显露简介' : undefined}
                    >
                      {desc}
                    </p>
                  )}
                </div>
              </div>

              {/* 同系列宇宙串联 */}
              {(seriesNeighbors.prev || seriesNeighbors.next) && (
                <div className="rounded-2xl bg-chip/60 border border-line/70 p-3 flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-medium text-muted">同系列串联</span>
                  <div className="flex flex-wrap items-center gap-2">
                    {seriesNeighbors.prev && (
                      <Link
                        href={buildWatchUrl({
                          sourceKey: seriesNeighbors.prev.sourceKey,
                          sourceUrl: seriesNeighbors.prev.sourceUrl,
                          vodId: seriesNeighbors.prev.vodId,
                          index: 0,
                          title: seriesNeighbors.prev.title,
                        })}
                        onClick={onClose}
                        className="btn-ghost btn-sm rounded-full text-xs"
                      >
                        ← 上一部：{seriesNeighbors.prev.title}
                      </Link>
                    )}
                    {seriesNeighbors.next && (
                      <Link
                        href={buildWatchUrl({
                          sourceKey: seriesNeighbors.next.sourceKey,
                          sourceUrl: seriesNeighbors.next.sourceUrl,
                          vodId: seriesNeighbors.next.vodId,
                          index: 0,
                          title: seriesNeighbors.next.title,
                        })}
                        onClick={onClose}
                        className="btn-primary btn-sm rounded-full text-xs"
                      >
                        下一部：{seriesNeighbors.next.title} →
                      </Link>
                    )}
                  </div>
                </div>
              )}

              {episodes.length > 0 ? (
                <div>
                  <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
                    <div className="flex items-center gap-2">
                      <button
                        className="btn-ghost btn-sm rounded-full"
                        onClick={() => setReversed((v) => !v)}
                        aria-label={reversed ? '切换为正序排列' : '切换为倒序排列'}
                      >
                        <Icon
                          name="arrowDown"
                          className={cn('w-3.5 h-3.5 transition-transform', reversed && 'rotate-180')}
                        />
                        {reversed ? '正序排列' : '倒序排列'}
                      </button>
                      <span className="text-sm text-faint tabular-nums">共 {episodes.length} 集</span>
                      {libraryEntry?.status === 'watching' && (
                        <button
                          type="button"
                          onClick={() => void handleToggleAntiSpoiler()}
                          className={cn(
                            'px-2.5 py-1 rounded-full text-xs transition-colors',
                            antiSpoilerEnabled
                              ? 'bg-accent text-on-accent'
                              : 'bg-chip text-muted hover:text-content'
                          )}
                          title="开启后轻度模糊未看集数"
                        >
                          {antiSpoilerEnabled ? '防剧透已开' : '防剧透已关'}
                        </button>
                      )}
                    </div>
                    <button className="btn-primary btn-sm rounded-full" onClick={copyLinks}>
                      复制链接
                    </button>
                  </div>
                  <div className="grid grid-cols-4 sm:grid-cols-5 md:grid-cols-7 gap-2 max-h-[36vh] overflow-y-auto scrollbar-thin pr-1">
                    {episodes.map((_, i) => {
                      const realIndex = reversed ? detail.episodes.length - 1 - i : i;
                      const blurred = isEpisodeSpoilerProtected(realIndex, watchedEp, antiSpoilerEnabled);
                      return (
                        <button
                          key={realIndex}
                          className={cn(
                            'btn-ghost btn-sm !px-1 text-center tabular-nums transition-all',
                            blurred && 'blur-[2.5px] hover:blur-none focus-visible:blur-none'
                          )}
                          onClick={() => play(realIndex)}
                        >
                          {realIndex + 1}
                        </button>
                      );
                    })}
                  </div>
                </div>
              ) : (
                <EmptyState
                  icon="alert"
                  title="未找到播放资源"
                  description="该视频可能暂时无法播放，请尝试其他视频"
                />
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
