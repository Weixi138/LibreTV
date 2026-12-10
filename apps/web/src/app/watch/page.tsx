'use client';

import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import { useRouter, useSearchParams } from 'next/navigation';
import Link from 'next/link';
import { useLiveQuery } from 'dexie-react-hooks';
import { useQuery } from '@tanstack/react-query';
import { api } from '@/lib/client-api';
// 播放器（artplayer + hls.js）按需加载：拆出独立 chunk，不占首屏 First Load JS
const PlayerShell = dynamic(() => import('@/components/player-shell').then((m) => m.PlayerShell), {
  ssr: false,
  loading: () => (
    <div className="w-full h-full flex items-center justify-center">
      <Spinner size="lg" />
    </div>
  ),
});
import { Spinner } from '@/components/states';
import { SwitchSourceModal } from '@/components/switch-source';
import { SkipMarkPanel } from '@/components/skip-mark-panel';
import {
  endingTailSeconds,
  skipMarkKey,
  suggestDefaultSkipSegments,
  validateSegment,
  withEndingTail,
  type SkipSegment,
} from '@/lib/skip-marks';
import type { PlayerSkipApi } from '@/components/player-shell';
import { WatchSidebarTabs, type WatchSidebarTab } from '@/components/watch-sidebar-tabs';
import { DanmakuEmitter } from '@/components/danmaku-emitter';
import { useToast } from '@/components/toast';
import { enqueueDownload } from '@/components/download-manager';
import { Icon } from '@/components/icon';
import { useAuth } from '@/components/auth';
import { resolveSource, useAppStore } from '@/lib/store';
import { useShallow } from 'zustand/react/shallow';
import { qualityKey } from '@/lib/quality';
import { copyToClipboard } from '@/lib/clipboard';
import { alignEpisodeIndex } from '@/lib/episode-align';
// 简介类字段兜底清洗：源站返回富文本，本地 IndexedDB 还缓存着历史脏数据
import { sanitizeVodText } from '@/lib/cms-parser';
import { normalizeMediaTitle } from '@/lib/title-normalize';
import {
  explainDanmakuMeta,
  type DanmakuDiagnostic,
  type DanmakuItem,
  type DanmakuMeta,
  type DanmakuMode,
} from '@/lib/danmaku';
import {
  detectAndDecodeSubtitle,
  parseSubtitle,
  translateSubtitleCuesWithAi,
  type SubtitleCue,
} from '@/lib/subtitle';
import {
  addBookmark,
  addItemToCollection,
  clearProgress,
  getLibraryEntry,
  getProfileCollections,
  getProfileHistory,
  getProfileLibrary,
  MAX_HISTORY,
  progressKeyOf,
  removeBookmark,
  removeLibraryEntry,
  restoreLibraryEntry,
  saveProgress,
  updateHistoryProgress,
  upsertHistory,
  upsertLibraryEntry,
  db,
  type LibraryStatus,
} from '@/lib/db';
import { scheduleSync } from '@/lib/sync-client';
import { findSeriesNeighbors, parsePeopleTags } from '@/lib/series-link';
import { buildWatchUrl, cn, formatTime } from '@/lib/utils';
import { buildHandoffUrl, buildCompactHandoffUrl } from '@/lib/handoff';
import { LiveActivityBridge } from '@/lib/live-activity-bridge';
import { HandoffPopover } from '@/components/handoff-popover';
import { WatchPartyPanel } from '@/components/watch-party-panel';
import { useWatchParty, createPartyRoom, joinPartyRoom, postPartyState, postPartyChat } from '@/lib/party-client';
import { showLiveActivity, dismissLiveActivity } from '@/lib/live-activity';


/**
 * 播放页（唯一入口，替代旧版 watch.html → player.html 跳转链）。
 * 状态全部由 URL 驱动：/watch?source=xx&id=..&index=..&title=..
 * 集数列表由服务端详情接口获取；进度与历史走 IndexedDB。
 */
export default function WatchPage() {
  return (
    <Suspense>
      <WatchContent />
    </Suspense>
  );
}

