'use client';

import type { ReactNode } from 'react';
import { motion } from 'framer-motion';
import { TRANSITION_GALLERY } from './tokens';
import { cn } from '@/lib/utils';

/**
 * 页面内容丝滑渐显上浮：10px 轻量位移 + 透明度过渡（240ms）。
 * 全局由 <MotionConfig reducedMotion="user"> 自动兼容减弱动态效果。
 */
export function PageTransition({
  children,
  className,
}: {
  children: ReactNode;
  className?: string;
}) {
  return (
    <motion.div
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      transition={TRANSITION_GALLERY}
      className={cn(className)}
    >
      {children}
    </motion.div>
  );
}
