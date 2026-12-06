'use client';

import { useEffect, useRef, useState } from 'react';
import { Icon } from './icon';
import { EmptyState, LoadingState } from './states';
import { cn } from '@/lib/utils';
import { isEpisodeSpoilerProtected } from '@/lib/series-link';
import type { DanmakuDiagnostic, DanmakuSearchAnime, DanmakuSettings } from '@/lib/danmaku';
import type { SubtitleCue, SubtitleLangMode, SubtitleSettings } from '@/lib/subtitle';
import type { SkipMark } from '@/lib/skip-marks';
import { showLiveActivity, updateLiveActivity, dismissLiveActivity } from '@/lib/live-activity';

export type WatchSidebarTab = 'episodes' | 'danmaku' | 'ai';

interface ChatItem {
  role: 'user' | 'assistant';
  content: string;
}

interface WatchSidebarTabsProps {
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
  // AI 伴看助手
  videoDesc?: string;
  videoYear?: string;
  videoType?: string;
}

const SPEED_OPTIONS = [0.5, 0.75, 1.0, 1.25, 1.5, 2.0, 3.0];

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
  videoDesc,
  videoYear,
  videoType,
}: WatchSidebarTabsProps) {
  // —— 选集批量下载模式 ——
  const [batchMode, setBatchMode] = useState(false);
  const [selectedIndices, setSelectedIndices] = useState<number[]>([]);

  // —— 手动匹配弹幕源 ——
  const [manualOpen, setManualOpen] = useState(false);
  const [searchKeyword, setSearchKeyword] = useState(videoTitle);
  const [searchResults, setSearchResults] = useState<DanmakuSearchAnime[]>([]);
  const [searchingDanmaku, setSearchingDanmaku] = useState(false);
  const [blockedWordInput, setBlockedWordInput] = useState('');

  // —— 本地字幕文件选择器 ——
  const subInputRef = useRef<HTMLInputElement>(null);

  // —— AI 伴看助手 ——
  const [chatHistory, setChatHistory] = useState<ChatItem[]>([]);
  const [chatInput, setChatInput] = useState('');
  const [aiStreaming, setAiStreaming] = useState(false);
  const aiAbortRef = useRef<AbortController | null>(null);
  const chatEndRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setSearchKeyword(videoTitle);
  }, [videoTitle]);

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ block: 'nearest' });
  }, [chatHistory]);

  const runDanmakuSearch = async () => {
    const q = searchKeyword.trim();
    if (!q) return;
    setSearchingDanmaku(true);
    try {
      const res = await fetch(`/api/danmaku?action=search&title=${encodeURIComponent(q)}`);
      const data = (await res.json()) as { animes?: DanmakuSearchAnime[] };
      setSearchResults(data.animes ?? []);
    } catch {
      setSearchResults([]);
    } finally {
      setSearchingDanmaku(false);
    }
  };

  const askAiAssistant = async (promptText: string) => {
    const question = promptText.trim();
    if (!question || aiStreaming) return;

    aiAbortRef.current?.abort();
    const controller = new AbortController();
    aiAbortRef.current = controller;

    const currentEpNum = currentIndex + 1;
    const totalEpText = episodes.length > 0 ? `全 ${episodes.length} 集` : '';
    const safeDesc = antiSpoiler ? '（剧透防火墙已开启，请勿剧透后续剧情）' : (videoDesc || '').slice(0, 200);

    const systemPrompt = [
      `你是 LibreTV 的「AI 伴看助手」。`,
      `当前影片：《${videoTitle}》${videoYear ? `（${videoYear}）` : ''}${videoType ? ` · ${videoType}` : ''} ${totalEpText}。`,
      `用户当前看到：第 ${currentEpNum} 集。简介参考：${safeDesc}`,
      `【剧透防火墙铁律】：你只能基于第 1 集至第 ${currentEpNum} 集的内容与公开背景信息作答，绝对禁止剧透第 ${currentEpNum + 1} 集及之后的任何剧情走向、角色命运、反转或大结局！若用户追问后续剧情，礼貌提示“为保护观影体验，剧透防火墙已锁定至第 ${currentEpNum} 集”。`,
      `回答保持简洁、有画面感、分点清晰。`,
    ].join('\n');

    const nextMessages: ChatItem[] = [...chatHistory, { role: 'user', content: question }];
    setChatHistory([...nextMessages, { role: 'assistant', content: '' }]);
    setChatInput('');
    setAiStreaming(true);
    // 超级岛：AI 思考中（手机顶部胶囊形变提示，不打断页面主画布）
    showLiveActivity({
      id: 'ai-think',
      kind: 'ai',
      title: 'AI 伴看思考中',
      detail: question.slice(0, 60),
      autoHideMs: 0,
    });

    try {
      const res = await fetch('/api/ai/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          stream: true,
          temperature: 0.6,
          messages: [
            { role: 'system', content: systemPrompt },
            ...nextMessages.slice(-8),
          ],
        }),
      });

      if (!res.ok || !res.body) {
        const err = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(err.error || 'AI 助手暂不可用，请先在后台或设置中配置 AI 中转站');
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      let accumulated = '';

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split('\n');
        buffer = lines.pop() ?? '';
        for (const line of lines) {
          const trimmed = line.trim();
          if (!trimmed.startsWith('data:')) continue;
          const payload = trimmed.slice(5).trim();
          if (payload === '[DONE]') continue;
          try {
            const parsed = JSON.parse(payload) as {
              choices?: Array<{ delta?: { content?: string } }>;
            };
            const delta = parsed.choices?.[0]?.delta?.content;
            if (delta) {
              accumulated += delta;
              setChatHistory((prev) => {
                const copy = [...prev];
                copy[copy.length - 1] = { role: 'assistant', content: accumulated };
                return copy;
              });
            }
          } catch {
            // 忽略非标准 SSE 心跳行
          }
        }
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') return;
      const msg = err instanceof Error ? err.message : '请求失败';
      setChatHistory((prev) => {
        const copy = [...prev];
        copy[copy.length - 1] = { role: 'assistant', content: `请求异常：${msg}` };
        return copy;
      });
    } finally {
      setAiStreaming(false);
      updateLiveActivity({ detail: '回答已生成', autoHideMs: 2500 });
      setTimeout(() => dismissLiveActivity('ai-think'), 2600);
    }
  };

  const toggleSelectIndex = (idx: number) => {
    setSelectedIndices((prev) =>
      prev.includes(idx) ? prev.filter((x) => x !== idx) : [...prev, idx].sort((a, b) => a - b)
    );
  };

  return (
    <aside className="bg-surface-raised border border-line/80 rounded-2xl p-3.5 h-fit flex flex-col">
      {/* 顶部三栏 Tab */}
      <div className="flex items-center border-b border-line/80 mb-3">
        {(
          [
            { key: 'episodes', label: '选集' },
            { key: 'danmaku', label: '弹幕与字幕' },
            { key: 'ai', label: '跳过与AI' },
          ] as { key: WatchSidebarTab; label: string }[]
        ).map((tab) => {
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
                <span className="absolute bottom-0 left-1/2 -translate-x-1/2 w-8 h-0.5 rounded-full bg-content" />
              )}
            </button>
          );
        })}
      </div>

      {/* Tab 1: 选集 + 批量下载 */}
      {activeTab === 'episodes' && (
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
                const active = realIndex === currentIndex;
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
                        : active
                          ? 'episode-active'
                          : 'btn-ghost',
                      !batchMode && blurred && !active && 'blur-[2.5px] hover:blur-none focus-visible:blur-none'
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
      )}

      {/* Tab 2: 弹幕与字幕 */}
      {activeTab === 'danmaku' && (
        <div className="space-y-4 max-h-[68vh] overflow-y-auto scrollbar-thin pr-1">
          {/* 跨站聚合弹幕 */}
          <div className="space-y-2.5">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-content">跨站聚合弹幕</span>
              <button
                type="button"
                role="switch"
                aria-checked={danmakuSettings.enabled}
                onClick={() => onUpdateDanmaku({ enabled: !danmakuSettings.enabled })}
                className={cn(
                  'w-9 h-5 rounded-full transition-colors relative',
                  danmakuSettings.enabled ? 'bg-rating' : 'bg-chip border border-line'
                )}
                title="弹幕开关 (快捷键 D)"
              >
                <span
                  className={cn(
                    'block w-3.5 h-3.5 rounded-full bg-white shadow transition-transform absolute top-0.5',
                    danmakuSettings.enabled ? 'translate-x-4.5 left-0.5' : 'left-0.5'
                  )}
                />
              </button>
            </div>

            <p className="text-[11px] text-muted flex items-center gap-1.5">
              <span
                className={cn(
                  'inline-block w-1.5 h-1.5 rounded-full',
                  danmakuLoading ? 'bg-rating animate-pulse' : danmakuCount > 0 ? 'bg-emerald-500' : 'bg-faint'
                )}
              />
              {danmakuLoading
                ? '正在匹配跨站弹幕池...'
                : danmakuCount > 0
                  ? `已匹配 ${danmakuCount} 条${danmakuSources.length ? ` · ${danmakuSources.slice(0, 3).join(' / ')}` : ''}`
                  : '暂未匹配到弹幕，可手动搜剧集 ID'}
            </p>
            {danmakuDiagnostics.length > 0 && (
              <div className="rounded-lg bg-chip/60 px-2 py-1.5 space-y-0.5">
                {danmakuDiagnostics.map((d, i) => (
                  <p key={`${d.providerName}-${i}`} className="text-[10px] text-faint truncate">
                    <span className={cn('inline-block w-1 h-1 rounded-full mr-1', d.ok ? 'bg-emerald-500' : 'bg-danger')} />
                    {d.providerName}
                    {d.ok ? ` ${d.count} 条` : ` ${d.error || '失败'}`}
                  </p>
                ))}
              </div>
            )}
            {danmakuMatchedTitle && (
              <p className="text-[10px] text-faint truncate">匹配：{danmakuMatchedTitle}</p>
            )}

            <div className="space-y-2 text-[11px]">
              <label className="flex items-center justify-between gap-2">
                <span className="text-muted shrink-0">透明度</span>
                <input
                  type="range"
                  min={0.2}
                  max={1}
                  step={0.05}
                  value={danmakuSettings.opacity}
                  onChange={(e) => onUpdateDanmaku({ opacity: parseFloat(e.target.value) })}
                  className="w-28 accent-rating"
                />
                <span className="tabular-nums text-content w-8 text-right">
                  {Math.round(danmakuSettings.opacity * 100)}%
                </span>
              </label>

              <label className="flex items-center justify-between gap-2">
                <span className="text-muted shrink-0">字号</span>
                <input
                  type="range"
                  min={14}
                  max={26}
                  step={1}
                  value={danmakuSettings.fontSize}
                  onChange={(e) => onUpdateDanmaku({ fontSize: parseInt(e.target.value, 10) })}
                  className="w-28 accent-rating"
                />
                <span className="tabular-nums text-content w-8 text-right">
                  {danmakuSettings.fontSize}px
                </span>
              </label>

              <label className="flex items-center justify-between gap-2">
                <span className="text-muted shrink-0">速度</span>
                <input
                  type="range"
                  min={0.6}
                  max={1.8}
                  step={0.1}
                  value={danmakuSettings.speed}
                  onChange={(e) => onUpdateDanmaku({ speed: parseFloat(e.target.value) })}
                  className="w-28 accent-rating"
                />
                <span className="tabular-nums text-content w-8 text-right">
                  {danmakuSettings.speed.toFixed(1)}x
                </span>
              </label>

              <div className="flex items-center justify-between gap-2">
                <span className="text-muted shrink-0">显示区域</span>
                <div className="flex items-center gap-1">
                  {[
                    { v: 0.25, label: '25%' },
                    { v: 0.35, label: '35%' },
                    { v: 0.5, label: '50%' },
                    { v: 1.0, label: '全屏' },
                  ].map((opt) => (
                    <button
                      key={opt.v}
                      type="button"
                      onClick={() => onUpdateDanmaku({ areaRatio: opt.v })}
                      className={cn(
                        'px-2 py-0.5 rounded-full text-[10px]',
                        danmakuSettings.areaRatio === opt.v
                          ? 'bg-accent text-on-accent'
                          : 'bg-chip text-muted hover:text-content'
                      )}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                {[
                  { key: 'blockTop' as const, label: '屏蔽顶部' },
                  { key: 'blockBottom' as const, label: '屏蔽底部' },
                  { key: 'blockColor' as const, label: '只看纯白' },
                ].map((item) => {
                  const active = danmakuSettings[item.key];
                  return (
                    <button
                      key={item.key}
                      type="button"
                      onClick={() => onUpdateDanmaku({ [item.key]: !active })}
                      className={cn(
                        'px-2 py-0.5 rounded-full text-[10px] transition-colors',
                        active ? 'bg-accent text-on-accent' : 'bg-chip text-muted hover:text-content'
                      )}
                    >
                      {item.label}
                    </button>
                  );
                })}
              </div>

              {/* 关键词屏蔽 */}
              <div className="flex items-center gap-1.5 pt-1">
                <input
                  className="input flex-1 text-[11px] h-7 px-2.5"
                  placeholder="添加屏蔽词，回车确认"
                  value={blockedWordInput}
                  onChange={(e) => setBlockedWordInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && blockedWordInput.trim()) {
                      e.preventDefault();
                      const word = blockedWordInput.trim();
                      onUpdateDanmaku({
                        blockedWords: Array.from(new Set([...danmakuSettings.blockedWords, word])),
                      });
                      setBlockedWordInput('');
                    }
                  }}
                />
              </div>
              {danmakuSettings.blockedWords.length > 0 && (
                <div className="flex flex-wrap gap-1">
                  {danmakuSettings.blockedWords.map((w) => (
                    <button
                      key={w}
                      type="button"
                      onClick={() =>
                        onUpdateDanmaku({
                          blockedWords: danmakuSettings.blockedWords.filter((x) => x !== w),
                        })
                      }
                      className="px-2 py-0.5 rounded-full bg-chip text-[10px] text-muted hover:text-content"
                      title="点击移除"
                    >
                      {w} ×
                    </button>
                  ))}
                </div>
              )}
            </div>

            <button
              type="button"
              onClick={() => {
                const next = !manualOpen;
                setManualOpen(next);
                if (next && searchResults.length === 0) void runDanmakuSearch();
              }}
              className="w-full py-1.5 rounded-full border border-line text-[11px] text-content hover:bg-hover transition-colors"
            >
              <Icon name="link" className="w-3 h-3 inline" /> 手动匹配弹幕源 / 剧集 ID
            </button>

            {manualOpen && (
              <div className="rounded-xl bg-chip p-2.5 space-y-2">
                <div className="flex gap-1.5">
                  <input
                    className="input flex-1 text-[11px] h-7 px-2"
                    value={searchKeyword}
                    onChange={(e) => setSearchKeyword(e.target.value)}
                    placeholder="输入剧名搜索弹幕库..."
                  />
                  <button
                    type="button"
                    onClick={() => void runDanmakuSearch()}
                    disabled={searchingDanmaku}
                    className="btn-primary btn-sm text-[11px]"
                  >
                    {searchingDanmaku ? '搜...' : '搜索'}
                  </button>
                </div>
                <div className="max-h-36 overflow-y-auto space-y-1.5 text-[11px]">
                  {searchResults.map((anime) => (
                    <div key={anime.animeId} className="rounded-lg bg-surface p-1.5 border border-line/60">
                      <p className="font-medium text-content truncate">{anime.animeTitle}</p>
                      <div className="flex flex-wrap gap-1 mt-1">
                        {anime.episodes.slice(0, 12).map((ep) => (
                          <button
                            key={ep.episodeId}
                            type="button"
                            onClick={() => {
                              onManualMatchEpisodeId(ep.episodeId, `${anime.animeTitle} · ${ep.episodeTitle}`);
                              setManualOpen(false);
                            }}
                            className="px-1.5 py-0.5 rounded bg-chip hover:bg-hover text-[10px] text-muted hover:text-content truncate max-w-[110px]"
                          >
                            {ep.episodeTitle}
                          </button>
                        ))}
                      </div>
                    </div>
                  ))}
                  {!searchingDanmaku && searchResults.length === 0 && (
                    <p className="text-[10px] text-faint text-center py-2">暂无匹配剧集</p>
                  )}
                </div>
              </div>
            )}
          </div>

          <hr className="border-line/70" />

          {/* 多语言字幕 */}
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
        </div>
      )}

      {/* Tab 3: 智能跳过、倍速与 AI 伴看助手 */}
      {activeTab === 'ai' && (
        <div className="space-y-4 max-h-[68vh] overflow-y-auto scrollbar-thin pr-1">
          {/* 智能跳过片头片尾 */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-content">智能跳过片头片尾</span>
              <button
                type="button"
                role="switch"
                aria-checked={autoSkipSegments}
                onClick={() => onToggleAutoSkip(!autoSkipSegments)}
                className={cn(
                  'w-9 h-5 rounded-full transition-colors relative',
                  autoSkipSegments ? 'bg-rating' : 'bg-chip border border-line'
                )}
              >
                <span
                  className={cn(
                    'block w-3.5 h-3.5 rounded-full bg-white shadow transition-transform absolute top-0.5',
                    autoSkipSegments ? 'translate-x-4.5 left-0.5' : 'left-0.5'
                  )}
                />
              </button>
            </div>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={onApplyRecommendedSkip}
                className="flex-1 py-1.5 rounded-full bg-chip hover:bg-hover text-[11px] font-medium text-content transition-colors"
              >
                <Icon name="bolt" className="w-3 h-3 inline" /> 一键应用智能推荐全剧
              </button>
              <button
                type="button"
                onClick={onOpenSkipPanel}
                className="px-2.5 py-1.5 rounded-full border border-line text-[11px] text-muted hover:text-content"
              >
                微调 ({skipMark?.segments.length ?? 0})
              </button>
            </div>
          </div>

          {/* 精细倍速 */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-[11px]">
              <span className="font-semibold text-content">播放倍速</span>
              <span className="text-faint">长按 → 临时 3.0x</span>
            </div>
            <div className="flex flex-wrap gap-1">
              {SPEED_OPTIONS.map((rate) => {
                const active = Math.abs(playbackRate - rate) < 0.01;
                return (
                  <button
                    key={rate}
                    type="button"
                    onClick={() => onPlaybackRateChange(rate)}
                    className={cn(
                      'px-2 py-1 rounded-full text-[11px] tabular-nums transition-colors',
                      active ? 'bg-accent text-on-accent font-medium' : 'bg-chip text-muted hover:text-content'
                    )}
                  >
                    {rate}x
                  </button>
                );
              })}
            </div>
          </div>

          <hr className="border-line/70" />

          {/* AI 伴看助手（防剧透锁定） */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-content">AI 伴看助手</span>
              <span className="text-[10px] px-2 py-0.5 rounded-full bg-chip text-muted">
                <Icon name="lock" className="w-3 h-3 inline" /> 防剧透锁定至第 {currentIndex + 1} 集
              </span>
            </div>

            <div className="flex flex-wrap gap-1">
              {[
                { label: '无剧透背景', prompt: `请用简练的语言介绍《${videoTitle}》的创作背景与时代设定，不要剧透第 ${currentIndex + 1} 集之后的内容。` },
                { label: '镜头与剧情解析', prompt: `请结合第 ${currentIndex + 1} 集之前的剧情，解析目前的核心悬念、人物关系与视听语言亮点。` },
                { label: '相似推荐', prompt: `如果喜欢《${videoTitle}》目前的风格，请推荐 3 部气质相近的高分影视作品并说明理由。` },
              ].map((preset) => (
                <button
                  key={preset.label}
                  type="button"
                  disabled={aiStreaming}
                  onClick={() => void askAiAssistant(preset.prompt)}
                  className="px-2.5 py-1 rounded-full bg-chip hover:bg-hover text-[11px] text-content transition-colors"
                >
                  {preset.label}
                </button>
              ))}
            </div>

            {chatHistory.length > 0 && (
              <div className="rounded-xl bg-chip/60 border border-line/60 p-2.5 space-y-2 max-h-52 overflow-y-auto scrollbar-thin text-xs">
                {chatHistory.map((msg, idx) => (
                  <div
                    key={idx}
                    className={cn(
                      'leading-relaxed whitespace-pre-wrap',
                      msg.role === 'user' ? 'text-content font-medium' : 'text-muted'
                    )}
                  >
                    <span className="text-[10px] text-faint mr-1">
                      {msg.role === 'user' ? '你:' : 'AI:'}
                    </span>
                    {msg.content || (aiStreaming ? '思考中...' : '')}
                  </div>
                ))}
                <div ref={chatEndRef} />
              </div>
            )}

            <form
              onSubmit={(e) => {
                e.preventDefault();
                void askAiAssistant(chatInput);
              }}
              className="flex gap-1.5"
            >
              <input
                className="input flex-1 text-xs h-8 px-2.5"
                placeholder={`问第 ${currentIndex + 1} 集相关问题（不剧透）...`}
                value={chatInput}
                onChange={(e) => setChatInput(e.target.value)}
              />
              <button
                type="submit"
                disabled={aiStreaming || !chatInput.trim()}
                className="btn-primary btn-sm rounded-full px-3"
              >
                {aiStreaming ? '...' : '发送'}
              </button>
            </form>
          </div>
        </div>
      )}
    </aside>
  );
}
