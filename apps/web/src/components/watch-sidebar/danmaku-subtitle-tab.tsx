'use client';

import { useEffect, useState } from 'react';
import type {
  DanmakuDiagnostic,
  DanmakuMeta,
  DanmakuSearchAnime,
  DanmakuSettings,
} from '@libretv/shared/danmaku';
import type { SubtitleCue, SubtitleSettings } from '@/lib/subtitle';
import { DanmakuSection } from './danmaku-section';
import { SubtitleSection } from './subtitle-section';

interface DanmakuSubtitleTabProps {
  active: boolean;
  // 弹幕
  danmakuSettings: DanmakuSettings;
  onUpdateDanmaku: (patch: Partial<DanmakuSettings>) => void;
  danmakuCount: number;
  danmakuSources: string[];
  danmakuMatchedTitle?: string;
  danmakuDiagnostics: DanmakuDiagnostic[];
  danmakuMeta?: DanmakuMeta | null;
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
}

export function DanmakuSubtitleTab({
  active,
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
}: DanmakuSubtitleTabProps) {
  // —— 手动匹配弹幕源（跨 Tab 保持挂载以保留搜索结果与输入态） ——
  const [manualOpen, setManualOpen] = useState(false);
  const [searchKeyword, setSearchKeyword] = useState(videoTitle);
  const [searchResults, setSearchResults] = useState<DanmakuSearchAnime[]>([]);
  const [searchHint, setSearchHint] = useState<string | undefined>(undefined);
  const [searchingDanmaku, setSearchingDanmaku] = useState(false);
  const [blockedWordInput, setBlockedWordInput] = useState('');
  const [blockedRegexInput, setBlockedRegexInput] = useState('');

  useEffect(() => {
    setSearchKeyword(videoTitle);
  }, [videoTitle]);

  const runDanmakuSearch = async () => {
    const q = searchKeyword.trim();
    if (!q) return;
    setSearchingDanmaku(true);
    setSearchHint(undefined);
    try {
      const res = await fetch(`/api/danmaku?action=search&title=${encodeURIComponent(q)}`);
      const data = (await res.json()) as { animes?: DanmakuSearchAnime[]; hint?: string };
      setSearchResults(data.animes ?? []);
      // 服务端明确「没有可检索的聚合目录源」时必须如实转达，
      // 否则用户只会看到「暂无匹配剧集」并误以为自己搜错了
      setSearchHint(data.hint);
    } catch {
      setSearchResults([]);
      setSearchHint(undefined);
    } finally {
      setSearchingDanmaku(false);
    }
  };

  if (!active) return null;

  return (
    <div className="space-y-4 max-h-[68vh] overflow-y-auto scrollbar-thin pr-1">
      <DanmakuSection
        danmakuSettings={danmakuSettings}
        onUpdateDanmaku={onUpdateDanmaku}
        danmakuCount={danmakuCount}
        danmakuSources={danmakuSources}
        danmakuMatchedTitle={danmakuMatchedTitle}
        danmakuDiagnostics={danmakuDiagnostics}
        danmakuMeta={danmakuMeta}
        danmakuHint={danmakuHint}
        danmakuLoading={danmakuLoading}
        onManualMatchEpisodeId={onManualMatchEpisodeId}
        manualOpen={manualOpen}
        setManualOpen={setManualOpen}
        searchKeyword={searchKeyword}
        setSearchKeyword={setSearchKeyword}
        searchResults={searchResults}
        searchHint={searchHint}
        searchingDanmaku={searchingDanmaku}
        runDanmakuSearch={runDanmakuSearch}
        blockedWordInput={blockedWordInput}
        setBlockedWordInput={setBlockedWordInput}
        blockedRegexInput={blockedRegexInput}
        setBlockedRegexInput={setBlockedRegexInput}
      />

      <hr className="border-line/70" />

      <SubtitleSection
        subtitleSettings={subtitleSettings}
        onUpdateSubtitle={onUpdateSubtitle}
        subtitleCues={subtitleCues}
        subtitleFileName={subtitleFileName}
        onLoadSubtitleFile={onLoadSubtitleFile}
        onTranslateSubtitles={onTranslateSubtitles}
        translatingSubtitles={translatingSubtitles}
        translateProgress={translateProgress}
      />
    </div>
  );
}
