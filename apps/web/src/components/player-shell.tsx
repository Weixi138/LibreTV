'use client';

import { useEffect, useRef, useState } from 'react';
import Artplayer from 'artplayer';
import Hls from 'hls.js';

import { PlaybackRecovery, describeHlsError } from '@/lib/playback-recovery';
import {
  getVideoPrefetcher,
  getNextEpisodePrefetcher,
} from '@/lib/video-prefetcher';
import { attachVolumeBoost, type VolumeBoostHandle } from '@/lib/volume-boost';
import { CONTROL_SHOW_CLASS, syncMiniProgressBar } from '@/lib/mini-progress-bar';
import { formatTime } from '@/lib/utils';
import { usePlayerGestures } from './player-gestures';
import { prefersTouchPointer } from '@/lib/touch-pointer';
import { DEFAULT_DANMAKU_SETTINGS } from '@libretv/shared/danmaku';
import { DEFAULT_PLAYER_CUSTOM_SETTINGS } from '@/lib/store';
import { DEFAULT_SUBTITLE_SETTINGS } from '@/lib/subtitle';
import {
  findActiveSegment,
  findCrossedEnding,
  resolveSegments,
  type ResolvedSegment,
} from '@libretv/shared/skip-marks';
import {
  ART_DEFAULT_CONTROL_HIDE_MS,
  DESKTOP_CONTROL_HIDE_MS,
  TOUCH_CONTROL_HIDE_MS,
} from '@/lib/control-hide';
import type {
  PlayerShellProps,
  PlayerShellRuntimeProps,
  PlayerSkipApi,
  ThemedArtPlayer,
} from './player-shell/types';
import {
  applyPlayerTheme,
  buildHlsConfig,
  danmakuToggleHtml,
  playerThemeColor,
  renderSkipMarksOnProgress,
  segmentKey,
} from './player-shell/theme-and-config';
import { createPlayerSkipApi } from './player-shell/player-api';
import { bindPlayerInteractions } from './player-shell/interaction-bindings';
import { PlayerOverlays } from './player-shell/player-overlays';

export type { PlayerSkipApi };

/**
 * 播放器外壳：ArtPlayer + hls.js（旧版 player.js 的 React 化）。
 * 保留：广告分片过滤、自动连播回调、进度回调、快捷键、移动端长按倍速、错误恢复。
 * 移除：DOM 手工操作、watch.html 跳转链、localStorage 状态总线。
 *
 * 关键设计：ArtPlayer 实例只在挂载时创建一次，换集（url 变化）只「切换 HLS 源」
 * 而不销毁重建。否则在「网页全屏（页面全屏）」下整实例重建会丢失全屏上下文、
 * 重建 <video> 元素，触发「黑屏有声」的渲染竞态。
 */