function WatchContent() {
  const searchParams = useSearchParams();
  const router = useRouter();
  // 按需订阅：整份 useAppStore() 会在任意 store 变化（测活写回、健康度更新等）时
  // 重渲染整个播放页；useShallow 让字段值不变时跳过更新
  const store = useAppStore(
    useShallow((s) => ({
      customAPIs: s.customAPIs,
      envSources: s.envSources,
      selectedKeys: s.selectedKeys,
      yellowFilter: s.yellowFilter,
      sourceHealth: s.sourceHealth,
      skipMarks: s.skipMarks,
      incognitoMode: s.incognitoMode,
      autoplayNext: s.autoplayNext,
      adFilter: s.adFilter,
      autoSkipSegments: s.autoSkipSegments,
      volumeBoost: s.volumeBoost,
      miniProgressBar: s.miniProgressBar,
      danmakuSettings: s.danmakuSettings,
      subtitleSettings: s.subtitleSettings,
      playbackRate: s.playbackRate,
      playerCustomSettings: s.playerCustomSettings,
      updateSettings: s.updateSettings,
    }))
  );
  const { verified, user } = useAuth();
  const { toast } = useToast();
  const profileId = user?.id || 'single-admin';

  const sourceKey = searchParams.get('source') || '';
  const vodId = searchParams.get('id') || '';
  const directUrl = searchParams.get('url') || '';
  const titleParam = searchParams.get('title') || '';
  const indexParam = parseInt(searchParams.get('index') || '0', 10) || 0;

  const [reversed, setReversed] = useState(false);
  const [switchOpen, setSwitchOpen] = useState(false);
  const [mobileMoreOpen, setMobileMoreOpen] = useState(false);
  const [skipPanelOpen, setSkipPanelOpen] = useState(false);
  const [bookmarkModalOpen, setBookmarkModalOpen] = useState(false);
  const [bookmarkDraft, setBookmarkDraft] = useState<{
    timeSeconds: number;
    screenshotDataUrl?: string;
    note: string;
    subtitleText: string;
  } | null>(null);
  const [colMenuOpen, setColMenuOpen] = useState(false);
  const [seriesEndPrompt, setSeriesEndPrompt] = useState(false);

  // Milestone 4 状态：右侧 3-Tab、预载秒数、弹幕、字幕、外部播放器、进阶工具
  const [sidebarTab, setSidebarTab] = useState<WatchSidebarTab>('episodes');
  const [prefetchedSeconds, setPrefetchedSeconds] = useState(0);
  const [adBlacklist, setAdBlacklist] = useState<string[]>([]);
  const [danmakuComments, setDanmakuComments] = useState<DanmakuItem[]>([]);
  const [danmakuSources, setDanmakuSources] = useState<string[]>([]);
  const [danmakuMatchedTitle, setDanmakuMatchedTitle] = useState<string | undefined>(undefined);
  const [danmakuDiagnostics, setDanmakuDiagnostics] = useState<DanmakuDiagnostic[]>([]);
  const [danmakuMeta, setDanmakuMeta] = useState<DanmakuMeta | null>(null);
  const [danmakuLoading, setDanmakuLoading] = useState(false);
  const [zxzVideoId, setZxzVideoId] = useState<string | undefined>(undefined);
  const [boundMediaUrl, setBoundMediaUrl] = useState('');
  const [danmakuSending, setDanmakuSending] = useState(false);
  const [manualDanmakuEpId, setManualDanmakuEpId] = useState<{ episodeId: number; label: string } | null>(null);
  const [subtitleCues, setSubtitleCues] = useState<SubtitleCue[]>([]);
  const [subtitleFileName, setSubtitleFileName] = useState<string | undefined>(undefined);
  const [translatingSubtitles, setTranslatingSubtitles] = useState(false);
  const [translateProgress, setTranslateProgress] = useState<{ done: number; total: number } | null>(null);
  const [externalMenuOpen, setExternalMenuOpen] = useState(false);
  const [moreToolsOpen, setMoreToolsOpen] = useState(false);
  const [nightDrc, setNightDrc] = useState(false);
  const [audioOnlyMode, setAudioOnlyMode] = useState(false);
  const [abLoop, setAbLoop] = useState<{ a: number | null; b: number | null }>({ a: null, b: null });
  const [sleepTimer, setSleepTimer] = useState<'off' | 'episode' | 15 | 30 | 60>('off');
  const stallSwitchingRef = useRef(false);
  // —— Milestone 6：跨屏接力 / 投屏 / 一起看 ——
  const roomParam = searchParams.get('room') || '';
  const [handoffOpen, setHandoffOpen] = useState(false);
  const [partyPanelOpen, setPartyPanelOpen] = useState(false);
  const [partyChatOpen, setPartyChatOpen] = useState(false);
  const [partyChatText, setPartyChatText] = useState('');
  const [partyCreating, setPartyCreating] = useState(false);
  const [partyHostKey, setPartyHostKey] = useState('');
  const [partyMemberId, setPartyMemberId] = useState('');

  const [partyError, setPartyError] = useState('');
  const partySyncTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastPartySeqRef = useRef(0);
  const applyingRemoteStateRef = useRef(false);


  const libraryEntry = useLiveQuery(
    () => (vodId ? getLibraryEntry(sourceKey, vodId, profileId) : Promise.resolve(undefined)),
    [sourceKey, vodId, profileId]
  );
  const collections = useLiveQuery(() => getProfileCollections(profileId), [profileId], []);
  const allLibrary = useLiveQuery(() => getProfileLibrary(profileId), [profileId], []);
  const allHistory = useLiveQuery(() => getProfileHistory(MAX_HISTORY, profileId), [profileId], []);
  // 播放器对外暴露的精确时间读取接口（「记录当前」用），随播放器卸载置空
  const playerApiRef = useRef<PlayerSkipApi | null>(null);
  // 播放框：小屏「跳过标记」抽屉要按它的底边算剩余高度，避免压住画面
  const playerFrameRef = useRef<HTMLDivElement | null>(null);
  const [sheetMaxHeight, setSheetMaxHeight] = useState<number | undefined>(undefined);

  useEffect(() => {
    if (!skipPanelOpen) return;
    const measure = () => {
      // 桌面端抽屉贴右侧、整屏高，不受播放器位置影响
      if (window.matchMedia('(min-width: 1024px)').matches) {
        setSheetMaxHeight(undefined);
        return;
      }
      const box = playerFrameRef.current?.getBoundingClientRect();
      if (!box) {
        setSheetMaxHeight(undefined);
        return;
      }
      const viewport = window.visualViewport?.height ?? window.innerHeight;
      const room = viewport - box.bottom - 12;
      // 不超过视口 60%；矮窗下最多压到 160px，再小就没法用了
      setSheetMaxHeight(Math.round(Math.max(160, Math.min(viewport * 0.6, room))));
    };
    measure();
    // 只在打开与尺寸变化时测：跟着滚动实时改高度会让抽屉边滚边长，很晃
    window.addEventListener('resize', measure);
    window.visualViewport?.addEventListener('resize', measure);
    return () => {
      window.removeEventListener('resize', measure);
      window.visualViewport?.removeEventListener('resize', measure);
    };
  }, [skipPanelOpen]);

  const resolvedSource = resolveSource(store, sourceKey, {
    url: searchParams.get('sourceUrl') || undefined,
    detail: searchParams.get('detail') || undefined,
  });
  // 私人 NAS / Alist 或直链分享：即使不在公开点播源列表里，只要带 directUrl 即可直接播放
  const source = resolvedSource ?? (directUrl ? { key: sourceKey || 'direct', name: '私人直连源', url: '' } : undefined);

  // 详情查询：无 id 或私人直连链接时跳过
  const detailQuery = useQuery({
    queryKey: ['detail', sourceKey, vodId, resolvedSource?.url],
    queryFn: ({ signal }) => api.detail(vodId, resolvedSource!, signal),
    enabled: Boolean(resolvedSource && vodId && verified),
    staleTime: 5 * 60_000,
  });

  const routeParam = searchParams.get('route') || '';

  // 站内备用线路：URL 的 route 参数优先；缺省时回退到与 detail.episodes 完全一致的那条（cms-parser 的「主线路」不一定是 playRoutes[0]）；再不行默认 0
  const routeIdx = useMemo(() => {
    const routes = detailQuery.data?.playRoutes;
    if (!routes || routes.length === 0) return 0;
    if (/^\d+$/.test(routeParam)) {
      const parsed = Number(routeParam);
      if (parsed >= 0 && parsed < routes.length) return parsed;
    }
    const base = detailQuery.data?.episodes;
    if (base && base.length > 0) {
      const matched = routes.findIndex(
        (r) => r.episodes.length === base.length && r.episodes.every((ep, i) => ep === base[i])
      );
      if (matched >= 0) return matched;
    }
    return 0;
  }, [detailQuery.data, routeParam]);

  // 选集优先取当前线路，缺失时回退整片默认线路
  const episodes = useMemo(() => {
    const routed = detailQuery.data?.playRoutes?.[routeIdx]?.episodes;
    return routed && routed.length > 0 ? routed : detailQuery.data?.episodes ?? [];
  }, [detailQuery.data, routeIdx]);

  const episodeLabels = useMemo(() => {
    return detailQuery.data?.playRoutes?.[routeIdx]?.episodeLabels ?? detailQuery.data?.episodeLabels;
  }, [detailQuery.data, routeIdx]);
  const videoTitle = titleParam || detailQuery.data?.videoInfo?.title || '未知视频';

  // 当前播放地址：优先取剧集列表中的当前集，其次直连 URL 参数
  const currentUrl = useMemo(() => {
    if (episodes.length > 0) {
      const idx = Math.min(Math.max(indexParam, 0), episodes.length - 1);
      return episodes[idx] || directUrl;
    }
    return directUrl;
  }, [episodes, indexParam, directUrl]);

  const currentIndex = useMemo(() => {
    if (episodes.length > 0) return Math.min(Math.max(indexParam, 0), episodes.length - 1);
    return indexParam;
  }, [episodes, indexParam]);

  // 跳过片段按剧名记忆：换集不变，换源到同名资源也能命中。
  // 标题缺失（直连链接）时退回 source:vodId，至少保证本源本片可用。
  const skipMarkFallback = `${sourceKey}:${vodId || currentUrl}`;
  const markKey = useMemo(
    () => skipMarkKey(videoTitle, skipMarkFallback),
    [videoTitle, skipMarkFallback]
  );
  const skipMark = store.skipMarks[markKey];

  // 中段两步态的起点：页面层持有，面板按钮与 Shift+S/E 共用同一份状态
  const [pendingStart, setPendingStart] = useState<number | null>(null);
  // 换集清空中段两步态：起点属于上一集，不能和新集的位置拼成区间
  useEffect(() => setPendingStart(null), [sourceKey, vodId, currentIndex]);

  const goEpisode = useCallback(
    (index: number) => {
      const sp = new URLSearchParams(searchParams.toString());
      sp.set('index', String(index));
      sp.set('url', episodes[index] || directUrl);
      sp.delete('position');
      router.replace(`/watch?${sp.toString()}`, { scroll: false });
      // 一起看房主切集：立刻把新集同步给房间（进度从 0 开始）
      if (partyHostKey) {
        void postPartyState(roomParam, partyHostKey, {
          title: videoTitle,
          sourceKey,
          vodId,
          index,
          position: 0,
          playing: true,
        }).catch(() => {});
      }
    },
    [router, searchParams, episodes, directUrl, partyHostKey, roomParam, videoTitle, sourceKey, vodId]
  );

  // 进度恢复优先级：URL position 参数 > IndexedDB 记录
  const getRestorePosition = useCallback(async () => {
    const urlPos = parseInt(searchParams.get('position') || '0', 10) || 0;
    if (urlPos > 0) return urlPos;
    if (!vodId) return 0;
    const entry = await db.progress.get(progressKeyOf(sourceKey, vodId, currentIndex));
    return entry?.position ?? 0;
  }, [searchParams, sourceKey, vodId, currentIndex]);

  // 写入观看历史（进入页面即记录，进度后续增量更新）
  useEffect(() => {
    if (!verified || !sourceKey || !currentUrl) return;
    // 无痕模式：本会话不写入观看历史/进度
    if (store.incognitoMode) return;
    const timer = setTimeout(() => {
      upsertHistory({
        profileId,
        sourceKey,
        sourceUrl: source?.url,
        vodId: vodId || currentUrl,
        title: videoTitle,
        pic: detailQuery.data?.videoInfo?.cover,
        episodeIndex: currentIndex,
        totalEpisodes: episodes.length,
        playbackPosition: 0,
        duration: 0,
        timestamp: Date.now(),
      }).catch(() => {});

      // 若已在片库「在看」中，同步已看集数并在追平最新集时消去更新角标
      if (vodId && libraryEntry?.status === 'watching') {
        const nextWatched = Math.max(libraryEntry.watchedEpisode || 0, currentIndex);
        const caughtUp =
          libraryEntry.latestEpisode > 0 && nextWatched + 1 >= libraryEntry.latestEpisode;
        upsertLibraryEntry({
          ...libraryEntry,
          watchedEpisode: nextWatched,
          totalEpisodes: Math.max(libraryEntry.totalEpisodes || 0, episodes.length),
          hasUpdate: caughtUp ? false : libraryEntry.hasUpdate,
        })
          .then(() => scheduleSync(profileId))
          .catch(() => {});
      }
    }, 2000);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [verified, sourceKey, vodId, currentIndex, videoTitle, currentUrl, profileId]);

  // 播放中与暂停时的进度落盘逻辑一致，共用同一回调
  const handleProgress = useCallback(
    (position: number, duration: number) => {
      if (useAppStore.getState().incognitoMode) return;
      if (vodId) {
        saveProgress(sourceKey, vodId, currentIndex, position, duration).catch(() => {});
        updateHistoryProgress(sourceKey, vodId || currentUrl, position, duration).catch(() => {});
      }
    },
    [sourceKey, vodId, currentIndex, currentUrl]
  );

  // —— 超级岛：断流自动换源状态映射（进入/离开该分支时各推一次） ——
  useEffect(() => {
    return () => {
      // 未完成的换源在离开本集时收起，避免超级岛残留旧集信息
      if (stallSwitchingRef.current) dismissLiveActivity('source-switch');
    };
  }, [videoTitle, currentIndex]);


  // —— 一起看（Watch Party）：房主创建房间 / 访客加入 ——
  const partyName = user?.displayName || user?.username || user?.id || '观众';
  const party = useWatchParty(roomParam || null, partyName);
  const partySnapshot = party.snapshot;

  // 访客进入房间：自动注册成员（本地记录 memberId，刷新后重新加入）
  useEffect(() => {
    if (!roomParam || !verified) return;
    let cancelled = false;
    (async () => {
      try {
        const res = await joinPartyRoom(roomParam, partyName);
        if (cancelled) return;
        setPartyMemberId(res.memberId);
        setPartyError('');
      } catch (err) {
        if (cancelled) return;
        setPartyError(err instanceof Error ? err.message : '加入房间失败');
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [roomParam, verified, partyName]);

  // 访客首次拿到快照：跟随房主的片源与集数跳转（仅一次，避免来回拉扯）
  const partyFollowedRef = useRef(false);
  useEffect(() => {
    if (!roomParam || !partySnapshot || partyHostKey) return;
    if (partyFollowedRef.current) return;
    const st = partySnapshot.state;
    if (!st.sourceKey) return;
    partyFollowedRef.current = true;
    if (st.sourceKey !== sourceKey || st.vodId !== vodId) {
      const sp = new URLSearchParams();
      sp.set('source', st.sourceKey);
      if (st.vodId) sp.set('id', st.vodId);
      sp.set('index', String(st.index || 0));
      if (st.title) sp.set('title', st.title);
      sp.set('room', roomParam);
      router.replace(`/watch?${sp.toString()}`, { scroll: false });
    }
  }, [roomParam, partySnapshot, partyHostKey, sourceKey, vodId, router]);

  // 房主：播放状态/进度变化 → 节流上报（800ms 内合并，避免每 5s 一次也过频）
  const pushPartyState = useCallback(
    (position: number, playing: boolean) => {
      if (!roomParam || !partyHostKey) return;
      if (partySyncTimerRef.current) clearTimeout(partySyncTimerRef.current);
      partySyncTimerRef.current = setTimeout(() => {
        partySyncTimerRef.current = null;
        void postPartyState(roomParam, partyHostKey, {
          title: videoTitle,
          sourceKey,
          vodId,
          index: currentIndex,
          position,
          playing,
        }).catch(() => {});
      }, 800);
    },
    [roomParam, partyHostKey, videoTitle, sourceKey, vodId, currentIndex]
  );

  // 房主：接收自身状态（SSE 广播也会回到自己，只记录 seq 防止回放）
  useEffect(() => {
    if (!partySnapshot || !partyHostKey) return;
    lastPartySeqRef.current = partySnapshot.state.seq;
  }, [partySnapshot, partyHostKey]);

  // 访客：收到房主新状态 → 对齐进度/播放态（只在暂停或偏差 >2s 时 seek）
  useEffect(() => {
    if (!roomParam || partyHostKey || !partySnapshot) return;
    const st = partySnapshot.state;
    if (!st.seq || st.seq === lastPartySeqRef.current) return;
    lastPartySeqRef.current = st.seq;
    if (st.sourceKey !== sourceKey) return;
    if (st.index !== currentIndex) {
      goEpisode(st.index);
      return;
    }
    const player = playerApiRef.current;
    if (!player) return;
    const current = player.getCurrentTime();
    if (Math.abs(current - st.position) > 2) {
      applyingRemoteStateRef.current = true;
      player.seek(st.position);
      player.showHint?.(`跟随房主跳转到 ${formatTime(st.position)}`);
    }
    const paused = player.isPaused();
    if (st.playing && paused) {
      (
        document.querySelector('.art-video-player video') as HTMLVideoElement | null
      )?.play().catch(() => {});
    } else if (!st.playing && !paused) {
      player.pause();
    }
  }, [partySnapshot, partyHostKey, roomParam, sourceKey, currentIndex, goEpisode]);

  // 房主：暂停/进度变化同步到房间
  useEffect(() => {
    if (!roomParam || !partyHostKey) return;
    pushPartyState(playerApiRef.current?.getCurrentTime() ?? 0, false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentIndex]);

  // 自动连播的 800ms 延迟切集要在卸载时取消，避免离开页面后跳转
  const autoNextTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => {
    if (autoNextTimer.current) clearTimeout(autoNextTimer.current);
  }, []);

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
    return findSeriesNeighbors(videoTitle, candidates, vodId);
  }, [videoTitle, allLibrary, allHistory, vodId]);

  const handleEnded = useCallback(() => {
    if (vodId) clearProgress(sourceKey, vodId, currentIndex).catch(() => {});
    if (sleepTimer === 'episode') {
      setSleepTimer('off');
      toast('睡眠定时：本集已播完，已停止播放', 'info');
      return;
    }
    if (store.autoplayNext && currentIndex < episodes.length - 1) {
      autoNextTimer.current = setTimeout(() => goEpisode(currentIndex + 1), 800);
    } else if (seriesNeighbors.next) {
      setSeriesEndPrompt(true);
    }
  }, [store.autoplayNext, currentIndex, episodes.length, goEpisode, sourceKey, vodId, seriesNeighbors.next, sleepTimer, toast]);

  const openBookmarkCapture = useCallback(() => {
    const apiInst = playerApiRef.current;
    const timeSeconds = apiInst?.getCurrentTime() ?? 0;
    const screenshotDataUrl = apiInst?.captureFrame?.();
    const subtitleText = apiInst?.getCurrentSubtitleText?.() ?? '';
    setBookmarkDraft({
      timeSeconds,
      screenshotDataUrl,
      note: '',
      subtitleText,
    });
    setBookmarkModalOpen(true);
  }, []);

  // 读取后台广告域名黑名单
  useEffect(() => {
    if (!verified) return;
    fetch('/api/ad-blacklist')
      .then((r) => (r.ok ? r.json() : null))
      .then((d: { adBlacklist?: string[] } | null) => {
        if (d?.adBlacklist) setAdBlacklist(d.adBlacklist);
      })
      .catch(() => {});
  }, [verified]);

  // 换集时重置手动弹幕匹配、AB 循环与预载计数
  useEffect(() => {
    setManualDanmakuEpId(null);
    setBoundMediaUrl('');
    setZxzVideoId(undefined);
    setDanmakuMeta(null);
    setAbLoop({ a: null, b: null });
    setPrefetchedSeconds(0);
    stallSwitchingRef.current = false;
  }, [sourceKey, vodId, currentIndex]);

  // 自动拉取跨站聚合弹幕
  useEffect(() => {
    if (!verified || !videoTitle || videoTitle === '未知视频') return;
    const controller = new AbortController();
    setDanmakuLoading(true);
    const params = new URLSearchParams();
    if (manualDanmakuEpId) {
      params.set('episodeId', String(manualDanmakuEpId.episodeId));
    } else {
      params.set('title', videoTitle);
      params.set('episode', String(currentIndex + 1));
    }
    if (boundMediaUrl) {
      params.set('mediaUrl', boundMediaUrl);
    }
    fetch(`/api/danmaku?${params.toString()}`, { signal: controller.signal })
      .then((r) => (r.ok ? r.json() : null))
      .then(
        (
          data: {
            comments?: DanmakuItem[];
            sources?: string[];
            matchedAnimeTitle?: string;
            matchedEpisodeTitle?: string;
            zxzVideoId?: string;
            diagnostics?: DanmakuDiagnostic[];
            meta?: DanmakuMeta;
          } | null
        ) => {
          if (!data) return;
          setDanmakuComments(data.comments ?? []);
          setDanmakuSources(data.sources ?? []);
          setDanmakuDiagnostics(data.diagnostics ?? []);
          // 后台弹幕源配置与「缺哪一路」的结论随响应下发，用于解释空弹幕的真实原因
          setDanmakuMeta(data.meta ?? null);
          setZxzVideoId(data.zxzVideoId);
          setDanmakuMatchedTitle(
            manualDanmakuEpId?.label ||
              [data.matchedAnimeTitle, data.matchedEpisodeTitle].filter(Boolean).join(' · ') ||
              undefined
          );
        }
      )
      .catch(() => {})
      .finally(() => {
        if (!controller.signal.aborted) setDanmakuLoading(false);
      });
    return () => controller.abort();
  }, [verified, videoTitle, currentIndex, manualDanmakuEpId, boundMediaUrl]);

  /**
   * 空弹幕的原因说明：
   * hint 为 no_catalog_provider / bind_media_url 且一条都没拿到时，明确告诉用户
   * 「只有站内公共弹幕库」以及两条出路（绑定官方链接 / 管理员接入 danmu_api），
   * 而不是含糊地显示「暂无弹幕」。
   */
  const danmakuHint = explainDanmakuMeta(danmakuMeta, danmakuComments.length);

  // 发送弹幕到公共弹幕库（乐观上屏 + POST /api/danmaku/send）
  const handleSendDanmaku = useCallback(
    async (payload: { text: string; color: string; mode: DanmakuMode }): Promise<boolean> => {
      if (danmakuSending) return false;
      const currentTime = Math.max(0, Math.round((playerApiRef.current?.getCurrentTime() ?? 0) * 100) / 100);
      const optimisticItem: DanmakuItem = {
        time: currentTime,
        text: payload.text,
        color: payload.color,
        mode: payload.mode,
        source: '我',
        isSelf: true,
      };
      setDanmakuComments((prev) => [...prev, optimisticItem]);
      setDanmakuSending(true);
      try {
        const res = await fetch('/api/danmaku/send', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            player: zxzVideoId,
            title: videoTitle,
            episode: currentIndex + 1,
            mediaUrl: boundMediaUrl || undefined,
            text: payload.text,
            color: payload.color,
            time: currentTime,
            type: payload.mode,
          }),
        });
        const data = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
        if (!res.ok || !data.ok) {
          throw new Error(data.error || '发送弹幕失败');
        }
        return true;
      } catch (err) {
        setDanmakuComments((prev) => prev.filter((item) => item !== optimisticItem));
        toast(err instanceof Error ? err.message : '发送弹幕失败', 'error');
        return false;
      } finally {
        setDanmakuSending(false);
      }
    },
    [boundMediaUrl, currentIndex, danmakuSending, toast, videoTitle, zxzVideoId]
  );

  // 睡眠定时（定时渐弱停止）
  useEffect(() => {
    if (sleepTimer === 'off' || sleepTimer === 'episode') {
      playerApiRef.current?.setAudioVolumeFactor?.(1);
      return;
    }
    const totalMs = sleepTimer * 60_000;
    const startedAt = Date.now();
    const timer = setInterval(() => {
      const remaining = totalMs - (Date.now() - startedAt);
      if (remaining <= 0) {
        clearInterval(timer);
        playerApiRef.current?.pause();
        playerApiRef.current?.setAudioVolumeFactor?.(1);
        setSleepTimer('off');
        toast('睡眠定时已到，已暂停播放', 'info');
        return;
      }
      if (remaining <= 10_000) {
        playerApiRef.current?.setAudioVolumeFactor?.(Math.max(0.05, remaining / 10_000));
      }
    }, 1000);
    return () => {
      clearInterval(timer);
      playerApiRef.current?.setAudioVolumeFactor?.(1);
    };
  }, [sleepTimer, toast]);

  // 加载本地字幕（自动编码探测防乱码）
  const handleLoadSubtitleFile = useCallback(
    async (file: File) => {
      try {
        const buffer = await file.arrayBuffer();
        const { text, encoding } = detectAndDecodeSubtitle(buffer);
        const cues = parseSubtitle(text);
        if (cues.length === 0) {
          toast('未识别到有效字幕条，请检查文件格式', 'error');
          return;
        }
        setSubtitleCues(cues);
        setSubtitleFileName(file.name);
        store.updateSettings({
          subtitleSettings: { ...store.subtitleSettings, enabled: true },
        });
        toast(`已加载字幕 ${file.name}（${encoding.toUpperCase()} · ${cues.length} 条）`, 'success');
      } catch {
        toast('读取字幕文件失败', 'error');
      }
    },
    [store, toast]
  );

  // AI 分批翻译字幕并缓存到 IndexedDB
  const handleTranslateSubtitles = useCallback(async () => {
    if (subtitleCues.length === 0 || translatingSubtitles) return;
    setTranslatingSubtitles(true);
    setTranslateProgress({ done: 0, total: subtitleCues.length });
    try {
      const targetLang =
        store.subtitleSettings.langMode === 'en' || store.subtitleSettings.langMode === 'ja'
          ? store.subtitleSettings.langMode
          : 'zh';
      const { cues, fromCache } = await translateSubtitleCuesWithAi(subtitleCues, {
        videoKey: `${markKey}:${currentIndex}`,
        targetLang,
        onProgress: (done, total) => setTranslateProgress({ done, total }),
      });
      setSubtitleCues(cues);
      store.updateSettings({
        subtitleSettings: { ...store.subtitleSettings, enabled: true, langMode: 'bilingual' },
      });
      toast(fromCache ? '已命中本地 AI 翻译缓存' : 'AI 双语字幕翻译完成', 'success');
    } catch (err) {
      toast(err instanceof Error ? err.message : 'AI 翻译字幕失败', 'error');
    } finally {
      setTranslatingSubtitles(false);
      setTranslateProgress(null);
    }
  }, [subtitleCues, translatingSubtitles, store, markKey, currentIndex, toast]);

  // 断流/卡死超 5 秒无感自动热换源（按正片集数智能对齐 + 保留当前秒数续接）
  const handleStallSwitchSource = useCallback(
    async (stallTime: number) => {
      if (stallSwitchingRef.current || !videoTitle || videoTitle === '未知视频') return;
      stallSwitchingRef.current = true;
      toast('检测到播放卡顿，正在自动匹配更流畅线路...', 'info');
      showLiveActivity({
        id: 'source-switch',
        kind: 'source',
        title: '正在自动匹配流畅线路',
        detail: `${videoTitle} · 第 ${currentIndex + 1} 集`,
        autoHideMs: 0,
      });
      try {
        const seen = new Set<string>();
        const candidateSources = store.selectedKeys
          .map((k) => resolveSource(store, k))
          .filter((s): s is NonNullable<typeof s> => {
            if (!s || s.key === sourceKey || seen.has(s.key)) return false;
            seen.add(s.key);
            return true;
          });
        if (candidateSources.length === 0) {
          dismissLiveActivity('source-switch');
          setSwitchOpen(true);
          return;
        }
        const { list } = await api.search(videoTitle, candidateSources, store.yellowFilter);
        const titleTrimmed = videoTitle.trim();
        const canonicalTitle = normalizeMediaTitle(titleTrimmed).canonicalKey;
        const matches = candidateSources
          .map((s) => {
            const hits = list.filter((r) => r.sourceKey === s.key);
            const hit =
              hits.find((r) => normalizeMediaTitle(r.name || '').canonicalKey === canonicalTitle) ??
              hits.find((r) => (r.name || '').trim() === titleTrimmed) ??
              hits.find((r) => normalizeMediaTitle(r.name || '').cleanTitle.startsWith(normalizeMediaTitle(titleTrimmed).cleanTitle));
            return hit ? { source: s, result: hit } : null;
          })
          .filter((x): x is NonNullable<typeof x> => Boolean(x))
          .slice(0, 6);

        const tested = await Promise.all(
          matches.map(async (m) => {
            const r = await api.detailSpeed(m.result.vodId, m.source);
            return { ...m, ...r };
          })
        );
        const best = tested
          .filter((t) => t.ok && (t.detail?.episodes.length ?? 0) > 0)
          .sort((a, b) => {
            const ha = store.sourceHealth[a.source.key];
            const hb = store.sourceHealth[b.source.key];
            const penaltyA = (ha?.ok === false ? 2000 : 0) + (ha?.failStreak ?? 0) * 800;
            const penaltyB = (hb?.ok === false ? 2000 : 0) + (hb?.failStreak ?? 0) * 800;
            return a.ms + penaltyA - (b.ms + penaltyB);
          })[0];

        if (!best || !best.detail) {
          dismissLiveActivity('source-switch');
          setSwitchOpen(true);
          return;
        }

        const alignedIdx = alignEpisodeIndex({
          currentEpisodes: episodes,
          currentIndex,
          targetEpisodes: best.detail.episodes,
          currentLabels: episodeLabels,
          targetLabels: best.detail.episodeLabels,
        });

        toast(`已无感切换至「${best.source.name}」第 ${alignedIdx + 1} 集`, 'success');
        showLiveActivity({
          id: 'source-switch',
          kind: 'source',
          title: '已无感切换线路',
          detail: `「${best.source.name}」第 ${alignedIdx + 1} 集`,
          actionLabel: '完成',
          autoHideMs: 4000,
        });
        const nextUrl = buildWatchUrl({
          sourceKey: best.source.key,
          vodId: best.result.vodId,
          index: alignedIdx,
          title: best.result.name || videoTitle,
          sourceUrl: best.source.url,
          detail: best.source.detail,
        });
        const pos = Math.max(0, Math.floor(stallTime));
        router.replace(pos > 0 ? `${nextUrl}&position=${pos}` : nextUrl, { scroll: false });
      } catch {
        dismissLiveActivity('source-switch');
        setSwitchOpen(true);
      }
    },
    [videoTitle, store, sourceKey, episodes, currentIndex, router, toast, episodeLabels]
  );

  // 外部播放器唤起
  const launchExternalPlayer = useCallback(
    async (kind: 'potplayer' | 'iina' | 'vlc' | 'infuse' | 'copy') => {
      if (!currentUrl) return;
      const absoluteUrl = currentUrl.startsWith('http')
        ? currentUrl
        : `${window.location.origin}${currentUrl}`;
      if (kind === 'copy') {
        await copyToClipboard(absoluteUrl);
        toast('已复制播放流地址', 'success');
        setExternalMenuOpen(false);
        return;
      }
      const schemeMap = {
        potplayer: `potplayer://${absoluteUrl}`,
        iina: `iina://weblink?url=${encodeURIComponent(absoluteUrl)}`,
        vlc: `vlc://${absoluteUrl}`,
        infuse: `infuse://x-callback-url/play?url=${encodeURIComponent(absoluteUrl)}`,
      };
      window.location.href = schemeMap[kind];
      setExternalMenuOpen(false);
    },
    [currentUrl, toast]
  );

  // 「这段是广告」一键跳过 30s，记录跳过片段并将线索提交至后台反馈待办（不直接封禁主视频 CDN 域名以免误杀整源）
  const handleReportAd = useCallback(async () => {
    const cur = playerApiRef.current?.getCurrentTime?.() ?? 0;
    const dur = playerApiRef.current?.getDuration?.() ?? 0;
    playerApiRef.current?.skipForwardSeconds?.(30);
    if (cur > 0 && dur > cur + 5) {
      const seg: SkipSegment = {
        type: 'middle',
        start: Math.round(cur * 10) / 10,
        end: Math.round(Math.min(cur + 30, dur - 1) * 10) / 10,
      };
      const existing = useAppStore.getState().skipMarks[markKey]?.segments ?? [];
      if (!validateSegment(seg, dur, existing)) {
        useAppStore.getState().setSkipMark(markKey, [...existing, seg]);
      }
    }
    fetch('/api/feedback', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        type: 'repair',
        title: `${videoTitle}（广告片段上报）`,
        sourceKey,
        detail: `第 ${currentIndex + 1} 集约 ${formatTime(cur)} 处存在插播广告，源地址：${currentUrl.slice(0, 200)}`,
      }),
    }).catch(() => {});
    toast('已跳过 30s 广告并记录跳过片段，线索已上报管理员核查', 'success');
  }, [currentIndex, currentUrl, markKey, sourceKey, toast, videoTitle]);

  // 带字幕台词剧照截图导出
  const handleExportScreenshotWithSubtitle = useCallback(() => {
    const dataUrl =
      playerApiRef.current?.captureFrameWithSubtitle?.() || playerApiRef.current?.captureFrame?.();
    if (!dataUrl) {
      toast('当前视频流受跨域限制或尚未就绪，暂无法截图', 'warning');
      return;
    }
    const a = document.createElement('a');
    a.href = dataUrl;
    a.download = `${videoTitle}_E${currentIndex + 1}_${Math.floor(playerApiRef.current?.getCurrentTime() ?? 0)}s.png`;
    a.click();
    toast('已导出带字幕剧照截图', 'success');
  }, [videoTitle, currentIndex, toast]);

  // B 键高光书签快捷键
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (e.key === 'b' || e.key === 'B') {
        e.preventDefault();
        openBookmarkCapture();
      }
    };
    document.addEventListener('keydown', handler);
    return () => document.removeEventListener('keydown', handler);
  }, [openBookmarkCapture]);

  // 快捷键（Shift+I/O/S/E）记录片段：校验后写入
  const handleRecordSegment = useCallback(
    (raw: SkipSegment) => {
      const duration = playerApiRef.current?.getDuration() ?? 0;
      const existing = useAppStore.getState().skipMarks[markKey]?.segments ?? [];
      // 与面板同一套规则：片尾写入前先换算成「距结尾多长」，跨集才能各自倒算起点
      const segment = withEndingTail(raw, duration);
      const error = validateSegment(segment, duration, existing);
      if (error) {
        toast(error, 'error');
        return;
      }
      useAppStore.getState().setSkipMark(markKey, [...existing, segment]);
      const label =
        segment.type === 'opening' ? '片头结束' : segment.type === 'ending' ? '片尾开始' : '中段片段';
      const tail = endingTailSeconds(segment);
      // 中段命中时的表现取决于全局「自动跳过片段」，记完就说清楚，避免"标了却没反应"
      const hint =
        segment.type === 'middle'
          ? useAppStore.getState().autoSkipSegments
            ? '，命中时将自动跳过'
            : '，命中时显示跳过按钮'
          : segment.type === 'ending' && tail !== null
            ? `，最后 ${formatTime(tail)} 会被跳过（各集按本集时长倒算起点）`
            : '';
      toast(`已记录${label}${hint}`, 'success');
    },
    [markKey, toast]
  );

  // —— Media Session / HyperOS 超级岛桥接（点播） ——
  const mediaBridgeRef = useRef<LiveActivityBridge | null>(null);
  useEffect(() => {
    const bridge = new LiveActivityBridge();
    mediaBridgeRef.current = bridge;
    bridge.setMetadata({
      title: videoTitle,
      artist: `第 ${currentIndex + 1} 集${episodes.length > 0 ? ` / 共 ${episodes.length} 集` : ''}`,
      album: source?.name || 'LibreTV',
      artwork: detailQuery.data?.videoInfo?.cover,
    });
    bridge.setActionHandlers({
      play: () => {
        const video = document.querySelector('.art-video-player video') as HTMLVideoElement | null;
        void video?.play();
      },
      pause: () => playerApiRef.current?.pause(),
      seekto: (details) => {
        const seconds = typeof details.seekTime === 'number' ? details.seekTime : 0;
        playerApiRef.current?.seek(seconds);
      },
      previoustrack: () => {
        if (currentIndex > 0) goEpisode(currentIndex - 1);
      },
      nexttrack: () => {
        if (currentIndex < episodes.length - 1) goEpisode(currentIndex + 1);
      },
    });
    return () => {
      bridge.clear();
      mediaBridgeRef.current = null;
    };
    // 播放地址变化即刷新元数据与回调，下一次起播由 onPlaybackStateChange 续写位置
  }, [videoTitle, currentIndex, episodes.length, source?.name, detailQuery.data?.videoInfo?.cover, goEpisode]);

  // Alt+←/→ 集数切换快捷键
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (!e.altKey) return;
      if (e.key === 'ArrowLeft' && currentIndex > 0) {
        e.preventDefault();
        goEpisode(currentIndex - 1);
      } else if (e.key === 'ArrowRight' && currentIndex < episodes.length - 1) {
        e.preventDefault();
        goEpisode(currentIndex + 1);
      }
    };
    document.addEventListener('keydown', handler);
    return () => document.removeEventListener('keydown', handler);
  }, [currentIndex, episodes.length, goEpisode]);

  const orderedEpisodes = reversed ? [...episodes].map((_, i) => episodes.length - 1 - i) : episodes.map((_, i) => i);

  if (!verified) {
    return (
      <div className="min-h-screen flex items-center justify-center">
        <p className="text-faint text-sm">等待访问验证...</p>
      </div>
    );
  }

  if (!source) {
    return (
      <div className="min-h-screen flex items-center justify-center px-4">
        <div className="text-center max-w-md">
          <h1 className="text-content font-medium mb-2">点播源不存在</h1>
          <p className="text-sm text-muted mb-4">
            该视频来自点播源「{sourceKey}」，但它可能已被删除。请在设置中重新添加后重试。
          </p>
          <Link href="/" className="btn-primary">返回首页</Link>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen flex flex-col">
      <header className="site-header sticky top-[max(0.75rem,env(safe-area-inset-top))] sm:top-3 z-40 px-3 sm:px-4 pointer-events-none">
        <div className="pointer-events-auto max-w-7xl mx-auto px-2.5 sm:px-4 h-[52px] rounded-full floating-nav-glass flex items-center gap-1.5 sm:gap-3">
          <BackButton />
          <span className="hidden sm:inline-flex">
            <HomeButton />
          </span>
          <div className="min-w-0 flex-1 sm:flex-none">
            <div className="flex items-center gap-2">
              <h1 className="text-sm font-medium text-content truncate">{videoTitle}</h1>
              {prefetchedSeconds > 0 && (
                <span className="hidden md:inline-flex items-center gap-1 text-[11px] text-emerald-600 dark:text-emerald-400 shrink-0 tabular-nums">
                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
                  已预载 {prefetchedSeconds}s
                </span>
              )}
            </div>
            <p className="text-xs text-faint hidden sm:block truncate">
              {source.name}
              {episodes.length > 0 && ` · 第 ${currentIndex + 1}/${episodes.length} 集`}
            </p>
          </div>
          <div className="ml-auto flex items-center gap-1 sm:gap-2 shrink-0">
            {/* 跨屏接力 / 投屏：低频能力收进轻弹层 */}
            <button
              type="button"
              className="btn-ghost btn-sm hidden sm:inline-flex"
              onClick={() => setHandoffOpen(true)}
              title="跨屏接力 / 投屏（二维码 + AirPlay）"
            >
              接力 / 投屏
            </button>
            {/* 一起看：有房间时显示「一起看中」，否则弹出创建/加入 */}
            <button
              type="button"
              className={cn('btn-sm hidden sm:inline-flex', roomParam ? 'btn-primary' : 'btn-ghost')}
              onClick={() => setPartyPanelOpen(true)}
              title="轻量一起看同步放映室"
            >
              {roomParam ? '一起看中' : '一起看'}
            </button>
            <div className="relative">
              <button
                type="button"
                className="btn-ghost btn-sm hidden sm:inline-flex"
                onClick={() => setExternalMenuOpen((v) => !v)}
              >
                外部播放
              </button>
              {externalMenuOpen && (
                <div className="absolute right-0 top-full mt-2 w-44 rounded-2xl bg-surface-raised border border-line shadow-xl p-1.5 z-50 space-y-0.5">
                  {(
                    [
                      { key: 'potplayer', label: 'PotPlayer 打开' },
                      { key: 'iina', label: 'IINA 打开' },
                      { key: 'vlc', label: 'VLC 打开' },
                      { key: 'infuse', label: 'Infuse 打开' },
                      { key: 'copy', label: '复制播放流地址' },
                    ] as const
                  ).map((item) => (
                    <button
                      key={item.key}
                      type="button"
                      onClick={() => void launchExternalPlayer(item.key)}
                      className="w-full text-left px-3 py-1.5 rounded-xl text-xs text-content hover:bg-hover transition-colors"
                    >
                      {item.label}
                    </button>
                  ))}
                </div>
              )}
            </div>
            <button
              className="btn-ghost btn-sm hidden sm:inline-flex"
              onClick={() => {
                if (!currentUrl) return;
                enqueueDownload({
                  url: currentUrl,
                  // 多集才带集数后缀；单集影片（含电影）文件名就是纯标题
                  title: `${videoTitle}${episodes.length > 1 ? ` 第${currentIndex + 1}集` : ''}`,
                  format: 'MP4',
                });
              }}
            >
              <Icon name="download" className="w-4 h-4" />
              <span className="ml-1">下载本集</span>
            </button>
            <button className="btn-ghost btn-sm" onClick={() => setSwitchOpen(true)}>
              <span className="sm:hidden">切源</span>
              <span className="hidden sm:inline">切换资源</span>
            </button>
            {/* 手机端更多菜单：收纳投屏 / 一起看 / 外部播放 / 下载，保证顶栏只留返回与片名 */}
            <div className="relative sm:hidden">
              <button
                type="button"
                className="btn-ghost btn-sm px-2.5"
                aria-label="更多播放操作"
                aria-expanded={mobileMoreOpen}
                onClick={() => setMobileMoreOpen((v) => !v)}
              >
                <Icon name="menu" className="w-4 h-4" />
              </button>
              {mobileMoreOpen && (
                <div className="absolute right-0 top-full mt-2 w-44 rounded-2xl bg-surface-raised border border-line shadow-xl p-1.5 z-50 space-y-0.5">
                  <button
                    type="button"
                    className="w-full text-left px-3 py-1.5 rounded-xl text-xs text-content hover:bg-hover transition-colors"
                    onClick={() => {
                      setMobileMoreOpen(false);
                      setHandoffOpen(true);
                    }}
                  >
                    接力 / 投屏
                  </button>
                  <button
                    type="button"
                    className="w-full text-left px-3 py-1.5 rounded-xl text-xs text-content hover:bg-hover transition-colors"
                    onClick={() => {
                      setMobileMoreOpen(false);
                      setPartyPanelOpen(true);
                    }}
                  >
                    {roomParam ? '一起看中' : '一起看'}
                  </button>
                  <button
                    type="button"
                    className="w-full text-left px-3 py-1.5 rounded-xl text-xs text-content hover:bg-hover transition-colors"
                    onClick={() => {
                      setMobileMoreOpen(false);
                      setExternalMenuOpen(true);
                    }}
                  >
                    外部播放
                  </button>
                  <button
                    type="button"
                    className="w-full text-left px-3 py-1.5 rounded-xl text-xs text-content hover:bg-hover transition-colors"
                    onClick={() => {
                      setMobileMoreOpen(false);
                      if (!currentUrl) return;
                      enqueueDownload({
                        url: currentUrl,
                        title: `${videoTitle}${episodes.length > 1 ? ` 第${currentIndex + 1}集` : ''}`,
                        format: 'MP4',
                      });
                    }}
                  >
                    下载本集
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
      </header>

      <main className="flex-1 max-w-7xl w-full mx-auto px-4 py-5">
        <div className="grid grid-cols-1 lg:grid-cols-[1fr_320px] gap-4">
          <div>
            <div ref={playerFrameRef} className="aspect-video bg-black rounded-2xl overflow-hidden shadow-[0_12px_36px_rgba(17,19,21,0.1)]">
              {currentUrl ? (
                <PlayerShell
                  url={currentUrl}
                  title={videoTitle}
                  adFilter={store.adFilter}
                  adBlacklist={adBlacklist}
                  autoplayNext={store.autoplayNext}
                  skipMark={skipMark}
                  autoSkipSegments={store.autoSkipSegments}
                  volumeBoost={store.volumeBoost}
                  miniProgressBar={store.miniProgressBar}
                  pendingStart={pendingStart}
                  onPendingStart={setPendingStart}
                  onPlayerApi={(api) => {
                    playerApiRef.current = api;
                    if (api && roomParam && partyHostKey) {
                      // 房主进入房间后立刻对齐一次状态，访客首屏就能跟上
                      void postPartyState(roomParam, partyHostKey, {
                        title: videoTitle,
                        sourceKey,
                        vodId,
                        index: currentIndex,
                        position: api.getCurrentTime(),
                        playing: !api.isPaused(),
                      }).catch(() => {});
                    }
                  }}
                  onRecordSegment={handleRecordSegment}
                  episodeKey={`${sourceKey}:${vodId}:${currentIndex}`}
                  nextUrl={currentIndex + 1 < episodes.length ? episodes[currentIndex + 1] : undefined}
                  nextEpisodeKey={currentIndex + 1 < episodes.length ? `${sourceKey}:${vodId}:${currentIndex + 1}` : undefined}
                  getRestorePosition={getRestorePosition}
                  onTimeUpdate={(position, duration) => {
                    handleProgress(position, duration);
                    mediaBridgeRef.current?.setPositionState({ duration, position });
                    if (partyHostKey) pushPartyState(position, true);
                  }}
                  onPause={(position, duration) => {
                    handleProgress(position, duration);
                    mediaBridgeRef.current?.setPlaybackState('paused');
                    if (partyHostKey) pushPartyState(position, false);
                  }}
                  onPlaybackStateChange={(playing) => {
                    mediaBridgeRef.current?.setPlaybackState(playing ? 'playing' : 'paused');
                  }}
                  onSeek={(seconds) => {
                    mediaBridgeRef.current?.setPositionState({
                      duration: playerApiRef.current?.getDuration() ?? 0,
                      position: seconds,
                    });
                  }}
                  onEnded={handleEnded}
                  hasPrevEpisode={currentIndex > 0}
                  hasNextEpisode={episodes.length > 0 && currentIndex < episodes.length - 1}
                  onPrevEpisode={() => goEpisode(currentIndex - 1)}
                  onNextEpisode={() => goEpisode(currentIndex + 1)}
                  danmakuComments={danmakuComments}
                  danmakuSettings={store.danmakuSettings}
                  onToggleDanmaku={() =>
                    store.updateSettings({
                      danmakuSettings: {
                        ...store.danmakuSettings,
                        enabled: !store.danmakuSettings.enabled,
                      },
                    })
                  }
                  subtitleCues={subtitleCues}
                  subtitleSettings={store.subtitleSettings}
                  onToggleSubtitle={() =>
                    store.updateSettings({
                      subtitleSettings: {
                        ...store.subtitleSettings,
                        enabled: !store.subtitleSettings.enabled,
                      },
                    })
                  }
                  onLoadSubtitleFile={(f) => void handleLoadSubtitleFile(f)}
                  playbackRate={store.playbackRate}
                  onPlaybackRateChange={(rate) => store.updateSettings({ playbackRate: rate })}
                  nightDrc={nightDrc}
                  audioOnlyMode={audioOnlyMode}
                  onExitAudioOnly={() => setAudioOnlyMode(false)}
                  abLoop={abLoop}
                  onPrefetchSeconds={setPrefetchedSeconds}
                  onStallSwitchSource={(t) => void handleStallSwitchSource(t)}
                  onRequestSwitchSource={() => setSwitchOpen(true)}
                  customSettings={store.playerCustomSettings}
                  onQuality={(height) => {
                    // 播放实测是最权威的画质来源，回写后搜索列表里该「源 + 影片」直接显示
                    if (!sourceKey || !vodId) return;
                    useAppStore.getState().setQuality({
                      [qualityKey(sourceKey, vodId)]: { height, from: 'play', timestamp: Date.now() },
                    });
                  }}
                />
              ) : (
                <div className="w-full h-full flex items-center justify-center">
                  {detailQuery.isLoading ? (
                    <Spinner size="lg" />
                  ) : (
                    <p className="text-faint text-sm">
                      {detailQuery.isError ? '视频加载失败，请尝试其他资源' : '无可用播放地址'}
                    </p>
                  )}
                </div>
              )}
            </div>

            {currentUrl && (
              <DanmakuEmitter
                enabled={store.danmakuSettings.enabled}
                onToggleEnabled={() =>
                  store.updateSettings({
                    danmakuSettings: {
                      ...store.danmakuSettings,
                      enabled: !store.danmakuSettings.enabled,
                    },
                  })
                }
                onSend={handleSendDanmaku}
                sending={danmakuSending}
                boundMediaUrl={boundMediaUrl}
                onBindMediaUrl={(nextUrl) => {
                  setBoundMediaUrl(nextUrl);
                  toast(nextUrl ? '已绑定外部平台链接，正在同步弹幕' : '已恢复自动匹配弹幕', 'info');
                }}
                activeProviderLabel={danmakuSources[0] || 'danmu.zxz.ee'}
                danmakuCount={danmakuComments.length}
                danmakuLoading={danmakuLoading}
                hint={danmakuHint}
              />
            )}

            {/* 影片标题与外部播放 / 进阶工具栏（遵循 v5 渐进式披露，保持主画布克制清爽） */}
            <div className="mt-3.5 space-y-2.5">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <div>
                  <div className="flex items-center gap-2 flex-wrap">
                    <h2 className="font-display text-xl sm:text-2xl font-bold text-content tracking-tight">
                      {videoTitle}
                    </h2>
                    {store.incognitoMode && (
                      <span className="chip bg-chip text-muted" title="无痕观影：不写入历史与进度">
                        <Icon name="eyeOff" className="w-3 h-3" />
                        无痕
                      </span>
                    )}
                    {roomParam && (
                      <span className="chip bg-accent/10 text-content" title="一起看同步放映室">
                        <span className="w-1.5 h-1.5 rounded-full bg-danger" />
                        房间 {roomParam}
                      </span>
                    )}
                  </div>
                  <p className="text-xs text-muted mt-0.5 space-x-2">
                    {detailQuery.data?.videoInfo?.year && <span>{detailQuery.data.videoInfo.year}</span>}
                    {detailQuery.data?.videoInfo?.typeName && <span>{detailQuery.data.videoInfo.typeName}</span>}
                    <span>{source.name}</span>
                  </p>
                </div>
                <label className="flex items-center gap-1.5 text-xs text-muted cursor-pointer">
                  <input
                    type="checkbox"
                    className="h-3.5 w-3.5 accent-content"
                    checked={store.autoplayNext}
                    onChange={(e) => store.updateSettings({ autoplayNext: e.target.checked })}
                  />
                  自动连播
                </label>
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  className="px-3 py-1 rounded-full bg-surface border border-line text-xs text-content hover:bg-hover transition-colors"
                  onClick={() => void launchExternalPlayer('potplayer')}
                >
                  <Icon name="playSolid" className="w-3 h-3 inline" /> PotPlayer
                </button>
                <button
                  type="button"
                  className="px-3 py-1 rounded-full bg-surface border border-line text-xs text-content hover:bg-hover transition-colors"
                  onClick={() => void launchExternalPlayer('iina')}
                >
                  IINA
                </button>
                <button
                  type="button"
                  className="px-3 py-1 rounded-full bg-surface border border-line text-xs text-content hover:bg-hover transition-colors"
                  onClick={() => void launchExternalPlayer('vlc')}
                >
                  VLC
                </button>
                <button
                  type="button"
                  className={cn(
                    'px-3 py-1 rounded-full border text-xs transition-colors',
                    sidebarTab === 'ai'
                      ? 'bg-accent text-on-accent border-accent'
                      : 'bg-surface border-line text-content hover:bg-hover'
                  )}
                  onClick={() => setSidebarTab('ai')}
                >
                  <Icon name="bot" className="w-3.5 h-3.5 inline" /> AI 伴看助手
                </button>
                <button
                  type="button"
                  className="px-3 py-1 rounded-full bg-surface border border-line text-xs text-content hover:bg-hover transition-colors"
                  onClick={openBookmarkCapture}
                  title="记录当前高光时刻与截帧（快捷键 B）"
                >
                  高光影记 (B)
                </button>
                <button
                  type="button"
                  className="px-3 py-1 rounded-full bg-surface border border-line text-xs text-content hover:bg-hover transition-colors"
                  onClick={() => void handleReportAd()}
                  title="跳过当前广告并上报域名到全局黑名单"
                >
                  这段是广告
                </button>

                {/* 低频进阶工具收进轻量「更多工具」菜单 */}
                <div className="relative ml-auto">
                  <button
                    type="button"
                    onClick={() => setMoreToolsOpen((v) => !v)}
                    className={cn(
                      'px-3 py-1 rounded-full border text-xs transition-colors',
                      moreToolsOpen || nightDrc || audioOnlyMode || sleepTimer !== 'off' || abLoop.a !== null
                        ? 'bg-chip border-content/30 text-content font-medium'
                        : 'bg-surface border-line text-muted hover:text-content'
                    )}
                  >
                    更多工具 ▾
                  </button>
                  {moreToolsOpen && (
                    <div className="absolute right-0 bottom-full mb-2 w-64 rounded-2xl bg-surface-raised border border-line shadow-2xl p-3 z-40 space-y-2.5 text-xs">
                      <button
                        type="button"
                        onClick={() => {
                          handleExportScreenshotWithSubtitle();
                          setMoreToolsOpen(false);
                        }}
                        className="w-full text-left px-2.5 py-1.5 rounded-xl hover:bg-hover text-content"
                      >
                        <Icon name="camera" className="w-3.5 h-3.5 inline" /> 导出带字幕台词剧照
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          setNightDrc((v) => !v);
                          toast(!nightDrc ? '已开启深夜人声增强 (DRC)' : '已关闭深夜人声增强', 'info');
                        }}
                        className="w-full flex items-center justify-between px-2.5 py-1.5 rounded-xl hover:bg-hover text-content"
                      >
                        <span><Icon name="moon" className="w-3.5 h-3.5 inline" /> 深夜人声增强 (DRC)</span>
                        <span className="text-[11px] text-muted">{nightDrc ? '开' : '关'}</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          setAudioOnlyMode((v) => {
                            const next = !v;
                            if (next) {
                              showLiveActivity({
                                id: 'audio-only',
                                kind: 'audio',
                                title: '息屏听剧模式',
                                detail: videoTitle,
                                actionLabel: '恢复画面',
                              });
                            } else {
                              dismissLiveActivity('audio-only');
                            }
                            return next;
                          });
                          setMoreToolsOpen(false);
                        }}
                        className="w-full flex items-center justify-between px-2.5 py-1.5 rounded-xl hover:bg-hover text-content"
                      >
                        <span><Icon name="headphones" className="w-3.5 h-3.5 inline" /> 纯音频息屏听剧</span>
                        <span className="text-[11px] text-muted">{audioOnlyMode ? '开' : '关'}</span>
                      </button>

                      <div className="px-2.5 py-1.5 rounded-xl bg-chip/60 space-y-1.5">
                        <div className="flex items-center justify-between text-[11px] text-muted">
                          <span><Icon name="repeat" className="w-3.5 h-3.5 inline" /> AB 区间循环</span>
                          {(abLoop.a !== null || abLoop.b !== null) && (
                            <button
                              type="button"
                              onClick={() => setAbLoop({ a: null, b: null })}
                              className="text-content underline"
                            >
                              清除
                            </button>
                          )}
                        </div>
                        <div className="flex gap-1.5">
                          <button
                            type="button"
                            onClick={() => {
                              const t = playerApiRef.current?.getCurrentTime() ?? 0;
                              setAbLoop((prev) => ({ ...prev, a: t }));
                              toast(`已设 A 点: ${formatTime(t)}`, 'info');
                            }}
                            className="flex-1 py-1 rounded-lg bg-surface border border-line text-[11px]"
                          >
                            {abLoop.a !== null ? `A: ${formatTime(abLoop.a)}` : '设 A 点'}
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              const t = playerApiRef.current?.getCurrentTime() ?? 0;
                              setAbLoop((prev) => ({ ...prev, b: t }));
                              toast(`已设 B 点: ${formatTime(t)}`, 'info');
                            }}
                            className="flex-1 py-1 rounded-lg bg-surface border border-line text-[11px]"
                          >
                            {abLoop.b !== null ? `B: ${formatTime(abLoop.b)}` : '设 B 点'}
                          </button>
                        </div>
                      </div>

                      <div className="px-2.5 py-1.5 rounded-xl bg-chip/60 space-y-1.5">
                        <div className="text-[11px] text-muted"><Icon name="clock" className="w-3.5 h-3.5 inline" /> 睡眠定时</div>
                        <div className="flex flex-wrap gap-1">
                          {(
                            [
                              { key: 'off', label: '关闭' },
                              { key: 'episode', label: '播完本集' },
                              { key: 15, label: '15m' },
                              { key: 30, label: '30m' },
                              { key: 60, label: '60m' },
                            ] as const
                          ).map((opt) => (
                            <button
                              key={String(opt.key)}
                              type="button"
                              onClick={() => {
                                setSleepTimer(opt.key);
                                toast(
                                  opt.key === 'off'
                                    ? '已关闭睡眠定时'
                                    : opt.key === 'episode'
                                      ? '将在本集播完后停止'
                                      : `将在 ${opt.key} 分钟后渐弱停止`,
                                  'info'
                                );
                              }}
                              className={cn(
                                'px-2 py-0.5 rounded-full text-[10px]',
                                sleepTimer === opt.key
                                  ? 'bg-accent text-on-accent'
                                  : 'bg-surface border border-line text-muted'
                              )}
                            >
                              {opt.label}
                            </button>
                          ))}
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              </div>
            </div>

            <SkipMarkPanel
              open={skipPanelOpen}
              onClose={() => setSkipPanelOpen(false)}
              markKey={markKey}
              pendingStart={pendingStart}
              onPendingStart={setPendingStart}
              mobileMaxHeight={sheetMaxHeight}
              getPlayerClock={() => {
                const api = playerApiRef.current;
                if (!api) return null;
                return {
                  currentTime: api.getCurrentTime(),
                  duration: api.getDuration(),
                  seek: (s) => api.seek(s),
                  pause: () => api.pause(),
                  isPaused: () => api.isPaused(),
                };
              }}
            />

            {/* 片尾系列宇宙顺看浮层 */}
            {seriesEndPrompt && seriesNeighbors.next && (
              <div className="mt-3 rounded-2xl bg-surface-raised border border-line p-3.5 flex flex-wrap items-center justify-between gap-3 shadow-sm">
                <div className="text-xs text-content">
                  <span className="text-muted">本片已播完 · 同系列下一部：</span>
                  <span className="font-semibold">{seriesNeighbors.next.title}</span>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    className="btn-ghost btn-sm rounded-full"
                    onClick={() => setSeriesEndPrompt(false)}
                  >
                    留在本页
                  </button>
                  <Link
                    href={buildWatchUrl({
                      sourceKey: seriesNeighbors.next.sourceKey,
                      sourceUrl: seriesNeighbors.next.sourceUrl,
                      vodId: seriesNeighbors.next.vodId,
                      index: 0,
                      title: seriesNeighbors.next.title,
                    })}
                    className="btn-primary btn-sm rounded-full"
                  >
                    立即连看 →
                  </Link>
                </div>
              </div>
            )}

            {/* 播放页下方影片完整信息区：片库状态、导演主演标签、剧透防火墙、系列串联 */}
            <WatchInfoSection
              videoTitle={videoTitle}
              sourceKey={sourceKey}
              sourceUrl={source?.url}
              vodId={vodId}
              episodesCount={episodes.length}
              currentIndex={currentIndex}
              profileId={profileId}
              info={detailQuery.data?.videoInfo}
              libraryEntry={libraryEntry}
              collections={collections}
              colMenuOpen={colMenuOpen}
              setColMenuOpen={setColMenuOpen}
              seriesNeighbors={seriesNeighbors}
              onToggleLibrary={async (status) => {
                if (!vodId) return;
                if (libraryEntry?.status === status) {
                  const removed = await removeLibraryEntry(sourceKey, vodId, profileId);
                  scheduleSync(profileId);
                  if (removed) {
                    toast(`已从片库移除「${videoTitle}」`, 'info', {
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
                const info = detailQuery.data?.videoInfo;
                await upsertLibraryEntry({
                  profileId,
                  sourceKey,
                  sourceUrl: source?.url,
                  vodId,
                  title: videoTitle,
                  pic: info?.cover,
                  typeName: info?.typeName,
                  year: info?.year,
                  area: info?.area,
                  // 入库前统一清洗，避免把原始标签写进 IndexedDB 长期留存
                  director: sanitizeVodText(info?.director),
                  actor: sanitizeVodText(info?.actor),
                  desc: sanitizeVodText(info?.desc),
                  status,
                  totalEpisodes: episodes.length || 1,
                  watchedEpisode: currentIndex,
                  latestEpisode: episodes.length || 1,
                });
                scheduleSync(profileId);
                toast('已更新片库状态', 'success');
              }}
            />
          </div>

          {/* 右侧三栏 Tab：选集 | 弹幕与字幕 | 跳过与 AI */}
          <WatchSidebarTabs
            activeTab={sidebarTab}
            onTabChange={setSidebarTab}
            episodes={episodes}
            currentIndex={currentIndex}
            reversed={reversed}
            onToggleReversed={() => setReversed((v) => !v)}
            orderedEpisodes={orderedEpisodes}
            detailLoading={detailQuery.isLoading}
            detailError={detailQuery.isError}
            antiSpoiler={Boolean(libraryEntry?.status === 'watching' && (libraryEntry.antiSpoiler ?? true))}
            watchedEpisode={libraryEntry?.watchedEpisode ?? currentIndex}
            onSelectEpisode={goEpisode}
            onBatchDownload={(indices) => {
              let queued = 0;
              for (const idx of indices) {
                const epUrl = episodes[idx];
                if (!epUrl) continue;
                enqueueDownload({
                  url: epUrl,
                  title: `${videoTitle} 第${idx + 1}集`,
                  format: 'MP4',
                });
                queued += 1;
              }
              if (queued > 0) toast(`已批量加入 ${queued} 集到离线下载队列`, 'success');
            }}
            danmakuSettings={store.danmakuSettings}
            onUpdateDanmaku={(patch) =>
              store.updateSettings({ danmakuSettings: { ...store.danmakuSettings, ...patch } })
            }
            danmakuCount={danmakuComments.length}
            danmakuSources={danmakuSources}
            danmakuMatchedTitle={danmakuMatchedTitle}
            danmakuDiagnostics={danmakuDiagnostics}
            danmakuMeta={danmakuMeta}
            danmakuHint={danmakuHint}
            danmakuLoading={danmakuLoading}
            videoTitle={videoTitle}
            onManualMatchEpisodeId={(episodeId, label) => {
              setManualDanmakuEpId({ episodeId, label });
              toast(`已切换弹幕匹配：${label}`, 'success');
            }}
            subtitleSettings={store.subtitleSettings}
            onUpdateSubtitle={(patch) =>
              store.updateSettings({ subtitleSettings: { ...store.subtitleSettings, ...patch } })
            }
            subtitleCues={subtitleCues}
            subtitleFileName={subtitleFileName}
            onLoadSubtitleFile={(f) => void handleLoadSubtitleFile(f)}
            onTranslateSubtitles={() => void handleTranslateSubtitles()}
            translatingSubtitles={translatingSubtitles}
            translateProgress={translateProgress}
            autoSkipSegments={store.autoSkipSegments}
            onToggleAutoSkip={(enabled) => store.updateSettings({ autoSkipSegments: enabled })}
            skipMark={skipMark}
            onApplyRecommendedSkip={() => {
              const duration = playerApiRef.current?.getDuration() || 2400;
              const suggested = suggestDefaultSkipSegments(duration);
              if (suggested.length === 0) {
                toast('当前影片时长较短，暂无推荐跳过区间', 'info');
                return;
              }
              useAppStore.getState().setSkipMark(markKey, suggested);
              toast('已应用智能推荐片头/片尾点位至全剧', 'success');
            }}
            onOpenSkipPanel={() => setSkipPanelOpen(true)}
            playbackRate={store.playbackRate}
            onPlaybackRateChange={(rate) => {
              store.updateSettings({ playbackRate: rate });
              playerApiRef.current?.setPlaybackRate?.(rate);
            }}
            playerCustomSettings={store.playerCustomSettings}
            onUpdatePlayerCustom={(patch) =>
              store.updateSettings({
                playerCustomSettings: { ...store.playerCustomSettings, ...patch },
              })
            }
            videoDesc={sanitizeVodText(detailQuery.data?.videoInfo?.desc)}
            videoYear={detailQuery.data?.videoInfo?.year}
            videoType={detailQuery.data?.videoInfo?.typeName}
          />
        </div>
      </main>

      <HandoffPopover
        open={handoffOpen}
        onClose={() => setHandoffOpen(false)}
        handoffUrl={buildHandoffUrl(window.location.origin, {
          sourceKey,
          vodId,
          index: currentIndex,
          title: videoTitle,
          sourceUrl: source?.url,
          detail: source?.detail,
          room: roomParam || undefined,
          position: Math.floor(playerApiRef.current?.getCurrentTime() ?? 0),
        })}
        compactUrl={buildCompactHandoffUrl(window.location.origin, {
          sourceKey,
          vodId,
          index: currentIndex,
          room: roomParam || undefined,
          position: Math.floor(playerApiRef.current?.getCurrentTime() ?? 0),
        })}
        currentTime={playerApiRef.current?.getCurrentTime() ?? 0}
        title={videoTitle}
        onCopy={async () => {
          const ok = await copyToClipboard(
            buildHandoffUrl(window.location.origin, {
              sourceKey,
              vodId,
              index: currentIndex,
              title: videoTitle,
              sourceUrl: source?.url,
              detail: source?.detail,
              room: roomParam || undefined,
              position: Math.floor(playerApiRef.current?.getCurrentTime() ?? 0),
            })
          );
          toast(ok ? '接力链接已复制，可在另一台设备接着看' : '复制失败，请手动选择链接', ok ? 'success' : 'error');
        }}
        hasRemotePlayback={Boolean(playerApiRef.current?.promptRemotePlayback)}
        onRemotePlayback={() => {
          void playerApiRef.current?.promptRemotePlayback?.().then((ok) => {
            if (ok) {
              toast('已发起投屏', 'success');
              setHandoffOpen(false);
            } else {
              toast('未找到可投屏设备，或当前浏览器不支持', 'warning');
            }
          });
        }}
      />

      {partyPanelOpen && (
        <WatchPartyPanel
          roomId={roomParam}
          hostKey={partyHostKey}
          connected={party.connected}
          error={partyError || party.error}
          members={party.members}
          messages={party.messages}
          chatOpen={partyChatOpen}
          onToggleChat={() => setPartyChatOpen((v) => !v)}
          chatText={partyChatText}
          onChatTextChange={setPartyChatText}
          onSendChat={async () => {
            const text = partyChatText.trim();
            if (!text) return;
            try {
              await postPartyChat(roomParam, partyMemberId, partyName, text);
              setPartyChatText('');
            } catch (err) {
              toast(err instanceof Error ? err.message : '发送失败', 'error');
            }
          }}
          creating={partyCreating}
          onCreate={async () => {
            setPartyCreating(true);
            try {
              const res = await createPartyRoom({
                hostName: partyName,
                state: {
                  title: videoTitle,
                  sourceKey,
                  vodId,
                  index: currentIndex,
                  position: playerApiRef.current?.getCurrentTime() ?? 0,
                  playing: !(playerApiRef.current?.isPaused() ?? true),
                },
              });
              setPartyHostKey(res.hostKey);
              const sp = new URLSearchParams(searchParams.toString());
              sp.set('room', res.roomId);
              router.replace(`/watch?${sp.toString()}`, { scroll: false });
              toast('房间已创建，把链接发给好友即可一起看', 'success');
            } catch (err) {
              toast(err instanceof Error ? err.message : '创建房间失败', 'error');
            } finally {
              setPartyCreating(false);
            }
          }}
          onCopyInvite={async () => {
            const invite = roomParam ? `${window.location.origin}/watch?room=${encodeURIComponent(roomParam)}` : '';
            if (!invite) return;
            const ok = await copyToClipboard(invite);
            toast(ok ? '邀请链接已复制' : '复制失败', ok ? 'success' : 'error');
          }}
          onLeave={() => {
            setPartyPanelOpen(false);
            const sp = new URLSearchParams(searchParams.toString());
            sp.delete('room');
            router.replace(`/watch?${sp.toString()}`, { scroll: false });
            setPartyHostKey('');
          }}
          onClose={() => setPartyPanelOpen(false)}
        />
      )}

      {bookmarkModalOpen && bookmarkDraft && (
        <div
          className="fixed inset-0 z-[70] flex items-center justify-center bg-black/35 backdrop-blur-sm p-4"
          onClick={(e) => {
            if (e.target === e.currentTarget) setBookmarkModalOpen(false);
          }}
        >
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              const saved = await addBookmark({
                profileId,
                sourceKey,
                sourceUrl: source?.url,
                vodId: vodId || currentUrl,
                title: videoTitle,
                episodeIndex: currentIndex,
                timeSeconds: bookmarkDraft.timeSeconds,
                screenshotDataUrl: bookmarkDraft.screenshotDataUrl,
                subtitleText: bookmarkDraft.subtitleText.trim() || undefined,
                note: bookmarkDraft.note.trim() || undefined,
              });
              scheduleSync(profileId);
              setBookmarkModalOpen(false);
              toast(`已保存高光影记（${formatTime(saved.timeSeconds)}）`, 'success', {
                duration: 5000,
                action: {
                  label: '撤销',
                  onClick: () => {
                    void removeBookmark(saved.id).then(() => scheduleSync(profileId));
                  },
                },
              });
            }}
            className="w-full max-w-md bg-surface rounded-2xl border border-line shadow-2xl p-5 space-y-3.5"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-semibold text-content">
                保存高光影记 · {formatTime(bookmarkDraft.timeSeconds)}
              </h3>
              <button
                type="button"
                onClick={() => setBookmarkModalOpen(false)}
                className="p-1 rounded-full text-muted hover:text-content"
              >
                <Icon name="close" className="w-4 h-4" />
              </button>
            </div>
            {bookmarkDraft.screenshotDataUrl && (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={bookmarkDraft.screenshotDataUrl}
                alt="当前帧截图"
                className="w-full aspect-video object-cover rounded-xl bg-black"
              />
            )}
            <input
              className="input w-full text-xs"
              placeholder="可选：摘录一句台词或字幕..."
              value={bookmarkDraft.subtitleText}
              onChange={(e) =>
                setBookmarkDraft((prev) => (prev ? { ...prev, subtitleText: e.target.value } : prev))
              }
            />
            <textarea
              rows={2}
              className="input w-full text-sm resize-none"
              placeholder="记录此刻随感..."
              value={bookmarkDraft.note}
              onChange={(e) =>
                setBookmarkDraft((prev) => (prev ? { ...prev, note: e.target.value } : prev))
              }
              autoFocus
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                className="btn-ghost btn-sm rounded-full"
                onClick={() => setBookmarkModalOpen(false)}
              >
                取消
              </button>
              <button type="submit" className="btn-primary btn-sm rounded-full">
                保存影记
              </button>
            </div>
          </form>
        </div>
      )}

      {switchOpen && (
        <SwitchSourceModal
          currentTitle={videoTitle}
          currentSourceKey={sourceKey}
          currentVodId={vodId}
          currentIndex={currentIndex}
          currentEpisodes={episodes}
          currentLabels={episodeLabels}
          currentPlayRoutes={detailQuery.data?.playRoutes}
          currentRouteIndex={routeIdx}
          currentSourceUrl={source?.url}
          currentSourceDetail={source?.detail}
          getCurrentTime={() => playerApiRef.current?.getCurrentTime() ?? 0}
          onClose={() => setSwitchOpen(false)}
        />
      )}
    </div>
  );
}

