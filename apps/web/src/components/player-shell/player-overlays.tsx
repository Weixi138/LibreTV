'use client';

import { createPortal } from 'react-dom';
import { Icon } from '../icon';
import {
  DanmakuEnergyCurveBar,
  PlayerDanmakuOverlay,
  PlayerSubtitleOverlay,
} from '../player-danmaku-overlay';
import type { DanmakuItem, DanmakuSettings } from '@libretv/shared/danmaku';
import { SEGMENT_LABELS, type ResolvedSegment } from '@libretv/shared/skip-marks';
import type { SubtitleCue, SubtitleSettings } from '@/lib/subtitle';
import { formatTime } from '@/lib/utils';

interface PlayerOverlaysProps {
  overlayHost: HTMLElement | null;
  error: string;
  audioOnlyMode: boolean;
  danmakuComments: DanmakuItem[];
  danmakuSettings: DanmakuSettings;
  renderTime: number;
  renderDuration: number;
  renderPaused: boolean;
  playbackRate: number;
  episodeKey?: string;
  subtitleCues: SubtitleCue[];
  subtitleSettings: SubtitleSettings;
  draggingSubtitle: boolean;
  title: string;
  onTogglePlay: () => void;
  onExitAudioOnly?: () => void;
  showPoster: boolean;
  skipPrompt: ResolvedSegment | null;
  onTriggerSkipPrompt: (segment: ResolvedSegment) => void;
  hint: string;
  undoSkip: { from: number; segment: ResolvedSegment } | null;
  onUndoSkip: () => void;
  autoplayNext: boolean;
  seekPreview: number | null;
  gestureToast: string | null;
  gestureLocked: boolean;
  enableGestures: boolean;
  onToggleGestureLock: () => void;
}