export function PlayerShell({
  url,
  title,
  adFilter,
  autoplayNext,
  skipMark,
  autoSkipSegments,
  volumeBoost,
  miniProgressBar = true,
  pendingStart,
  onPendingStart,
  onPlayerApi,
  onRecordSegment,
  episodeKey,
  nextUrl,
  nextEpisodeKey,
  getRestorePosition,
  onTimeUpdate,
  onEnded,
  onPause,
  onQuality,
  onRequestSwitchSource,
  onPrevEpisode,
  onNextEpisode,
  hasPrevEpisode,
  hasNextEpisode,
  adBlacklist,
  danmakuComments = [],
  danmakuSettings = DEFAULT_DANMAKU_SETTINGS,
  onToggleDanmaku,
  subtitleCues = [],
  subtitleSettings = DEFAULT_SUBTITLE_SETTINGS,
  onToggleSubtitle,
  onLoadSubtitleFile,
  playbackRate = 1.0,
  onPlaybackRateChange,
  nightDrc = false,
  audioOnlyMode = false,
  onExitAudioOnly,
  abLoop,
  onPrefetchSeconds,
  onStallSwitchSource,
  onSeek,
  onPlaybackStateChange,
  enableGestures = true,
  customSettings = DEFAULT_PLAYER_CUSTOM_SETTINGS,
}: PlayerShellProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const artRef = useRef<any>(null);
  const hlsRef = useRef<Hls | null>(null);
  const volumeBoostRef = useRef<VolumeBoostHandle | null>(null);
  const [error, setError] = useState('');
  const [hint, setHint] = useState('');
  // 起播前的品牌占位图（沿用旧版 nomedia 素材），实际开始播放后隐藏
  const [showPoster, setShowPoster] = useState(true);
  const hintTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [renderTime, setRenderTime] = useState(0);
  const [renderDuration, setRenderDuration] = useState(0);
  const [renderPaused, setRenderPaused] = useState(true);
  const [draggingSubtitle, setDraggingSubtitle] = useState(false);
  // 弹幕/字幕/高能曲线优先 Portal 进 ArtPlayer 的 .art-video-player：
  // 原生全屏只会渲染全屏元素子树，外部兄弟节点会消失。
  const [overlayHost, setOverlayHost] = useState<HTMLElement | null>(null);
  // 触摸亮度作为乘数与自定义色彩滤镜合并，避免覆写 video.style.filter
  const [gestureBrightness, setGestureBrightness] = useState(1);

  // 始终持有最新 props/回调，避免重建播放器
  const propsRef = useRef<PlayerShellRuntimeProps>({
    url, title, adFilter, autoplayNext, skipMark, autoSkipSegments, volumeBoost, miniProgressBar,
    pendingStart, onPendingStart, onPlayerApi, onRecordSegment,
    episodeKey, nextUrl, nextEpisodeKey,
    getRestorePosition, onTimeUpdate, onEnded, onPause, onQuality, onRequestSwitchSource,
    onPrevEpisode, onNextEpisode, hasPrevEpisode, hasNextEpisode,
    adBlacklist, danmakuComments, danmakuSettings, onToggleDanmaku,
    subtitleCues, subtitleSettings, onToggleSubtitle, onLoadSubtitleFile,
    playbackRate, onPlaybackRateChange, nightDrc, audioOnlyMode, abLoop,
    onPrefetchSeconds, onStallSwitchSource, onSeek, onPlaybackStateChange,
    customSettings,
  });
  propsRef.current = {
    url, title, adFilter, autoplayNext, skipMark, autoSkipSegments, volumeBoost, miniProgressBar,
    pendingStart, onPendingStart, onPlayerApi, onRecordSegment,
    episodeKey, nextUrl, nextEpisodeKey,
    getRestorePosition, onTimeUpdate, onEnded, onPause, onQuality, onRequestSwitchSource,
    onPrevEpisode, onNextEpisode, hasPrevEpisode, hasNextEpisode,
    adBlacklist, danmakuComments, danmakuSettings, onToggleDanmaku,
    subtitleCues, subtitleSettings, onToggleSubtitle, onLoadSubtitleFile,
    playbackRate, onPlaybackRateChange, nightDrc, audioOnlyMode, abLoop,
    onPrefetchSeconds, onStallSwitchSource, onSeek, onPlaybackStateChange,
    customSettings,
  };

  /** 上报实测画质：多次上报取大值由调用方决定，这里只管把拿到的高度传出去 */
  const reportQuality = (height: number) => {
    if (height > 0) propsRef.current.onQuality?.(height);
  };

  // 跨集共享、每次换集重置的播放链路状态
  // 媒体健康度：音频轨可播不代表视频轨正常（「黑屏但有声」的假死态）。
  // 仅当有分片真正进入 MSE buffer 后才视为恢复，错误遮罩才能被清除。
  const mediaHealthyRef = useRef(true);
  const playbackStartedRef = useRef(false);
  // 起播阶段的 video 元素级错误允许自愈重试一次（重建 hls/MSE）
  const videoErrorRetryUsedRef = useRef(false);
  // 进度恢复每集只执行一次（MANIFEST_PARSED 可能因代理回退再次触发）
  const restoredRef = useRef(false);
  // 某些 HLS 源在 MANIFEST_PARSED 时 duration 仍未就绪，延迟到媒体元数据可用后恢复
  const restoreCleanupRef = useRef<(() => void) | null>(null);
  // timeupdate 续跑预取的游标：必须按集清零，否则会沿用上一集的时间戳推迟首次续跑
  const lastPrefetchEnsureRef = useRef(0);
  // setupHls 可能改走代理形式，video:error 重试要用最近一次的地址
  const currentMediaUrlRef = useRef(url);
  // 本集的恢复策略实例：跨直连/代理两级重建共享计数
  const recoveryRef = useRef<PlaybackRecovery | null>(null);
  // 自然播完标记，卸载时不回写进度（避免覆盖「已看完」记录）
  const endedRef = useRef(false);
  // 跳过片段：每集已处理的片段（按 type:start 去重），换集时重置（见 loadEpisode）
  const handledSegmentsRef = useRef<Set<string>>(new Set());
  // 被「撤销」过的片段：本集不再自动跳（否则撤回到片段内会被立刻再跳走），但仍保留提示按钮
  const suppressedAutoRef = useRef<Set<string>>(new Set());
  // 上一次 timeupdate 的位置：用于区分「连续播放越过片尾」与「拖动进度条」
  const lastSampleRef = useRef(0);
  // 跳过按钮提示；用 ref 比较，避免 timeupdate 每 250ms 触发重渲染
  const [skipPrompt, setSkipPrompt] = useState<ResolvedSegment | null>(null);
  const skipPromptRef = useRef<ResolvedSegment | null>(null);
  // 刚跳过的片段：给一个撤销窗口，误标导致跳掉正片时不必手动拖回去
  const [undoSkip, setUndoSkip] = useState<{ from: number; segment: ResolvedSegment } | null>(null);
  const undoTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // 断流/卡死超 5 秒无感自动热换源定时器
  const stallTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const stallTriggeredRef = useRef(false);
  // 播放过 70% 自动预热下一集首段标记（每集只触发一次）
  const nextEpisodePrewarmedRef = useRef(false);

  const clearStallTimer = () => {
    if (stallTimerRef.current) {
      clearTimeout(stallTimerRef.current);
      stallTimerRef.current = null;
    }
  };

  const showHint = (text: string) => {
    setHint(text);
    if (hintTimerRef.current) clearTimeout(hintTimerRef.current);
    hintTimerRef.current = setTimeout(() => setHint(''), 2500);
  };

  // 当前集预取（episodeKey 缺省 = 关闭，见 ensure 内部 settings.enabled 判断）
  const ensurePrefetch = (mediaUrl: string, currentTime: number, horizonSeconds?: number) => {
    const p = propsRef.current;
    if (!p.episodeKey) return;
    getVideoPrefetcher().ensure({
      m3u8Url: mediaUrl,
      currentTime,
      episodeKey: p.episodeKey,
      horizonSeconds,
      onProgress: (stats) => {
        // 当前集预取完成且存在下一集：用独立预取器预热下一集前 7 分钟
        if (stats.state === 'done' && p.nextUrl && p.nextEpisodeKey) {
          getNextEpisodePrefetcher().ensure({
            m3u8Url: p.nextUrl,
            currentTime: 0,
            episodeKey: p.nextEpisodeKey,
            horizonSeconds: 420,
          });
        }
      },
    });
  };

  /** 切换提示状态；值相同直接返回，避免 timeupdate 高频 setState */
  const updateSkipPrompt = (next: ResolvedSegment | null) => {
    const prev = skipPromptRef.current;
    const same =
      prev === next ||
      (prev !== null &&
        next !== null &&
        prev.type === next.type &&
        prev.start === next.start &&
        prev.end === next.end);
    if (same) return;
    skipPromptRef.current = next;
    setSkipPrompt(next);
  };

  const renderSkipMarks = () => {
    renderSkipMarksOnProgress(artRef.current, propsRef.current.skipMark);
  };

  /**
   * 跳到片段末尾并续跑预取；同步 lastSampleRef，避免下一拍被误判为「连续越过片尾」。
   * 返回是否成功：媒体未就绪导致赋值失败时返回 false，调用方不置已处理标记，
   * 下一次 timeupdate 会重新判定（保证「可重试」）。
   */
  const skipTo = (seconds: number): boolean => {
    const art = artRef.current;
    if (!art || !Number.isFinite(seconds) || seconds < 0) return false;
    try {
      art.currentTime = seconds;
    } catch {
      return false;
    }
    lastSampleRef.current = seconds;
    ensurePrefetch(currentMediaUrlRef.current, seconds);
    return true;
  };

  /** 记录一次跳过（跳转前的位置）：给 12s 撤销窗口，误标导致跳掉正片时不用手动拖回去 */
  const rememberSkip = (from: number, segment: ResolvedSegment) => {
    setUndoSkip({ from, segment });
    if (undoTimerRef.current) clearTimeout(undoTimerRef.current);
    undoTimerRef.current = setTimeout(() => setUndoSkip(null), 12_000);
  };

  const undoLastSkip = () => {
    const last = undoSkip;
    if (!last) return;
    if (undoTimerRef.current) {
      clearTimeout(undoTimerRef.current);
      undoTimerRef.current = null;
    }
    // 撤销后把片段从「已处理」移除（按钮会重新出现），同时本集不再自动跳它：
    // 否则回到片段内会被下一次 timeupdate 立刻再跳走，形成"撤销→又被跳过"的死循环
    handledSegmentsRef.current.delete(segmentKey(last.segment));
    suppressedAutoRef.current.add(segmentKey(last.segment));
    skipTo(last.from);
    setUndoSkip(null);
    showHint('已撤回跳过');
  };

  /**
   * 跳过片尾：与自然播完共用 onEnded 链路（清进度 + 依 autoplayNext 连播下一集）。
   * endedRef 置 true 同时阻止 video:ended 重复回调，也避免卸载时把片尾进度回写。
   */
  const finishBySkip = (ending?: ResolvedSegment) => {
    const art = artRef.current;
    if (ending) handledSegmentsRef.current.add(segmentKey(ending));
    endedRef.current = true;
    updateSkipPrompt(null);
    setUndoSkip(null);
    try {
      art?.pause();
    } catch {
      /* 忽略 */
    }
    showHint('已跳过片尾');
    propsRef.current.onEnded?.();
  };

  /**
   * 初始化/切换 HLS。allowProxyFallback：直连致命网络错误（CORS/防盗链/分片被拒）时，
   * 自动改走同源 cookie 鉴权的 /api/proxy 重试一次。
   * 注意：不销毁 ArtPlayer，只销毁并重建 hls，从而保留网页全屏等播放器状态。
   */
  const setupHls = (video: HTMLVideoElement, mediaUrl: string, allowProxyFallback: boolean) => {
    restoreCleanupRef.current?.();
    restoreCleanupRef.current = null;
    hlsRef.current?.destroy();
    currentMediaUrlRef.current = mediaUrl;
    const p = propsRef.current;
    const hls = new Hls(
      buildHlsConfig({
        episodeKey: p.episodeKey,
        adFilter: p.adFilter,
        adBlacklist: p.adBlacklist,
        bufferProfile: p.customSettings?.bufferProfile,
      })
    );
    hlsRef.current = hls;

    let restoreInFlight = false;
    const restoreAndStart = async () => {
      if (restoredRef.current || restoreInFlight) return;

      // MANIFEST_PARSED 早于 loadedmetadata 的 HLS 源很常见；没有有效时长时
      // 先不消费 restoredRef，等 loadedmetadata/durationchange 后再重试。
      const duration = artRef.current?.duration || video.duration || 0;
      if (!Number.isFinite(duration) || duration <= 0) return;

      restoreInFlight = true;
      try {
        const saved = (await propsRef.current.getRestorePosition?.()) ?? 0;
        const currentDuration = artRef.current?.duration || video.duration || duration;
        let prefetchAnchor = video.currentTime;
        if (saved > 10 && Number.isFinite(currentDuration) && saved < currentDuration - 2) {
          if (artRef.current) artRef.current.currentTime = saved;
          prefetchAnchor = saved;
          showHint(`已从 ${formatTime(saved)} 继续播放`);
        }
        restoredRef.current = true;
        restoreCleanupRef.current?.();
        restoreCleanupRef.current = null;
        ensurePrefetch(mediaUrl, prefetchAnchor);
        video.play().catch(() => {});
      } catch {
        // IndexedDB 读取失败时不阻塞播放，后续事件仍可再次尝试恢复。
      } finally {
        restoreInFlight = false;
      }
    };

    const restoreEvents = ['loadedmetadata', 'durationchange', 'canplay'] as const;
    const onRestoreEvent = () => { void restoreAndStart(); };
    restoreEvents.forEach((event) => video.addEventListener(event, onRestoreEvent));
    restoreCleanupRef.current = () => {
      restoreEvents.forEach((event) => video.removeEventListener(event, onRestoreEvent));
    };

    hls.loadSource(mediaUrl);
    hls.attachMedia(video);

    hls.on(Hls.Events.MANIFEST_PARSED, () => {
      recoveryRef.current?.markHealthy();
      // master playlist 的档位高度：多码率源在这里就能拿到上限
      const heights = hls.levels
        .map((level) => level.height)
        .filter((h): h is number => typeof h === 'number' && h > 0);
      if (heights.length > 0) reportQuality(Math.max(...heights));
      // 进度恢复改由 restoreAndStart 处理：duration 未就绪时不消费标记，挂事件重试
      void restoreAndStart();
    });
    // 播放链路恢复（FRAG_LOADED / MANIFEST_PARSED）：静默窗外清零连续失败计数
    hls.on(Hls.Events.FRAG_LOADED, () => recoveryRef.current?.markHealthy());
    // 单码率源在 MANIFEST 阶段拿不到 height（清单尚未解析），这里补一次。
    // 注意 data.level 是档位下标，分辨率在 levelInfo 上
    hls.on(Hls.Events.LEVEL_LOADED, (_evt, data) => {
      const height = data.levelInfo?.height;
      if (typeof height === 'number') reportQuality(height);
    });
    // 分片真正进入 MSE buffer 才算媒体恢复：此时视频轨可渲染，错误态可解除
    hls.on(Hls.Events.FRAG_BUFFERED, () => {
      mediaHealthyRef.current = true;
    });

    hls.on(Hls.Events.ERROR, (_evt, data) => {
      if (!data.fatal) return;
      const recovery = recoveryRef.current;
      if (!recovery) return;
      const decision = recovery.onFatal(data.type, data.details);
      switch (decision.action) {
        case 'ignore':
          break;
        case 'retry': {
          // 前两次重试保留直连；达到退避阈值或清单级错误时升级为代理形式
          // （同源 cookie 鉴权，规避 CORS/防盗链/分片被拒）
          if (
            allowProxyFallback &&
            !mediaUrl.startsWith('/api/proxy') &&
            (decision.attempt >= 2 || data.details === 'manifestLoadError')
          ) {
            showHint('直连失败，改用代理重试...');
            setupHls(video, `/api/proxy?url=${encodeURIComponent(mediaUrl)}`, false);
            return;
          }
          showHint(`${decision.reason}（第 ${decision.attempt} 次）...`);
          recovery.schedule(decision.delayMs, () => hls.startLoad());
          break;
        }
        case 'recover-media': {
          showHint(`${decision.reason}（第 ${decision.attempt} 次）...`);
          if (decision.swapAudio) hls.swapAudioCodec?.();
          hls.recoverMediaError();
          break;
        }
        case 'switch-source': {
          // 覆盖播放开始后的场景：起播失败走 setError 遮罩；
          // 播放中失败走回调弹换源面板（父级未提供回调时同样 setError）
          const message = `${describeHlsError(data.type, data.details)}：${decision.reason}`;
          if (playbackStartedRef.current) {
            showHint(message);
            propsRef.current.onRequestSwitchSource?.(decision.reason);
          } else {
            setError(`视频加载失败，${message}，请尝试其他视频源`);
          }
          break;
        }
      }
    });
  };

  /** 换集：重置每集状态并切换到新 HLS 源（不重建 ArtPlayer）。 */
  const loadEpisode = (targetUrl: string) => {
    if (!targetUrl) return;
    mediaHealthyRef.current = true;
    playbackStartedRef.current = false;
    videoErrorRetryUsedRef.current = false;
    restoredRef.current = false;
    lastPrefetchEnsureRef.current = 0;
    // 跳过片段按集重置：上一集已处理过不意味新一集也处理过
    handledSegmentsRef.current.clear();
    suppressedAutoRef.current.clear();
    lastSampleRef.current = 0;
    endedRef.current = false;
    nextEpisodePrewarmedRef.current = false;
    stallTriggeredRef.current = false;
    clearStallTimer();
    updateSkipPrompt(null);
    setUndoSkip(null);
    recoveryRef.current = new PlaybackRecovery();
    // 换集时清掉上一集的预取窗口，避免带宽被旧集占用
    getVideoPrefetcher().stop();
    setError('');
    setShowPoster(true);
    const art = artRef.current;
    if (!art) return;
    setupHls(art.video, targetUrl, true);
  };

  // —— 触屏手势 / 防误触锁（headless，桌面与触屏统一挂载但不干扰 ArtPlayer） ——
  const touchPointer = prefersTouchPointer();
  const [gestureLocked, setGestureLocked] = useState(false);
  const gestures = usePlayerGestures({
    rootRef: containerRef,
    enabled: touchPointer && enableGestures,
    getCurrentTime: () => artRef.current?.currentTime ?? 0,
    getDuration: () => artRef.current?.duration ?? 0,
    getVolume: () => artRef.current?.volume ?? 0.8,
    setVolume: (volume) => {
      if (artRef.current) artRef.current.volume = volume;
    },
    onSeek: (seconds) => {
      if (!artRef.current) return;
      artRef.current.currentTime = seconds;
      propsRef.current.onSeek?.(seconds);
    },
    onBrightnessChange: setGestureBrightness,
    onLockChange: setGestureLocked,
  });

  // —— 创建播放器（仅一次，挂载即创建） ——
  useEffect(() => {
    if (!containerRef.current || !propsRef.current.url) return;
    const initialUrl = propsRef.current.url;
    // ArtPlayer 默认 3 秒才隐藏控制栏；桌面失去鼠标悬停后缩短为 0.8 秒。
    // 触屏没有 hover，自动隐藏会让按钮来不及点（issue #937）：改为常驻，
    // 由「点按视频 toggle」收起。CONTROL_HIDE_TIME 是 static，创建后修改立即生效。
    const isTouchPointer = prefersTouchPointer();
    Artplayer.CONTROL_HIDE_TIME = isTouchPointer ? TOUCH_CONTROL_HIDE_MS : DESKTOP_CONTROL_HIDE_MS;

    // 初始化每集状态
    mediaHealthyRef.current = true;
    playbackStartedRef.current = false;
    videoErrorRetryUsedRef.current = false;
    restoredRef.current = false;
    recoveryRef.current = new PlaybackRecovery();
    endedRef.current = false;
    handledSegmentsRef.current.clear();
    suppressedAutoRef.current.clear();
    lastSampleRef.current = 0;

    let lastSave = 0;

    const art = new Artplayer({
      container: containerRef.current,
      url: initialUrl,
      type: 'm3u8',
      volume: 0.8,
      autoplay: true,
      pip: true,
      autoMini: true,
      screenshot: true,
      setting: true,
      playbackRate: true,
      aspectRatio: true,
      fullscreen: true,
      fullscreenWeb: true,
      // 恒传 true，不跟设置项走：库的 miniProgressBar 插件只在构造时注册、运行时不可换，
      // 而它正是「控制栏显示时摘掉 art-mini-progress-bar」的唯一维护者。设置项只负责
      // 「关掉时不保留类名」（见下方 control 监听 + 开关变化的 useEffect）。
      // 若这里按设置传 false，播放中把开关拨回「开」就没人再管这个类名，只能手动挂类，
      // 而挂上去就会常驻——同组 CSS 会连带关掉底部渐变遮罩与进度圆点（实测过）。
      miniProgressBar: true,
      mutex: true,
      backdrop: true,
      playsInline: true,
      airplay: true,
      hotkey: false,
      // 主色跟随「自定义播放器 2.0」的三套主题：glass-light 琥珀金 / cinema-dark 亮金 / minimal 纯白
      theme: playerThemeColor(propsRef.current.customSettings?.theme),
      lang: navigator.language.toLowerCase().startsWith('zh') ? 'zh-cn' : 'en',
      moreVideoAttr: { crossOrigin: 'anonymous', playsInline: true },
      // 上/下集放在播放键右侧：换集是看剧最高频的动作，不该让用户滚回页面下方找按钮
      controls: [
        {
          name: 'prev-episode',
          index: 11,
          position: 'left',
          html: '<svg xmlns="http://www.w3.org/2000/svg" width="22" height="22" viewBox="0 0 24 24"><path fill="currentColor" d="M6 6h2v12H6V6zm3.5 6l8.5 6V6l-8.5 6z"/></svg>',
          tooltip: '上一集 (Alt+←)',
          click: () => {
            if (propsRef.current.hasPrevEpisode) {
              propsRef.current.onPrevEpisode?.();
              showHint('上一集');
            }
          },
        },
        {
          name: 'next-episode',
          index: 12,
          position: 'left',
          html: '<svg xmlns="http://www.w3.org/2000/svg" width="22" height="22" viewBox="0 0 24 24"><path fill="currentColor" d="M6 18l8.5-6L6 6v12zM16 6v12h2V6h-2z"/></svg>',
          tooltip: '下一集 (Alt+→)',
          click: () => {
            if (propsRef.current.hasNextEpisode) {
              propsRef.current.onNextEpisode?.();
              showHint('下一集');
            }
          },
        },
        {
          name: 'danmaku-toggle',
          index: 10,
          position: 'right',
          html: danmakuToggleHtml(
            propsRef.current.danmakuSettings.enabled,
            propsRef.current.customSettings?.theme
          ),
          tooltip: '开关弹幕 (D)',
          click: () => {
            propsRef.current.onToggleDanmaku?.();
          },
        },
      ],
      customType: {
        m3u8: (video: HTMLVideoElement, mediaUrl: string) => {
          setupHls(video, mediaUrl, true);
        },
      },
    });
    artRef.current = art;
    setOverlayHost((art.template?.$player as HTMLElement | undefined) ?? null);
    // 主题标记与主色直接落在 $player 上（网页全屏会把它移到 body，包裹层类名到时就失效了）
    applyPlayerTheme(art, propsRef.current.customSettings?.theme);

    // 音量放大：起播后（src 已就绪）才挂 Web Audio 增益图，避免空 src / CORS 误判。
    // 默认关闭（设置项 volumeBoost）：不接入时完全不碰音频链路。
    // 纯附加：不改动 ArtPlayer 的 volume/滑块/快捷键；失败时原样播放。
    art.on('video:playing', () => {
      setRenderPaused(false);
      clearStallTimer();
      stallTriggeredRef.current = false;
      if (propsRef.current.volumeBoost || propsRef.current.nightDrc) {
        if (!volumeBoostRef.current) {
          volumeBoostRef.current = attachVolumeBoost(art.video);
        }
        volumeBoostRef.current?.setBoost(Boolean(propsRef.current.volumeBoost));
        volumeBoostRef.current?.setNightDrc(Boolean(propsRef.current.nightDrc));
      }
    });

    // 底部细进度条：库插件先按 control 事件挂/摘类，我们紧随其后把类名收敛到
    // 「设置开启 且 控制栏已收起」这一个目标态。本监听注册在构造之后，同一次事件里
    // 跑在插件处理器后面，所以关闭态下刚挂上的类会立刻被摘掉，收起后什么都不留。
    art.on('control', (show: boolean) => {
      syncMiniProgressBar(art.template?.$player?.classList, {
        enabled: propsRef.current.miniProgressBar,
        controlsShown: show,
      });
    });

    // 进度条区间可视化：初始渲染一次，换集 duration 变化时重绘
    renderSkipMarks();
    art.on('video:durationchange', renderSkipMarks);
    // 全屏切换 / 播放器尺寸变化会重建控件，色带随之被清掉，这里补一次重绘
    art.on('fullscreen', renderSkipMarks);
    art.on('fullscreenWeb', renderSkipMarks);
    art.on('resize', renderSkipMarks);

    /**
     * 倍速跨集保持（issue #955）。
     *
     * 换源会让媒体元素重新走一遍 load 算法，而该算法只动一个播放属性：
     * `playbackRate = defaultPlaybackRate`。所以只要让 defaultPlaybackRate 始终
     * 等于用户选的倍速，这次「归位」就变成空操作——而且一次覆盖全部重载路径：
     * 换集、直连失败转代理、video:error 重建，以及 hls.js 内部
     * recoverMediaError 的 detach/attach（那条路径不经过 setupHls，只在
     * loadEpisode 里补写 playbackRate 是够不着的）。
     *
     * 判断依据：归位时新值必然等于 defaultPlaybackRate，跳过即可。必须跳过——
     * 归位确实会派发 ratechange，无差别同步会把默认值自己写成 1，机制当场失效。
     */
    art.on('video:ratechange', () => {
      const video = art.video;
      if (video && video.playbackRate !== video.defaultPlaybackRate) {
        video.defaultPlaybackRate = video.playbackRate;
        propsRef.current.onPlaybackRateChange?.(video.playbackRate);
      }
    });

    if (propsRef.current.playbackRate && propsRef.current.playbackRate !== 1 && art.video) {
      art.video.defaultPlaybackRate = propsRef.current.playbackRate;
      art.video.playbackRate = propsRef.current.playbackRate;
    }

    // 播放页「记录当前」需要精确时间：不能依赖 5s 节流的 onTimeUpdate
    propsRef.current.onPlayerApi?.(
      createPlayerSkipApi({ artRef, propsRef, showHint, skipTo })
    );

    /**
     * 读解码后的真实分辨率。
     * 单码率 m3u8 / mp4 直链的清单里没有画质字段，服务端无论如何探测不到，
     * 只有 video 元素的 videoHeight 是真的——这是「播放一次即记住画质」链路的唯一数据源。
     * loadedmetadata 在部分浏览器上 videoHeight 仍为 0，因此 resize / canplay / playing
     * 各补一次机会，不能只赌单一事件时机。
     */
    const reportVideoHeight = () => {
      const height = art.video?.videoHeight;
      if (typeof height === 'number' && height > 0) reportQuality(height);
    };
    art.on('video:loadedmetadata', reportVideoHeight);
    art.on('video:canplay', reportVideoHeight);
    // resize 不在 ArtPlayer 的视频事件转发表里，直接挂原生事件
    art.video?.addEventListener('resize', reportVideoHeight);

    art.on('video:loadedmetadata', () => {
      // ArtPlayer 运行时支持 title 选项（类型定义未覆盖），用于界面标题展示
      try {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        (art as any).title = propsRef.current.title;
      } catch { /* 忽略 */ }
    });

    art.on('video:playing', () => {
      playbackStartedRef.current = true;
      setShowPoster(false);
      propsRef.current.onPlaybackStateChange?.(true);
      // 仅在媒体真正恢复（有分片进入 buffer）后清错误遮罩：
      // 否则「视频轨挂了、音频轨先播出来」时会清掉遮罩，留下黑屏假死态
      if (mediaHealthyRef.current) setError('');
      reportVideoHeight();
    });
    art.on('video:error', () => {
      mediaHealthyRef.current = false;
      // 起播阶段的 video 元素级错误（MSE/解码偶发失败）：重建一次播放链路自愈，
      // 而不是直接钉死错误遮罩——重建后视频轨重新 append，黑屏有声即可解除
      if (!playbackStartedRef.current && !videoErrorRetryUsedRef.current) {
        videoErrorRetryUsedRef.current = true;
        showHint('播放异常，正在重试...');
        setupHls(art.video, currentMediaUrlRef.current, true);
        return;
      }
      setError('视频播放失败，请尝试其他视频源');
    });
    art.on('video:timeupdate', () => {
      const now = Date.now();
      const currentPos = art.currentTime;
      const totalDur = art.duration;
      setRenderTime(currentPos);
      if (Number.isFinite(totalDur) && totalDur > 0) setRenderDuration(totalDur);

      // 实时上报已预载/缓冲秒数
      const videoEl = art.video as HTMLVideoElement | undefined;
      if (videoEl && videoEl.buffered && videoEl.buffered.length > 0) {
        for (let i = 0; i < videoEl.buffered.length; i++) {
          if (currentPos >= videoEl.buffered.start(i) - 1 && currentPos <= videoEl.buffered.end(i) + 1) {
            const ahead = Math.max(0, Math.round(videoEl.buffered.end(i) - currentPos));
            propsRef.current.onPrefetchSeconds?.(ahead);
            break;
          }
        }
      }

      // AB 区间循环
      const loop = propsRef.current.abLoop;
      if (loop && loop.a !== null && loop.b !== null && loop.b > loop.a && currentPos >= loop.b) {
        art.currentTime = loop.a;
        return;
      }

      // 播放过 70% 自动预热下一集首段
      if (
        !nextEpisodePrewarmedRef.current &&
        Number.isFinite(totalDur) &&
        totalDur > 0 &&
        currentPos / totalDur >= 0.7 &&
        propsRef.current.nextUrl &&
        propsRef.current.nextEpisodeKey
      ) {
        nextEpisodePrewarmedRef.current = true;
        getNextEpisodePrefetcher().ensure({
          m3u8Url: propsRef.current.nextUrl,
          currentTime: 0,
          episodeKey: propsRef.current.nextEpisodeKey,
          horizonSeconds: 420,
        });
      }

      if (now - lastSave > 5000) {
        lastSave = now;
        propsRef.current.onTimeUpdate?.(currentPos, totalDur);
      }
      // 每 30s 续跑一次前向预取窗口（ensure 幂等，窗口未覆盖足够余量才会重建）
      if (now - lastPrefetchEnsureRef.current > 30_000) {
        lastPrefetchEnsureRef.current = now;
        // 用 currentMediaUrlRef（代理回退后的实际地址）：否则预取的 key 与
        // loader 读取的 key 不一致，缓存永不命中且直连 fetch 白耗流量
        ensurePrefetch(currentMediaUrlRef.current, art.currentTime);
      }

      // —— 跳过片段判定 ——
      const p = propsRef.current;
      const current = art.currentTime;
      const duration = art.duration;
      const previous = lastSampleRef.current;
      lastSampleRef.current = current;
      const segments = resolveSegments(p.skipMark, duration);

      // 结尾片段：只认连续播放越过起点；拖动进度条、刚写入标记、进度恢复造成的大跳变
      // 都不自动结束，只显示按钮由用户决定。是否结束由合并后的 autoSkipSegments 控制
      // （片头/中段跳段，片尾结束本集，是否连播下一集仍看 autoplayNext）。
      if (
        p.autoSkipSegments &&
        restoredRef.current &&
        playbackStartedRef.current &&
        findCrossedEnding(segments, previous, current)
      ) {
        const ending = segments.find(
          (s) => s.type === 'ending' && previous < s.start && current >= s.start
        );
        finishBySkip(ending);
        return;
      }

      // 片头/中段片段：命中则自动跳到末尾（同一类操作，共用 autoSkipSegments 开关）；
      // 已处理过的片段本集不再反复拉扯。
      const active = findActiveSegment(segments, current);
      if (
        active &&
        active.type !== 'ending' &&
        p.autoSkipSegments &&
        !handledSegmentsRef.current.has(segmentKey(active)) &&
        !suppressedAutoRef.current.has(segmentKey(active)) &&
        restoredRef.current &&
        playbackStartedRef.current
      ) {
        if (skipTo(active.end)) {
          handledSegmentsRef.current.add(segmentKey(active));
          rememberSkip(current, active);
          showHint(active.type === 'opening' ? '已跳过片头' : '已跳过中段');
        }
      }

      // 按钮提示：当前落在某个未处理片段内（结尾片段显示「跳过片尾」）
      const prompt =
        active && !handledSegmentsRef.current.has(segmentKey(active)) ? active : null;
      updateSkipPrompt(prompt);
    });
    art.on('video:seeked', () => {
      ensurePrefetch(currentMediaUrlRef.current, art.currentTime);
      // seek 是用户主动行为：拉平采样基准，避免下一拍被误判为「连续越过片尾」。
      // 暂停中 seek 不会触发 timeupdate，这里也同步刷新按钮的显隐。
      const current = art.currentTime;
      lastSampleRef.current = current;
      const segments = resolveSegments(propsRef.current.skipMark, art.duration);
      const active = findActiveSegment(segments, current);
      const prompt =
        active && !handledSegmentsRef.current.has(segmentKey(active)) ? active : null;
      updateSkipPrompt(prompt);
    });
    art.on('video:pause', () => {
      setRenderPaused(true);
      propsRef.current.onPlaybackStateChange?.(false);
      clearStallTimer();
      // 跳过片尾会主动 pause：此时已按「看完」处理，不能再把片尾位置写回进度
      if (!endedRef.current) propsRef.current.onPause?.(art.currentTime, art.duration);
      // 暂停 = 预取黄金窗口：解除限速并无限铺满整集（用户主动行为，带宽占用可接受）
      // waiting 触发的限速在此解除，否则黄金窗口会被 500ms 轮询冻结
      getVideoPrefetcher().setThrottled(false);
      ensurePrefetch(currentMediaUrlRef.current, art.currentTime, 0);
    });
    art.on('video:waiting', () => {
      // 卡顿：预取临时让出带宽给播放，并在开启自动换源时启动 5s 断流热换源检测
      getVideoPrefetcher().setThrottled(true);
      if (
        propsRef.current.customSettings?.autoSwitchOnStall !== false &&
        !stallTimerRef.current &&
        !stallTriggeredRef.current &&
        playbackStartedRef.current
      ) {
        stallTimerRef.current = setTimeout(() => {
          stallTimerRef.current = null;
          if (!artRef.current?.video?.paused && !endedRef.current && !stallTriggeredRef.current) {
            stallTriggeredRef.current = true;
            propsRef.current.onStallSwitchSource?.(artRef.current?.currentTime ?? 0);
          }
        }, 5000);
      }
    });
    art.on('video:playing', () => {
      setRenderPaused(false);
      clearStallTimer();
      stallTriggeredRef.current = false;
      getVideoPrefetcher().setThrottled(false);
    });
    art.on('video:ended', () => {
      // finishBySkip 已经手动走过结束链路：这里不能重复触发 onEnded
      if (endedRef.current) return;
      endedRef.current = true;
      updateSkipPrompt(null);
      propsRef.current.onEnded?.();
    });

    // —— 键鼠快捷键 / 桌面控制栏显隐 / 移动端长按倍速与双击 ——
    const cleanupInteractions = bindPlayerInteractions({
      art,
      containerEl: containerRef.current,
      artRef,
      propsRef,
      touchPointer: isTouchPointer,
      showHint,
    });

    // 卸载与页面隐藏时保存进度
    const saveOnHide = () => {
      if (document.visibilityState === 'hidden' && !endedRef.current) {
        propsRef.current.onPause?.(art.currentTime, art.duration);
      }
    };
    document.addEventListener('visibilitychange', saveOnHide);

    return () => {
      // 卸载前刷一次最终进度，避免丢失最后几秒。
      // 已自然播完的集数不回写，避免覆盖 onEnded 里清除的「已看完」记录
      if (!endedRef.current) {
        try {
          propsRef.current.onPause?.(art.currentTime, art.duration);
        } catch { /* 忽略 */ }
      }
      cleanupInteractions();
      clearStallTimer();
      document.removeEventListener('visibilitychange', saveOnHide);
      volumeBoostRef.current?.dispose();
      volumeBoostRef.current = null;
      if (hintTimerRef.current) clearTimeout(hintTimerRef.current);
      if (undoTimerRef.current) clearTimeout(undoTimerRef.current);
      art.video?.removeEventListener('resize', reportVideoHeight);
      restoreCleanupRef.current?.();
      restoreCleanupRef.current = null;
      Artplayer.CONTROL_HIDE_TIME = ART_DEFAULT_CONTROL_HIDE_MS;
      hlsRef.current?.destroy();
      hlsRef.current = null;
      recoveryRef.current?.dispose();
      getVideoPrefetcher().stop();
      // 播放页可能仍持有读取接口：销毁前显式置空，避免「记录当前」读到已销毁实例
      propsRef.current.onPlayerApi?.(null);
      setOverlayHost(null);
      // 不清理容器 DOM：弹幕/字幕/高能曲线是 React Portal 到 .art-video-player 的子树，
      // 若先 innerHTML 清空，React 卸载时会因找不到子节点而抛 removeChild 异常。
      // 外层容器本身由 React 移除，不会泄漏。
      art.destroy(false);
      artRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // —— 音量放大 & 深夜人声增强（DRC）开关：播放中改设置即时生效 ——
  useEffect(() => {
    const video = artRef.current?.video as HTMLVideoElement | undefined;
    if (!video) return;
    if (volumeBoost || nightDrc) {
      volumeBoostRef.current = attachVolumeBoost(video) ?? volumeBoostRef.current;
    }
    volumeBoostRef.current?.setBoost(Boolean(volumeBoost));
    volumeBoostRef.current?.setNightDrc(Boolean(nightDrc));
  }, [volumeBoost, nightDrc]);

  // —— 记忆倍速同步 ——
  useEffect(() => {
    const video = artRef.current?.video as HTMLVideoElement | undefined;
    if (!video || !Number.isFinite(playbackRate) || playbackRate <= 0) return;
    if (Math.abs(video.playbackRate - playbackRate) > 0.01) {
      video.defaultPlaybackRate = playbackRate;
      video.playbackRate = playbackRate;
    }
  }, [playbackRate]);

  // 自定义播放器 2.0：实时同步画面比例与色彩滤镜（不重建播放器实例）
  useEffect(() => {
    const art = artRef.current;
    const video = art?.video as HTMLVideoElement | undefined;
    if (!art || !video) return;

    const f = customSettings.videoFilter;
    const parts = [
      `brightness(${Math.max(0.35, f.brightness * gestureBrightness).toFixed(3)})`,
      `contrast(${f.contrast})`,
      `saturate(${f.saturate})`,
    ];
    if (f.warmEyeCare) parts.push('sepia(0.18)', 'hue-rotate(-6deg)');
    video.style.filter = parts.join(' ');

    if (customSettings.aspectRatio === 'cover') {
      art.aspectRatio = 'default';
      video.style.objectFit = 'cover';
    } else if (customSettings.aspectRatio === '16:9' || customSettings.aspectRatio === '4:3') {
      art.aspectRatio = customSettings.aspectRatio;
      video.style.objectFit = 'contain';
    } else {
      art.aspectRatio = 'default';
      video.style.objectFit = 'contain';
    }
  }, [customSettings.aspectRatio, customSettings.videoFilter, gestureBrightness]);

  // —— 播放器主题：切换预设后运行时生效，不重建播放器（重建会丢全屏状态与缓冲） ——
  // 主色写进 --art-theme（构造时传的 theme 只在初始化那一次生效），
  // 同时补刷 data-libretv-theme 让 globals.css 的三套主题样式换挡。
  useEffect(() => {
    const art = artRef.current as ThemedArtPlayer | null;
    if (!art) return;
    applyPlayerTheme(art, customSettings.theme);
  }, [customSettings.theme]);

  // —— 底栏弹幕开关按钮状态同步：主题切换也要重刷（白字在磨砂白舱上会隐形） ——
  useEffect(() => {
    const controls = artRef.current?.controls;
    if (!controls) return;
    controls.update({
      name: 'danmaku-toggle',
      html: danmakuToggleHtml(danmakuSettings.enabled, customSettings.theme),
    });
  }, [danmakuSettings.enabled, customSettings.theme]);

  // —— 底部细进度条开关：播放中改设置即时生效，不用重开视频 ——
  // 按「当前可见状态 + 设置」收敛，而不是无条件挂类：控制栏可见时挂着类名虽然不会让
  // 控制栏跳位（库样式里 art-control-show 的规则排在后面），但同组的
  // background-image:none 与 .art-progress-indicator{display:none!important} 会无条件
  // 生效——底部渐变遮罩和进度圆点就这么没了。所以任何时候都不留常驻类名。
  useEffect(() => {
    const player = artRef.current?.template?.$player;
    if (!player) return;
    syncMiniProgressBar(player.classList, {
      enabled: miniProgressBar,
      controlsShown: player.classList.contains(CONTROL_SHOW_CLASS),
    });
  }, [miniProgressBar]);

  // —— 上/下集禁用态：走 ArtPlayer 的 controls API 更新样式，不直接改 DOM ——
  // 直接 querySelector 改 style 在控件重建（切全屏/播放器重绘）后不会恢复，且依赖内部 class 名。
  useEffect(() => {
    const controls = artRef.current?.controls;
    if (!controls) return;
    controls.update({
      name: 'prev-episode',
      style: { opacity: hasPrevEpisode ? '1' : '0.4', pointerEvents: hasPrevEpisode ? 'auto' : 'none' },
    });
    controls.update({
      name: 'next-episode',
      style: { opacity: hasNextEpisode ? '1' : '0.4', pointerEvents: hasNextEpisode ? 'auto' : 'none' },
    });
  }, [hasPrevEpisode, hasNextEpisode, url]);

  // —— 标记变化：重置采样基准并立即刷新提示 ——
  // 刚写入片段时当前时间可能恰好等于新边界，若沿用上一拍采样会被判成
  // 「连续越过」而当场触发；把基准拉平后本集只保留手动按钮，下一集才自动。
  // 顺带覆盖暂停中修改标记的场景（没有 timeupdate 也要让按钮即时出现/消失）。
  useEffect(() => {
    const art = artRef.current;
    if (!art) return;
    const current = art.currentTime;
    lastSampleRef.current = Number.isFinite(current) ? current : 0;
    const segments = resolveSegments(skipMark, art.duration);
    const active = findActiveSegment(segments, current);
    const prompt =
      active && !handledSegmentsRef.current.has(segmentKey(active)) ? active : null;
    updateSkipPrompt(prompt);
    renderSkipMarks();
  }, [skipMark]);

  // —— 换集：仅切换 HLS 源，不重建播放器（保留网页全屏等状态） ——
  const firstUrlRef = useRef(true);
  useEffect(() => {
    // 挂载时的首次由创建 effect 的 customType 触发，跳过避免重复加载
    if (firstUrlRef.current) { firstUrlRef.current = false; return; }
    loadEpisode(url);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [url]);

  // —— 广告过滤开关变化：重建 HLS loader（无需重建整个播放器） ——
  const firstAdFilterRef = useRef(true);
  useEffect(() => {
    if (firstAdFilterRef.current) { firstAdFilterRef.current = false; return; }
    if (artRef.current && hlsRef.current) {
      // 用当前实际媒体地址：代理回退生效时切广告过滤不应跳回直连形式
      loadEpisode(currentMediaUrlRef.current || propsRef.current.url);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [adFilter]);

  return (
    <div
      className={`relative w-full h-full libretv-player-theme-${customSettings.theme}`}
      {...gestures.handlers}
      onDragOver={(e) => {
        if (e.dataTransfer?.types?.includes('Files')) {
          e.preventDefault();
          setDraggingSubtitle(true);
        }
      }}
      onDragLeave={() => setDraggingSubtitle(false)}
      onDrop={(e) => {
        e.preventDefault();
        setDraggingSubtitle(false);
        const file = e.dataTransfer?.files?.[0];
        if (file && /\.(srt|vtt|ass|ssa)$/i.test(file.name)) {
          propsRef.current.onLoadSubtitleFile?.(file);
        }
      }}
    >
      <div ref={containerRef} className="relative z-0 isolate w-full h-full" style={{ WebkitTouchCallout: 'none' }} />
      <PlayerOverlays
        overlayHost={overlayHost}
        error={error}
        audioOnlyMode={audioOnlyMode}
        danmakuComments={danmakuComments}
        danmakuSettings={danmakuSettings}
        renderTime={renderTime}
        renderDuration={renderDuration}
        renderPaused={renderPaused}
        playbackRate={playbackRate}
        episodeKey={episodeKey}
        subtitleCues={subtitleCues}
        subtitleSettings={subtitleSettings}
        draggingSubtitle={draggingSubtitle}
        title={title}
        onTogglePlay={() => artRef.current?.toggle()}
        onExitAudioOnly={onExitAudioOnly}
        showPoster={showPoster}
        skipPrompt={skipPrompt}
        onTriggerSkipPrompt={(seg) => {
          if (seg.type === 'ending') {
            finishBySkip(seg);
            return;
          }
          const from = artRef.current?.currentTime ?? 0;
          if (skipTo(seg.end)) {
            handledSegmentsRef.current.add(segmentKey(seg));
            rememberSkip(from, seg);
            updateSkipPrompt(null);
            showHint(seg.type === 'opening' ? '已跳过片头' : '已跳过中段');
          }
        }}
        hint={hint}
        undoSkip={undoSkip}
        onUndoSkip={undoLastSkip}
        autoplayNext={autoplayNext}
        seekPreview={gestures.seekPreview}
        gestureToast={gestures.gestureToast}
        gestureLocked={gestureLocked}
        enableGestures={enableGestures}
        onToggleGestureLock={gestures.toggleLock}
      />
    </div>
  );
}
