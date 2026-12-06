'use client';

import Link from 'next/link';
import type { ReactNode } from 'react';
import { motion } from 'framer-motion';
import { SPRING_SNAPPY } from './tokens';
import { cn } from '@/lib/utils';

export interface SlidingTabItem<T extends string = string> {
  id: T;
  label: ReactNode;
  badge?: ReactNode;
  href?: string;
  disabled?: boolean;
  title?: string;
}

interface SlidingTabsProps<T extends string = string> {
  items: SlidingTabItem<T>[];
  activeId: T;
  onChange?: (id: T) => void;
  layoutId: string;
  ariaLabel?: string;
  variant?: 'pill' | 'underline' | 'sidebar';
  size?: 'xs' | 'sm' | 'md';
  className?: string;
  tabClassName?: string;
}

/**
 * 基于 framer-motion layoutId 的弹性共享元素滑块 Tabs：
 * - pill：深墨黑（dark 模式下象牙白）实心弹性胶囊滑块（默认）
 * - underline：底部 2px 细线弹性滑块（适合首页数据源切换）
 * - sidebar：圆角竖向侧栏弹性胶囊（适合 Admin 侧栏）
 */
export function SlidingTabs<T extends string = string>({
  items,
  activeId,
  onChange,
  layoutId,
  ariaLabel,
  variant = 'pill',
  size = 'sm',
  className,
  tabClassName,
}: SlidingTabsProps<T>) {
  const isSidebar = variant === 'sidebar';
  const isUnderline = variant === 'underline';

  const sizeClasses =
    size === 'xs'
      ? 'px-2.5 py-1 text-xs'
      : size === 'md'
        ? 'px-3.5 py-1.5 text-sm'
        : 'px-3 py-1 text-xs';

  return (
    <div
      role={isSidebar ? 'navigation' : 'tablist'}
      aria-label={ariaLabel}
      className={cn(
        isSidebar
          ? 'flex flex-col gap-1'
          : isUnderline
            ? 'flex items-center gap-6'
            : 'inline-flex flex-wrap items-center gap-1',
        className
      )}
    >
      {items.map((item) => {
        const active = item.id === activeId;
        const baseClass = cn(
          'relative inline-flex items-center justify-center gap-1.5 whitespace-nowrap transition-colors select-none',
          'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/40',
          isSidebar
            ? 'w-full justify-start rounded-xl px-3.5 py-2.5 text-sm font-medium'
            : isUnderline
              ? 'pb-1.5 text-base rounded'
              : cn('rounded-full font-medium', sizeClasses),
          active
            ? isUnderline
              ? 'font-semibold text-content'
              : 'text-on-accent font-medium'
            : 'text-muted hover:text-content',
          item.disabled && 'opacity-40 pointer-events-none',
          tabClassName
        );

        const indicator = active ? (
          <motion.span
            layoutId={layoutId}
            transition={SPRING_SNAPPY}
            aria-hidden
            className={cn(
              'absolute inset-0 -z-10',
              isUnderline
                ? 'top-auto h-[2px] rounded-full bg-content'
                : isSidebar
                  ? 'rounded-xl bg-accent shadow-sm'
                  : 'rounded-full bg-accent shadow-sm'
            )}
          />
        ) : null;

        const content = (
          <>
            {indicator}
            <span className="relative z-10 inline-flex items-center gap-1.5">
              {item.label}
              {item.badge}
            </span>
          </>
        );

        if (item.href) {
          return (
            <Link
              key={item.id}
              href={item.href}
              aria-current={active ? 'page' : undefined}
              title={item.title}
              className={baseClass}
            >
              {content}
            </Link>
          );
        }

        return (
          <button
            key={item.id}
            type="button"
            role={isSidebar ? undefined : 'tab'}
            aria-selected={isSidebar ? undefined : active}
            aria-current={isSidebar && active ? 'page' : undefined}
            disabled={item.disabled}
            title={item.title}
            onClick={() => onChange?.(item.id)}
            className={baseClass}
          >
            {content}
          </button>
        );
      })}
    </div>
  );
}
