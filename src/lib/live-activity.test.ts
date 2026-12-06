import { describe, expect, it, vi } from 'vitest';
import { useLiveActivityStore, showLiveActivity, updateLiveActivity, dismissLiveActivity } from './live-activity';

/**
 * 超级岛状态机：store 不依赖 DOM，可在 node 环境直接验证。
 * 自动收起依赖 setTimeout，测试里用 fake timers。
 */

describe('超级岛状态机', () => {
  it('push 后可在 store 中读到当前活动', () => {
    showLiveActivity({ kind: 'ai', title: '思考中' });
    expect(useLiveActivityStore.getState().activity?.title).toBe('思考中');
  });

  it('同 id 更新原地修改，不重置展开状态之外的字段', () => {
    showLiveActivity({ id: 'job-1', kind: 'download', title: '下载中', progress: 10 });
    updateLiveActivity({ progress: 55, detail: '分片 55%' });
    const activity = useLiveActivityStore.getState().activity;
    expect(activity?.id).toBe('job-1');
    expect(activity?.progress).toBe(55);
    expect(activity?.detail).toBe('分片 55%');
  });

  it('clearActivity 带 id 时只清匹配项', () => {
    showLiveActivity({ id: 'a', kind: 'ai', title: 'A' });
    dismissLiveActivity('other');
    expect(useLiveActivityStore.getState().activity?.id).toBe('a');
    dismissLiveActivity('a');
    expect(useLiveActivityStore.getState().activity).toBeNull();
  });

  it('autoHideMs 到期自动收起', () => {
    vi.useFakeTimers();
    showLiveActivity({ kind: 'cast', title: '投屏完成', autoHideMs: 3000 });
    expect(useLiveActivityStore.getState().activity?.title).toBe('投屏完成');
    vi.advanceTimersByTime(3000);
    expect(useLiveActivityStore.getState().activity).toBeNull();
    vi.useRealTimers();
  });

  it('autoHideMs=0 常驻直到手动关闭', () => {
    vi.useFakeTimers();
    showLiveActivity({ kind: 'download', title: '常驻', autoHideMs: 0 });
    vi.advanceTimersByTime(60_000);
    expect(useLiveActivityStore.getState().activity?.title).toBe('常驻');
    dismissLiveActivity();
    vi.useRealTimers();
  });

  it('新活动沿用当前展开态；清空活动时收起', () => {
    useLiveActivityStore.getState().setExpanded(true);
    showLiveActivity({ kind: 'ai', title: '新活动' });
    expect(useLiveActivityStore.getState().expanded).toBe(true);
    dismissLiveActivity();
    expect(useLiveActivityStore.getState().expanded).toBe(false);
  });
});
