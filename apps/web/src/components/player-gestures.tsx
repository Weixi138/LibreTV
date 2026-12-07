'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { formatTime } from '@/lib/utils';

/**
 * 播放器手势（headless hook）。
 *
 * - 竖滑：左半屏调亮度（视频元素 CSS filter），右半屏调音量（artplayer.volume）；
 * - 横滑：按住或拖动 280ms 后进入 seek 预览，气泡跟随，松手才真正 seek；
 * - 防误触锁：锁定时外壳渲染全屏遮罩，手势与点按全部失效，只留解锁按钮；
 * - 只在触屏（pointer: coarse）启用；桌面端不改变既有鼠标交互。
 *
 * 事件挂在外壳根节点上，触摸会先经过 ArtPlayer 再冒泡到这里：
 * 纯点按不阻止默认行为，播放/暂停仍交给 ArtPlayer；
 * 只有「确实产生了拖动」的 touchend 才 preventDefault，抑制随之合成的 click。
 */

const SEEK_HOLD_MS = 280;
const SEEK_PIXEL_PER_SECOND = 2.5;

interface GestureState {
  startX: number;
  startY: number;
  startTime: number;
  startVolume: number;
  startBrightness: number;
  mode: 'idle' | 'brightness' | 'volume' | 'seek';
  changed: boolean;
  active: boolean;
  video: HTMLVideoElement | null;
}

export interface PlayerGesturesOptions {
  /** 播放器根节点：用于查询 video 与判断触摸是否落在控制条/设置面板上 */
  rootRef: { current: HTMLDivElement | null };
  getCurrentTime: () => number;
  getDuration: () => number;
  onSeek: (seconds: number) => void;
  getVolume: () => number;
  setVolume: (volume: number) => void;
  /**
   * 触摸亮度变化回调：由播放器外壳与 contrast / saturate / 暖色护眼滤镜合并成
   * 单一 video.style.filter，避免直接覆写把用户自定义色彩滤镜冲掉。
   */
  onBrightnessChange?: (value: number) => void;
  /** 外壳在锁屏状态变化时可暂停长按倍速等逻辑 */
  onLockChange?: (locked: boolean) => void;
  enabled?: boolean;
}

export interface PlayerGesturesResult {
  handlers: {
    onTouchStart: (e: React.TouchEvent<HTMLElement>) => void;
    onTouchMove: (e: React.TouchEvent<HTMLElement>) => void;
    onTouchEnd: (e: React.TouchEvent<HTMLElement>) => void;
    onTouchCancel: () => void;
  };
  locked: boolean;
  toggleLock: () => void;
  brightness: number;
  seekPreview: number | null;
  gestureToast: string | null;
}

function notifyBrightness(
  onChange: ((value: number) => void) | undefined,
  value: number
) {
  onChange?.(value);
}

