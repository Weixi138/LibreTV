'use client';

import { useEffect, useRef, useState } from 'react';
import { Icon } from './icon';
import { useFocusTrap } from './use-focus-trap';

/**
 * 全站 `?` 快捷键速查浮层（v5 极简画廊风格）。
 * 只读展示，不注册任何会干扰播放器的按键；关闭后焦点归还来源元素。
 */

const SHORTCUT_GROUPS: Array<{ title: string; items: Array<[string, string]> }> = [
  {
    title: '播放',
    items: [
      ['Space', '播放 / 暂停'],
      ['← / →', '快退 / 快进 5 秒'],
      ['长按 →', '临时 3.0x 倍速'],
      ['↑ / ↓', '音量增减'],
      ['F', '全屏'],
    ],
  },
  {
    title: '观影增强',
    items: [
      ['D', '开关弹幕'],
      ['C', '开关字幕'],
      ['B', '保存高光影记'],
      ['Alt + ← / →', '上一集 / 下一集'],
      ['Shift + I / O', '标记片头结束 / 片尾开始'],
      ['Shift + S / E', '标记中段起点 / 终点'],
    ],
  },
  {
    title: '全局',
    items: [
      ['⌘K / Ctrl K', 'AI 命令板'],
      ['?', '快捷键速查'],
      ['Tab / 方向键', '键盘与电视遥控器焦点'],
      ['Esc', '关闭当前浮层'],
    ],
  },
];

export function ShortcutHelp() {
  const [open, setOpen] = useState(false);
  const panelRef = useRef<HTMLDivElement>(null);
  useFocusTrap(open, panelRef);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const typing =
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable);
      if (typing) return;
      if (e.key === '?' || e.key === '？') {
        e.preventDefault();
        setOpen((v) => !v);
      } else if (e.key === 'Escape' && open) {
        e.preventDefault();
        setOpen(false);
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [open]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-[98] flex items-center justify-center bg-black/35 backdrop-blur-sm p-4 animate-fade-in motion-reduce:animate-none"
      onClick={(e) => {
        if (e.target === e.currentTarget) setOpen(false);
      }}
    >
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="shortcut-help-title"
        tabIndex={-1}
        className="w-full max-w-2xl rounded-2xl bg-surface border border-line shadow-[0_24px_70px_rgba(17,19,21,0.18)] p-5 sm:p-6 focus:outline-none"
      >
        <div className="flex items-start justify-between gap-3 mb-5">
          <div>
            <h2 id="shortcut-help-title" className="font-display text-xl font-bold text-content">
              快捷键速查
            </h2>
            <p className="text-xs text-muted mt-1">
              能力做重，界面做轻。高频操作一步直达，更多进阶能力收在 ⌘K 与播放页侧栏。
            </p>
          </div>
          <button
            type="button"
            onClick={() => setOpen(false)}
            aria-label="关闭快捷键速查"
            className="p-1.5 rounded-full text-muted hover:text-content hover:bg-hover transition-colors"
          >
            <Icon name="close" className="w-4 h-4" />
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-5">
          {SHORTCUT_GROUPS.map((group) => (
            <section key={group.title} className="space-y-2">
              <h3 className="text-[11px] font-semibold text-faint uppercase tracking-wider">
                {group.title}
              </h3>
              <ul className="space-y-1.5">
                {group.items.map(([key, label]) => (
                  <li key={key} className="flex items-center justify-between gap-2 text-xs">
                    <span className="text-muted">{label}</span>
                    <kbd className="shrink-0 rounded-md border border-line bg-chip px-1.5 py-0.5 text-[10px] font-medium text-content tabular-nums">
                      {key}
                    </kbd>
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>

        <p className="mt-5 pt-3 border-t border-line/70 text-[11px] text-faint leading-relaxed">
          移动端：左半屏上下滑调亮度，右半屏上下滑调音量，横滑快进并显示时间预览；
          全屏控制条可打开「防误触锁屏」。
        </p>
      </div>
    </div>
  );
}
