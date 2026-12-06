'use client';

import { cn } from '@/lib/utils';

/**
 * 珍珠白画廊柔光扫过骨架屏：替代僵硬的 animate-pulse。
 */
export function SkeletonShimmer({ className }: { className?: string }) {
  return (
    <div
      aria-hidden
      className={cn(
        'relative overflow-hidden bg-chip rounded-xl',
        'before:absolute before:inset-0 before:-translate-x-full',
        'before:bg-gradient-to-r before:from-transparent before:via-white/60 dark:before:via-white/10 before:to-transparent',
        'before:animate-[gallery-shimmer_1.6s_ease-in-out_infinite] motion-reduce:before:animate-none',
        className
      )}
    />
  );
}
