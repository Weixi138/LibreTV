import type { MutableRefObject } from 'react';
import type Artplayer from 'artplayer';
import { findActiveCues, getCueDisplayLines } from '@/lib/subtitle';
import type { PlayerShellRuntimeProps, PlayerSkipApi } from './types';

interface CreatePlayerSkipApiParams {
  artRef: MutableRefObject<Artplayer | null>;
  propsRef: MutableRefObject<PlayerShellRuntimeProps>;
  showHint: (text: string) => void;
  skipTo: (seconds: number) => boolean;
}

export function createPlayerSkipApi({
  artRef,
  propsRef,
  showHint,
  skipTo,
}: CreatePlayerSkipApiParams): PlayerSkipApi {
  const getCurrentSubtitleText = () => {
    const p = propsRef.current;
    if (!p.subtitleSettings.enabled || p.subtitleCues.length === 0) return '';
    const active = findActiveCues(
      p.subtitleCues,
      artRef.current?.currentTime ?? 0,
      p.subtitleSettings.offsetSeconds
    );
    return active
      .flatMap((c) => getCueDisplayLines(c, p.subtitleSettings.langMode))
      .join('\n');
  };

  return {
    showHint,
    getCurrentTime: () => {
      const current = artRef.current?.currentTime;
      return typeof current === 'number' && Number.isFinite(current) ? current : 0;
    },
    getDuration: () => {
      const duration = artRef.current?.duration;
      return typeof duration === 'number' && Number.isFinite(duration) ? duration : 0;
    },
    seek: (seconds) => {
      if (!Number.isFinite(seconds) || seconds < 0) return;
      try {
        if (artRef.current) artRef.current.currentTime = seconds;
      } catch {
        /* 忽略 */
      }
    },
    pause: () => {
      try {
        artRef.current?.pause();
      } catch {
        /* 忽略 */
      }
    },
    isPaused: () => artRef.current?.video?.paused ?? true,
    play: () => {
      try {
        void artRef.current?.video?.play();
      } catch {
        /* 忽略 */
      }
    },
    promptRemotePlayback: async () => {
      const video = artRef.current?.video as
        | (HTMLVideoElement & {
            remote?: {
              prompt: () => Promise<void>;
              watchAvailability?: (cb: (available: boolean) => void) => Promise<void>;
            };
          })
        | undefined;
      if (!video?.remote?.prompt) return false;
      try {
        await video.remote.prompt();
        return true;
      } catch {
        return false;
      }
    },
    setPlaybackRate: (rate) => {
      const video = artRef.current?.video as HTMLVideoElement | undefined;
      if (!video || !Number.isFinite(rate) || rate <= 0) return;
      video.defaultPlaybackRate = rate;
      video.playbackRate = rate;
      propsRef.current.onPlaybackRateChange?.(rate);
    },
    getCurrentSubtitleText,
    setAudioVolumeFactor: (factor) => {
      const video = artRef.current?.video as HTMLVideoElement | undefined;
      if (!video) return;
      video.volume = Math.max(0, Math.min(1, factor));
    },
    skipForwardSeconds: (seconds) => {
      const current = artRef.current?.currentTime ?? 0;
      const duration = artRef.current?.duration ?? 0;
      const target = duration > 0 ? Math.min(duration - 1, current + seconds) : current + seconds;
      skipTo(Math.max(0, target));
    },
    captureFrame: () => {
      try {
        const video = artRef.current?.video as HTMLVideoElement | undefined;
        if (!video || video.videoWidth <= 0 || video.videoHeight <= 0) return undefined;
        const canvas = document.createElement('canvas');
        canvas.width = 320;
        canvas.height = Math.round((320 * video.videoHeight) / video.videoWidth) || 180;
        const ctx = canvas.getContext('2d');
        if (!ctx) return undefined;
        ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
        return canvas.toDataURL('image/jpeg', 0.72);
      } catch {
        return undefined;
      }
    },
    captureFrameWithSubtitle: () => {
      try {
        const video = artRef.current?.video as HTMLVideoElement | undefined;
        if (!video || video.videoWidth <= 0 || video.videoHeight <= 0) return undefined;
        const canvas = document.createElement('canvas');
        canvas.width = Math.min(1280, video.videoWidth);
        canvas.height = Math.round((canvas.width * video.videoHeight) / video.videoWidth);
        const ctx = canvas.getContext('2d');
        if (!ctx) return undefined;
        ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
        const subText = getCurrentSubtitleText();
        if (subText) {
          const lines = subText.split('\n').filter(Boolean);
          const fontSize = Math.max(20, Math.round(canvas.height * 0.042));
          ctx.font = `600 ${fontSize}px "PingFang SC", "Microsoft YaHei", sans-serif`;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'bottom';
          const lineHeight = Math.round(fontSize * 1.3);
          const startY = canvas.height - 24;
          for (let i = lines.length - 1; i >= 0; i--) {
            const y = startY - (lines.length - 1 - i) * lineHeight;
            ctx.lineWidth = 4;
            ctx.strokeStyle = 'rgba(0,0,0,0.85)';
            ctx.strokeText(lines[i], canvas.width / 2, y);
            ctx.fillStyle = '#FFFFFF';
            ctx.fillText(lines[i], canvas.width / 2, y);
          }
        }
        return canvas.toDataURL('image/png');
      } catch {
        return undefined;
      }
    },
  };
}
