import { describe, expect, it } from 'vitest';
import {
  LiveActivityBridge,
  NOOP_NATIVE_LIVE_ACTIVITY_BRIDGE,
  buildMediaMetadata,
  buildMiuiFocusParam,
  clampPositionState,
  type MediaSessionAdapter,
  type NativeLiveActivity,
} from './live-activity-bridge';

function memoryAdapter() {
  const calls: string[] = [];
  const metadata: MediaMetadataInit[] = [];
  const playback: string[] = [];
  const positions: Array<MediaPositionState | null> = [];
  const handlers = new Map<string, MediaSessionActionHandler | null>();
  const adapter: MediaSessionAdapter = {
    supported: true,
    setMetadata(value) {
      calls.push('metadata');
      if (value) metadata.push(value);
    },
    setPlaybackState(state) {
      calls.push('playback');
      playback.push(state);
    },
    setPositionState(state) {
      calls.push('position');
      positions.push(state);
    },
    setActionHandler(action, handler) {
      handlers.set(action, handler);
    },
  };
  return { adapter, calls, metadata, playback, positions, handlers };
}

describe('Media Session 元数据', () => {
  it('封面字符串转 MediaImage 数组，标题超长截断', () => {
    const result = buildMediaMetadata({ title: 'x'.repeat(200), artwork: 'https://a/cover.jpg' });
    expect(result.title?.endsWith('…')).toBe(true);
    expect(result.artwork).toEqual([{ src: 'https://a/cover.jpg' }]);
  });

  it('空封面得到空数组，空标题回退 LibreTV', () => {
    const result = buildMediaMetadata({ title: '  ', artwork: '' });
    expect(result.title).toBe('');
    expect(result.artwork).toEqual([]);
  });

  it('筛选缺少 src 的封面', () => {
    const result = buildMediaMetadata({
      title: 't',
      artwork: [{ src: 'https://a/1.jpg', sizes: '512x512' }, { sizes: '1x1' } as unknown as MediaImage],
    });
    expect(result.artwork).toHaveLength(1);
  });
});

describe('positionState 夹紧', () => {
  it('合法值原样返回', () => {
    expect(clampPositionState({ duration: 100, position: 30, playbackRate: 1.5 })).toEqual({
      duration: 100,
      position: 30,
      playbackRate: 1.5,
    });
  });

  it('越界位置夹到 [0, duration)', () => {
    const result = clampPositionState({ duration: 100, position: 120 });
    expect(result?.position).toBeCloseTo(99.999);
  });

  it('时长无效返回 null', () => {
    expect(clampPositionState({ duration: 0, position: 1 })).toBeNull();
    expect(clampPositionState({ duration: Number.NaN, position: 1 })).toBeNull();
  });

  it('非法倍速回退 1', () => {
    expect(clampPositionState({ duration: 10, position: 1, playbackRate: 99 })?.playbackRate).toBe(1);
  });
});

describe('LiveActivityBridge 生命周期', () => {
  it('按顺序设置元数据/状态/位置并注册动作回调', () => {
    const memory = memoryAdapter();
    const bridge = new LiveActivityBridge(memory.adapter);
    bridge.setMetadata({ title: '第 3 集', artist: '剧名', artwork: 'https://a/c.jpg' });
    bridge.setPlaybackState('playing');
    bridge.setPositionState({ duration: 100, position: 40 });
    bridge.setActionHandlers({ play: () => {}, pause: () => {} });

    expect(memory.metadata[0]?.title).toBe('第 3 集');
    expect(memory.playback).toEqual(['playing']);
    expect(memory.positions[0]?.position).toBe(40);
    expect(memory.handlers.get('play')).toBeTypeOf('function');
    // 未提供的动作显式置空，避免沿用上一条影片的回调
    expect(memory.handlers.get('nexttrack')).toBeNull();
  });

  it('clear 清空元数据/状态/位置与全部动作', () => {
    const memory = memoryAdapter();
    const bridge = new LiveActivityBridge(memory.adapter);
    bridge.setMetadata({ title: 't' });
    bridge.setActionHandlers({ play: () => {} });
    bridge.clear();
    // 适配器只记录非空元数据：clear 后不应再新增一条
    expect(memory.metadata).toHaveLength(1);
    expect(memory.playback.at(-1)).toBe('none');
    expect(memory.positions.at(-1)).toBeNull();
    for (const [, handler] of memory.handlers) expect(handler).toBeNull();
  });

  it('不支持 Media Session 时全部静默（不抛错）', () => {
    const bridge = new LiveActivityBridge({
      supported: false,
      setMetadata: () => {},
      setPlaybackState: () => {},
      setPositionState: () => {},
      setActionHandler: () => {},
    });
    expect(bridge.supported).toBe(false);
    expect(() => {
      bridge.setMetadata({ title: 't' });
      bridge.clear();
    }).not.toThrow();
  });
});

describe('小米焦点通知参数', () => {
  const activity: NativeLiveActivity = {
    id: 'download-1',
    title: '下载《示例》第 2 集',
    content: '正在缓存',
    progress: 61.4,
    deepLink: '/watch?source=s&id=1',
  };

  it('进度取整并夹紧，默认包名', () => {
    const param = buildMiuiFocusParam(activity);
    expect(param.packageName).toBe('com.libretv.app');
    expect(param.progress).toBe(61);
    expect(param.activityId).toBe('download-1');
    expect(param.extras?.deepLink).toBe('/watch?source=s&id=1');
  });

  it('done 状态且无进度时进度 100', () => {
    const param = buildMiuiFocusParam({ id: 'x', title: 't', status: 'done' });
    expect(param.progress).toBe(100);
    expect(param.status).toBe('done');
  });

  it('超长字段截断，无 deepLink 时 extras 缺省', () => {
    const param = buildMiuiFocusParam({ id: 'a'.repeat(120), title: 't'.repeat(120) });
    expect(param.activityId.length).toBeLessThanOrEqual(80);
    expect(param.title.length).toBeLessThanOrEqual(60);
    expect(param.extras).toBeUndefined();
  });

  it('未套壳时原生桥接为空实现', () => {
    expect(NOOP_NATIVE_LIVE_ACTIVITY_BRIDGE.isAvailable()).toBe(false);
  });
});