export function usePlayerGestures(options: PlayerGesturesOptions): PlayerGesturesResult {
  const { rootRef, getCurrentTime, getDuration, onSeek, getVolume, setVolume, onLockChange, onBrightnessChange } = options;
  const enabled = options.enabled ?? true;

  const [locked, setLocked] = useState(false);
  const [brightness, setBrightness] = useState(1);
  const [seekPreview, setSeekPreview] = useState<number | null>(null);
  const [gestureToast, setGestureToast] = useState<string | null>(null);
  const stateRef = useRef<GestureState>({
    startX: 0,
    startY: 0,
    startTime: 0,
    startVolume: 0.8,
    startBrightness: 1,
    mode: 'idle',
    changed: false,
    active: false,
    video: null,
  });
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const holdTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const flash = useCallback((text: string) => {
    setGestureToast(text);
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    toastTimerRef.current = setTimeout(() => setGestureToast(null), 1200);
  }, []);

  const findVideo = useCallback((): HTMLVideoElement | null => {
    return rootRef.current?.querySelector('video') ?? null;
  }, [rootRef]);

  const onTouchStart = useCallback(
    (e: React.TouchEvent<HTMLElement>) => {
      if (!enabled || locked || e.touches.length !== 1) return;
      // 控制条/设置面板上的触摸交给 ArtPlayer（含进度条拖动）
      if ((e.target as HTMLElement).closest?.('.art-controls, .art-settings')) return;
      const t = e.touches[0];
      const state = stateRef.current;
      state.startX = t.clientX;
      state.startY = t.clientY;
      state.startTime = getCurrentTime();
      state.startVolume = getVolume();
      state.startBrightness = brightness;
      state.mode = 'idle';
      state.changed = false;
      state.active = true;
      state.video = findVideo();
      if (holdTimerRef.current) clearTimeout(holdTimerRef.current);
      holdTimerRef.current = setTimeout(() => {
        holdTimerRef.current = null;
        if (!state.active || state.mode !== 'idle') return;
        state.mode = 'seek';
        setSeekPreview(state.startTime);
      }, SEEK_HOLD_MS);
    },
    [enabled, locked, getCurrentTime, getVolume, brightness, findVideo]
  );

  const onTouchMove = useCallback(
    (e: React.TouchEvent<HTMLElement>) => {
      const state = stateRef.current;
      if (!enabled || locked || !state.active) return;
      // 进度条/音量滑块的拖动交给 ArtPlayer：一旦触摸起点落在控件上就不接管
      if ((e.target as HTMLElement).closest?.('.art-controls, .art-settings')) {
        state.active = false;
        if (holdTimerRef.current) {
          clearTimeout(holdTimerRef.current);
          holdTimerRef.current = null;
        }
        setSeekPreview(null);
        return;
      }
      const t = e.touches[0];
      const dx = t.clientX - state.startX;
      const dy = t.clientY - state.startY;
      const threshold = 14;
      if (state.mode === 'idle' && Math.abs(dx) > threshold && Math.abs(dx) > Math.abs(dy)) {
        if (holdTimerRef.current) {
          clearTimeout(holdTimerRef.current);
          holdTimerRef.current = null;
        }
        state.mode = 'seek';
        state.changed = true;
        setSeekPreview(state.startTime);
      } else if (state.mode === 'idle' && Math.abs(dy) > threshold) {
        if (holdTimerRef.current) {
          clearTimeout(holdTimerRef.current);
          holdTimerRef.current = null;
        }
        const half = window.innerWidth / 2;
        state.mode = t.clientX < half ? 'brightness' : 'volume';
        state.changed = true;
      }

      if (state.mode === 'seek') {
        const duration = getDuration() || 0;
        if (duration <= 0) return;
        const target = Math.max(0, Math.min(duration - 1, state.startTime + dx / SEEK_PIXEL_PER_SECOND));
        setSeekPreview(target);
        // 横向拖动时阻止页面滚动/下拉刷新
        if (e.cancelable) e.preventDefault();
        return;
      }
      if (state.mode === 'brightness' || state.mode === 'volume') {
        const delta = -dy / 180;
        if (state.mode === 'brightness') {
          const next = Math.max(0.35, Math.min(1, state.startBrightness + delta));
          setBrightness(next);
          notifyBrightness(onBrightnessChange, next);
          flash(`亮度 ${Math.round(next * 100)}%`);
        } else {
          const next = Math.max(0, Math.min(1, state.startVolume + delta));
          setVolume(next);
          flash(`音量 ${Math.round(next * 100)}%`);
        }
        if (e.cancelable) e.preventDefault();
      }
    },
    [enabled, locked, getDuration, setVolume, flash, onBrightnessChange]
  );

  const onTouchEnd = useCallback(
    (e: React.TouchEvent<HTMLElement>) => {
      if (holdTimerRef.current) {
        clearTimeout(holdTimerRef.current);
        holdTimerRef.current = null;
      }
      const state = stateRef.current;
      if (!enabled || locked || !state.active) {
        state.active = false;
        return;
      }
      if (state.mode === 'seek' && state.changed) {
        const final = seekPreview;
        if (final !== null) {
          onSeek(final);
          flash(`跳转到 ${formatTime(final)}`);
        }
      }
      if (state.changed) {
        // 抑制随后合成的 click，避免同时触发 ArtPlayer 的播放/暂停切换
        if (e.cancelable) e.preventDefault();
      }
      state.active = false;
      state.mode = 'idle';
      state.changed = false;
      state.video = null;
      setSeekPreview(null);
    },
    [enabled, locked, seekPreview, onSeek, flash]
  );

  const onTouchCancel = useCallback(() => {
    if (holdTimerRef.current) clearTimeout(holdTimerRef.current);
    holdTimerRef.current = null;
    const state = stateRef.current;
    state.active = false;
    state.mode = 'idle';
    state.video = null;
    setSeekPreview(null);
  }, []);

  const toggleLock = useCallback(() => {
    setLocked((prev) => {
      const next = !prev;
      onLockChange?.(next);
      flash(next ? '已锁定，点锁图标解锁' : '已解锁');
      return next;
    });
  }, [onLockChange, flash]);

  // 解锁时恢复亮度（避免锁屏前降低的亮度一直留着）
  useEffect(() => {
    if (locked) return;
    notifyBrightness(onBrightnessChange, brightness);
  }, [locked, brightness, onBrightnessChange]);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
      if (holdTimerRef.current) clearTimeout(holdTimerRef.current);
    };
  }, []);

  return {
    handlers: { onTouchStart, onTouchMove, onTouchEnd, onTouchCancel },
    locked,
    toggleLock,
    brightness,
    seekPreview,
    gestureToast,
  };
}
