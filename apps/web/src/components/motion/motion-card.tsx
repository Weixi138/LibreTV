'use client';

import type { ReactNode } from 'react';
import { motion } from 'framer-motion';
import { EASE_GALLERY, SPRING_SNAPPY, STAGGER_CAP, STAGGER_FAST } from './tokens';
import { cn } from '@/lib/utils';

/**
 * 卡片交错入场容器（海报 / 继续观看 / 搜索卡）
 * 单卡延迟 25ms，上限 12 张以防尾部拖沓。
 */
export function MotionCard({
  children,
  index = 0,
  className,
  hoverLift = true,
  tapScale = true,
}: {
  children: ReactNode;
  index?: number;
  className?: string;
  hoverLift?: boolean;
  tapScale?: boolean;
}) {
  const delay = Math.min(index, STAGGER_CAP) * STAGGER_FAST;

  return (
    <motion.div
      initial={{ opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.28, delay, ease: EASE_GALLERY }}
      whileHover={hoverLift ? { y: -4, transition: SPRING_SNAPPY } : undefined}
      whileTap={tapScale ? { scale: 0.98, transition: SPRING_SNAPPY } : undefined}
      className={cn(className)}
    >
      {children}
    </motion.div>
  );
}
