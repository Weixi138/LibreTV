'use client';

import { useRef } from 'react';
import { Icon } from '../icon';
import { cn } from '@/lib/utils';
import type { SubtitleCue, SubtitleLangMode, SubtitleSettings } from '@/lib/subtitle';

interface SubtitleSectionProps {
  subtitleSettings: SubtitleSettings;
  onUpdateSubtitle: (patch: Partial<SubtitleSettings>) => void;
  subtitleCues: SubtitleCue[];
  subtitleFileName?: string;
  onLoadSubtitleFile: (file: File) => void;
  onTranslateSubtitles: () => void;
  translatingSubtitles: boolean;
  translateProgress?: { done: number; total: number } | null;
}

export function SubtitleSection({
  subtitleSettings,
  onUpdateSubtitle,
  subtitleCues,
  subtitleFileName,
  onLoadSubtitleFile,
  onTranslateSubtitles,
  translatingSubtitles,
  translateProgress,
}: SubtitleSectionProps) {
  // —— 本地字幕文件选择器 ——
  const subInputRef = useRef<HTMLInputElement>(null);

  return (
    <div className="space-y-2.5">
      <div className="flex items-center justify-between">
        <span className="text-xs font-semibold text-content">多语言字幕</span>
        <button
          type="button"
          onClick={() => onUpdateSubtitle({ enabled: !subtitleSettings.enabled })}
          className={cn(
            'px-2 py-0.5 rounded-full text-[10px]',
            subtitleSettings.enabled ? 'bg-accent text-on-accent' : 'bg-chip text-muted'
          )}
        >
          {subtitleSettings.enabled ? '已开启 (C)' : '已关闭 (C)'}
        </button>
      </div>

      <div className="grid grid-cols-4 gap-1">
        {(
          [
            { key: 'bilingual', label: '双语' },
            { key: 'zh', label: '简中' },
            { key: 'en', label: 'English' },
            { key: 'ja', label: '日本語' },
          ] as { key: SubtitleLangMode; label: string }[]
        ).map((opt) => (
          <button
            key={opt.key}
            type="button"
            onClick={() => onUpdateSubtitle({ langMode: opt.key })}
            className={cn(
              'py-1 rounded-full text-[11px] font-medium transition-colors',
              subtitleSettings.langMode === opt.key
                ? 'bg-accent text-on-accent'
                : 'bg-chip text-muted hover:text-content'
            )}
          >
            {opt.label}
          </button>
        ))}
      </div>

      <input
        ref={subInputRef}
        type="file"
        accept=".srt,.vtt,.ass,.ssa"
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file) onLoadSubtitleFile(file);
          e.target.value = '';
        }}
      />
      <button
        type="button"
        onClick={() => subInputRef.current?.click()}
        className="w-full py-1.5 rounded-full border border-line text-[11px] text-content hover:bg-hover transition-colors truncate px-3"
      >
        <Icon name="cloud" className="w-3 h-3 inline" /> {subtitleFileName ? `已载入: ${subtitleFileName} (${subtitleCues.length}条)` : '加载本地 SRT / VTT / ASS'}
      </button>

      <div className="flex items-center justify-between gap-1.5">
        <div className="flex items-center gap-1 bg-chip rounded-full px-1.5 py-0.5 text-[11px]">
          <button
            type="button"
            onClick={() =>
              onUpdateSubtitle({
                offsetSeconds: Math.round((subtitleSettings.offsetSeconds - 0.5) * 10) / 10,
              })
            }
            className="px-1.5 py-0.5 text-muted hover:text-content"
          >
            -0.5s
          </button>
          <span className="tabular-nums text-content font-medium px-1">
            {subtitleSettings.offsetSeconds >= 0 ? '+' : ''}
            {subtitleSettings.offsetSeconds.toFixed(1)}s
          </span>
          <button
            type="button"
            onClick={() =>
              onUpdateSubtitle({
                offsetSeconds: Math.round((subtitleSettings.offsetSeconds + 0.5) * 10) / 10,
              })
            }
            className="px-1.5 py-0.5 text-muted hover:text-content"
          >
            +0.5s
          </button>
        </div>

        <button
          type="button"
          disabled={subtitleCues.length === 0 || translatingSubtitles}
          onClick={onTranslateSubtitles}
          className="px-2.5 py-1 rounded-full bg-chip hover:bg-hover text-[11px] font-medium text-content disabled:opacity-40 transition-colors"
        >
          {translatingSubtitles && translateProgress
            ? `翻译中 ${translateProgress.done}/${translateProgress.total}`
            : <><Icon name="sparkles" className="w-3 h-3 inline" /> AI 实时翻译</>}
        </button>
      </div>

      <label className="flex items-center justify-between gap-2 text-[11px]">
        <span className="text-muted shrink-0">字幕字号</span>
        <input
          type="range"
          min={14}
          max={28}
          step={1}
          value={subtitleSettings.fontSize}
          onChange={(e) => onUpdateSubtitle({ fontSize: parseInt(e.target.value, 10) })}
          className="w-28 accent-rating"
        />
        <span className="tabular-nums text-content w-8 text-right">
          {subtitleSettings.fontSize}px
        </span>
      </label>
    </div>
  );
}
