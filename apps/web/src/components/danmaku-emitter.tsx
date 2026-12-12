'use client';

import { useState } from 'react';
import { Icon } from './icon';
import { cn } from '@/lib/utils';
import type { DanmakuMode } from '@libretv/shared/danmaku';

const DANMAKU_COLORS = [
  { hex: '#FFFFFF', label: '纯白' },
  { hex: '#F59E0B', label: '琥珀金' },
  { hex: '#10B981', label: '翡翠绿' },
  { hex: '#EF4444', label: '珊瑚红' },
  { hex: '#38BDF8', label: '天青' },
] as const;

const DANMAKU_MODES: Array<{ key: DanmakuMode; label: string }> = [
  { key: 'scroll', label: '滚动' },
  { key: 'top', label: '顶部' },
  { key: 'bottom', label: '底部' },
];

interface DanmakuEmitterProps {
  enabled: boolean;
  onToggleEnabled: () => void;
  onSend: (payload: { text: string; color: string; mode: DanmakuMode }) => Promise<boolean>;
  sending?: boolean;
  boundMediaUrl?: string;
  onBindMediaUrl: (url: string) => void;
  activeProviderLabel?: string;
  /** 当前已加载的弹幕数量：用于发射条右侧连接状态胶囊 */
  danmakuCount?: number;
  danmakuLoading?: boolean;
  /**
   * 空弹幕的原因说明（来源 /api/danmaku 的 meta.hint）：
   * 未接入全网聚合源或需要绑定官方播放链接时，直接在发射条下方说清原因与两条出路，
   * 而不是让用户对着「暂无弹幕」发呆。
   */
  hint?: string;
}

/**
 * 播放器下方轻量悬浮胶囊「弹幕发射器」：
 * - 弹幕开关、字色点选、位置模式（滚动/顶部/底部）、输入框与发送按钮
 * - 一键展开「绑定外部平台链接（B站/腾讯/爱奇艺/优酷/芒果TV）」微弹窗
 */
