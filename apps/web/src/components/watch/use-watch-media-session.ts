'use client';

import { useEffect, useRef, type MutableRefObject } from 'react';
import type { PlayerSkipApi } from '@/components/player-shell';
import { dismissLiveActivity } from '@/lib/live-activity';
import { LiveActivityBridge } from '@/lib/live-activity-bridge';

interface UseWatchMediaSessionOptions {
  videoTitle: string;
  currentIndex: number;
  episodesLength: number;
  sourceName?: string;
  cover?: string;
  goEpisode: (index: number) => void;
  playerApiRef: MutableRefObject<PlayerSkipApi | null>;
}

export function useWatchMediaSession({
  videoTitle,
  currentIndex,
  episodesLength,
  sourceName,
  cover,
  goEpisode,
  playerApiRef,
}: UseWatchMediaSessionOptions) {
  const mediaBridgeRef = useRef<LiveActivityBridge | null>(null);
  const stallSwitchingRef = useRef(false);

  // —— 超级岛：断流自动换源状态映射（进入/离开该分支时各推一次） ——
  useEffect(() => {
    return () => {
      // 未完成的换源在离开本集时收起，避免超级岛残留旧集信息
      // eslint-disable-next-line react-hooks/exhaustive-deps
      if (stallSwitchingRef.current) dismissLiveActivity('source-switch');
    };
  }, [videoTitle, currentIndex]);

  // —— Media Session / HyperOS 超级岛桥接（点播） ——
  useEffect(() => {
    const bridge = new LiveActivityBridge();
    mediaBridgeRef.current = bridge;
    bridge.setMetadata({
      title: videoTitle,
      artist: `第 ${currentIndex + 1} 集${episodesLength > 0 ? ` / 共 ${episodesLength} 集` : ''}`,
      album: sourceName || 'LibreTV',
      artwork: cover,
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
        if (currentIndex < episodesLength - 1) goEpisode(currentIndex + 1);
      },
    });
    return () => {
      bridge.clear();
      mediaBridgeRef.current = null;
    };
    // 播放地址变化即刷新元数据与回调，下一次起播由 onPlaybackStateChange 续写位置
  }, [videoTitle, currentIndex, episodesLength, sourceName, cover, goEpisode, playerApiRef]);

  return {
    mediaBridgeRef,
    stallSwitchingRef,
  };
}
