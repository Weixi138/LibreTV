import type { DanmakuItem, DanmakuSettings } from '@libretv/shared/danmaku';
import type { SkipMark, SkipSegment } from '@libretv/shared/skip-marks';
import type { PlayerCustomSettings } from '@/lib/store';
import type { SubtitleCue, SubtitleSettings } from '@/lib/subtitle';

/** 主题同步所需的最小 ArtPlayer 形状（避免为一行赋值引入 any） */
export interface ThemedArtPlayer {
  theme?: string;
  template?: { $player?: HTMLElement | null };
}

/** 暴露给播放页的读取接口：「记录当前」需要比 5s 节流进度回调更精确的位置 */
export interface PlayerSkipApi {
  getCurrentTime(): number;
  getDuration(): number;
  /** 跳转到指定位置（「试跳」/标记片段起点用） */
  seek(seconds: number): void;
  /** 暂停播放：记录标记前先定格，避免点击到读取之间视频继续走 */
  pause(): void;
  /** 当前是否处于暂停状态 */
  isPaused(): boolean;
  /** 截取当前播放帧（用于高光影记，跨域受限时返回 undefined） */
  captureFrame?: () => string | undefined;
  /** 截取当前播放帧并合成当下字幕台词（导出剧照用） */
  captureFrameWithSubtitle?: () => string | undefined;
  /** 设置播放倍速 */
  setPlaybackRate?: (rate: number) => void;
  /** 读取当前时间点正在显示的字幕文本 */
  getCurrentSubtitleText?: () => string;
  /** 睡眠定时渐弱音量系数（0 ~ 1） */
  setAudioVolumeFactor?: (factor: number) => void;
  /** 跳过指定秒数（用于「这段是广告」一键跳过） */
  skipForwardSeconds?: (seconds: number) => void;
  /** 继续播放（Media Session / 一起看 远端唤醒） */
  play?: () => void;
  /**
   * Remote Playback API：弹出投屏设备选择器（AirPlay / 部分电视浏览器）。
   * 不支持时返回 false，由页面提示降级方式。
   */
  promptRemotePlayback?: () => Promise<boolean>;
  /** 播放器内轻提示（一起看远端跳转等场景复用同一 UI） */
  showHint?: (text: string) => void;
}

