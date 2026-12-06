'use client';

import type { ReactNode } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { SPRING_SNAPPY, TRANSITION_GALLERY } from './tokens';
import { cn } from '@/lib/utils';

/**
 * 磨砂遮罩淡入层，供 Drawer / Sheet 复用。
 */
export function SpringBackdrop({
  open,
  onClick,
  className,
}: {
  open: boolean;
  onClick?: () => void;
  className?: string;
}) {
  return (
    <AnimatePresence>
      {open && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={TRANSITION_GALLERY}
          onClick={onClick}
          aria-hidden
          className={cn('absolute inset-0 bg-black/50 backdrop-blur-[2px]', className)}
        />
      )}
    </AnimatePresence>
  );
}

/**
 * 弹性侧边/底部滑入容器，保持内部滚动与无障碍语义。
 */
export function SpringDrawerPanel({
  children,
  className,
  fromBottom = false,
}: {
  children: ReactNode;
  className?: string;
  fromBottom?: boolean;
}) {
  return (
    <motion.div
      initial={fromBottom ? { opacity: 0, y: 24 } : { opacity: 0, x: 24 }}
      animate={{ opacity: 1, x: 0, y: 0 }}
      exit={fromBottom ? { opacity: 0, y: 24 } : { opacity: 0, x: 24 }}
      transition={SPRING_SNAPPY}
      className={cn(className)}
    >
      {children}
    </motion.div>
  );
}
