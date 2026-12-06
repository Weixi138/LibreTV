/**
 * LiveActivityBridge：小米澎湃 OS 4「超级岛」双层桥接。
 *
 * Web / PWA 层（本文件默认实现）：
 * - 完整使用标准 Media Session API：封面 artwork、片名、集数、播放状态、
 *   positionState，以及 play / pause / previoustrack / nexttrack / seekto 回调。
 * - 手机切后台、画中画或锁屏时，澎湃 OS 会把当前媒体会话直接投射到系统顶部超级岛。
 *
 * Android 原生外壳扩展层（预留）：
 * - 下方 NativeLiveActivityBridge 定义了 Capacitor / 原生插件需要实现的接口。
 * - 原生侧可把 MiuiFocusParam 作为 `miui.focus.param` 传给小米焦点通知服务，
 *   字段结构与小米焦点通知（Focus Notify）保持一致；详见 buildMiuiFocusParam 注释。
 * - 前端通过 resolveNativeLiveActivityBridge() 探测 `window.LibreTVNative.liveActivity`，
 *   未套壳时自动退回 Web Media Session，不产生任何额外依赖。
 */

export type MediaPlaybackState = 'none' | 'paused' | 'playing';

export interface LiveActivityMetadata {
  title: string;
  artist?: string;
  album?: string;
  /** 单张封面 URL，或完整 MediaImage 列表（高清封面优先） */
  artwork?: string | MediaImage[];
}

export interface LivePositionState {
  duration: number;
  position: number;
  playbackRate?: number;
}

export interface MediaSessionAdapter {
  readonly supported: boolean;
  setMetadata(metadata: MediaMetadataInit | null): void;
  setPlaybackState(state: MediaPlaybackState): void;
  setPositionState(state: MediaPositionState | null): void;
  setActionHandler(action: MediaSessionAction, handler: MediaSessionActionHandler | null): void;
}

export type LiveActivityActionHandlers = Partial<
  Record<MediaSessionAction, MediaSessionActionHandler>
>;

const MEDIA_ACTIONS: MediaSessionAction[] = [
  'play',
  'pause',
  'previoustrack',
  'nexttrack',
  'seekbackward',
  'seekforward',
  'seekto',
  'stop',
];

function getMediaSession(): MediaSession | null {
  if (typeof navigator === 'undefined') return null;
  return 'mediaSession' in navigator ? navigator.mediaSession : null;
}

/** 浏览器 Media Session 适配器：不支持时所有操作静默降级 */
export function createBrowserMediaSessionAdapter(): MediaSessionAdapter {
  const session = getMediaSession();
  const canBuildMetadata = typeof MediaMetadata !== 'undefined';
  return {
    supported: Boolean(session),
    setMetadata(metadata) {
      if (!session) return;
      try {
        session.metadata = metadata && canBuildMetadata ? new MediaMetadata(metadata) : null;
      } catch {
        // 部分浏览器对 artwork URL / 字段类型校验严格，失败不影响播放
      }
    },
    setPlaybackState(state) {
      if (!session) return;
      try {
        session.playbackState = state;
      } catch {
        /* 忽略 */
      }
    },
    setPositionState(state) {
      if (!session?.setPositionState) return;
      try {
        session.setPositionState(state ?? undefined);
      } catch {
        // position 必须落在 [0, duration] 内，越界会抛错；调用方已做夹紧
      }
    },
    setActionHandler(action, handler) {
      if (!session?.setActionHandler) return;
      // 未实现的动作会抛 NotSupportedError，逐个吞掉即可
      try {
        session.setActionHandler(action, handler);
      } catch {
        /* 忽略 */
      }
    },
  };
}

const truncate = (text: string, max: number): string => {
  const value = (text || '').trim();
  return value.length > max ? `${value.slice(0, max - 1)}…` : value;
};

/** 构造 Media Session 元数据：空标题回退为 LibreTV，封面统一转成 MediaImage 数组 */
export function buildMediaMetadata(input: LiveActivityMetadata): MediaMetadataInit {
  const artwork: MediaImage[] =
    typeof input.artwork === 'string'
      ? input.artwork
        ? [{ src: input.artwork }]
        : []
      : Array.isArray(input.artwork)
        ? input.artwork.filter((image) => Boolean(image?.src))
        : [];
  return {
    title: truncate(input.title || 'LibreTV', 120),
    artist: truncate(input.artist || '', 120),
    album: truncate(input.album || '', 120),
    artwork,
  };
}

/** 位置状态夹紧：时长无效或位置越界时返回 null，避免 Media Session 抛错 */
export function clampPositionState(input: LivePositionState): MediaPositionState | null {
  const duration = Number(input.duration);
  if (!Number.isFinite(duration) || duration <= 0) return null;
  const rawPosition = Number.isFinite(input.position) ? input.position : 0;
  const position = Math.max(0, Math.min(rawPosition, Math.max(0, duration - 0.001)));
  const rawRate = Number(input.playbackRate);
  const playbackRate = Number.isFinite(rawRate) && rawRate > 0 && rawRate <= 8 ? rawRate : 1;
  return { duration, position, playbackRate };
}

