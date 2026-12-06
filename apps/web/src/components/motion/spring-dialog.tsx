'use client';

import type { ReactNode } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { SPRING_SNAPPY, TRANSITION_GALLERY } from './tokens';
import { cn } from '@/lib/utils';

/**
 * 统一弹性弹窗容器：磨砂遮罩淡入 + 弹簧缩放/轻位移进出场。
 */
export function SpringDialog({
  open,
  onClose,
  children,
  className,
  backdropClassName,
  zIndexClass = 'z-[75]',
  closeOnBackdrop = true,
  role = 'dialog',
  ariaLabel,
}: {
  open: boolean;
  onClose: () => void;
  children: ReactNode;
  className?: string;
  backdropClassName?: string;
  zIndexClass?: string;
  closeOnBackdrop?: boolean;
  role?: 'dialog' | 'alertdialog';
  ariaLabel?: string;
}) {
  return (
    <AnimatePresence>
      {open && (
        <div className={cn('fixed inset-0 flex items-center justify-center p-4', zIndexClass)}>
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={TRANSITION_GALLERY}
            className={cn('absolute inset-0 bg-black/45 backdrop-blur-sm', backdropClassName)}
            onClick={closeOnBackdrop ? onClose : undefined}
            aria-hidden
          />
          <motion.div
            role={role}
            aria-modal="true"
            aria-label={ariaLabel}
            initial={{ opacity: 0, scale: 0.96, y: 10 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.96, y: 8 }}
            transition={SPRING_SNAPPY}
            className={cn(
              'relative w-full bg-surface-raised border border-line/90 rounded-2xl shadow-[0_24px_60px_rgba(17,19,21,0.18)] dark:shadow-[0_24px_60px_rgba(0,0,0,0.55)]',
              className
            )}
          >
            {children}
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
}