export interface PlayerShellProps {
  url: string;
  title: string;
  adFilter: boolean;
  autoplayNext: boolean;
  /** 当前剧的跳过片段标记（父级按归一化剧名查好后传入，换集/换源不变） */
  skipMark?: SkipMark;
  /**
   * 自动跳过标记的片段：片头/中段跳到片段末尾，片尾（连续播放越过起点）结束本集。
   * 是否连播下一集仍由 autoplayNext 决定。
   */
  autoSkipSegments: boolean;
  /**
   * 音量放大（Web Audio 增益链）：默认 false。
   * 关闭时完全不接入音频链路；播放中改开关由 setBoost 走「直通/增益」切换。
   */
  volumeBoost: boolean;
  /**
   * 底部细进度条（默认 true）：控制栏收起后是否在画面底边常驻一条 3px 进度线。
   * 关闭后收起即完全隐藏。类名同步见 lib/mini-progress-bar.ts。
   */
  miniProgressBar?: boolean;
  /** 中段两步态的起点：由页面层持有，面板与快捷键共用同一份状态 */
  pendingStart: number | null;
  /** 更新中段起点；null 表示取消或已消费 */
  onPendingStart: (start: number | null) => void;
  /** 播放器创建/销毁时回调，供播放页读取精确播放位置 */
  onPlayerApi?: (api: PlayerSkipApi | null) => void;
  /** 快捷键（Shift+I/O/S/E）记录片段时回调，由父级做校验与写入 */
  onRecordSegment?: (segment: SkipSegment) => void;
  /** 剧集标识 `${source}:${vodId}:${episodeIndex}`（片段缓存按集淘汰的分组键） */
  episodeKey?: string;
  /** 下一集 m3u8 地址：当前集预取完成后预热下一集前 7 分钟 */
  nextUrl?: string;
  nextEpisodeKey?: string;
  /** 进度恢复：优先 URL position，其次查询该回调（返回 0 表示无记录） */
  getRestorePosition?: () => number | Promise<number>;
  onTimeUpdate?: (position: number, duration: number) => void;
  onEnded?: () => void;
  onPause?: (position: number, duration: number) => void;
  /**
   * 实测画质（视频高度，像素）。
   * 单码率 m3u8 / 直链的分辨率只能等解码后才知道，播放一次后回写缓存，
   * 下次搜索同一部剧就能直接显示画质，不必再探测。
   */
  onQuality?: (height: number) => void;
  /** 恢复策略判源不可用（重试耗尽/格式硬失败）时回调：父级弹出换源面板 */
  onRequestSwitchSource?: (reason: string) => void;
  /** 控制条上的上一集 / 下一集：不在播放器里也能切集，省得回到页面按钮 */
  onPrevEpisode?: () => void;
  onNextEpisode?: () => void;
  hasPrevEpisode?: boolean;
  hasNextEpisode?: boolean;
  /** 广告净化 2.0 全局黑名单域名 */
  adBlacklist?: string[];
  /** 跨站聚合弹幕列表与偏好 */
  danmakuComments?: DanmakuItem[];
  danmakuSettings?: DanmakuSettings;
  onToggleDanmaku?: () => void;
  /** 多语言字幕条与偏好 */
  subtitleCues?: SubtitleCue[];
  subtitleSettings?: SubtitleSettings;
  onToggleSubtitle?: () => void;
  onLoadSubtitleFile?: (file: File) => void;
  /** 记忆倍速 */
  playbackRate?: number;
  onPlaybackRateChange?: (rate: number) => void;
  /** 深夜人声增强（Web Audio DRC） */
  nightDrc?: boolean;
  /** 纯音频息屏听剧模式 */
  audioOnlyMode?: boolean;
  onExitAudioOnly?: () => void;
  /** AB 区间循环 */
  abLoop?: { a: number | null; b: number | null };
  /** 上报当前已预载/缓冲秒数 */
  onPrefetchSeconds?: (seconds: number) => void;
  /** 断流/卡死超 5 秒触发无感自动热换源 */
  onStallSwitchSource?: (currentTime: number) => void;
  /** 跨屏接力 / Watch Party：手势横滑松手后的秒级跳转 */
  onSeek?: (seconds: number) => void;
  /** 播放状态变化（playing/paused），供 Media Session 与一起看同步 */
  onPlaybackStateChange?: (playing: boolean) => void;
  /**
   * 触屏手势开关（默认开）。短剧竖屏舞台用整屏上下滑切集，
   * 需关闭亮度/音量手势避免同一次滑动被两套逻辑同时消费。
   */
  enableGestures?: boolean;
  /** 自定义播放器 2.0 偏好 */
  customSettings?: PlayerCustomSettings;
}

/** `propsRef.current` 的运行时快照类型（补齐默认值后的非空字段），供子模块复用 */
export interface PlayerShellRuntimeProps {
  url: string;
  title: string;
  adFilter: boolean;
  autoplayNext: boolean;
  skipMark?: SkipMark;
  autoSkipSegments: boolean;
  volumeBoost: boolean;
  miniProgressBar: boolean;
  pendingStart: number | null;
  onPendingStart: (start: number | null) => void;
  onPlayerApi?: (api: PlayerSkipApi | null) => void;
  onRecordSegment?: (segment: SkipSegment) => void;
  episodeKey?: string;
  nextUrl?: string;
  nextEpisodeKey?: string;
  getRestorePosition?: () => number | Promise<number>;
  onTimeUpdate?: (position: number, duration: number) => void;
  onEnded?: () => void;
  onPause?: (position: number, duration: number) => void;
  onQuality?: (height: number) => void;
  onRequestSwitchSource?: (reason: string) => void;
  onPrevEpisode?: () => void;
  onNextEpisode?: () => void;
  hasPrevEpisode?: boolean;
  hasNextEpisode?: boolean;
  adBlacklist?: string[];
  danmakuComments: DanmakuItem[];
  danmakuSettings: DanmakuSettings;
  onToggleDanmaku?: () => void;
  subtitleCues: SubtitleCue[];
  subtitleSettings: SubtitleSettings;
  onToggleSubtitle?: () => void;
  onLoadSubtitleFile?: (file: File) => void;
  playbackRate: number;
  onPlaybackRateChange?: (rate: number) => void;
  nightDrc: boolean;
  audioOnlyMode: boolean;
  abLoop?: { a: number | null; b: number | null };
  onPrefetchSeconds?: (seconds: number) => void;
  onStallSwitchSource?: (currentTime: number) => void;
  onSeek?: (seconds: number) => void;
  onPlaybackStateChange?: (playing: boolean) => void;
  customSettings: PlayerCustomSettings;
}
