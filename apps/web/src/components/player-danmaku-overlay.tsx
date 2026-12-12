'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import {
  buildEnergyCurveSvgPath,
  computeDanmakuEnergyCurve,
  filterDanmakuBySettings,
  type DanmakuItem,
  type DanmakuSettings,
} from '@libretv/shared/danmaku';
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
  /** 剧集标识：切集时清空残留弹幕与轨道占用 */
  episodeKey?: string;
}

interface ActiveLaneItem {
  id: number;
  text: string;
  color: string;
  mode: 'scroll' | 'top' | 'bottom';
  lane: number;
  durationSec: number;
  createdAtMs: number;
  isSelf?: boolean;
}

function getStrokeTextShadow(strokeStyle: DanmakuSettings['strokeStyle'] | undefined): string {
  if (strokeStyle === 'none') return 'none';
  if (strokeStyle === 'shadow') {
    return '0 2px 4px rgba(0,0,0,0.92), 0 0 8px rgba(0,0,0,0.65)';
  }
  // 默认 thin 细描边
  return '-1px 0 1px rgba(0,0,0,0.85), 1px 0 1px rgba(0,0,0,0.85), 0 -1px 1px rgba(0,0,0,0.85), 0 1px 1px rgba(0,0,0,0.85)';
}

const DENSITY_PROFILE = {
  low: { maxPerFrame: 4, maxActive: 24, gapFactor: 1.45 },
  normal: { maxPerFrame: 10, maxActive: 50, gapFactor: 1.0 },
  high: { maxPerFrame: 18, maxActive: 85, gapFactor: 0.72 },
} as const;

/**
 * 轻量化弹幕渲染层（默认纯白细字 + 顶部 35% 区域防遮画面 + 支持透明度/字号/速度/区域/屏蔽词）
 */