export function DanmakuEmitter({
  enabled,
  onToggleEnabled,
  onSend,
  sending = false,
  boundMediaUrl = '',
  onBindMediaUrl,
  activeProviderLabel = 'danmu.zxz.ee',
  danmakuCount,
  danmakuLoading = false,
  hint,
}: DanmakuEmitterProps) {
  const [text, setText] = useState('');
  const [color, setColor] = useState<string>('#FFFFFF');
  const [mode, setMode] = useState<DanmakuMode>('scroll');
  const [bindOpen, setBindOpen] = useState(false);
  const [urlDraft, setUrlDraft] = useState(boundMediaUrl);

  const handleSubmit = async (e?: React.FormEvent) => {
    e?.preventDefault();
    const trimmed = text.trim();
    if (!trimmed || sending) return;
    const ok = await onSend({ text: trimmed, color, mode });
    if (ok) setText('');
  };

  const applyBind = () => {
    onBindMediaUrl(urlDraft.trim());
    setBindOpen(false);
  };

  return (
    <div className="relative mt-2.5">
      <form
        onSubmit={(e) => void handleSubmit(e)}
        className="flex flex-wrap items-center gap-2 rounded-full bg-surface-raised/95 backdrop-blur-md border border-line/80 px-3 py-1.5 shadow-[0_6px_20px_rgba(17,19,21,0.05)]"
      >
        {/* 弹幕开关 */}
        <button
          type="button"
          role="switch"
          aria-checked={enabled}
          onClick={onToggleEnabled}
          className={cn(
            'inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-medium transition-colors shrink-0',
            enabled ? 'bg-accent text-on-accent' : 'bg-chip text-muted hover:text-content'
          )}
          title="弹幕开关 (D)"
        >
          <Icon name="message" className="w-3.5 h-3.5" />
          <span>{enabled ? '弹幕开' : '弹幕关'}</span>
        </button>

        {/* 输入框 */}
        <input
          type="text"
          value={text}
          maxLength={80}
          onChange={(e) => setText(e.target.value)}
          placeholder={`输入弹幕发送到 ${activeProviderLabel}...`}
          className="flex-1 min-w-[140px] bg-chip/60 hover:bg-chip focus:bg-surface border border-transparent focus:border-line rounded-full px-3.5 py-1.5 text-xs text-content placeholder:text-faint outline-none transition-colors"
        />

        {/* 字色点选 */}
        <div className="flex items-center gap-1.5 px-1 shrink-0" aria-label="弹幕颜色">
          {DANMAKU_COLORS.map((c) => {
            const active = color.toUpperCase() === c.hex;
            return (
              <button
                key={c.hex}
                type="button"
                onClick={() => setColor(c.hex)}
                title={c.label}
                aria-label={`弹幕颜色 ${c.label}`}
                className={cn(
                  'w-4 h-4 rounded-full border transition-transform',
                  active
                    ? 'scale-110 ring-2 ring-content ring-offset-1 ring-offset-surface border-line'
                    : 'border-line/70 hover:scale-105'
                )}
                style={{ backgroundColor: c.hex }}
              />
            );
          })}
        </div>

        {/* 位置模式 */}
        <div className="hidden sm:flex items-center rounded-full bg-chip p-0.5 shrink-0">
          {DANMAKU_MODES.map((m) => (
            <button
              key={m.key}
              type="button"
              onClick={() => setMode(m.key)}
              className={cn(
                'px-2.5 py-1 rounded-full text-[11px] transition-colors',
                mode === m.key
                  ? 'bg-surface text-content font-medium shadow-sm'
                  : 'text-muted hover:text-content'
              )}
            >
              {m.label}
            </button>
          ))}
        </div>

        {/* 绑定外部平台链接按钮 */}
        <button
          type="button"
          onClick={() => {
            setUrlDraft(boundMediaUrl);
            setBindOpen((v) => !v);
          }}
          className={cn(
            'p-1.5 rounded-full transition-colors shrink-0',
            boundMediaUrl
              ? 'bg-rating/15 text-rating'
              : 'text-muted hover:text-content hover:bg-hover'
          )}
          title="绑定外部平台链接（B站/腾讯/爱奇艺/优酷/芒果TV）以同步全网弹幕"
          aria-label="绑定外部平台链接"
        >
          <Icon name="link" className="w-3.5 h-3.5" />
        </button>

        {/* 发送按钮 */}
        <button
          type="submit"
          disabled={!text.trim() || sending}
          className="px-4 py-1.5 rounded-full bg-accent text-on-accent text-xs font-medium disabled:opacity-45 hover:opacity-90 transition-opacity shrink-0"
        >
          {sending ? '发送中' : '发送'}
        </button>

        {/* 弹幕连接状态：有弹幕显示已连接数量；为 0 时点击展开绑定链接 */}
        {typeof danmakuCount === 'number' && (
          <button
            type="button"
            onClick={() => {
              setUrlDraft(boundMediaUrl);
              setBindOpen((v) => !v);
            }}
            title={
              danmakuCount > 0
                ? '弹幕已连接，点击可重新绑定外部平台链接'
                : '暂无弹幕：可绑定平台播放链接，或由管理员在 /admin?tab=danmaku 配置公共弹幕源'
            }
            className={cn(
              'hidden sm:inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-medium shrink-0 transition-colors',
              danmakuCount > 0
                ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-400'
                : 'bg-chip/70 text-muted hover:text-content'
            )}
          >
            <span
              className={cn(
                'w-1.5 h-1.5 rounded-full shrink-0',
                danmakuLoading
                  ? 'bg-rating animate-pulse'
                  : danmakuCount > 0
                    ? 'bg-emerald-500'
                    : 'bg-faint'
              )}
            />
            <span className="tabular-nums">
              {danmakuLoading
                ? '弹幕匹配中'
                : danmakuCount > 0
                  ? `弹幕已连接 · ${danmakuCount.toLocaleString('zh-CN')} 条`
                  : '暂无弹幕 · 绑定链接'}
            </span>
          </button>
        )}
      </form>

      {/* 空弹幕原因说明：仅在确有诊断结论时出现，避免常态噪声 */}
      {hint && (
        <p className="mt-2 rounded-2xl bg-chip/70 border border-line/60 px-3 py-2 text-[11px] leading-relaxed text-muted">
          {hint}
        </p>
      )}

      {/* 绑定外部平台链接微弹窗 */}
      {bindOpen && (
        <div className="mt-2 rounded-2xl bg-surface-raised border border-line/80 p-3 shadow-lg space-y-2">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-content">
              绑定外部平台链接（B站 / 腾讯 / 爱奇艺 / 优酷 / 芒果TV）
            </span>
            <button
              type="button"
              onClick={() => setBindOpen(false)}
              className="text-faint hover:text-content p-1"
              aria-label="关闭"
            >
              <Icon name="close" className="w-3.5 h-3.5" />
            </button>
          </div>
          <p className="text-[11px] text-muted">
            粘贴官方剧集播放页链接后，公共弹幕库将直接同步该链接对应的全网弹幕池。
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <input
              type="url"
              value={urlDraft}
              onChange={(e) => setUrlDraft(e.target.value)}
              placeholder="https://www.bilibili.com/bangumi/play/ep..."
              className="input flex-1 min-w-[200px] h-8 text-xs bg-surface"
            />
            <button
              type="button"
              onClick={applyBind}
              className="btn-primary btn-sm h-8 px-3.5"
            >
              应用绑定
            </button>
            {boundMediaUrl && (
              <button
                type="button"
                onClick={() => {
                  setUrlDraft('');
                  onBindMediaUrl('');
                  setBindOpen(false);
                }}
                className="btn-ghost btn-sm h-8"
              >
                清除
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
