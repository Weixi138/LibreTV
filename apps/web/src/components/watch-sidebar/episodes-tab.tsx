'use client';

import { useState } from 'react';
import { Icon } from '../icon';
import { EmptyState, LoadingState } from '../states';
import { cn } from '@/lib/utils';
import { isEpisodeSpoilerProtected } from '@/lib/series-link';

interface EpisodesTabProps {
  active: boolean;
  episodes: string[];
  currentIndex: number;
  reversed: boolean;
  onToggleReversed: () => void;
  orderedEpisodes: number[];
  detailLoading: boolean;
  detailError: boolean;
  antiSpoiler: boolean;
  watchedEpisode: number;
  onSelectEpisode: (index: number) => void;
  onBatchDownload: (indices: number[]) => void;
}

export function EpisodesTab({
  active,
  episodes,
  currentIndex,
  reversed,
  onToggleReversed,
  orderedEpisodes,
  detailLoading,
  detailError,
  antiSpoiler,
  watchedEpisode,
  onSelectEpisode,
  onBatchDownload,
}: EpisodesTabProps) {
  // —— 选集批量下载模式（跨 Tab 保持挂载以保留选中状态） ——
  const [batchMode, setBatchMode] = useState(false);
  const [selectedIndices, setSelectedIndices] = useState<number[]>([]);

  const toggleSelectIndex = (idx: number) => {
    setSelectedIndices((prev) =>
      prev.includes(idx) ? prev.filter((x) => x !== idx) : [...prev, idx].sort((a, b) => a - b)
    );
  };

  if (!active) return null;

  return (
    <div>
      <div className="flex items-center justify-between gap-2 mb-2.5">
        <h2 className="text-xs font-semibold text-content">
          剧集列表{episodes.length > 0 && `（${episodes.length}）`}
        </h2>
        <div className="flex items-center gap-1">
          {episodes.length > 0 && (
            <button
              type="button"
              onClick={() => {
                setBatchMode((v) => !v);
                setSelectedIndices([]);
              }}
              className={cn(
                'btn-ghost btn-sm text-[11px] px-2',
                batchMode && 'bg-accent text-on-accent hover:bg-accent'
              )}
            >
              {batchMode ? '退出批量' : '批量下载'}
            </button>
          )}
          {episodes.length > 1 && (
            <button
              type="button"
              className="btn-ghost btn-sm shrink-0 text-[11px] px-2"
              onClick={onToggleReversed}
              aria-label={reversed ? '切换为正序排列' : '切换为倒序排列'}
            >
              <Icon
                name="arrowDown"
                className={cn('w-3 h-3 transition-transform', reversed && 'rotate-180')}
              />
              {reversed ? '正序' : '倒序'}
            </button>
          )}
        </div>
      </div>

      {batchMode && episodes.length > 0 && (
        <div className="mb-2.5 flex items-center justify-between gap-2 rounded-xl bg-chip px-2.5 py-2">
          <button
            type="button"
            className="text-[11px] text-muted hover:text-content"
            onClick={() =>
              setSelectedIndices(
                selectedIndices.length === episodes.length ? [] : episodes.map((_, i) => i)
              )
            }
          >
            {selectedIndices.length === episodes.length ? '取消全选' : '全选全部'}
          </button>
          <button
            type="button"
            disabled={selectedIndices.length === 0}
            onClick={() => {
              onBatchDownload(selectedIndices);
              setBatchMode(false);
              setSelectedIndices([]);
            }}
            className="btn-primary btn-sm rounded-full text-[11px]"
          >
            加入下载队列 ({selectedIndices.length})
          </button>
        </div>
      )}

      {episodes.length === 0 ? (
        detailLoading ? (
          <LoadingState />
        ) : (
          <EmptyState variant="plain" title={detailError ? '获取剧集失败' : '暂无剧集信息'} />
        )
      ) : (
        <div className="grid grid-cols-6 sm:grid-cols-8 lg:grid-cols-4 gap-1.5 max-h-[60vh] overflow-y-auto scrollbar-thin pr-1">
          {orderedEpisodes.map((realIndex) => {
            const activeEp = realIndex === currentIndex;
            const checked = selectedIndices.includes(realIndex);
            const blurred = isEpisodeSpoilerProtected(realIndex, watchedEpisode, antiSpoiler);
            return (
              <button
                key={realIndex}
                type="button"
                onClick={() => (batchMode ? toggleSelectIndex(realIndex) : onSelectEpisode(realIndex))}
                className={cn(
                  'btn btn-sm !px-1 transition-all tabular-nums',
                  batchMode
                    ? checked
                      ? 'bg-accent text-on-accent'
                      : 'btn-ghost'
                    : activeEp
                      ? 'episode-active'
                      : 'btn-ghost',
                  !batchMode && blurred && !activeEp && 'blur-[2.5px] hover:blur-none focus-visible:blur-none'
                )}
              >
                {batchMode && checked ? `✓ ${realIndex + 1}` : realIndex + 1}
              </button>
            );
          })}
        </div>
      )}
      <p className="hidden md:block text-[10px] text-faint mt-3 leading-relaxed">
        快捷键：空格 播放/暂停 · 长按 → 3x · D 弹幕 · C 字幕 · B 影记 · Alt+←/→ 切集
      </p>
    </div>
  );
}
