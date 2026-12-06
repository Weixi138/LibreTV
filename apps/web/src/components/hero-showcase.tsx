'use client';

import { useEffect, useState } from 'react';
import type { DoubanItem } from '@/lib/types';
import { useAppStore } from '@/lib/store';
import { cn } from '@/lib/utils';
import { SmartImage } from './smart-image';
import { Icon } from './icon';

interface HeroShowcaseProps {
  items: DoubanItem[];
  sourceLabel: string;
  ratingLabel?: string;
  activeSourceCount: number;
  loading?: boolean;
  onPlay: (title: string) => void;
  onSwitchSource: (title: string) => void;
}

/** 首页非对称 Hero 焦点区 + 右侧 16:9 剧照光学漫反射背光 */
export function HeroShowcase({
  items,
  sourceLabel,
  ratingLabel = '豆瓣',
  activeSourceCount,
  loading = false,
  onPlay,
  onSwitchSource,
}: HeroShowcaseProps) {
  const imageProxyMode = useAppStore((s) => s.imageProxyMode);
  const customImageProxy = useAppStore((s) => s.customImageProxy);
  const slides = items.slice(0, 4);
  const [activeIndex, setActiveIndex] = useState(0);
  const [paused, setPaused] = useState(false);
  const firstId = slides[0]?.id;

  // 数据源或首条变化时回到第一张
  useEffect(() => {
    setActiveIndex(0);
  }, [firstId, sourceLabel]);

  // 尊重 prefers-reduced-motion，仅在未悬停且多于 1 张时每 8 秒轮播
  useEffect(() => {
    if (slides.length <= 1 || paused) return;
    if (typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      return;
    }
    const timer = window.setInterval(() => {
      setActiveIndex((prev) => (prev + 1) % slides.length);
    }, 8000);
    return () => window.clearInterval(timer);
  }, [slides.length, paused]);

  if (loading && slides.length === 0) {
    return <HeroSkeleton />;
  }
  if (slides.length === 0) {
    return null;
  }

  const current = slides[activeIndex] ?? slides[0];

  return (
    <section
      aria-label="精选焦点"
      className="relative grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-10 items-center pt-4 pb-8 sm:pt-6 sm:pb-10"
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      onFocusCapture={() => setPaused(true)}
      onBlurCapture={() => setPaused(false)}
    >
      {/* 左栏：纯白/纯净画廊底上的文字重心，不叠加任何云朵杂斑 */}
      <div className="lg:col-span-5 flex flex-col items-start">
        <h1 className="font-display text-3xl sm:text-4xl lg:text-[42px] font-bold tracking-[-0.02em] text-content leading-[1.15]">
          {current.title}
        </h1>
        <p className="text-sm text-muted leading-relaxed line-clamp-2 mt-3 max-w-md">
          当前「{sourceLabel}」高分热门影片，点击一键多源聚合搜索观看
        </p>

        {/* 元数据行：空格分隔，不用 · 中点 */}
        <div className="flex flex-wrap items-center gap-3.5 text-xs sm:text-sm text-muted mt-4">
          <span>{sourceLabel}</span>
          {current.isTv !== undefined && <span>{current.isTv ? '剧集' : '电影'}</span>}
          {current.rating && (
            <span>
              {ratingLabel}{' '}
              <strong className="text-rating font-semibold tabular-nums">{current.rating}</strong>
            </span>
          )}
        </div>

        {/* 双胶囊操作按钮 */}
        <div className="mt-6 flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={() => onPlay(current.title)}
            className="rounded-full bg-accent text-on-accent hover:bg-accent-hover px-6 h-11 text-sm font-medium inline-flex items-center gap-2 shadow-[0_8px_20px_rgba(17,19,21,0.14)] transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/40"
          >
            <Icon name="playSolid" className="w-3.5 h-3.5" />
            立即播放
          </button>
          <button
            type="button"
            onClick={() => onSwitchSource(current.title)}
            className="rounded-full bg-surface/85 backdrop-blur border border-line hover:bg-hover text-content px-5 h-11 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/40"
          >
            切换片源{activeSourceCount > 0 ? ` (${activeSourceCount})` : ''}
          </button>
        </div>
      </div>

      {/* 右栏：16:9 剧照舞台 + 纯光学漫反射背光 */}
      <div className="lg:col-span-7">
        <div className="relative">
          {/* 仅限剧照四周的光学漫反射背光，径向遮罩衰减为 0 */}
          {current.cover && (
            <div
              aria-hidden
              className="pointer-events-none absolute -inset-4 sm:-inset-6 -z-10 overflow-hidden rounded-[32px]"
              style={{
                maskImage: 'radial-gradient(closest-side, black 45%, transparent 100%)',
                WebkitMaskImage: 'radial-gradient(closest-side, black 45%, transparent 100%)',
              }}
            >
              <SmartImage
                url={current.cover}
                mode={imageProxyMode}
                customProxy={customImageProxy}
                alt=""
                className="w-full h-full object-cover scale-110 blur-[64px] saturate-125 opacity-35 dark:opacity-25 transition-opacity duration-700"
              />
            </div>
          )}

          {/* 剧照主容器 */}
          <div
            role="button"
            tabIndex={0}
            aria-label={`播放 ${current.title}`}
            onClick={() => onPlay(current.title)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                onPlay(current.title);
              } else if (e.key === 'ArrowRight' && slides.length > 1) {
                setActiveIndex((prev) => (prev + 1) % slides.length);
              } else if (e.key === 'ArrowLeft' && slides.length > 1) {
                setActiveIndex((prev) => (prev - 1 + slides.length) % slides.length);
              }
            }}
            className="relative aspect-[16/9] rounded-[20px] overflow-hidden bg-chip shadow-[0_18px_48px_rgba(17,19,21,0.12)] ring-1 ring-inset ring-white/40 dark:ring-white/10 cursor-pointer group focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/50"
          >
            {current.cover ? (
              <SmartImage
                url={current.cover}
                mode={imageProxyMode}
                customProxy={customImageProxy}
                alt={current.title}
                className="w-full h-full object-cover object-[50%_22%] transition-transform duration-700 group-hover:scale-[1.02]"
              />
            ) : (
              <div className="w-full h-full flex items-center justify-center text-faint">暂无封面</div>
            )}
          </div>
        </div>

        {/* 剧照正下方 4 颗极简轮播圆点 */}
        {slides.length > 1 && (
          <div className="mt-4 flex items-center justify-center gap-2" role="tablist" aria-label="焦点影片切换">
            {slides.map((s, idx) => (
              <button
                key={s.id}
                type="button"
                role="tab"
                aria-selected={idx === activeIndex}
                aria-label={`切换到 ${s.title}`}
                onClick={() => setActiveIndex(idx)}
                className={cn(
                  'rounded-full transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/50',
                  idx === activeIndex
                    ? 'w-2.5 h-2.5 bg-content'
                    : 'w-2 h-2 bg-content/20 hover:bg-content/40'
                )}
              />
            ))}
          </div>
        )}
      </div>
    </section>
  );
}

function HeroSkeleton() {
  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-10 items-center pt-4 pb-8 sm:pt-6 sm:pb-10">
      <div className="lg:col-span-5 space-y-4">
        <div className="h-10 w-2/3 rounded-lg bg-chip animate-pulse" />
        <div className="space-y-2">
          <div className="h-4 w-full rounded bg-chip animate-pulse" />
          <div className="h-4 w-4/5 rounded bg-chip animate-pulse" />
        </div>
        <div className="h-4 w-1/2 rounded bg-chip animate-pulse" />
        <div className="flex gap-3 pt-2">
          <div className="h-11 w-32 rounded-full bg-chip animate-pulse" />
          <div className="h-11 w-32 rounded-full bg-chip animate-pulse" />
        </div>
      </div>
      <div className="lg:col-span-7">
        <div className="aspect-[16/9] rounded-[20px] bg-chip animate-pulse" />
        <div className="mt-4 flex justify-center gap-2">
          {Array.from({ length: 4 }).map((_, i) => (
            <div key={i} className="w-2 h-2 rounded-full bg-chip animate-pulse" />
          ))}
        </div>
      </div>
    </div>
  );
}