export function PlayerOverlays({
  overlayHost,
  error,
  audioOnlyMode,
  danmakuComments,
  danmakuSettings,
  renderTime,
  renderDuration,
  renderPaused,
  playbackRate,
  episodeKey,
  subtitleCues,
  subtitleSettings,
  draggingSubtitle,
  title,
  onTogglePlay,
  onExitAudioOnly,
  showPoster,
  skipPrompt,
  onTriggerSkipPrompt,
  hint,
  undoSkip,
  onUndoSkip,
  autoplayNext,
  seekPreview,
  gestureToast,
  gestureLocked,
  enableGestures,
  onToggleGestureLock,
}: PlayerOverlaysProps) {
  const overlay = (
    <>
      {!error && !audioOnlyMode && (
        <PlayerDanmakuOverlay
          comments={danmakuComments}
          settings={danmakuSettings}
          currentTime={renderTime}
          paused={renderPaused}
          playbackRate={playbackRate}
          episodeKey={episodeKey}
        />
      )}
      {!error && !audioOnlyMode && danmakuComments.length > 0 && renderDuration > 0 && (
        <DanmakuEnergyCurveBar comments={danmakuComments} duration={renderDuration} />
      )}
      {!error && !audioOnlyMode && subtitleCues.length > 0 && (
        <PlayerSubtitleOverlay
          cues={subtitleCues}
          settings={subtitleSettings}
          currentTime={renderTime}
        />
      )}
    </>
  );

  return (
    <>
      {overlayHost ? createPortal(overlay, overlayHost) : overlay}
      {draggingSubtitle && (
        <div className="absolute inset-0 z-20 flex items-center justify-center bg-black/60 backdrop-blur-sm border-2 border-dashed border-white/60 rounded-2xl pointer-events-none">
          <span className="text-sm font-medium text-white px-4 py-2 rounded-full bg-black/70">
            松开加载本地字幕（.srt / .vtt / .ass）
          </span>
        </div>
      )}
      {audioOnlyMode && !error && (
        <div className="absolute inset-0 z-[35] flex flex-col items-center justify-center gap-3 bg-[#141518] text-white px-6 text-center">
          <div className="w-12 h-12 rounded-full bg-white/10 flex items-center justify-center animate-pulse">
            <Icon name="headphones" className="w-6 h-6" />
          </div>
          <div>
            <p className="text-sm font-medium">{title}</p>
            <p className="text-xs text-white/60 mt-1">纯音频息屏听剧模式 · 省电播放中</p>
          </div>
          <div className="flex items-center gap-2 mt-1">
            <button
              type="button"
              onClick={onTogglePlay}
              className="px-3.5 py-1.5 rounded-full bg-white/15 hover:bg-white/25 text-xs font-medium transition-colors"
            >
              {renderPaused ? '继续播放' : '暂停'}
            </button>
            {onExitAudioOnly && (
              <button
                type="button"
                onClick={onExitAudioOnly}
                className="px-3.5 py-1.5 rounded-full bg-white text-[#111315] text-xs font-medium transition-colors"
              >
                恢复画面
              </button>
            )}
          </div>
        </div>
      )}
      {showPoster && !error && !audioOnlyMode && (
        <div
          className="absolute inset-0 z-[40] bg-black pointer-events-none"
          style={{
            backgroundImage: 'url(/player-poster.png)',
            backgroundSize: 'contain',
            backgroundPosition: 'center',
            backgroundRepeat: 'no-repeat',
          }}
        />
      )}
      {!error && skipPrompt && (
        <button
          type="button"
          className="absolute bottom-16 left-1/2 -translate-x-1/2 z-[38] rounded-full bg-black/70 px-4 py-2 text-sm text-white transition-colors hover:bg-black/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
          onClick={() => onTriggerSkipPrompt(skipPrompt)}
        >
          {skipPrompt.type === 'ending'
            ? '跳过片尾'
            : skipPrompt.type === 'opening'
              ? '跳过片头'
              : '跳过中段'}
        </button>
      )}
      {error && (
        <div className="absolute inset-0 z-[45] flex flex-col items-center justify-center gap-2 bg-black/80">
          <p className="text-danger text-sm">{error}</p>
          <button className="btn-ghost text-xs" onClick={() => location.reload()}>
            重新加载
          </button>
        </div>
      )}
      {hint && !undoSkip && (
        <div className="absolute top-4 left-1/2 -translate-x-1/2 z-[38] flex items-center gap-2 rounded-full bg-black/75 backdrop-blur-md border border-white/15 shadow-lg px-3.5 py-1.5 text-xs font-medium text-white animate-fade-in pointer-events-none">
          <span>{hint}</span>
        </div>
      )}
      {undoSkip && (
        <div className="absolute bottom-16 left-4 z-[38] flex items-center gap-2 rounded-full bg-black/75 backdrop-blur-md border border-white/10 px-3.5 py-1.5 text-xs text-white shadow-lg animate-fade-in">
          <span className="pointer-events-none">
            <Icon name="bolt" className="w-3.5 h-3.5 inline -mt-0.5" /> 已智能跳过{SEGMENT_LABELS[undoSkip.segment.type]} ({formatTime(undoSkip.segment.start)} - {formatTime(undoSkip.segment.end)})
          </span>
          <button
            type="button"
            className="pointer-events-auto shrink-0 rounded-full bg-white/20 px-2.5 py-0.5 text-xs font-medium transition-colors hover:bg-white/30 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
            onClick={onUndoSkip}
          >
            撤销
          </button>
        </div>
      )}
      {autoplayNext && !error && (
        <div className="absolute bottom-16 right-3 z-[40] text-[10px] text-muted bg-black/50 px-2 py-0.5 rounded pointer-events-none">
          自动连播已开启
        </div>
      )}
      {seekPreview !== null && (
        <div className="absolute left-1/2 bottom-16 z-20 -translate-x-1/2 rounded-full bg-black/80 backdrop-blur-sm px-3 py-1.5 text-xs text-white tabular-nums pointer-events-none animate-fade-in">
          {formatTime(seekPreview)} / {formatTime(renderDuration)}
        </div>
      )}
      {gestureToast && (
        <div className="absolute top-4 left-1/2 z-20 -translate-x-1/2 rounded-full bg-black/70 px-3 py-1.5 text-xs text-white pointer-events-none animate-fade-in">
          {gestureToast}
        </div>
      )}
      {/* 防误触锁：锁定时全屏遮罩屏蔽一切手势与点按，仅留解锁按钮 */}
      {gestureLocked ? (
        <>
          <div className="absolute inset-0 z-[70] bg-transparent" aria-hidden onClick={(e) => e.stopPropagation()} />
          <button
            type="button"
            onClick={onToggleGestureLock}
            aria-label="解锁播放器"
            className="absolute bottom-4 right-4 z-[75] flex items-center gap-1.5 rounded-full bg-black/70 backdrop-blur-sm px-3.5 py-2 text-xs text-white"
          >
            <Icon name="lock" className="w-3.5 h-3.5" /> 已锁定 · 点此解锁
          </button>
        </>
      ) : (
        enableGestures && (
          <button
            type="button"
            onClick={onToggleGestureLock}
            aria-label="锁定播放器，防误触"
            title="锁定后屏蔽手势与点按（防误触）"
            className="absolute top-1/2 -translate-y-1/2 right-3 z-[35] flex items-center gap-1.5 rounded-full bg-black/40 backdrop-blur-sm px-2.5 py-1 text-[10px] text-white/70 md:hidden hover:bg-black/60 transition-colors"
          >
            <Icon name="unlock" className="w-3.5 h-3.5" /> 锁定
          </button>
        )
      )}
    </>
  );
}
