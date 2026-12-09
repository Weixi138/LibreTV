'use client';

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useLiveQuery } from 'dexie-react-hooks';
import { Header } from '@/components/header';
import { SiteFooter } from '@/components/site-footer';
import { SmartImage } from '@/components/smart-image';
import { Icon } from '@/components/icon';
import { useAuth } from '@/components/auth';
import { useToast } from '@/components/toast';
import { LibraryStatsModal, computeWatchStats } from '@/components/library-stats-modal';
import {
  createCollection,
  getProfileBookmarks,
  getProfileCollections,
  getProfileHistory,
  getProfileLibrary,
  MAX_HISTORY,
  removeBookmark,
  removeCollection,
  removeItemFromCollection,
  removeLibraryEntry,
  restoreBookmark,
  restoreCollection,
  restoreLibraryEntry,
  updateCollection,
  upsertLibraryEntry,
  type BookmarkEntry,
  type CollectionEntry,
  type LibraryEntry,
  type LibraryStatus,
} from '@/lib/db';
import { probeWatchingUpdates } from '@/lib/library-updates';
import { showLiveActivity } from '@/lib/live-activity';
import { scheduleSync, syncNow } from '@/lib/sync-client';
import { resolveSource, useAppStore } from '@/lib/store';
import { useShallow } from 'zustand/react/shallow';
import { copyToClipboard } from '@/lib/clipboard';
import { buildWatchUrl, cn, formatRelativeTime, formatTime } from '@/lib/utils';

type LibraryTab = LibraryStatus | 'collections' | 'bookmarks';

const STATUS_LABELS: Record<LibraryStatus, string> = {
  watching: '在看',
  wish: '想看',
  watched: '已看',
};

