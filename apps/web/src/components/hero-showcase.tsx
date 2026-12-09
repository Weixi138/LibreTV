'use client';

import { useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import type { DoubanItem } from '@/lib/types';
import { useAppStore } from '@/lib/store';
import { cn } from '@/lib/utils';
import { SmartImage } from './smart-image';
import { Icon } from './icon';
import { EASE_GALLERY, SPRING_SNAPPY, SkeletonShimmer } from './motion';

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
  // 页面切到后台（切标签页 / 锁屏）时暂停自动轮播：看不见的轮播只是白烧 GPU
  const [pageHidden, setPageHidden] = useState(false);
  const firstId = slides[0]?.id;

  useEffect(() => {
    const onVisibility = () => setPageHidden(document.hidden);
    onVisibility();
    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
  }, []);

  // 数据源或首条变化时回到第一张
  useEffect(() => {
    setActiveIndex(0);
  }, [firstId, sourceLabel]);

  // 尊重 prefers-reduced-motion，仅在未悬停、页面可见且多于 1 张时每 8 秒轮播
  useEffect(() => {
    if (slides.length <= 1 || paused || pageHidden) return;
    if (typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      return;
    }
    const timer = window.setInterval(() => {
      setActiveIndex((prev) => (prev + 1) % slides.length);
    }, 8000);
    return () => window.clearInterval(timer);
  }, [slides.length, paused, pageHidden]);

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
      <div className="lg:col-span-5 flex flex-col items-start min-h-[210px] justify-center">
        <AnimatePresence mode="wait" initial={false}>
          <motion.div
            key={current.id}
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -8 }}
            transition={{ duration: 0.28, ease: EASE_GALLERY }}
            className="w-full"
          >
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
              <motion.button
                type="button"
                whileTap={{ scale: 0.97 }}
                transition={SPRING_SNAPPY}
                onClick={() => onPlay(current.title)}
                className="rounded-full bg-accent text-on-accent hover:bg-accent-hover px-6 h-11 text-sm font-medium inline-flex items-center gap-2 shadow-[0_8px_20px_rgba(17,19,21,0.14)] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/40"
              >
                <Icon name="playSolid" className="w-3.5 h-3.5" />
                立即播放
              </motion.button>
              <motion.button
                type="button"
                whileTap={{ scale: 0.97 }}
                transition={SPRING_SNAPPY}
                onClick={() => onSwitchSource(current.title)}
                className="rounded-full bg-surface/85 backdrop-blur border border-line hover:bg-hover text-content px-5 h-11 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/40"
              >
                切换片源{activeSourceCount > 0 ? ` (${activeSourceCount})` : ''}
              </motion.button>
            </div>
          </motion.div>
        </AnimatePresence>
      </div>

      {/* 右栏：16:9 剧照舞台 + 纯光学漫反射背光 */}
      <div className="lg:col-span-7">
        <div className="relative">
          {/* 仅限剧照四周的光学漫反射背光，径向遮罩衰减为 0。
              blur 半径降到 36px 并启用 transform-gpu：64px 的模糊层在移动端
              会整块重绘，滚动时明显掉帧。绘制区域由 -inset 与 overflow-hidden 限定。 */}
          <AnimatePresence initial={false}>
            {current.cover && (
              <motion.div
                key={`glow-${current.id}`}
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.65, ease: EASE_GALLERY }}
                aria-hidden
                className="pointer-events-none absolute -inset-4 sm:-inset-6 -z-10 overflow-hidden rounded-[32px]"
                style={{
                  maskImage: 'radial-gradient(closest-side, black 45%, transparent 100%)',
                  WebkitMaskImage: 'radial-gradient(closest-side, black 45%, transparent 100%)',
                }}
              >
                {/* 移动端：纯径向渐变（零图片解码、零模糊滤镜），观感相近但几乎不占 GPU */}
                <div className="sm:hidden w-full h-full bg-[radial-gradient(closest-side,rgba(217,119,6,0.16),rgba(120,140,170,0.10)_55%,transparent_100%)] dark:bg-[radial-gradient(closest-side,rgba(234,179,8,0.14),rgba(90,110,150,0.10)_55%,transparent_100%)]" />
                <SmartImage
                  url={current.cover}
                  mode={imageProxyMode}
                  customProxy={customImageProxy}
                  alt=""
                  priority
                  className="hidden sm:block w-full h-full object-cover scale-110 blur-[36px] saturate-125 opacity-35 dark:opacity-25 transform-gpu"
                />
              </motion.div>
            )}
          </AnimatePresence>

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
            <AnimatePresence mode="wait" initial={false}>
              <motion.div
                key={current.id}
                initial={{ opacity: 0, scale: 1.015 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.42, ease: EASE_GALLERY }}
                className="w-full h-full"
              >
                {current.cover ? (
                  <SmartImage
                    url={current.cover}
                    mode={imageProxyMode}
                    customProxy={customImageProxy}
                    alt={current.title}
                    priority
                    className="w-full h-full object-cover object-[50%_22%] transition-transform duration-700 group-hover:scale-[1.03]"
                  />
                ) : (
                  <div className="w-full h-full flex items-center justify-center text-faint">暂无封面</div>
                )}
              </motion.div>
            </AnimatePresence>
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
                  'rounded-full transition-all duration-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/50',
                  idx === activeIndex
                    ? 'w-5 h-2 bg-content'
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
        <SkeletonShimmer className="h-10 w-2/3 rounded-xl" />
        <div className="space-y-2">
          <SkeletonShimmer className="h-4 w-full rounded" />
          <SkeletonShimmer className="h-4 w-4/5 rounded" />
        </div>
        <SkeletonShimmer className="h-4 w-1/2 rounded" />
        <div className="flex gap-3 pt-2">
          <SkeletonShimmer className="h-11 w-32 rounded-full" />
          <SkeletonShimmer className="h-11 w-32 rounded-full" />
        </div>
      </div>
      <div className="lg:col-span-7">
        <SkeletonShimmer className="aspect-[16/9] rounded-[20px]" />
        <div className="mt-4 flex justify-center gap-2">
          {Array.from({ length: 4 }).map((_, i) => (
            <SkeletonShimmer key={i} className="w-2 h-2 rounded-full" />
          ))}
        </div>
      </div>
    </div>
  );
}