export function PlayerDanmakuOverlay({
  comments,
  settings,
  currentTime,
  paused,
  playbackRate,
  episodeKey,
}: DanmakuOverlayProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [activeItems, setActiveItems] = useState<ActiveLaneItem[]>([]);
  const nextIdRef = useRef(1);
  const lastCursorTimeRef = useRef(-1);
  const laneBusyUntilRef = useRef<Record<number, number>>({});
  const fixedBusyUntilRef = useRef<Record<string, number>>({});
  const spawnedSelfKeysRef = useRef<Set<string>>(new Set());
  const timeOffset = settings.timeOffsetSec ?? 0;
  const effectiveTime = Math.max(0, currentTime + timeOffset);

  const filtered = useMemo(
    () => filterDanmakuBySettings(comments, settings),
    [comments, settings]
  );

  // 时间跳跃、偏移调整或关闭弹幕时清空画面残余弹幕
  useEffect(() => {
    if (!settings.enabled) {
      setActiveItems([]);
      lastCursorTimeRef.current = effectiveTime;
      return;
    }
    if (lastCursorTimeRef.current >= 0 && Math.abs(effectiveTime - lastCursorTimeRef.current) > 2.5) {
      setActiveItems([]);
      laneBusyUntilRef.current = {};
      fixedBusyUntilRef.current = {};
      lastCursorTimeRef.current = effectiveTime - 0.15;
    }
  }, [effectiveTime, settings.enabled]);

  useEffect(() => {
    setActiveItems([]);
    laneBusyUntilRef.current = {};
    fixedBusyUntilRef.current = {};
    lastCursorTimeRef.current = effectiveTime - 0.15;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [timeOffset]);

  // 切集立即清空上一集残留：轨道占用与“自己发过”的去重键也必须一起重置，
  // 否则新一集同秒同文案的弹幕会被误判为已发送而永不出现。
  useEffect(() => {
    setActiveItems([]);
    laneBusyUntilRef.current = {};
    fixedBusyUntilRef.current = {};
    spawnedSelfKeysRef.current.clear();
    lastCursorTimeRef.current = effectiveTime - 0.15;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [episodeKey]);

  // 记录容器实测宽度：滚动动画按舞台宽度而非 100vw 位移，
  // 桌面小窗与全屏速度一致，不再出现“全屏超速 2 倍”。
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const apply = () => {
      el.style.setProperty('--dm-stage-width', `${el.clientWidth}px`);
    };
    apply();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(apply);
    observer.observe(el);
    return () => observer.disconnect();
  }, [settings.enabled]);

  // 播放推进时调度新进入时间窗的弹幕（含自己刚发送的即时高亮弹幕）
  useEffect(() => {
    if (!settings.enabled || filtered.length === 0) return;

    const now = performance.now();
    const density = DENSITY_PROFILE[settings.maxDensity ?? 'normal'] ?? DENSITY_PROFILE.normal;
    const antiOverlap = settings.antiOverlap ?? true;
    const prevTime = lastCursorTimeRef.current < 0 ? effectiveTime - 0.25 : lastCursorTimeRef.current;

    const incoming: DanmakuItem[] = [];
    // 自己刚发送的弹幕即使在暂停或当前秒内也立即上屏预览
    for (const item of filtered) {
      if (!item.isSelf) continue;
      const selfKey = `${item.time.toFixed(2)}:${item.text}`;
      if (!spawnedSelfKeysRef.current.has(selfKey) && Math.abs(item.time - effectiveTime) <= 1.5) {
        spawnedSelfKeysRef.current.add(selfKey);
        incoming.push(item);
      }
    }

    if (!paused) {
      if (effectiveTime <= prevTime) {
        lastCursorTimeRef.current = effectiveTime;
      } else {
        lastCursorTimeRef.current = effectiveTime;
        for (const item of filtered) {
          if (item.isSelf && spawnedSelfKeysRef.current.has(`${item.time.toFixed(2)}:${item.text}`)) {
            continue;
          }
          if (item.time > prevTime && item.time <= effectiveTime) {
            incoming.push(item);
            if (incoming.length >= density.maxPerFrame) break;
          }
        }
      }
    }
    if (incoming.length === 0) return;

    const containerHeight = containerRef.current?.clientHeight || 360;
    const containerWidth = containerRef.current?.clientWidth || 720;
    const lineHeight = Math.round(settings.fontSize * 1.48);
    const maxScrollLanes = Math.max(
      2,
      Math.floor((containerHeight * settings.areaRatio) / lineHeight)
    );
    const baseDurationSec = Math.max(4, Math.min(14, 8.5 / Math.max(0.5, settings.speed * playbackRate)));

    const spawned: ActiveLaneItem[] = [];
    for (const item of incoming) {
      let lane = 0;
      if (item.mode === 'scroll') {
        let picked = -1;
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
        // 严格防重叠开启且所有轨道均被占用时，跳过非本人弹幕避免文字叠压
        if (antiOverlap && picked >= 0 && (laneBusyUntilRef.current[picked] ?? 0) > now && !item.isSelf) {
          if ((settings.maxDensity ?? 'normal') !== 'high') continue;
        }
        lane = Math.max(0, picked);
        const estimatedWidth = Math.max(60, item.text.length * settings.fontSize * 0.95 + 28);
        const clearMs = antiOverlap
          ? (estimatedWidth / (containerWidth + estimatedWidth)) * baseDurationSec * 1000 * density.gapFactor + 200
          : (baseDurationSec * 1000) / 3.5;
        laneBusyUntilRef.current[lane] = now + clearMs;
      } else {
        const maxFixedLanes = 4;
        let picked = 0;
        let foundFree = false;
        for (let l = 0; l < maxFixedLanes; l++) {
          const key = `${item.mode}:${l}`;
          if ((fixedBusyUntilRef.current[key] ?? 0) <= now) {
            picked = l;
            foundFree = true;
            break;
          }
        }
        if (antiOverlap && !foundFree && !item.isSelf) continue;
        lane = picked;
        fixedBusyUntilRef.current[`${item.mode}:${lane}`] = now + 4100;
      }

      spawned.push({
        id: nextIdRef.current++,
        text: item.text,
        color: item.color || '#FFFFFF',
        mode: item.mode,
        lane,
        durationSec: item.mode === 'scroll' ? baseDurationSec : 4.2,
        createdAtMs: now,
        isSelf: item.isSelf,
      });
    }

    if (spawned.length > 0) {
      setActiveItems((prev) => [...prev.slice(-density.maxActive), ...spawned]);
    }
  }, [
    effectiveTime,
    filtered,
    paused,
    playbackRate,
    settings.antiOverlap,
    settings.areaRatio,
    settings.enabled,
    settings.fontSize,
    settings.maxDensity,
    settings.speed,
  ]);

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

  const lineHeight = Math.round(settings.fontSize * 1.48);
  const textShadow = getStrokeTextShadow(settings.strokeStyle);
  const fontWeight = settings.fontWeight ?? 500;

  return (
    <div
      ref={containerRef}
      className="absolute inset-0 pointer-events-none overflow-hidden select-none z-[25]"
      style={{ opacity: settings.opacity }}
      aria-hidden="true"
    >
      {activeItems.map((item) => {
        const selfClass = item.isSelf
          ? 'border border-white/90 rounded-full px-2.5 py-0.5 bg-black/25 backdrop-blur-[2px] shadow-[0_0_8px_rgba(255,255,255,0.35)]'
          : '';
        if (item.mode === 'top' || item.mode === 'bottom') {
          return (
            <div
              key={item.id}
              className={`absolute left-1/2 -translate-x-1/2 whitespace-nowrap tracking-wide ${selfClass}`}
              style={{
                fontSize: `${settings.fontSize}px`,
                fontWeight,
                color: item.color,
                textShadow,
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
            className={`absolute left-full whitespace-nowrap tracking-wide will-change-transform ${selfClass}`}
            style={{
              top: `${10 + item.lane * lineHeight}px`,
              fontSize: `${settings.fontSize}px`,
              fontWeight,
              color: item.color,
              textShadow,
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
          from { transform: translate3d(0, 0, 0); }
          to { transform: translate3d(calc(var(--dm-stage-width, 100vw) * -1 - 100%), 0, 0); }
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
      className="absolute left-[14px] right-[14px] bottom-[44px] h-[22px] pointer-events-none z-[65] opacity-70"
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
      className="absolute inset-x-6 flex flex-col items-center text-center pointer-events-none select-none z-[28]"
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
