'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import {
  buildEnergyCurveSvgPath,
  computeDanmakuEnergyCurve,
  filterDanmakuBySettings,
  type DanmakuItem,
  type DanmakuSettings,
} from '@/lib/danmaku';
import {
  findActiveCues,
  getCueDisplayLines,
  type SubtitleCue,
  type SubtitleSettings,
} from '@/lib/subtitle';

interface DanmakuOverlayProps {
  comments: DanmakuItem[];
  settings: DanmakuSettings;
  currentTime: number;
  paused: boolean;
  playbackRate: number;
}

interface ActiveLaneItem {
  id: number;
  text: string;
  color: string;
  mode: 'scroll' | 'top' | 'bottom';
  lane: number;
  durationSec: number;
  createdAtMs: number;
}

/**
 * 轻量化弹幕渲染层（默认纯白细字 + 顶部 35% 区域防遮画面 + 支持透明度/字号/速度/区域/屏蔽词）
 */
export function PlayerDanmakuOverlay({
  comments,
  settings,
  currentTime,
  paused,
  playbackRate,
}: DanmakuOverlayProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [activeItems, setActiveItems] = useState<ActiveLaneItem[]>([]);
  const nextIdRef = useRef(1);
  const lastCursorTimeRef = useRef(-1);
  const laneBusyUntilRef = useRef<Record<number, number>>({});

  const filtered = useMemo(
    () => filterDanmakuBySettings(comments, settings),
    [comments, settings]
  );

  // 时间跳跃或关闭弹幕时清空画面残余弹幕
  useEffect(() => {
    if (!settings.enabled) {
      setActiveItems([]);
      lastCursorTimeRef.current = currentTime;
      return;
    }
    if (lastCursorTimeRef.current >= 0 && Math.abs(currentTime - lastCursorTimeRef.current) > 2.5) {
      setActiveItems([]);
      laneBusyUntilRef.current = {};
      lastCursorTimeRef.current = currentTime - 0.15;
    }
  }, [currentTime, settings.enabled]);

  // 播放推进时调度新进入时间窗的弹幕
  useEffect(() => {
    if (!settings.enabled || paused || filtered.length === 0) return;

    const prevTime = lastCursorTimeRef.current < 0 ? currentTime - 0.25 : lastCursorTimeRef.current;
    if (currentTime <= prevTime) {
      lastCursorTimeRef.current = currentTime;
      return;
    }
    lastCursorTimeRef.current = currentTime;

    const incoming: DanmakuItem[] = [];
    for (const item of filtered) {
      if (item.time > prevTime && item.time <= currentTime) {
        incoming.push(item);
        if (incoming.length >= 12) break; // 单帧最多发射 12 条防卡顿
      }
    }
    if (incoming.length === 0) return;

    const containerHeight = containerRef.current?.clientHeight || 360;
    const lineHeight = Math.round(settings.fontSize * 1.45);
    const maxScrollLanes = Math.max(
      2,
      Math.floor((containerHeight * settings.areaRatio) / lineHeight)
    );
    const now = performance.now();
    const baseDurationSec = Math.max(4, Math.min(14, 8.5 / Math.max(0.5, settings.speed * playbackRate)));

    const spawned: ActiveLaneItem[] = [];
    for (const item of incoming) {
      let lane = 0;
      if (item.mode === 'scroll') {
        let picked = 0;
        let earliest = Number.POSITIVE_INFINITY;
        for (let l = 0; l < maxScrollLanes; l++) {
          const busyUntil = laneBusyUntilRef.current[l] ?? 0;
          if (busyUntil <= now) {
            picked = l;
            break;
          }
          if (busyUntil < earliest) {
            earliest = busyUntil;
            picked = l;
          }
        }
        lane = picked;
        laneBusyUntilRef.current[lane] = now + (baseDurationSec * 1000) / 3.2;
      } else {
        lane = spawned.length % 4;
      }

      spawned.push({
        id: nextIdRef.current++,
        text: item.text,
        color: item.color || '#FFFFFF',
        mode: item.mode,
        lane,
        durationSec: item.mode === 'scroll' ? baseDurationSec : 4.2,
        createdAtMs: now,
      });
    }

    setActiveItems((prev) => [...prev.slice(-60), ...spawned]);
  }, [currentTime, filtered, paused, playbackRate, settings.areaRatio, settings.enabled, settings.fontSize, settings.speed]);

  // 定期清理已飘出屏幕的弹幕节点
  useEffect(() => {
    if (activeItems.length === 0 || paused) return;
    const timer = setInterval(() => {
      const now = performance.now();
      setActiveItems((prev) =>
        prev.filter((item) => now - item.createdAtMs < item.durationSec * 1000 + 200)
      );
    }, 1000);
    return () => clearInterval(timer);
  }, [activeItems.length, paused]);

  if (!settings.enabled) return null;

  const lineHeight = Math.round(settings.fontSize * 1.45);

  return (
    <div
      ref={containerRef}
      className="absolute inset-0 pointer-events-none overflow-hidden select-none z-[5]"
      style={{ opacity: settings.opacity }}
      aria-hidden="true"
    >
      {activeItems.map((item) => {
        if (item.mode === 'top' || item.mode === 'bottom') {
          return (
            <div
              key={item.id}
              className="absolute left-1/2 -translate-x-1/2 whitespace-nowrap font-medium tracking-wide"
              style={{
                fontSize: `${settings.fontSize}px`,
                color: item.color,
                textShadow: '0 1px 2px rgba(0,0,0,0.85), 0 0 4px rgba(0,0,0,0.5)',
                top: item.mode === 'top' ? `${10 + item.lane * lineHeight}px` : undefined,
                bottom: item.mode === 'bottom' ? `${52 + item.lane * lineHeight}px` : undefined,
              }}
            >
              {item.text}
            </div>
          );
        }

        return (
          <div
            key={item.id}
            className="absolute left-full whitespace-nowrap font-medium tracking-wide will-change-transform"
            style={{
              top: `${10 + item.lane * lineHeight}px`,
              fontSize: `${settings.fontSize}px`,
              color: item.color,
              textShadow: '0 1px 2px rgba(0,0,0,0.85), 0 0 4px rgba(0,0,0,0.5)',
              animation: `libretv-danmaku-scroll ${item.durationSec}s linear forwards`,
              animationPlayState: paused ? 'paused' : 'running',
            }}
          >
            {item.text}
          </div>
        );
      })}
      <style>{`
        @keyframes libretv-danmaku-scroll {
          from { transform: translateX(0); }
          to { transform: translateX(calc(-100vw - 100%)); }
        }
      `}</style>
    </div>
  );
}

