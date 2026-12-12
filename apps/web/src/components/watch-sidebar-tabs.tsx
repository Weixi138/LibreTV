'use client';

import { motion } from 'framer-motion';
import { SPRING_SNAPPY } from './motion';
import { cn } from '@/lib/utils';
import { AiTab } from './watch-sidebar/ai-tab';
import { DanmakuSubtitleTab } from './watch-sidebar/danmaku-subtitle-tab';
import { EpisodesTab } from './watch-sidebar/episodes-tab';
import { PlayerTab } from './watch-sidebar/player-tab';
import type { WatchSidebarTab, WatchSidebarTabsProps } from './watch-sidebar/types';

export type { WatchSidebarTab, WatchSidebarTabsProps };

const SIDEBAR_TABS: { key: WatchSidebarTab; label: string }[] = [
  { key: 'episodes', label: '选集' },
  { key: 'danmaku', label: '弹幕设置' },
  { key: 'player', label: '播放器' },
  { key: 'ai', label: 'AI伴看' },
];

export function WatchSidebarTabs({
  activeTab,
  onTabChange,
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
  danmakuSettings,
  onUpdateDanmaku,
  danmakuCount,
  danmakuSources,
  danmakuMatchedTitle,
  danmakuDiagnostics,
  danmakuMeta,
  danmakuHint,
  danmakuLoading,
  videoTitle,
  onManualMatchEpisodeId,
  subtitleSettings,
  onUpdateSubtitle,
  subtitleCues,
  subtitleFileName,
  onLoadSubtitleFile,
  onTranslateSubtitles,
  translatingSubtitles,
  translateProgress,
  autoSkipSegments,
  onToggleAutoSkip,
  skipMark,
  onApplyRecommendedSkip,
  onOpenSkipPanel,
  playbackRate,
  onPlaybackRateChange,
  playerCustomSettings,
  onUpdatePlayerCustom,
  videoYear,
  videoType,
}: WatchSidebarTabsProps) {
  return (
    <aside className="bg-surface-raised border border-line/80 rounded-2xl p-3.5 h-fit flex flex-col">
      {/* 顶部四栏 Tab */}
      <div className="flex items-center border-b border-line/80 mb-3">
        {SIDEBAR_TABS.map((tab) => {
          const active = activeTab === tab.key;
          return (
            <button
              key={tab.key}
              type="button"
              onClick={() => onTabChange(tab.key)}
              className={cn(
                'flex-1 pb-2.5 text-xs font-medium transition-colors relative text-center',
                active ? 'text-content font-semibold' : 'text-muted hover:text-content'
              )}
            >
              {tab.label}
              {active && (
                <motion.span
                  layoutId="watch-sidebar-tab"
                  transition={SPRING_SNAPPY}
                  className="absolute bottom-0 left-1/2 -translate-x-1/2 w-8 h-0.5 rounded-full bg-content"
                />
              )}
            </button>
          );
        })}
      </div>

      {/* Tab 1: 选集 + 批量下载 */}
      <EpisodesTab
        active={activeTab === 'episodes'}
        episodes={episodes}
        currentIndex={currentIndex}
        reversed={reversed}
        onToggleReversed={onToggleReversed}
        orderedEpisodes={orderedEpisodes}
        detailLoading={detailLoading}
        detailError={detailError}
        antiSpoiler={antiSpoiler}
        watchedEpisode={watchedEpisode}
        onSelectEpisode={onSelectEpisode}
        onBatchDownload={onBatchDownload}
      />

      {/* Tab 2: 弹幕与字幕 */}
      <DanmakuSubtitleTab
        active={activeTab === 'danmaku'}
        danmakuSettings={danmakuSettings}
        onUpdateDanmaku={onUpdateDanmaku}
        danmakuCount={danmakuCount}
        danmakuSources={danmakuSources}
        danmakuMatchedTitle={danmakuMatchedTitle}
        danmakuDiagnostics={danmakuDiagnostics}
        danmakuMeta={danmakuMeta}
        danmakuHint={danmakuHint}
        danmakuLoading={danmakuLoading}
        videoTitle={videoTitle}
        onManualMatchEpisodeId={onManualMatchEpisodeId}
        subtitleSettings={subtitleSettings}
        onUpdateSubtitle={onUpdateSubtitle}
        subtitleCues={subtitleCues}
        subtitleFileName={subtitleFileName}
        onLoadSubtitleFile={onLoadSubtitleFile}
        onTranslateSubtitles={onTranslateSubtitles}
        translatingSubtitles={translatingSubtitles}
        translateProgress={translateProgress}
      />

      {/* Tab 3: 自定义播放器 2.0 */}
      {activeTab === 'player' && (
        <PlayerTab
          playerCustomSettings={playerCustomSettings}
          onUpdatePlayerCustom={onUpdatePlayerCustom}
        />
      )}

      {/* Tab 4: 智能跳过、倍速与 AI 伴看助手 */}
      <AiTab
        active={activeTab === 'ai'}
        autoSkipSegments={autoSkipSegments}
        onToggleAutoSkip={onToggleAutoSkip}
        skipMark={skipMark}
        onApplyRecommendedSkip={onApplyRecommendedSkip}
        onOpenSkipPanel={onOpenSkipPanel}
        playbackRate={playbackRate}
        onPlaybackRateChange={onPlaybackRateChange}
        videoTitle={videoTitle}
        videoYear={videoYear}
        videoType={videoType}
        currentIndex={currentIndex}
        totalEpisodes={episodes.length}
        antiSpoiler={antiSpoiler}
      />
    </aside>
  );
}
