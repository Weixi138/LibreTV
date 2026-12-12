import type {
  DanmakuDiagnostic,
  DanmakuMeta,
  DanmakuSettings,
} from '@libretv/shared/danmaku';
import type { SubtitleCue, SubtitleSettings } from '@/lib/subtitle';
import type { SkipMark } from '@libretv/shared/skip-marks';
import type { PlayerCustomSettings } from '@/lib/store';

export type WatchSidebarTab = 'episodes' | 'danmaku' | 'player' | 'ai';

export interface ChatItem {
  role: 'user' | 'assistant';
  content: string;
}

export interface WatchSidebarTabsProps {
  activeTab: WatchSidebarTab;
  onTabChange: (tab: WatchSidebarTab) => void;
  // 选集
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
  // 弹幕
  danmakuSettings: DanmakuSettings;
  onUpdateDanmaku: (patch: Partial<DanmakuSettings>) => void;
  danmakuCount: number;
  danmakuSources: string[];
  danmakuMatchedTitle?: string;
  danmakuDiagnostics: DanmakuDiagnostic[];
  /** /api/danmaku 下发的弹幕源诊断元信息 */
  danmakuMeta?: DanmakuMeta | null;
  /** 空弹幕的原因说明（由 watch 页统一计算，避免两处文案各说一套） */
  danmakuHint?: string;
  danmakuLoading: boolean;
  videoTitle: string;
  onManualMatchEpisodeId: (episodeId: number, label: string) => void;
  // 字幕
  subtitleSettings: SubtitleSettings;
  onUpdateSubtitle: (patch: Partial<SubtitleSettings>) => void;
  subtitleCues: SubtitleCue[];
  subtitleFileName?: string;
  onLoadSubtitleFile: (file: File) => void;
  onTranslateSubtitles: () => void;
  translatingSubtitles: boolean;
  translateProgress?: { done: number; total: number } | null;
  // 跳过与倍速
  autoSkipSegments: boolean;
  onToggleAutoSkip: (enabled: boolean) => void;
  skipMark?: SkipMark;
  onApplyRecommendedSkip: () => void;
  onOpenSkipPanel: () => void;
  playbackRate: number;
  onPlaybackRateChange: (rate: number) => void;
  // 自定义播放器 2.0
  playerCustomSettings: PlayerCustomSettings;
  onUpdatePlayerCustom: (patch: Partial<PlayerCustomSettings>) => void;
  // AI 伴看助手
  videoDesc?: string;
  videoYear?: string;
  videoType?: string;
}