export default function LibraryPage() {
  const { user, verified } = useAuth();
  const { toast } = useToast();
  // 按需订阅：整份 useAppStore() 会在任意 store 变化时重渲染整个片库页
  const store = useAppStore(
    useShallow((s) => ({
      customAPIs: s.customAPIs,
      envSources: s.envSources,
      imageProxyMode: s.imageProxyMode,
      customImageProxy: s.customImageProxy,
    }))
  );
  const profileId = user?.id || 'single-admin';

  const [tab, setTab] = useState<LibraryTab>('watching');
  const [statsOpen, setStatsOpen] = useState(false);
  const [editingEntry, setEditingEntry] = useState<LibraryEntry | null>(null);
  const [newColName, setNewColName] = useState('');
  const [newColOpen, setNewColOpen] = useState(false);
  const [selectedColId, setSelectedColId] = useState<string | null>(null);
  const [renamingColId, setRenamingColId] = useState<string | null>(null);
  const [renameText, setRenameText] = useState('');
  const [shareTarget, setShareTarget] = useState<CollectionEntry | null>(null);
  const [sharePassword, setSharePassword] = useState('');
  const [sharing, setSharing] = useState(false);
  const [syncing, setSyncing] = useState(false);

  const library = useLiveQuery(() => getProfileLibrary(profileId), [profileId], []);
  const collections = useLiveQuery(() => getProfileCollections(profileId), [profileId], []);
  const bookmarks = useLiveQuery(() => getProfileBookmarks(profileId), [profileId], []);
  const history = useLiveQuery(() => getProfileHistory(MAX_HISTORY, profileId), [profileId], []);

  const watchingList = useMemo(
    () =>
      library
        .filter((x) => x.status === 'watching')
        .sort((a, b) => Number(Boolean(b.hasUpdate)) - Number(Boolean(a.hasUpdate)) || b.updatedAt - a.updatedAt),
    [library]
  );
  const wishList = useMemo(() => library.filter((x) => x.status === 'wish'), [library]);
  const watchedList = useMemo(() => library.filter((x) => x.status === 'watched'), [library]);

  const stats = useMemo(
    () => computeWatchStats(history, library, bookmarks),
    [history, library, bookmarks]
  );

  // 静默探测「在看」剧集新集数（30 分钟冷却，并发上限 2）
  useEffect(() => {
    if (!verified || watchingList.length === 0) return;
    const controller = new AbortController();
    probeWatchingUpdates(
      watchingList,
      (entry) =>
        resolveSource(store, entry.sourceKey, {
          url: entry.sourceUrl,
          name: entry.sourceKey,
        }),
      controller.signal
    )
      .then((updated) => {
        if (updated.length > 0) {
          scheduleSync(profileId);
          // 超级岛：追更结果（手机顶部轻提示，不打断片库浏览）
          showLiveActivity({
            id: 'library-update',
            kind: 'update',
            title: '追更提醒',
            detail: `${updated.length} 部在看剧集有新集数：${updated
              .slice(0, 2)
              .map((u) => u.title)
              .join('、')}${updated.length > 2 ? ' 等' : ''}`,
            actionUrl: '/library',
            actionLabel: '查看片库',
            autoHideMs: 6000,
          });
          const notify = useAppStore.getState().notifySettings;
          if (notify.enabled) {
            const summary = updated.map((u) => `${u.title} 更新至第 ${u.latestEpisode} 集`).join('；');
            void fetch('/api/notify', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                channel: notify.channel,
                title: 'LibreTV 追更提醒',
                message: summary,
                telegramBotToken: notify.telegramBotToken,
                telegramChatId: notify.telegramChatId,
                barkUrl: notify.barkUrl,
                wecomWebhook: notify.wecomWebhook,
              }),
            }).catch(() => {});
          }
        }
      })
      .catch(() => {});
    return () => controller.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [verified, watchingList.length, profileId]);

  const handleManualSync = async () => {
    setSyncing(true);
    const res = await syncNow(profileId);
    setSyncing(false);
    if (res) toast('已与服务端完成多端同步', 'success');
    else toast('同步失败，请检查登录状态', 'error');
  };

  const handleRemoveEntry = async (entry: LibraryEntry) => {
    const removed = await removeLibraryEntry(entry.sourceKey, entry.vodId, profileId);
    if (!removed) return;
    scheduleSync(profileId);
    toast(`已从片库移除「${entry.title}」`, 'info', {
      duration: 5000,
      action: {
        label: '撤销',
        onClick: () => {
          void restoreLibraryEntry(removed).then(() => scheduleSync(profileId));
        },
      },
    });
  };

  const handleCreateCollection = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newColName.trim()) return;
    const created = await createCollection(newColName, undefined, profileId);
    setNewColName('');
    setNewColOpen(false);
    setSelectedColId(created.id);
    scheduleSync(profileId);
    toast(`已创建片单「${created.name}」`, 'success');
  };

  const handleRemoveCollection = async (col: CollectionEntry) => {
    const removed = await removeCollection(col.id);
    if (!removed) return;
    if (selectedColId === col.id) setSelectedColId(null);
    scheduleSync(profileId);
    toast(`已删除片单「${col.name}」`, 'info', {
      duration: 5000,
      action: {
        label: '撤销',
        onClick: () => {
          void restoreCollection(removed).then(() => scheduleSync(profileId));
        },
      },
    });
  };

  const handleRemoveBookmark = async (bm: BookmarkEntry) => {
    const removed = await removeBookmark(bm.id);
    if (!removed) return;
    scheduleSync(profileId);
    toast('已删除该条影记', 'info', {
      duration: 5000,
      action: {
        label: '撤销',
        onClick: () => {
          void restoreBookmark(removed).then(() => scheduleSync(profileId));
        },
      },
    });
  };

  const handleGenerateShare = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!shareTarget) return;
    setSharing(true);
    try {
      const res = await fetch('/api/share', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          token: shareTarget.shareToken,
          name: shareTarget.name,
          description: shareTarget.description,
          items: shareTarget.items,
          password: sharePassword.trim() || undefined,
        }),
      });
      const json = (await res.json()) as { success?: boolean; token?: string; hasPassword?: boolean; error?: string };
      if (!res.ok || !json.token) {
        toast(json.error || '生成分享链接失败', 'error');
        return;
      }
      await updateCollection(shareTarget.id, {
        shareToken: json.token,
        shareHasPassword: Boolean(json.hasPassword),
      });
      scheduleSync(profileId);
      const shareUrl = `${window.location.origin}/share/${json.token}`;
      await copyToClipboard(shareUrl);
      toast('分享链接已生成并复制到剪贴板', 'success');
      setShareTarget(null);
      setSharePassword('');
    } catch {
      toast('生成分享链接失败', 'error');
    } finally {
      setSharing(false);
    }
  };

  const activeItems = tab === 'watching' ? watchingList : tab === 'wish' ? wishList : watchedList;
  const selectedCollection = collections.find((c) => c.id === selectedColId) ?? collections[0] ?? null;

  return (
    <div className="min-h-screen flex flex-col">
      <Header />
      <main className="flex-1 max-w-[1160px] w-full mx-auto px-4 sm:px-6 lg:px-8 py-6 pb-24 md:pb-12 space-y-6">
        {/* 标题与轻量操作 */}
        <div className="flex flex-wrap items-end justify-between gap-3">
          <h1 className="font-display text-3xl sm:text-4xl font-bold tracking-tight text-content">
            我的片库
          </h1>
          <div className="flex items-center gap-2">
            {verified && (
              <button
                className="btn-ghost btn-sm rounded-full"
                disabled={syncing}
                onClick={() => void handleManualSync()}
              >
                <Icon name="refresh" className={cn('w-3.5 h-3.5', syncing && 'animate-spin')} />
                <span>{syncing ? '同步中' : '多端同步'}</span>
              </button>
            )}
            <Link href="/discover" className="btn-ghost btn-sm rounded-full">
              去分类找片
            </Link>
          </div>
        </div>

        {/* 无框状态 Tab + 右侧月度观影统计 */}
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-line/80 pb-0.5">
          <nav className="flex items-center gap-5 sm:gap-7 overflow-x-auto scrollbar-none" aria-label="片库分类">
            {(
              [
                { key: 'watching', label: `在看 (${watchingList.length})` },
                { key: 'wish', label: `想看 (${wishList.length})` },
                { key: 'watched', label: `已看 (${watchedList.length})` },
                { key: 'collections', label: `片单 (${collections.length})` },
                { key: 'bookmarks', label: `影记 (${bookmarks.length})` },
              ] as { key: LibraryTab; label: string }[]
            ).map((t) => {
              const active = tab === t.key;
              return (
                <button
                  key={t.key}
                  onClick={() => setTab(t.key)}
                  className={cn(
                    'pb-3 text-sm whitespace-nowrap transition-colors border-b-2 -mb-[2px]',
                    active
                      ? 'border-content font-semibold text-content'
                      : 'border-transparent text-muted hover:text-content'
                  )}
                >
                  {t.label}
                </button>
              );
            })}
          </nav>

          <button
            onClick={() => setStatsOpen(true)}
            className="pb-3 text-xs sm:text-sm text-muted hover:text-content transition-colors flex items-center gap-3 tabular-nums"
            title="查看详细观影统计与 AI 口味报告"
          >
            <span>本月观影 {stats.monthlyHours} 小时</span>
            <span>完成 {stats.monthlyWatchedCount} 部</span>
          </button>
        </div>

        {/* 1. 在看 / 想看 / 已看 海报墙 */}
        {(tab === 'watching' || tab === 'wish' || tab === 'watched') && (
          <>
            {activeItems.length > 0 ? (
              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-x-5 gap-y-7">
                {activeItems.map((item) => (
                  <div key={item.id} className="group">
                    <div className="relative aspect-[2/3] rounded-[12px] overflow-hidden bg-chip shadow-[0_6px_20px_rgba(17,19,21,0.08)] group-hover:shadow-[0_12px_28px_rgba(17,19,21,0.14)] group-hover:-translate-y-0.5 transition-all">
                      <Link
                        href={buildWatchUrl({
                          sourceKey: item.sourceKey,
                          sourceUrl: item.sourceUrl,
                          vodId: item.vodId,
                          index: item.watchedEpisode || 0,
                          title: item.title,
                        })}
                        className="block w-full h-full"
                      >
                        {item.pic ? (
                          <SmartImage
                            url={item.pic}
                            mode={store.imageProxyMode}
                            customProxy={store.customImageProxy}
                            alt={item.title}
                            className="w-full h-full object-cover"
                          />
                        ) : (
                          <div className="w-full h-full flex items-center justify-center text-faint">
                            <Icon name="playSolid" className="w-8 h-8 opacity-40" />
                          </div>
                        )}
                      </Link>

                      {/* 追剧新集胶囊：克制深墨黑 */}
                      {item.status === 'watching' && item.hasUpdate && item.latestEpisode > 0 && (
                        <div className="absolute bottom-2.5 left-2.5 pointer-events-none px-2.5 py-1 rounded-full bg-[#111315]/85 text-white text-[11px] font-medium backdrop-blur-sm tabular-nums">
                          更新至第 {item.latestEpisode} 集
                        </div>
                      )}

                      {/* 悬停轻量编辑与移除 */}
                      <div className="absolute top-2 right-2 flex items-center gap-1 opacity-0 group-hover:opacity-100 focus-within:opacity-100 transition-opacity">
                        <button
                          type="button"
                          onClick={() => setEditingEntry(item)}
                          className="p-1.5 rounded-full bg-black/65 text-white hover:bg-black/85 backdrop-blur-sm"
                          aria-label={`管理 ${item.title}`}
                          title="状态 / 评分 / 笔记"
                        >
                          <Icon name="edit" className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleRemoveEntry(item)}
                          className="p-1.5 rounded-full bg-black/65 text-white hover:bg-black/85 backdrop-blur-sm"
                          aria-label={`移除 ${item.title}`}
                          title="从片库移除"
                        >
                          <Icon name="trash" className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>

                    <div className="mt-2 flex items-baseline justify-between gap-2">
                      <Link
                        href={buildWatchUrl({
                          sourceKey: item.sourceKey,
                          sourceUrl: item.sourceUrl,
                          vodId: item.vodId,
                          index: item.watchedEpisode || 0,
                          title: item.title,
                        })}
                        className="text-sm font-medium text-content truncate hover:underline"
                      >
                        {item.title}
                      </Link>
                      {item.rating ? (
                        <span className="text-sm font-semibold text-rating tabular-nums shrink-0">
                          {item.rating.toFixed(1)}
                        </span>
                      ) : item.totalEpisodes > 1 ? (
                        <span className="text-xs text-muted tabular-nums shrink-0">
                          第 {String((item.watchedEpisode || 0) + 1).padStart(2, '0')} 集
                        </span>
                      ) : null}
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <div className="rounded-2xl bg-surface border border-line/80 p-12 text-center">
                <Icon name="clock" className="w-8 h-8 mx-auto text-faint mb-3" />
                <p className="text-sm font-medium text-content">
                  「{STATUS_LABELS[tab]}」列表还是空的
                </p>
                <p className="text-xs text-muted mt-1 mb-4">
                  在影片详情或播放页可一键加入在看、想看或已看
                </p>
                <Link href="/discover" className="btn-primary btn-sm rounded-full">
                  去发现好片
                </Link>
              </div>
            )}
          </>
        )}

        {/* 2. 自定义片单 */}
        {tab === 'collections' && (
          <div className="space-y-6">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2">
                {collections.map((c) => (
                  <button
                    key={c.id}
                    onClick={() => setSelectedColId(c.id)}
                    className={cn(
                      'px-3.5 py-1.5 rounded-full text-xs font-medium transition-colors',
                      selectedCollection?.id === c.id
                        ? 'bg-accent text-on-accent'
                        : 'bg-chip text-muted hover:text-content'
                    )}
                  >
                    {c.name} ({c.items.length})
                  </button>
                ))}
                <button
                  onClick={() => setNewColOpen((v) => !v)}
                  className="btn-ghost btn-sm rounded-full"
                >
                  <Icon name="plus" className="w-3.5 h-3.5" />
                  <span>新建片单</span>
                </button>
              </div>
            </div>

            {newColOpen && (
              <form
                onSubmit={handleCreateCollection}
                className="flex flex-wrap items-center gap-2 rounded-2xl bg-surface border border-line p-3 max-w-md"
              >
                <input
                  className="input flex-1 text-sm"
                  placeholder="输入片单名称，如「周末治愈系」"
                  value={newColName}
                  onChange={(e) => setNewColName(e.target.value)}
                  autoFocus
                />
                <button type="submit" className="btn-primary btn-sm rounded-full">
                  创建
                </button>
                <button
                  type="button"
                  className="btn-ghost btn-sm rounded-full"
                  onClick={() => setNewColOpen(false)}
                >
                  取消
                </button>
              </form>
            )}

            {selectedCollection ? (
              <div className="space-y-5">
                <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-surface border border-line/80 p-4">
                  <div className="min-w-0">
                    {renamingColId === selectedCollection.id ? (
                      <form
                        onSubmit={async (e) => {
                          e.preventDefault();
                          if (renameText.trim()) {
                            await updateCollection(selectedCollection.id, { name: renameText.trim() });
                            scheduleSync(profileId);
                          }
                          setRenamingColId(null);
                        }}
                        className="flex items-center gap-2"
                      >
                        <input
                          className="input text-sm"
                          value={renameText}
                          onChange={(e) => setRenameText(e.target.value)}
                          autoFocus
                        />
                        <button type="submit" className="btn-primary btn-sm rounded-full">
                          保存
                        </button>
                      </form>
                    ) : (
                      <>
                        <h2 className="text-base font-semibold text-content">{selectedCollection.name}</h2>
                        <p className="text-xs text-muted mt-0.5">
                          共 {selectedCollection.items.length} 部影片
                          {selectedCollection.shareToken && ' · 已生成分享链接'}
                        </p>
                      </>
                    )}
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      className="btn-ghost btn-sm rounded-full"
                      onClick={() => {
                        setRenamingColId(selectedCollection.id);
                        setRenameText(selectedCollection.name);
                      }}
                    >
                      重命名
                    </button>
                    <button
                      className="btn-primary btn-sm rounded-full"
                      onClick={() => setShareTarget(selectedCollection)}
                    >
                      <Icon name="link" className="w-3.5 h-3.5" />
                      <span>分享片单</span>
                    </button>
                    <button
                      className="btn-ghost btn-sm rounded-full text-muted hover:text-danger-solid"
                      onClick={() => void handleRemoveCollection(selectedCollection)}
                    >
                      删除
                    </button>
                  </div>
                </div>

                {selectedCollection.items.length > 0 ? (
                  <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-x-5 gap-y-7">
                    {selectedCollection.items.map((item) => (
                      <div key={`${item.sourceKey}_${item.vodId}`} className="group">
                        <div className="relative aspect-[2/3] rounded-[12px] overflow-hidden bg-chip shadow-[0_6px_20px_rgba(17,19,21,0.08)]">
                          <Link
                            href={buildWatchUrl({
                              sourceKey: item.sourceKey,
                              sourceUrl: item.sourceUrl,
                              vodId: item.vodId,
                              index: 0,
                              title: item.title,
                            })}
                            className="block w-full h-full"
                          >
                            {item.pic ? (
                              <SmartImage
                                url={item.pic}
                                mode={store.imageProxyMode}
                                customProxy={store.customImageProxy}
                                alt={item.title}
                                className="w-full h-full object-cover"
                              />
                            ) : (
                              <div className="w-full h-full flex items-center justify-center text-faint">
                                <Icon name="playSolid" className="w-8 h-8 opacity-40" />
                              </div>
                            )}
                          </Link>
                          <button
                            type="button"
                            onClick={async () => {
                              await removeItemFromCollection(selectedCollection.id, item.sourceKey, item.vodId);
                              scheduleSync(profileId);
                              toast(`已从「${selectedCollection.name}」移除`, 'info');
                            }}
                            className="absolute top-2 right-2 p-1.5 rounded-full bg-black/65 text-white opacity-0 group-hover:opacity-100 transition-opacity"
                            aria-label={`从片单移除 ${item.title}`}
                          >
                            <Icon name="close" className="w-3.5 h-3.5" />
                          </button>
                        </div>
                        <div className="mt-2 text-sm font-medium text-content truncate">{item.title}</div>
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className="rounded-2xl bg-surface border border-line/80 p-10 text-center">
                    <p className="text-sm text-muted">片单暂无影片，可在影片详情页点击「加入片单」</p>
                  </div>
                )}
              </div>
            ) : (
              <div className="rounded-2xl bg-surface border border-line/80 p-12 text-center">
                <p className="text-sm font-medium text-content">还没有自定义片单</p>
                <p className="text-xs text-muted mt-1 mb-4">创建片单整理你喜欢的专题，并支持加密分享给朋友</p>
                <button onClick={() => setNewColOpen(true)} className="btn-primary btn-sm rounded-full">
                  创建第一个片单
                </button>
              </div>
            )}
          </div>
        )}

        {/* 3. 高光影记画册 */}
        {tab === 'bookmarks' && (
          <>
            {bookmarks.length > 0 ? (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5">
                {bookmarks.map((bm) => (
                  <div
                    key={bm.id}
                    className="group rounded-2xl bg-surface border border-line/80 overflow-hidden shadow-[0_6px_20px_rgba(17,19,21,0.05)] hover:shadow-[0_12px_28px_rgba(17,19,21,0.1)] transition-all flex flex-col"
                  >
                    <Link
                      href={`${buildWatchUrl({
                        sourceKey: bm.sourceKey,
                        sourceUrl: bm.sourceUrl,
                        vodId: bm.vodId,
                        index: bm.episodeIndex,
                        title: bm.title,
                      })}&position=${Math.floor(bm.timeSeconds)}`}
                      className="relative aspect-video bg-black/90 block overflow-hidden"
                    >
                      {bm.screenshotDataUrl ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img
                          src={bm.screenshotDataUrl}
                          alt={`${bm.title} 高光截帧`}
                          className="w-full h-full object-cover group-hover:scale-[1.02] transition-transform duration-300"
                        />
                      ) : (
                        <div className="w-full h-full flex items-center justify-center text-white/40">
                          <Icon name="playSolid" className="w-8 h-8" />
                        </div>
                      )}
                      <div className="absolute bottom-2.5 left-2.5 px-2.5 py-1 rounded-full bg-[#111315]/80 text-white text-[11px] font-medium tabular-nums backdrop-blur-sm">
                        第 {bm.episodeIndex + 1} 集 · {formatTime(bm.timeSeconds)}
                      </div>
                    </Link>

                    <div className="p-4 flex-1 flex flex-col justify-between gap-3">
                      <div className="space-y-1.5">
                        <div className="flex items-start justify-between gap-2">
                          <h3 className="text-sm font-semibold text-content truncate">{bm.title}</h3>
                          <button
                            type="button"
                            onClick={() => void handleRemoveBookmark(bm)}
                            className="p-1 rounded-full text-faint hover:text-content hover:bg-hover shrink-0"
                            aria-label="删除影记"
                          >
                            <Icon name="trash" className="w-3.5 h-3.5" />
                          </button>
                        </div>
                        {bm.subtitleText && (
                          <p className="text-xs text-muted italic line-clamp-2 border-l-2 border-line pl-2">
                            “{bm.subtitleText}”
                          </p>
                        )}
                        {bm.note && <p className="text-xs text-content leading-relaxed">{bm.note}</p>}
                      </div>
                      <div className="flex items-center justify-between text-[11px] text-faint pt-1">
                        <span>{formatRelativeTime(bm.createdAt)}</span>
                        <Link
                          href={`${buildWatchUrl({
                            sourceKey: bm.sourceKey,
                            sourceUrl: bm.sourceUrl,
                            vodId: bm.vodId,
                            index: bm.episodeIndex,
                            title: bm.title,
                          })}&position=${Math.floor(bm.timeSeconds)}`}
                          className="text-content font-medium hover:underline"
                        >
                          跳回该秒 →
                        </Link>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <div className="rounded-2xl bg-surface border border-line/80 p-12 text-center">
                <Icon name="bolt" className="w-8 h-8 mx-auto text-faint mb-3" />
                <p className="text-sm font-medium text-content">暂无高光影记</p>
                <p className="text-xs text-muted mt-1">
                  在播放页按 <kbd className="px-1.5 py-0.5 rounded bg-chip text-content">B</kbd> 键即可一键记录当前时间点、截帧与随感
                </p>
              </div>
            )}
          </>
        )}
      </main>
      <SiteFooter />

      {/* 观影统计 & AI 口味报告弹窗 */}
      <LibraryStatsModal
        open={statsOpen}
        onClose={() => setStatsOpen(false)}
        history={history}
        library={library}
        bookmarks={bookmarks}
      />

      {/* 编辑片库条目（状态切换 / 评分 / 短评 / 防剧透） */}
      {editingEntry && (
        <LibraryEntryEditorModal
          entry={editingEntry}
          onClose={() => setEditingEntry(null)}
          onSave={async (patch) => {
            await upsertLibraryEntry({ ...editingEntry, ...patch });
            scheduleSync(profileId);
            setEditingEntry(null);
            toast('已更新片库记录', 'success');
          }}
        />
      )}

      {/* 生成片单分享链接弹窗 */}
      {shareTarget && (
        <div
          className="fixed inset-0 z-[70] flex items-center justify-center bg-black/35 backdrop-blur-sm p-4"
          onClick={(e) => {
            if (e.target === e.currentTarget) setShareTarget(null);
          }}
        >
          <form
            onSubmit={handleGenerateShare}
            className="w-full max-w-md bg-surface rounded-2xl border border-line shadow-2xl p-6 space-y-4"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-semibold text-content">分享片单「{shareTarget.name}」</h3>
              <button
                type="button"
                onClick={() => setShareTarget(null)}
                className="p-1 rounded-full text-muted hover:text-content"
              >
                <Icon name="close" className="w-4 h-4" />
              </button>
            </div>
            <p className="text-xs text-muted">
              生成只读分享链接（仅包含片单影片列表，不包含你的观看历史或账号信息）。
            </p>
            <input
              type="password"
              className="input w-full text-sm"
              placeholder="可选：设置访问密码（留空则公开只读）"
              value={sharePassword}
              onChange={(e) => setSharePassword(e.target.value)}
            />
            {shareTarget.shareToken && (
              <div className="text-xs text-faint break-all bg-chip/70 rounded-xl p-2.5">
                当前链接：{typeof window !== 'undefined' ? window.location.origin : ''}/share/{shareTarget.shareToken}
              </div>
            )}
            <div className="flex justify-end gap-2">
              <button
                type="button"
                className="btn-ghost btn-sm rounded-full"
                onClick={() => setShareTarget(null)}
              >
                取消
              </button>
              <button type="submit" disabled={sharing} className="btn-primary btn-sm rounded-full">
                {sharing ? '生成中...' : '生成并复制链接'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}

function LibraryEntryEditorModal({
  entry,
  onClose,
  onSave,
}: {
  entry: LibraryEntry;
  onClose: () => void;
  onSave: (patch: Partial<LibraryEntry>) => Promise<void>;
}) {
  const [status, setStatus] = useState<LibraryStatus>(entry.status);
  const [rating, setRating] = useState<string>(entry.rating ? String(entry.rating) : '');
  const [note, setNote] = useState<string>(entry.note || '');
  const [antiSpoiler, setAntiSpoiler] = useState<boolean>(
    entry.antiSpoiler ?? entry.status === 'watching'
  );

  return (
    <div
      className="fixed inset-0 z-[70] flex items-center justify-center bg-black/35 backdrop-blur-sm p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-md bg-surface rounded-2xl border border-line shadow-2xl p-6 space-y-4">
        <div className="flex items-center justify-between">
          <h3 className="text-base font-semibold text-content truncate">{entry.title}</h3>
          <button type="button" onClick={onClose} className="p-1 rounded-full text-muted hover:text-content">
            <Icon name="close" className="w-4 h-4" />
          </button>
        </div>

        <div className="space-y-1.5">
          <label className="text-xs text-muted">观影状态</label>
          <div className="flex gap-2">
            {(['watching', 'wish', 'watched'] as LibraryStatus[]).map((s) => (
              <button
                key={s}
                type="button"
                onClick={() => setStatus(s)}
                className={cn(
                  'flex-1 py-1.5 rounded-full text-xs font-medium transition-colors',
                  status === s ? 'bg-accent text-on-accent' : 'bg-chip text-muted hover:text-content'
                )}
              >
                {STATUS_LABELS[s]}
              </button>
            ))}
          </div>
        </div>

        <div className="space-y-1.5">
          <label className="text-xs text-muted">个人评分（1-10，可选）</label>
          <input
            type="number"
            min="1"
            max="10"
            step="0.5"
            className="input w-full text-sm tabular-nums"
            placeholder="例如 8.5"
            value={rating}
            onChange={(e) => setRating(e.target.value)}
          />
        </div>

        <div className="space-y-1.5">
          <label className="text-xs text-muted">个人短评</label>
          <textarea
            rows={3}
            className="input w-full text-sm resize-none"
            placeholder="记录观后感或看点..."
            value={note}
            onChange={(e) => setNote(e.target.value)}
          />
        </div>

        <label className="flex items-center justify-between gap-2 text-xs text-content cursor-pointer pt-1">
          <span>剧透防火墙（模糊未看集数简介与缩略图）</span>
          <input
            type="checkbox"
            checked={antiSpoiler}
            onChange={(e) => setAntiSpoiler(e.target.checked)}
          />
        </label>

        <div className="flex justify-end gap-2 pt-2">
          <button type="button" className="btn-ghost btn-sm rounded-full" onClick={onClose}>
            取消
          </button>
          <button
            type="button"
            className="btn-primary btn-sm rounded-full"
            onClick={() => {
              const parsed = parseFloat(rating);
              void onSave({
                status,
                rating: Number.isFinite(parsed) && parsed >= 1 && parsed <= 10 ? parsed : undefined,
                note: note.trim() || undefined,
                antiSpoiler,
                hasUpdate: status === 'watching' ? entry.hasUpdate : false,
              });
            }}
          >
            保存
          </button>
        </div>
      </div>
    </div>
  );
}
