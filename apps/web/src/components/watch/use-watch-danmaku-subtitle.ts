'use client';

import { useCallback, useEffect, useState, type MutableRefObject } from 'react';
import type { PlayerSkipApi } from '@/components/player-shell';
import {
  explainDanmakuMeta,
  type DanmakuDiagnostic,
  type DanmakuItem,
  type DanmakuMeta,
  type DanmakuMode,
} from '@libretv/shared/danmaku';
import {
  detectAndDecodeSubtitle,
  parseSubtitle,
  translateSubtitleCuesWithAi,
  type SubtitleCue,
  type SubtitleSettings,
} from '@/lib/subtitle';

type ToastFn = (
  message: string,
  type?: 'info' | 'success' | 'warning' | 'error'
) => void;

interface UseWatchDanmakuSubtitleOptions {
  verified: boolean;
  sourceKey: string;
  vodId: string;
  currentIndex: number;
  videoTitle: string;
  markKey: string;
  playerApiRef: MutableRefObject<PlayerSkipApi | null>;
  subtitleSettings: SubtitleSettings;
  onUpdateSubtitleSettings: (next: SubtitleSettings) => void;
  toast: ToastFn;
}

export function useWatchDanmakuSubtitle({
  verified,
  sourceKey,
  vodId,
  currentIndex,
  videoTitle,
  markKey,
  playerApiRef,
  subtitleSettings,
  onUpdateSubtitleSettings,
  toast,
}: UseWatchDanmakuSubtitleOptions) {
  const [danmakuComments, setDanmakuComments] = useState<DanmakuItem[]>([]);
  const [danmakuSources, setDanmakuSources] = useState<string[]>([]);
  const [danmakuMatchedTitle, setDanmakuMatchedTitle] = useState<string | undefined>(undefined);
  const [danmakuDiagnostics, setDanmakuDiagnostics] = useState<DanmakuDiagnostic[]>([]);
  const [danmakuMeta, setDanmakuMeta] = useState<DanmakuMeta | null>(null);
  const [danmakuLoading, setDanmakuLoading] = useState(false);
  const [zxzVideoId, setZxzVideoId] = useState<string | undefined>(undefined);
  const [boundMediaUrl, setBoundMediaUrl] = useState('');
  const [danmakuSending, setDanmakuSending] = useState(false);
  const [manualDanmakuEpId, setManualDanmakuEpId] = useState<{ episodeId: number; label: string } | null>(null);

  const [subtitleCues, setSubtitleCues] = useState<SubtitleCue[]>([]);
  const [subtitleFileName, setSubtitleFileName] = useState<string | undefined>(undefined);
  const [translatingSubtitles, setTranslatingSubtitles] = useState(false);
  const [translateProgress, setTranslateProgress] = useState<{ done: number; total: number } | null>(null);

  // 换集时重置手动弹幕匹配
  useEffect(() => {
    setManualDanmakuEpId(null);
    setBoundMediaUrl('');
    setZxzVideoId(undefined);
    setDanmakuMeta(null);
  }, [sourceKey, vodId, currentIndex]);

  // 自动拉取跨站聚合弹幕
  useEffect(() => {
    if (!verified || !videoTitle || videoTitle === '未知视频') return;
    const controller = new AbortController();
    setDanmakuLoading(true);
    const params = new URLSearchParams();
    if (manualDanmakuEpId) {
      params.set('episodeId', String(manualDanmakuEpId.episodeId));
    } else {
      params.set('title', videoTitle);
      params.set('episode', String(currentIndex + 1));
    }
    if (boundMediaUrl) {
      params.set('mediaUrl', boundMediaUrl);
    }
    fetch(`/api/danmaku?${params.toString()}`, { signal: controller.signal })
      .then((r) => (r.ok ? r.json() : null))
      .then(
        (
          data: {
            comments?: DanmakuItem[];
            sources?: string[];
            matchedAnimeTitle?: string;
            matchedEpisodeTitle?: string;
            zxzVideoId?: string;
            diagnostics?: DanmakuDiagnostic[];
            meta?: DanmakuMeta;
          } | null
        ) => {
          if (!data) return;
          setDanmakuComments(data.comments ?? []);
          setDanmakuSources(data.sources ?? []);
          setDanmakuDiagnostics(data.diagnostics ?? []);
          // 后台弹幕源配置与「缺哪一路」的结论随响应下发，用于解释空弹幕的真实原因
          setDanmakuMeta(data.meta ?? null);
          setZxzVideoId(data.zxzVideoId);
          setDanmakuMatchedTitle(
            manualDanmakuEpId?.label ||
              [data.matchedAnimeTitle, data.matchedEpisodeTitle].filter(Boolean).join(' · ') ||
              undefined
          );
        }
      )
      .catch(() => {})
      .finally(() => {
        if (!controller.signal.aborted) setDanmakuLoading(false);
      });
    return () => controller.abort();
  }, [verified, videoTitle, currentIndex, manualDanmakuEpId, boundMediaUrl]);

  /**
   * 空弹幕的原因说明：
   * hint 为 no_catalog_provider / bind_media_url 且一条都没拿到时，明确告诉用户
   * 「只有站内公共弹幕库」以及两条出路（绑定官方链接 / 管理员接入 danmu_api），
   * 而不是含糊地显示「暂无弹幕」。
   */
  const danmakuHint = explainDanmakuMeta(danmakuMeta, danmakuComments.length);

  // 发送弹幕到公共弹幕库（乐观上屏 + POST /api/danmaku/send）
  const handleSendDanmaku = useCallback(
    async (payload: { text: string; color: string; mode: DanmakuMode }): Promise<boolean> => {
      if (danmakuSending) return false;
      const currentTime = Math.max(0, Math.round((playerApiRef.current?.getCurrentTime() ?? 0) * 100) / 100);
      const optimisticItem: DanmakuItem = {
        time: currentTime,
        text: payload.text,
        color: payload.color,
        mode: payload.mode,
        source: '我',
        isSelf: true,
      };
      setDanmakuComments((prev) => [...prev, optimisticItem]);
      setDanmakuSending(true);
      try {
        const res = await fetch('/api/danmaku/send', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            player: zxzVideoId,
            title: videoTitle,
            episode: currentIndex + 1,
            mediaUrl: boundMediaUrl || undefined,
            text: payload.text,
            color: payload.color,
            time: currentTime,
            type: payload.mode,
          }),
        });
        const data = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
        if (!res.ok || !data.ok) {
          throw new Error(data.error || '发送弹幕失败');
        }
        return true;
      } catch (err) {
        setDanmakuComments((prev) => prev.filter((item) => item !== optimisticItem));
        toast(err instanceof Error ? err.message : '发送弹幕失败', 'error');
        return false;
      } finally {
        setDanmakuSending(false);
      }
    },
    [boundMediaUrl, currentIndex, danmakuSending, playerApiRef, toast, videoTitle, zxzVideoId]
  );

  // 加载本地字幕（自动编码探测防乱码）
  const handleLoadSubtitleFile = useCallback(
    async (file: File) => {
      try {
        const buffer = await file.arrayBuffer();
        const { text, encoding } = detectAndDecodeSubtitle(buffer);
        const cues = parseSubtitle(text);
        if (cues.length === 0) {
          toast('未识别到有效字幕条，请检查文件格式', 'error');
          return;
        }
        setSubtitleCues(cues);
        setSubtitleFileName(file.name);
        onUpdateSubtitleSettings({ ...subtitleSettings, enabled: true });
        toast(`已加载字幕 ${file.name}（${encoding.toUpperCase()} · ${cues.length} 条）`, 'success');
      } catch {
        toast('读取字幕文件失败', 'error');
      }
    },
    [onUpdateSubtitleSettings, subtitleSettings, toast]
  );

  // AI 分批翻译字幕并缓存到 IndexedDB
  const handleTranslateSubtitles = useCallback(async () => {
    if (subtitleCues.length === 0 || translatingSubtitles) return;
    setTranslatingSubtitles(true);
    setTranslateProgress({ done: 0, total: subtitleCues.length });
    try {
      const targetLang =
        subtitleSettings.langMode === 'en' || subtitleSettings.langMode === 'ja'
          ? subtitleSettings.langMode
          : 'zh';
      const { cues, fromCache } = await translateSubtitleCuesWithAi(subtitleCues, {
        videoKey: `${markKey}:${currentIndex}`,
        targetLang,
        onProgress: (done, total) => setTranslateProgress({ done, total }),
      });
      setSubtitleCues(cues);
      onUpdateSubtitleSettings({ ...subtitleSettings, enabled: true, langMode: 'bilingual' });
      toast(fromCache ? '已命中本地 AI 翻译缓存' : 'AI 双语字幕翻译完成', 'success');
    } catch (err) {
      toast(err instanceof Error ? err.message : 'AI 翻译字幕失败', 'error');
    } finally {
      setTranslatingSubtitles(false);
      setTranslateProgress(null);
    }
  }, [subtitleCues, translatingSubtitles, subtitleSettings, onUpdateSubtitleSettings, markKey, currentIndex, toast]);

  return {
    danmakuComments,
    danmakuSources,
    danmakuMatchedTitle,
    danmakuDiagnostics,
    danmakuMeta,
    danmakuLoading,
    danmakuSending,
    boundMediaUrl,
    setBoundMediaUrl,
    setManualDanmakuEpId,
    danmakuHint,
    handleSendDanmaku,
    subtitleCues,
    subtitleFileName,
    translatingSubtitles,
    translateProgress,
    handleLoadSubtitleFile,
    handleTranslateSubtitles,
  };
}