/** 统一入口：页面只依赖这个类，不直接碰 navigator.mediaSession */
export class LiveActivityBridge {
  private readonly adapter: MediaSessionAdapter;

  constructor(adapter: MediaSessionAdapter = createBrowserMediaSessionAdapter()) {
    this.adapter = adapter;
  }

  get supported(): boolean {
    return this.adapter.supported;
  }

  setMetadata(metadata: LiveActivityMetadata | null): void {
    this.adapter.setMetadata(metadata ? buildMediaMetadata(metadata) : null);
  }

  setPlaybackState(state: MediaPlaybackState): void {
    this.adapter.setPlaybackState(state);
  }

  setPositionState(state: LivePositionState | null): void {
    this.adapter.setPositionState(state ? clampPositionState(state) : null);
  }

  setActionHandlers(handlers: LiveActivityActionHandlers): void {
    for (const action of MEDIA_ACTIONS) {
      this.adapter.setActionHandler(action, handlers[action] ?? null);
    }
  }

  /** 卸载播放器时清空元数据与全部回调，避免系统超级岛残留上一部影片 */
  clear(): void {
    this.adapter.setMetadata(null);
    this.adapter.setPlaybackState('none');
    this.adapter.setPositionState(null);
    for (const action of MEDIA_ACTIONS) this.adapter.setActionHandler(action, null);
  }
}

// —— Android 原生外壳桥接（Capacitor / 原生插件预留） ——

export type NativeActivityStatus = 'active' | 'paused' | 'done' | 'error';

/** 原生超级岛实时活动数据（Web 端下载进度、追更、AI、投屏等统一映射到这里） */
export interface NativeLiveActivity {
  id: string;
  title: string;
  content?: string;
  /** 0 ~ 100，缺省表示不使用环形进度 */
  progress?: number;
  status?: NativeActivityStatus;
  artwork?: string;
  /** 点击超级岛后由原生壳转交给 WebView 的深链，如 /watch?source=… */
  deepLink?: string;
}

/**
 * 小米焦点通知参数（miui.focus.param）。
 *
 * 原生侧建议通过 `FocusNotifyManager` / `MiuiFocusNotify` 发送：
 * - packageName：宿主包名，用于系统识别同一应用的活动；
 * - activityId：稳定 ID，同一部剧/同一个下载任务保持复用，便于原地更新；
 * - progress：0~100；status 为 done 时建议置 100；
 * - extras.deepLink：用户点击系统超级岛后回到应用内部的落点。
 *
 * 该结构同时作为 Capacitor 插件的 JSON 协议；前端永远不直接调用 Android API，
 * 只通过 NativeLiveActivityBridge.start/update/end 交给外壳实现。
 */
export interface MiuiFocusParam {
  packageName: string;
  activityId: string;
  title: string;
  content: string;
  progress: number;
  status: NativeActivityStatus;
  icon?: string;
  image?: string;
  extras?: Record<string, string | number | boolean>;
}

export function buildMiuiFocusParam(
  activity: NativeLiveActivity,
  packageName = 'com.libretv.app'
): MiuiFocusParam {
  const rawProgress = Number(activity.progress);
  const progress = Number.isFinite(rawProgress)
    ? Math.max(0, Math.min(100, Math.round(rawProgress)))
    : activity.status === 'done'
      ? 100
      : 0;
  return {
    packageName,
    activityId: truncate(activity.id || 'libretv', 80),
    title: truncate(activity.title || 'LibreTV', 60),
    content: truncate(activity.content || '', 120),
    progress,
    status: activity.status || 'active',
    icon: activity.artwork,
    image: activity.artwork,
    extras: activity.deepLink ? { deepLink: activity.deepLink } : undefined,
  };
}

/** Capacitor / 原生外壳需要实现的生命周期接口 */
export interface NativeLiveActivityBridge {
  isAvailable(): boolean;
  start(activity: NativeLiveActivity): void | Promise<void>;
  update(activity: NativeLiveActivity): void | Promise<void>;
  end(id: string): void | Promise<void>;
}

export const NOOP_NATIVE_LIVE_ACTIVITY_BRIDGE: NativeLiveActivityBridge = {
  isAvailable: () => false,
  start: () => {},
  update: () => {},
  end: () => {},
};

interface NativeHostWindow {
  LibreTVNative?: { liveActivity?: NativeLiveActivityBridge };
}

/** 探测原生外壳注入的桥接对象；未套壳或插件缺失时返回 noop */
export function resolveNativeLiveActivityBridge(): NativeLiveActivityBridge {
  if (typeof window === 'undefined') return NOOP_NATIVE_LIVE_ACTIVITY_BRIDGE;
  const host = window as unknown as NativeHostWindow;
  return host.LibreTVNative?.liveActivity ?? NOOP_NATIVE_LIVE_ACTIVITY_BRIDGE;
}
