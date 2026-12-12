'use client';

import { cn } from '@/lib/utils';
import {
  DEFAULT_PLAYER_CUSTOM_SETTINGS,
  type PlayerAspectRatio,
  type PlayerBufferProfile,
  type PlayerCustomSettings,
  type PlayerCustomTheme,
} from '@/lib/store';

interface PlayerTabProps {
  playerCustomSettings: PlayerCustomSettings;
  onUpdatePlayerCustom: (patch: Partial<PlayerCustomSettings>) => void;
}

export function PlayerTab({ playerCustomSettings, onUpdatePlayerCustom }: PlayerTabProps) {
  return (
    <div className="space-y-4 max-h-[68vh] overflow-y-auto scrollbar-thin pr-1 text-[11px]">
      {/* 播放器主题皮肤 */}
      <div className="space-y-2">
        <span className="text-xs font-semibold text-content">播放器主题</span>
        <div className="grid grid-cols-3 gap-2">
          {(
            [
              {
                key: 'glass-light',
                label: '极简磨砂白',
                previewClass: 'bg-gradient-to-br from-[#F8F9FB] to-[#E5E7EB] border-line',
                barClass: 'bg-white/85',
              },
              {
                key: 'cinema-dark',
                label: '暗夜影院',
                previewClass: 'bg-gradient-to-br from-[#1A1D24] to-[#0B0C0F] border-zinc-700',
                barClass: 'bg-zinc-900/90',
              },
              {
                key: 'minimal',
                label: '纯净沉浸',
                previewClass: 'bg-gradient-to-br from-[#141518] to-[#262930] border-zinc-700',
                barClass: 'bg-white/30',
              },
            ] as Array<{
              key: PlayerCustomTheme;
              label: string;
              previewClass: string;
              barClass: string;
            }>
          ).map((item) => {
            const active = playerCustomSettings.theme === item.key;
            return (
              <button
                key={item.key}
                type="button"
                onClick={() => onUpdatePlayerCustom({ theme: item.key })}
                className={cn(
                  'rounded-xl p-1.5 border text-center transition-all',
                  active ? 'border-rating ring-1 ring-rating/50 bg-chip/50' : 'border-line/70 hover:bg-hover'
                )}
              >
                <div className={cn('h-10 rounded-lg border relative overflow-hidden mb-1.5', item.previewClass)}>
                  <div className={cn('absolute inset-x-1.5 bottom-1.5 h-2 rounded-full', item.barClass)} />
                </div>
                <span className={cn('text-[10px]', active ? 'text-content font-semibold' : 'text-muted')}>
                  {item.label}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {/* 画面比例 */}
      <div className="flex items-center justify-between gap-2 pt-2 border-t border-line/60">
        <span className="text-muted shrink-0">画面比例</span>
        <div className="flex items-center gap-1">
          {(
            [
              { key: 'auto', label: '自适应' },
              { key: '16:9', label: '16:9' },
              { key: '4:3', label: '4:3' },
              { key: 'cover', label: '铺满' },
            ] as Array<{ key: PlayerAspectRatio; label: string }>
          ).map((opt) => (
            <button
              key={opt.key}
              type="button"
              onClick={() => onUpdatePlayerCustom({ aspectRatio: opt.key })}
              className={cn(
                'px-2 py-0.5 rounded-full text-[10px]',
                playerCustomSettings.aspectRatio === opt.key
                  ? 'bg-accent text-on-accent'
                  : 'bg-chip text-muted hover:text-content'
              )}
            >
              {opt.label}
            </button>
          ))}
        </div>
      </div>

      {/* 实时画面滤镜 */}
      <div className="space-y-2 pt-2 border-t border-line/60">
        <div className="flex items-center justify-between">
          <span className="text-xs font-semibold text-content">画面色彩调节</span>
          <button
            type="button"
            onClick={() =>
              onUpdatePlayerCustom({
                videoFilter: { ...DEFAULT_PLAYER_CUSTOM_SETTINGS.videoFilter },
              })
            }
            className="text-[10px] text-muted hover:text-content"
          >
            一键重置
          </button>
        </div>

        {(
          [
            { key: 'brightness', label: '亮度' },
            { key: 'contrast', label: '对比度' },
            { key: 'saturate', label: '饱和度' },
          ] as const
        ).map((item) => {
          const val = playerCustomSettings.videoFilter[item.key];
          return (
            <label key={item.key} className="flex items-center justify-between gap-2">
              <span className="text-muted shrink-0">{item.label}</span>
              <input
                type="range"
                min={0.5}
                max={1.5}
                step={0.05}
                value={val}
                onChange={(e) =>
                  onUpdatePlayerCustom({
                    videoFilter: {
                      ...playerCustomSettings.videoFilter,
                      [item.key]: parseFloat(e.target.value),
                    },
                  })
                }
                className="w-28 accent-rating"
              />
              <span className="tabular-nums text-content w-8 text-right">{val.toFixed(1)}</span>
            </label>
          );
        })}

        <div className="flex items-center justify-between gap-2">
          <span className="text-muted">护眼暖色模式</span>
          <button
            type="button"
            role="switch"
            aria-checked={playerCustomSettings.videoFilter.warmEyeCare}
            onClick={() =>
              onUpdatePlayerCustom({
                videoFilter: {
                  ...playerCustomSettings.videoFilter,
                  warmEyeCare: !playerCustomSettings.videoFilter.warmEyeCare,
                },
              })
            }
            className={cn(
              'w-8 h-[18px] rounded-full transition-colors relative',
              playerCustomSettings.videoFilter.warmEyeCare ? 'bg-rating' : 'bg-chip border border-line'
            )}
          >
            <span
              className={cn(
                'block w-3 h-3 rounded-full bg-white shadow transition-transform absolute top-0.5',
                playerCustomSettings.videoFilter.warmEyeCare ? 'translate-x-4 left-0.5' : 'left-0.5'
              )}
            />
          </button>
        </div>
      </div>

      {/* 缓冲策略与播放行为 */}
      <div className="space-y-2.5 pt-2 border-t border-line/60">
        <span className="text-xs font-semibold text-content">缓冲与手势策略</span>

        <div className="flex items-center justify-between gap-2">
          <span className="text-muted shrink-0">HLS 缓冲</span>
          <div className="flex items-center gap-1">
            {(
              [
                { key: 'fast', label: '极速起播' },
                { key: 'balanced', label: '均衡' },
                { key: 'stable', label: '稳态大缓存' },
              ] as Array<{ key: PlayerBufferProfile; label: string }>
            ).map((opt) => (
              <button
                key={opt.key}
                type="button"
                onClick={() => onUpdatePlayerCustom({ bufferProfile: opt.key })}
                className={cn(
                  'px-2 py-0.5 rounded-full text-[10px]',
                  playerCustomSettings.bufferProfile === opt.key
                    ? 'bg-accent text-on-accent'
                    : 'bg-chip text-muted hover:text-content'
                )}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>

        <div className="flex items-center justify-between gap-2">
          <span className="text-muted">卡顿无感热换源</span>
          <button
            type="button"
            role="switch"
            aria-checked={playerCustomSettings.autoSwitchOnStall}
            onClick={() =>
              onUpdatePlayerCustom({ autoSwitchOnStall: !playerCustomSettings.autoSwitchOnStall })
            }
            className={cn(
              'w-8 h-[18px] rounded-full transition-colors relative',
              playerCustomSettings.autoSwitchOnStall ? 'bg-rating' : 'bg-chip border border-line'
            )}
          >
            <span
              className={cn(
                'block w-3 h-3 rounded-full bg-white shadow transition-transform absolute top-0.5',
                playerCustomSettings.autoSwitchOnStall ? 'translate-x-4 left-0.5' : 'left-0.5'
              )}
            />
          </button>
        </div>

        <div className="flex items-center justify-between gap-2">
          <span className="text-muted shrink-0">长按倍速</span>
          <div className="flex items-center gap-1">
            {([2, 2.5, 3] as const).map((rate) => (
              <button
                key={rate}
                type="button"
                onClick={() => onUpdatePlayerCustom({ longPressRate: rate })}
                className={cn(
                  'px-2.5 py-0.5 rounded-full text-[10px] tabular-nums',
                  playerCustomSettings.longPressRate === rate
                    ? 'bg-accent text-on-accent'
                    : 'bg-chip text-muted hover:text-content'
                )}
              >
                {rate}x
              </button>
            ))}
          </div>
        </div>

        <div className="flex items-center justify-between gap-2">
          <span className="text-muted shrink-0">双击手势</span>
          <div className="flex items-center gap-1">
            {(
              [
                { key: 'fullscreen', label: '全屏/退出' },
                { key: 'playpause', label: '暂停/播放' },
              ] as const
            ).map((opt) => (
              <button
                key={opt.key}
                type="button"
                onClick={() => onUpdatePlayerCustom({ doubleClickAction: opt.key })}
                className={cn(
                  'px-2 py-0.5 rounded-full text-[10px]',
                  playerCustomSettings.doubleClickAction === opt.key
                    ? 'bg-accent text-on-accent'
                    : 'bg-chip text-muted hover:text-content'
                )}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* 快捷键说明 */}
      <div className="rounded-xl bg-chip/60 p-2.5 space-y-1 text-[10px] text-muted">
        <p className="font-medium text-content">桌面快捷键</p>
        <p>空格：播放/暂停 · ←/→：快退/快进 · 长按 →：自定义倍速</p>
        <p>D：弹幕开关 · C：字幕开关 · F：全屏 · Alt+←/→：上/下一集</p>
      </div>
    </div>
  );
}
