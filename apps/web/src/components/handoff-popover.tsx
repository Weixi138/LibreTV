'use client';

import { useCallback, useRef, useState } from 'react';
import { renderQrSvg } from '@/lib/qr';

/**
 * 跨屏接力（Handoff）/ 投屏轻弹层。
 *
 * - 接力链接包含当前片源、集数与精确秒数，扫码/打开即在原位置续播；
 * - 二维码使用纯前端 SVG 渲染（lib/qr.ts），无外链图片接口、无第三方依赖；
 * - 投屏走浏览器标准 Remote Playback API（AirPlay / 部分电视浏览器支持）；
 * - 链接过长超出二维码容量时自动降级为紧凑形式，仍超出则只保留「复制链接」。
 */

export interface HandoffPopoverProps {
  open: boolean;
  onClose: () => void;
  /** 完整接力地址（已含 title/sourceUrl 等便于对方直接播放的信息） */
  handoffUrl: string;
  /** 紧凑接力地址（二维码用） */
  compactUrl: string;
  /** 目标设备名称（"客厅电视" 等），仅用于文案 */
  currentTime: number;
  title: string;
  onCopy: () => void;
  /** 浏览器 Remote Playback / AirPlay 选择器；不可用时由调用方提示 */
  onRemotePlayback?: () => void;
  hasRemotePlayback?: boolean;
}

export function HandoffPopover({
  open,
  onClose,
  handoffUrl,
  compactUrl,
  currentTime,
  title,
  onCopy,
  onRemotePlayback,
  hasRemotePlayback = false,
}: HandoffPopoverProps) {
  const panelRef = useRef<HTMLDivElement>(null);
  const [mode, setMode] = useState<'handoff' | 'cast'>('handoff');
  const svg = renderQrSvg(compactUrl, { margin: 3, dark: '#111315', light: '#FFFFFF' });

  const formatSeconds = useCallback((seconds: number) => {
    const s = Math.max(0, Math.floor(seconds));
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    const sec = s % 60;
    const mm = String(m).padStart(2, '0');
    const ss = String(sec).padStart(2, '0');
    return h > 0 ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
  }, []);

  if (!open) return null;

  return (
    <>
      <div className="fixed inset-0 z-[80]" aria-hidden onClick={onClose} />
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-label="跨屏接力与投屏"
        className="fixed z-[81] right-3 sm:right-6 top-[calc(env(safe-area-inset-top,0px)+3.75rem)] w-[min(92vw,22rem)] rounded-2xl bg-surface border border-line shadow-[0_18px_50px_rgba(17,19,21,0.16)] p-4 animate-fade-in"
      >
        <div className="flex items-center justify-between gap-2 mb-3">
          <h3 className="font-display text-base font-bold text-content">跨屏接力 / 投屏</h3>
          <button
            type="button"
            onClick={onClose}
            aria-label="关闭跨屏接力"
            className="p-1 rounded-full text-muted hover:text-content hover:bg-hover transition-colors"
          >
            ✕
          </button>
        </div>

        {/* 模式切换：接力链接（扫码） / 投屏设备 */}
        <div className="flex items-center rounded-full bg-chip p-0.5 mb-3" role="tablist">
          {(
            [
              { key: 'handoff', label: '扫码接力' },
              { key: 'cast', label: '投屏' },
            ] as const
          ).map((tab) => (
            <button
              key={tab.key}
              type="button"
              role="tab"
              aria-selected={mode === tab.key}
              onClick={() => setMode(tab.key)}
              className={`flex-1 rounded-full px-2 py-1 text-xs font-medium transition-colors ${
                mode === tab.key ? 'bg-accent text-on-accent' : 'text-muted hover:text-content'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        {mode === 'handoff' ? (
          <>
            <p className="text-xs text-muted leading-relaxed mb-3">
              在另一台设备打开链接或扫码，将从
              <span className="text-content font-medium"> {formatSeconds(currentTime)} </span>
              处接着看《{title}》。
            </p>
            {svg ? (
              <div className="mx-auto w-44 rounded-xl border border-line bg-white p-1.5">
                <div dangerouslySetInnerHTML={{ __html: svg }} />
              </div>
            ) : (
              <p className="rounded-xl bg-chip px-3 py-2 text-[11px] text-faint leading-relaxed">
                当前链接超出二维码容量，请直接复制下方链接到另一台设备打开。
              </p>
            )}
            <div className="mt-3 flex items-center gap-1.5">
              <input
                readOnly
                value={handoffUrl}
                aria-label="接力链接"
                className="min-w-0 flex-1 rounded-lg bg-chip border border-line px-2 py-1.5 text-[11px] text-muted"
                onFocus={(e) => e.currentTarget.select()}
              />
              <button type="button" className="btn-ghost btn-sm shrink-0" onClick={onCopy}>
                复制
              </button>
            </div>
          </>
        ) : (
          <>
            <p className="text-xs text-muted leading-relaxed mb-3">
              把当前视频投到局域网电视 / 支持 AirPlay 的设备，播放器继续留在本机控制。
            </p>
            <button
              type="button"
              className="btn-primary btn-sm w-full"
              disabled={!hasRemotePlayback}
              onClick={() => onRemotePlayback?.()}
            >
              {hasRemotePlayback ? '选择投屏设备' : '当前浏览器不支持投屏'}
            </button>
            {!hasRemotePlayback && (
              <p className="text-[11px] text-faint mt-2 leading-relaxed">
                可使用 Safari / Edge 对支持 AirPlay 或 Remote Playback 的电视尝试；也可选择「外部播放」复制流地址给电视端播放器。
              </p>
            )}
          </>
        )}
      </div>
    </>
  );
}
