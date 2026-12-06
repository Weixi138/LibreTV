import type { Transition } from 'framer-motion';

/**
 * Luminous Gallery Spring Motion — 全站统一物理动效原语配置
 * 仅操作 transform / opacity 等 GPU 合成属性，保证 60fps 零布局抖动。
 */

export const SPRING_SNAPPY: Transition = {
  type: 'spring',
  stiffness: 460,
  damping: 34,
  mass: 0.9,
};

export const SPRING_GENTLE: Transition = {
  type: 'spring',
  stiffness: 280,
  damping: 28,
  mass: 1,
};

export const EASE_GALLERY = [0.22, 1, 0.36, 1] as const;

export const STAGGER_FAST = 0.025;
export const STAGGER_CAP = 12;

export const TRANSITION_GALLERY: Transition = {
  duration: 0.24,
  ease: EASE_GALLERY,
};
