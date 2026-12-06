/**
 * 全站键盘 / TV 遥控器方向键焦点导航（纯函数部分）。
 *
 * 只在「当前已经有元素获得焦点」时接管方向键：
 * - 页面初始 focus 在 body 时保持浏览器默认行为（视频播放器的 ←/→ 快进等不受影响）；
 * - 输入框、播放器内部、显式 data-tv-ignore 区域一律让位。
 */

export type FocusDirection = 'up' | 'down' | 'left' | 'right';

export const FOCUSABLE_SELECTOR = [
  'a[href]',
  'button:not([disabled])',
  '[role="button"]:not([aria-disabled="true"])',
  'input:not([disabled])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
].join(',');

export function isElementVisible(el: HTMLElement): boolean {
  if (el.closest('[aria-hidden="true"], [inert]')) return false;
  const style = window.getComputedStyle(el);
  if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') return false;
  return el.getClientRects().length > 0;
}

export function listFocusable(root: ParentNode = document): HTMLElement[] {
  return Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter(isElementVisible);
}

/** 按几何方向找最近的可见可聚焦元素；找不到返回 null */
export function findNextFocusable(
  current: HTMLElement,
  candidates: HTMLElement[],
  direction: FocusDirection
): HTMLElement | null {
  const from = current.getBoundingClientRect();
  const cx = from.left + from.width / 2;
  const cy = from.top + from.height / 2;
  let best: { el: HTMLElement; score: number } | null = null;

  for (const el of candidates) {
    if (el === current || current.contains(el)) continue;
    const rect = el.getBoundingClientRect();
    if (rect.width === 0 && rect.height === 0) continue;
    const tx = rect.left + rect.width / 2;
    const ty = rect.top + rect.height / 2;
    const dx = tx - cx;
    const dy = ty - cy;
    const primary = direction === 'right' ? dx : direction === 'left' ? -dx : direction === 'down' ? dy : -dy;
    if (primary <= 4) continue;

    const sameRow = rect.bottom > from.top && rect.top < from.bottom;
    const sameColumn = rect.right > from.left && rect.left < from.right;
    const aligned = direction === 'left' || direction === 'right' ? sameRow : sameColumn;
    const secondary = direction === 'left' || direction === 'right' ? Math.abs(dy) : Math.abs(dx);
    // 同排/同列优先；没有对齐的候选加一个大惩罚，避免方向键在网格里乱跳
    const score = primary + secondary * 1.6 + (aligned ? 0 : 600);
    if (!best || score < best.score) best = { el, score };
  }
  return best?.el ?? null;
}

/** 弹窗/抽屉打开时优先在内部导航，避免方向键跑到背景页面 */
export function focusScopeOf(current: HTMLElement): ParentNode {
  return (
    current.closest<HTMLElement>('[aria-modal="true"], [role="dialog"]') ?? document
  );
}
