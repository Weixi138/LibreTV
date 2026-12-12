'use client';

import { useCallback, useEffect, useRef, useState, type MutableRefObject } from 'react';
import type { AppRouterInstance } from 'next/dist/shared/lib/app-router-context.shared-runtime';
import type { ReadonlyURLSearchParams } from 'next/navigation';
import type { PlayerSkipApi } from '@/components/player-shell';
import { copyToClipboard } from '@/lib/clipboard';
import {
  createPartyRoom,
  joinPartyRoom,
  postPartyChat,
  postPartyState,
  useWatchParty,
} from '@/lib/party-client';
import { formatTime } from '@/lib/utils';

type ToastFn = (
  message: string,
  type?: 'info' | 'success' | 'warning' | 'error'
) => void;

interface UseWatchPartyRoomOptions {
  roomParam: string;
  verified: boolean;
  partyName: string;
  sourceKey: string;
  vodId: string;
  videoTitle: string;
  currentIndex: number;
  playerApiRef: MutableRefObject<PlayerSkipApi | null>;
  goEpisodeRef: MutableRefObject<(index: number) => void>;
  router: AppRouterInstance;
  searchParams: ReadonlyURLSearchParams;
  toast: ToastFn;
}

export function useWatchPartyRoom({
  roomParam,
  verified,
  partyName,
  sourceKey,
  vodId,
  videoTitle,
  currentIndex,
  playerApiRef,
  goEpisodeRef,
  router,
  searchParams,
  toast,
}: UseWatchPartyRoomOptions) {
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
  const partyFollowedRef = useRef(false);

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
      goEpisodeRef.current(st.index);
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
  }, [partySnapshot, partyHostKey, roomParam, sourceKey, currentIndex, goEpisodeRef, playerApiRef]);

  // 房主：暂停/进度变化同步到房间
  useEffect(() => {
    if (!roomParam || !partyHostKey) return;
    pushPartyState(playerApiRef.current?.getCurrentTime() ?? 0, false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentIndex]);

  const syncHostEpisode = useCallback(
    (index: number) => {
      if (!partyHostKey) return;
      void postPartyState(roomParam, partyHostKey, {
        title: videoTitle,
        sourceKey,
        vodId,
        index,
        position: 0,
        playing: true,
      }).catch(() => {});
    },
    [partyHostKey, roomParam, videoTitle, sourceKey, vodId]
  );

  const syncHostOnPlayerReady = useCallback(
    (apiInst: PlayerSkipApi | null) => {
      if (apiInst && roomParam && partyHostKey) {
        // 房主进入房间后立刻对齐一次状态，访客首屏就能跟上
        void postPartyState(roomParam, partyHostKey, {
          title: videoTitle,
          sourceKey,
          vodId,
          index: currentIndex,
          position: apiInst.getCurrentTime(),
          playing: !apiInst.isPaused(),
        }).catch(() => {});
      }
    },
    [roomParam, partyHostKey, videoTitle, sourceKey, vodId, currentIndex]
  );

  const handleSendPartyChat = useCallback(async () => {
    const text = partyChatText.trim();
    if (!text) return;
    try {
      await postPartyChat(roomParam, partyMemberId, partyName, text);
      setPartyChatText('');
    } catch (err) {
      toast(err instanceof Error ? err.message : '发送失败', 'error');
    }
  }, [partyChatText, roomParam, partyMemberId, partyName, toast]);

  const handleCreateRoom = useCallback(async () => {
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
  }, [partyName, videoTitle, sourceKey, vodId, currentIndex, playerApiRef, searchParams, router, toast]);

  const handleCopyPartyInvite = useCallback(async () => {
    const invite = roomParam ? `${window.location.origin}/watch?room=${encodeURIComponent(roomParam)}` : '';
    if (!invite) return;
    const ok = await copyToClipboard(invite);
    toast(ok ? '邀请链接已复制' : '复制失败', ok ? 'success' : 'error');
  }, [roomParam, toast]);

  const handleLeaveParty = useCallback(() => {
    setPartyPanelOpen(false);
    const sp = new URLSearchParams(searchParams.toString());
    sp.delete('room');
    router.replace(`/watch?${sp.toString()}`, { scroll: false });
    setPartyHostKey('');
  }, [searchParams, router]);

  return {
    party,
    partyPanelOpen,
    setPartyPanelOpen,
    partyChatOpen,
    setPartyChatOpen,
    partyChatText,
    setPartyChatText,
    partyCreating,
    partyHostKey,
    partyError,
    pushPartyState,
    syncHostEpisode,
    syncHostOnPlayerReady,
    handleSendPartyChat,
    handleCreateRoom,
    handleCopyPartyInvite,
    handleLeaveParty,
  };
}