function WatchInfoSection({
  videoTitle,
  sourceKey,
  sourceUrl,
  vodId,
  profileId,
  info,
  libraryEntry,
  collections,
  colMenuOpen,
  setColMenuOpen,
  seriesNeighbors,
  onToggleLibrary,
}: {
  videoTitle: string;
  sourceKey: string;
  sourceUrl?: string;
  vodId: string;
  episodesCount: number;
  currentIndex: number;
  profileId: string;
  info?: import('@/lib/types').VideoInfo;
  libraryEntry?: import('@/lib/db').LibraryEntry;
  collections: import('@/lib/db').CollectionEntry[];
  colMenuOpen: boolean;
  setColMenuOpen: (v: boolean | ((prev: boolean) => boolean)) => void;
  seriesNeighbors: ReturnType<typeof findSeriesNeighbors>;
  onToggleLibrary: (status: LibraryStatus) => Promise<void>;
}) {
  const router = useRouter();
  const { toast } = useToast();
  const [descRevealed, setDescRevealed] = useState(false);

  // 兜底清洗：接口已清洗过，但本地缓存的旧详情/旧片库记录可能仍是原始富文本
  const desc = sanitizeVodText(info?.desc);
  const directors = parsePeopleTags(sanitizeVodText(info?.director));
  const actors = parsePeopleTags(sanitizeVodText(info?.actor));
  const antiSpoiler = Boolean(libraryEntry?.status === 'watching' && (libraryEntry.antiSpoiler ?? true));

  return (
    <section className="mt-4 rounded-2xl bg-surface border border-line/80 p-4 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          {(
            [
              { key: 'watching', label: '在看' },
              { key: 'wish', label: '想看' },
              { key: 'watched', label: '已看' },
            ] as { key: LibraryStatus; label: string }[]
          ).map((opt) => {
            const active = libraryEntry?.status === opt.key;
            return (
              <button
                key={opt.key}
                type="button"
                onClick={() => void onToggleLibrary(opt.key)}
                className={cn(
                  'px-3 py-1 rounded-full text-xs font-medium transition-colors',
                  active ? 'bg-accent text-on-accent' : 'bg-chip text-muted hover:text-content'
                )}
              >
                {active ? `✓ ${opt.label}` : opt.label}
              </button>
            );
          })}

          {vodId && (
            <div className="relative">
              <button
                type="button"
                onClick={() => setColMenuOpen((v) => !v)}
                className="px-3 py-1 rounded-full text-xs font-medium bg-chip text-muted hover:text-content transition-colors"
              >
                + 加入片单
              </button>
              {colMenuOpen && (
                <div className="absolute left-0 bottom-full mb-1.5 w-52 rounded-2xl bg-surface-raised border border-line shadow-xl p-2 z-20 space-y-1">
                  {collections.length > 0 ? (
                    collections.map((col) => (
                      <button
                        key={col.id}
                        type="button"
                        onClick={async () => {
                          await addItemToCollection(col.id, {
                            sourceKey,
                            sourceUrl,
                            vodId,
                            title: videoTitle,
                            pic: info?.cover,
                            typeName: info?.typeName,
                            year: info?.year,
                          });
                          scheduleSync(profileId);
                          setColMenuOpen(false);
                          toast(`已加入片单「${col.name}」`, 'success');
                        }}
                        className="w-full text-left px-2.5 py-1.5 rounded-lg text-xs hover:bg-hover truncate"
                      >
                        {col.name}
                      </button>
                    ))
                  ) : (
                    <div className="px-2 py-1.5 text-xs text-faint">请先在片库中新建片单</div>
                  )}
                </div>
              )}
            </div>
          )}
        </div>

        {libraryEntry?.status === 'watching' && (
          <button
            type="button"
            onClick={async () => {
              await upsertLibraryEntry({ ...libraryEntry, antiSpoiler: !antiSpoiler });
              scheduleSync(profileId);
              toast(!antiSpoiler ? '已开启剧透防火墙' : '已关闭剧透防火墙', 'info');
            }}
            className={cn(
              'px-2.5 py-1 rounded-full text-xs transition-colors',
              antiSpoiler ? 'bg-accent text-on-accent' : 'bg-chip text-muted hover:text-content'
            )}
          >
            {antiSpoiler ? '防剧透已开' : '防剧透已关'}
          </button>
        )}
      </div>

      {(directors.length > 0 || actors.length > 0) && (
        <div className="flex flex-wrap items-center gap-1.5 text-xs">
          {directors.map((d) => (
            <button
              key={`d-${d}`}
              type="button"
              onClick={() => router.push(`/?s=${encodeURIComponent(d)}`)}
              className="px-2.5 py-0.5 rounded-full bg-chip text-content hover:bg-hover transition-colors"
              title={`搜索导演「${d}」`}
            >
              导演 · {d}
            </button>
          ))}
          {actors.map((a) => (
            <button
              key={`a-${a}`}
              type="button"
              onClick={() => router.push(`/?s=${encodeURIComponent(a)}`)}
              className="px-2.5 py-0.5 rounded-full bg-chip text-muted hover:text-content hover:bg-hover transition-colors"
              title={`搜索主演「${a}」`}
            >
              {a}
            </button>
          ))}
        </div>
      )}

      {desc && (
        <p
          onClick={() => antiSpoiler && setDescRevealed((v) => !v)}
          className={cn(
            'text-xs text-muted leading-relaxed line-clamp-3 transition-all',
            antiSpoiler && !descRevealed && 'blur-[3px] hover:blur-none cursor-pointer select-none'
          )}
        >
          {desc}
        </p>
      )}

      {(seriesNeighbors.prev || seriesNeighbors.next) && (
        <div className="pt-2 border-t border-line/70 flex flex-wrap items-center gap-2 text-xs">
          <span className="text-faint">同系列串联：</span>
          {seriesNeighbors.prev && (
            <Link
              href={buildWatchUrl({
                sourceKey: seriesNeighbors.prev.sourceKey,
                sourceUrl: seriesNeighbors.prev.sourceUrl,
                vodId: seriesNeighbors.prev.vodId,
                index: 0,
                title: seriesNeighbors.prev.title,
              })}
              className="px-2.5 py-1 rounded-full bg-chip text-content hover:bg-hover"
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
              className="px-2.5 py-1 rounded-full bg-accent text-on-accent"
            >
              下一部：{seriesNeighbors.next.title} →
            </Link>
          )}
        </div>
      )}
    </section>
  );
}

function BackButton() {
  const router = useRouter();
  return (
    <button
      className="p-2 -ml-2 rounded-md text-muted hover:text-content hover:bg-hover transition-colors"
      onClick={() => {
        if (window.history.length > 1) router.back();
        else router.push('/');
      }}
      aria-label="返回"
    >
      <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7" />
      </svg>
    </button>
  );
}

/** 首页按钮：直达首页，避免从外链进入时逐级 back */
function HomeButton() {
  return (
    <Link
      href="/"
      className="p-2 rounded-md text-muted hover:text-content hover:bg-hover transition-colors"
      aria-label="回首页"
      title="回首页"
    >
      <Icon name="home" className="w-5 h-5" />
    </Link>
  );
}
