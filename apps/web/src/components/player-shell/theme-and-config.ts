import Hls, { type HlsConfig } from 'hls.js';
import { createHlsLoader } from '@/lib/hls-loader';
import { loadCacheSettings } from '@/lib/video-cache';
import type { PlayerCustomSettings, PlayerCustomTheme } from '@/lib/store';
import {
  resolveSegments,
  SEGMENT_COLORS,
  SEGMENT_LABELS,
  type ResolvedSegment,
  type SkipMark,
} from '@libretv/shared/skip-marks';
import type { ThemedArtPlayer } from './types';

/** 片段时间统一保留 1 位小数：与面板展示保持一致，避免浮点尾巴 */
export const round1 = (v: number) => Math.round(v * 10) / 10;

/**
 * 三套播放器主题的主色。
 * 进度条已播段、拖动指示圆点、设置面板选中项都由 ArtPlayer 的 --art-theme 驱动，
 * 因此这里给出的是「主题色」而不是普通 UI 的语义 token。
 */
export const PLAYER_THEME_COLORS: Record<PlayerCustomTheme, string> = {
  'glass-light': '#D97706',
  'cinema-dark': '#EAB308',
  minimal: '#FFFFFF',
};

/** 主题常量兜底：调用方传入未知值时按默认影院暗场处理 */
export function playerThemeColor(theme: PlayerCustomTheme | undefined): string {
  return PLAYER_THEME_COLORS[theme ?? 'cinema-dark'] ?? PLAYER_THEME_COLORS['cinema-dark'];
}

/**
 * 底栏弹幕开关按钮的配色（ArtPlayer 控件 html 是内联样式，优先级高于任何内置规则，
 * 必须自己跟着主题走）：glass-light 是磨砂白控制舱，白字会彻底隐形，
 * 因此该主题下改用深墨黑字 + 浅灰底；其余主题保持白字半透底。
 */
export function danmakuToggleHtml(enabled: boolean, theme: PlayerCustomTheme | undefined): string {
  const light = theme === 'glass-light';
  const background = light
    ? 'rgba(17,19,21,0.08)'
    : enabled
      ? 'rgba(255,255,255,0.22)'
      : 'rgba(255,255,255,0.08)';
  const color = light ? '#111315' : '#FFFFFF';
  return `<span style="display:inline-flex;align-items:center;gap:4px;padding:2px 10px;border-radius:9999px;font-size:12px;font-weight:500;background:${background};color:${color};">弹幕 ${enabled ? '开' : '关'}</span>`;
}

/**
 * 把主题落到播放器实例上：
 * - `art.theme` / `--art-theme` 决定已播进度、指示圆点、选中项颜色；
 * - 根节点 `data-libretv-theme` 供 globals.css 的三套主题样式命中。
 *
 * 必须落在 `$player` 而不是外层包裹元素：网页全屏会把 `$player` 移到 document.body，
 * 包裹层上的类名当场失效，主题会在全屏里退回默认蓝。
 */
export function applyPlayerTheme(
  art: ThemedArtPlayer | null | undefined,
  theme: PlayerCustomTheme | undefined
): void {
  const player = art?.template?.$player;
  if (!player) return;
  const color = playerThemeColor(theme);
  player.dataset.libretvTheme = theme ?? 'cinema-dark';
  player.style.setProperty('--art-theme', color);
  if (art.theme !== color) art.theme = color;
}

/** 片段去重键：按类型 + 起点，同一集内每段只处理一次 */
export const segmentKey = (s: ResolvedSegment) => `${s.type}:${s.start}`;

/** 片段缓存开启时调大 hls.js 自身缓冲，缓冲之外的空窗由预取器补齐；同时按 bufferProfile 动态调优 */
export function buildHlsConfig(params: {
  episodeKey?: string;
  adFilter: boolean;
  adBlacklist?: string[];
  bufferProfile?: PlayerCustomSettings['bufferProfile'];
}): Partial<HlsConfig> {
  const cacheSettings = loadCacheSettings();
  const cacheEnabled = cacheSettings.enabled && !!params.episodeKey;
  const profile = params.bufferProfile ?? 'balanced';
  const profileCfg =
    profile === 'fast'
      ? {
          backBufferLength: 30,
          maxBufferLength: 15,
          maxMaxBufferLength: 45,
          lowLatencyMode: true,
          fragLoadingTimeOut: 12000,
        }
      : profile === 'stable'
        ? {
            backBufferLength: 120,
            maxBufferLength: cacheEnabled ? 180 : 60,
            maxMaxBufferLength: cacheEnabled ? 600 : 120,
            lowLatencyMode: false,
            fragLoadingTimeOut: 30000,
          }
        : {
            backBufferLength: 90,
            maxBufferLength: cacheEnabled ? 120 : 30,
            maxMaxBufferLength: cacheEnabled ? 600 : 60,
            lowLatencyMode: false,
            fragLoadingTimeOut: 20000,
          };

  return {
    debug: false,
    enableWorker: true,
    ...profileCfg,
    maxBufferSize: (cacheEnabled ? 90 : 30) * 1000 * 1000,
    maxBufferHole: 0.5,
    fragLoadingMaxRetry: 6,
    fragLoadingRetryDelay: 1000,
    manifestLoadingMaxRetry: 3,
    manifestLoadingRetryDelay: 1000,
    startLevel: -1,
    abrEwmaDefaultEstimate: 500_000,
    appendErrorMaxRetry: 5,
    // 组合 loader：广告过滤（blockAd 随设置 + 全局黑名单）+ 片段缓存命中（cacheEnabled）
    loader: createHlsLoader(Hls, {
      blockAd: params.adFilter,
      adBlacklist: params.adBlacklist,
    }) as unknown as HlsConfig['loader'],
  };
}

/** 进度条区间可视化：在进度条轨道叠加半透明色带（颜色与面板图例共用 SEGMENT_COLORS） */
export function renderSkipMarksOnProgress(
  art: { duration: number; template?: { $progress?: HTMLElement | null } } | null | undefined,
  skipMark: SkipMark | undefined
): void {
  const progress = art?.template?.$progress;
  if (!progress) return;
  progress.querySelectorAll('[data-skip-segment]').forEach((el: Element) => el.remove());
  const duration = art.duration;
  if (!Number.isFinite(duration) || duration <= 0) return;
  const segments = resolveSegments(skipMark, duration);
  for (const seg of segments) {
    const el = document.createElement('div');
    el.dataset.skipSegment = '1';
    el.title = `跳过${SEGMENT_LABELS[seg.type]}`;
    const left = (seg.start / duration) * 100;
    const width = Math.max(0.4, ((seg.end - seg.start) / duration) * 100);
    el.style.cssText = `position:absolute;left:${left}%;width:${width}%;top:0;bottom:0;background:${SEGMENT_COLORS[seg.type]};pointer-events:none;`;
    progress.appendChild(el);
  }
}
