'use client';

import { useEffect } from 'react';
import {
  FOCUSABLE_SELECTOR,
  findNextFocusable,
  focusScopeOf,
  listFocusable,
  type FocusDirection,
} from '@/lib/tv-focus';

const DIRECTIONS: Record<string, FocusDirection> = {
  ArrowUp: 'up',
  ArrowDown: 'down',
  ArrowLeft: 'left',
  ArrowRight: 'right',
};

/**
 * 全站 TV / 键盘方向键焦点环。
 * 仅在已有元素获得焦点时接管，避免与播放器快捷键、输入框光标、直播 ↑↓ 切台冲突。
 */
export function TvFocusNavigation() {
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const direction = DIRECTIONS[e.key];
      if (!direction || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
      const active = document.activeElement as HTMLElement | null;
      if (!active || active === document.body || active === document.documentElement) return;
      if (
        active.closest(
          'input, textarea, select, [contenteditable="true"], .art-video-player, [data-tv-ignore]'
        )
      ) {
        return;
      }
      if (!active.matches(FOCUSABLE_SELECTOR)) return;

      const scope = focusScopeOf(active);
      const next = findNextFocusable(active, listFocusable(scope), direction);
      if (!next) return;
      e.preventDefault();
      next.focus({ preventScroll: false });
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, []);

  return null;
}