/**
 * 进度条上方的极细半透明「弹幕高能曲线」
 */
export function DanmakuEnergyCurveBar({
  comments,
  duration,
}: {
  comments: DanmakuItem[];
  duration: number;
}) {
  const curve = useMemo(
    () => computeDanmakuEnergyCurve(comments, duration, 96),
    [comments, duration]
  );

  const paths = useMemo(() => {
    if (curve.points.length < 2) return null;
    return buildEnergyCurveSvgPath(curve.points, 1000, 22);
  }, [curve.points]);

  if (!paths || !paths.linePath) return null;

  return (
    <div
      className="absolute left-[14px] right-[14px] bottom-[44px] h-[22px] pointer-events-none z-[4] opacity-70"
      aria-hidden="true"
    >
      <svg viewBox="0 0 1000 22" preserveAspectRatio="none" className="w-full h-full">
        <defs>
          <linearGradient id="dm-energy-grad" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="rgba(255,255,255,0.42)" />
            <stop offset="100%" stopColor="rgba(255,255,255,0.02)" />
          </linearGradient>
        </defs>
        <path d={paths.areaPath} fill="url(#dm-energy-grad)" />
        <path
          d={paths.linePath}
          fill="none"
          stroke="rgba(255,255,255,0.68)"
          strokeWidth="1.5"
        />
      </svg>
    </div>
  );
}

/**
 * 多语言字幕渲染层（支持双语上下行展示、字号/位置调节与时间轴偏移）
 */
export function PlayerSubtitleOverlay({
  cues,
  settings,
  currentTime,
}: {
  cues: SubtitleCue[];
  settings: SubtitleSettings;
  currentTime: number;
}) {
  const activeCues = useMemo(
    () => (settings.enabled ? findActiveCues(cues, currentTime, settings.offsetSeconds) : []),
    [cues, currentTime, settings.enabled, settings.offsetSeconds]
  );

  if (!settings.enabled || activeCues.length === 0) return null;

  return (
    <div
      className="absolute inset-x-6 flex flex-col items-center text-center pointer-events-none select-none z-[6]"
      style={{ bottom: `${settings.bottomOffset}px` }}
      aria-live="off"
    >
      <div className="inline-flex flex-col items-center gap-0.5 px-3 py-1 rounded-lg bg-black/45 backdrop-blur-[2px]">
        {activeCues.map((cue, idx) => {
          const lines = getCueDisplayLines(cue, settings.langMode);
          return lines.map((line, lineIdx) => (
            <span
              key={`${idx}-${lineIdx}`}
              className="text-white leading-snug font-medium"
              style={{
                fontSize:
                  lineIdx === 0
                    ? `${settings.fontSize}px`
                    : `${Math.max(12, Math.round(settings.fontSize * 0.78))}px`,
                opacity: lineIdx === 0 ? 1 : 0.88,
                textShadow: '0 1px 3px rgba(0,0,0,0.9)',
              }}
            >
              {line}
            </span>
          ));
        })}
      </div>
    </div>
  );
}
