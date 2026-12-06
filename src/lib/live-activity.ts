'use client';

import { create } from 'zustand';

/**
 * 应用内超级岛状态（不持久化）。
 * 高频事件（下载进度、AI 思考、自动换源）通过 setLiveActivity 写入，
 * 顶部 SuperIsland 组件订阅后做弹性形变；页面/业务流程不直接操作 DOM。
 */

export type LiveActivityKind = 'download' | 'update' | 'ai' | 'source' | 'audio' | 'cast';

export interface LiveActivity {
  /** 同一业务复用 id 可原地更新，避免胶囊反复弹出 */
  id?: string;
  kind: LiveActivityKind;
  title: string;
  detail?: string;
  /** 0 ~ 100，仅 download 使用环形进度 */
  progress?: number;
  /** 点击展开后的轻量动作 */
  actionLabel?: string;
  actionUrl?: string;
  /** 无操作时自动收起时间（ms），0 表示常驻直到手动关闭 */
  autoHideMs?: number;
}

interface LiveActivityState {
  activity: LiveActivity | null;
  expanded: boolean;
  setActivity: (activity: LiveActivity | null) => void;
  updateActivity: (patch: Partial<LiveActivity>) => void;
  clearActivity: (id?: string) => void;
  setExpanded: (expanded: boolean) => void;
}

let autoHideTimer: ReturnType<typeof setTimeout> | null = null;

function scheduleAutoHide(autoHideMs: number | undefined) {
  if (autoHideTimer) {
    clearTimeout(autoHideTimer);
    autoHideTimer = null;
  }
  if (!autoHideMs || autoHideMs <= 0) return;
  autoHideTimer = setTimeout(() => {
    autoHideTimer = null;
    useLiveActivityStore.getState().clearActivity();
  }, autoHideMs);
}

export const useLiveActivityStore = create<LiveActivityState>((set, get) => ({
  activity: null,
  expanded: false,
  setActivity: (activity) => {
    scheduleAutoHide(activity?.autoHideMs);
    set({ activity, expanded: activity ? get().expanded : false });
  },
  updateActivity: (patch) => {
    const current = get().activity;
    if (!current) return;
    if (patch.autoHideMs !== undefined) scheduleAutoHide(patch.autoHideMs);
    set({ activity: { ...current, ...patch } });
  },
  clearActivity: (id) => {
    const current = get().activity;
    if (!current) return;
    if (id && current.id && current.id !== id) return;
    if (autoHideTimer) {
      clearTimeout(autoHideTimer);
      autoHideTimer = null;
    }
    set({ activity: null, expanded: false });
  },
  setExpanded: (expanded) => set({ expanded }),
}));

/** 非组件代码（下载器、播放页回调）使用的快捷入口 */
export function showLiveActivity(activity: LiveActivity): void {
  useLiveActivityStore.getState().setActivity(activity);
}

export function updateLiveActivity(patch: Partial<LiveActivity>): void {
  useLiveActivityStore.getState().updateActivity(patch);
}

export function dismissLiveActivity(id?: string): void {
  useLiveActivityStore.getState().clearActivity(id);
}
