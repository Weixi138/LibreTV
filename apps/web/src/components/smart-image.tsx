'use client';

import { memo, useEffect, useRef, useState } from 'react';
import { buildImageCandidates, cn } from '@/lib/utils';

interface SmartImageProps {
  /** 原始图片地址（未经代理加工，降级链由本组件按加载方式生成） */
  url?: string;
  mode: 'direct' | 'proxy' | 'custom';
  customProxy?: string;
  alt: string;
  className?: string;
  loading?: 'lazy' | 'eager';
  /** 首屏关键图：直接以 eager 加载 */
  priority?: boolean;
  /** 候选链耗尽后回调，调用方切换占位图等兜底 UI */
  onExhausted?: () => void;
}

/**
 * 带降级链与淡入的封面图组件：
 * direct 模式按 buildImageCandidates 的顺序加载，
 * onError 逐级回退（豆瓣图：直连 → 公共镜像 → 内置代理）；
 * 全部失败后触发 onExhausted 并停止渲染，由调用方展示占位图。
 * referrerPolicy=no-referrer：不向图床暴露来源页，规避部分站点的 Referer 校验。
 *
 * 淡入只用 opacity（纯 GPU 合成的廉价属性）：旧版 blur-[6px] → blur-0 的全量
 * filter 动画会让海报墙 / 搜索结果里几十张图同时重绘模糊层，移动端直接掉帧。
 */
export const SmartImage = memo(function SmartImage({
  url,
  mode,
  customProxy = '',
  alt,
  className,
  loading = 'lazy',
  priority = false,
  onExhausted,
}: SmartImageProps) {
  const candidates = buildImageCandidates(url, mode, customProxy);
  const [idx, setIdx] = useState(0);
  const [loaded, setLoaded] = useState(false);
  const imgRef = useRef<HTMLImageElement>(null);
  // 回调走 ref：调用方几乎都是内联闭包，直接放进 effect 依赖会让每次父组件渲染
  // 都重跑「候选链耗尽」判断，反复触发 onExhausted。
  const onExhaustedRef = useRef(onExhausted);
  useEffect(() => {
    onExhaustedRef.current = onExhausted;
  }, [onExhausted]);

  const src = candidates[idx];

  // 地址或加载方式变化时重置降级进度
  useEffect(() => {
    setIdx(0);
    setLoaded(false);
  }, [url, mode, customProxy]);

  useEffect(() => {
    setLoaded(false);
  }, [src]);

  useEffect(() => {
    if (imgRef.current?.complete && imgRef.current.naturalWidth > 0) {
      setLoaded(true);
    }
  }, [src]);

  useEffect(() => {
    if (idx >= candidates.length) onExhaustedRef.current?.();
    // 候选数组随 url/mode 变化，length 是充分的稳定信号
  }, [idx, candidates.length]);

  if (!src) return null;
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      ref={imgRef}
      src={src}
      alt={alt}
      className={cn(
        'transition-opacity duration-300 ease-out motion-reduce:transition-none',
        loaded ? 'opacity-100' : 'opacity-0',
        className
      )}
      loading={priority ? 'eager' : loading}
      decoding="async"
      referrerPolicy="no-referrer"
      onLoad={() => setLoaded(true)}
      onError={() => setIdx((i) => i + 1)}
    />
  );
});