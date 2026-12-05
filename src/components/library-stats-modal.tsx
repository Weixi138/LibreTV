'use client';

import { useMemo, useRef, useState } from 'react';
import type { BookmarkEntry, HistoryEntry, LibraryEntry } from '@/lib/db';
import { useFocusTrap } from './use-focus-trap';
import { Icon } from './icon';
import { Spinner } from './states';

export interface WatchStatsSummary {
  totalHours: number;
  monthlyHours: number;
  watchedCount: number;
  monthlyWatchedCount: number;
  watchingCount: number;
  wishCount: number;
  bookmarkCount: number;
  genreDistribution: { name: string; count: number; pct: number }[];
  recentDays: { label: string; minutes: number }[];
}

export function computeWatchStats(
  history: HistoryEntry[],
  library: LibraryEntry[],
  bookmarks: BookmarkEntry[],
  now = Date.now()
): WatchStatsSummary {
  const d = new Date(now);
  const monthStart = new Date(d.getFullYear(), d.getMonth(), 1).getTime();

  let totalSeconds = 0;
  let monthlySeconds = 0;
  for (const h of history) {
    const pos = Math.max(0, h.playbackPosition || 0);
    // 多集剧集估算前序已看集数时长（单集约 40 分钟或沿用 duration）
    const epDur = h.duration > 60 ? h.duration : 2400;
    const est = pos + Math.max(0, h.episodeIndex || 0) * epDur;
    totalSeconds += est;
    if (h.timestamp >= monthStart) {
      monthlySeconds += pos > 0 ? pos : Math.min(epDur, 1800);
    }
  }

  const watchedItems = library.filter((l) => l.status === 'watched');
  const monthlyWatchedCount = watchedItems.filter((l) => l.updatedAt >= monthStart).length;

  // 类型分布（合并 library）
  const genreMap = new Map<string, number>();
  for (const item of library) {
    const raw = (item.typeName || '其他').split(/[/,、\s]+/)[0]?.trim() || '其他';
    genreMap.set(raw, (genreMap.get(raw) ?? 0) + 1);
  }
  const totalGenre = Array.from(genreMap.values()).reduce((a, b) => a + b, 0) || 1;
  const genreDistribution = Array.from(genreMap.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 6)
    .map(([name, count]) => ({
      name,
      count,
      pct: Math.round((count / totalGenre) * 100),
    }));

  // 近 7 天活跃分钟数
  const recentDays: { label: string; minutes: number }[] = [];
  for (let i = 6; i >= 0; i--) {
    const dayDate = new Date(now - i * 86_400_000);
    const start = new Date(dayDate.getFullYear(), dayDate.getMonth(), dayDate.getDate()).getTime();
    const end = start + 86_400_000;
    let sec = 0;
    for (const h of history) {
      if (h.timestamp >= start && h.timestamp < end) {
        sec += Math.max(300, h.playbackPosition || 0);
      }
    }
    recentDays.push({
      label: `${dayDate.getMonth() + 1}/${dayDate.getDate()}`,
      minutes: Math.round(sec / 60),
    });
  }

  return {
    totalHours: Math.round((totalSeconds / 3600) * 10) / 10,
    monthlyHours: Math.round((monthlySeconds / 3600) * 10) / 10,
    watchedCount: watchedItems.length,
    monthlyWatchedCount,
    watchingCount: library.filter((l) => l.status === 'watching').length,
    wishCount: library.filter((l) => l.status === 'wish').length,
    bookmarkCount: bookmarks.length,
    genreDistribution,
    recentDays,
  };
}

export function LibraryStatsModal({
  open,
  onClose,
  history,
  library,
  bookmarks,
}: {
  open: boolean;
  onClose: () => void;
  history: HistoryEntry[];
  library: LibraryEntry[];
  bookmarks: BookmarkEntry[];
}) {
  const panelRef = useRef<HTMLDivElement>(null);
  useFocusTrap(open, panelRef);

  const [aiReport, setAiReport] = useState('');
  const [aiLoading, setAiLoading] = useState(false);
  const [aiError, setAiError] = useState('');

  const stats = useMemo(
    () => computeWatchStats(history, library, bookmarks),
    [history, library, bookmarks]
  );

  if (!open) return null;

  const maxMinutes = Math.max(10, ...stats.recentDays.map((d) => d.minutes));

  const generateAiTasteReport = async () => {
    setAiLoading(true);
    setAiError('');
    setAiReport('');
    try {
      const sampleTitles = [
        ...library.slice(0, 15).map((l) => `${l.title}(${l.status}${l.rating ? `, ${l.rating}分` : ''})`),
        ...history.slice(0, 10).map((h) => h.title),
      ].slice(0, 20);

      const res = await fetch('/api/ai/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          stream: false,
          messages: [
            {
              role: 'system',
              content:
                '你是一位品味优雅的私人影院策展人。请根据用户的观影片库、类型分布和时长统计，用简洁温和的中文生成一份「个人观影口味报告」（150-220字），包含：1）核心观影偏好；2）近期观影节奏评价；3）推荐 2 部契合口味的影片。不要使用多余的 markdown 标题符号。',
            },
            {
              role: 'user',
              content: `累计观影 ${stats.totalHours} 小时，本月 ${stats.monthlyHours} 小时，已看 ${stats.watchedCount} 部，在看 ${stats.watchingCount} 部，影记 ${stats.bookmarkCount} 条。类型分布：${stats.genreDistribution.map((g) => `${g.name} ${g.pct}%`).join('、') || '暂无'}。近期影片：${sampleTitles.join('、') || '暂无'}。`,
            },
          ],
        }),
      });
      const json = (await res.json()) as {
        choices?: { message?: { content?: string } }[];
        content?: string;
        error?: string;
      };
      if (!res.ok) {
        throw new Error(json.error || 'AI 服务暂不可用');
      }
      const text =
        json.choices?.[0]?.message?.content ||
        json.content ||
        '暂时无法生成报告，请确认已在后台或设置中配置 AI 中转站。';
      setAiReport(text.trim());
    } catch (err) {
      setAiError(err instanceof Error ? err.message : '生成口味报告失败');
    } finally {
      setAiLoading(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[70] flex items-center justify-center bg-black/35 backdrop-blur-sm p-4 animate-fade-in"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        ref={panelRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-label="观影统计与口味报告"
        className="w-full max-w-xl bg-surface rounded-2xl border border-line shadow-2xl p-6 space-y-5 outline-none max-h-[88dvh] overflow-y-auto scrollbar-thin"
      >
        <div className="flex items-center justify-between">
          <div>
            <h2 className="font-display text-xl font-bold text-content">观影统计与口味报告</h2>
            <p className="text-xs text-muted mt-0.5">基于本地片库与播放进度实时汇总</p>
          </div>
          <button
            className="p-1.5 rounded-full text-muted hover:text-content hover:bg-hover"
            onClick={onClose}
            aria-label="关闭"
          >
            <Icon name="close" className="w-5 h-5" />
          </button>
        </div>

        {/* 核心指标网格 */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          <div className="rounded-xl bg-chip/70 p-3">
            <div className="text-xs text-muted">累计观影</div>
            <div className="text-xl font-bold text-content tabular-nums mt-1">
              {stats.totalHours} <span className="text-xs font-normal text-muted">小时</span>
            </div>
          </div>
          <div className="rounded-xl bg-chip/70 p-3">
            <div className="text-xs text-muted">本月观影</div>
            <div className="text-xl font-bold text-content tabular-nums mt-1">
              {stats.monthlyHours} <span className="text-xs font-normal text-muted">小时</span>
            </div>
          </div>
          <div className="rounded-xl bg-chip/70 p-3">
            <div className="text-xs text-muted">已完成</div>
            <div className="text-xl font-bold text-content tabular-nums mt-1">
              {stats.watchedCount} <span className="text-xs font-normal text-muted">部</span>
            </div>
          </div>
          <div className="rounded-xl bg-chip/70 p-3">
            <div className="text-xs text-muted">高光影记</div>
            <div className="text-xl font-bold text-content tabular-nums mt-1">
              {stats.bookmarkCount} <span className="text-xs font-normal text-muted">条</span>
            </div>
          </div>
        </div>

        {/* 类型分布 */}
        <div className="space-y-2.5">
          <h3 className="text-xs font-semibold text-content">片库类型分布</h3>
          {stats.genreDistribution.length > 0 ? (
            <div className="space-y-2">
              {stats.genreDistribution.map((g) => (
                <div key={g.name} className="flex items-center gap-3 text-xs">
                  <span className="w-16 truncate text-muted">{g.name}</span>
                  <div className="flex-1 h-2 rounded-full bg-chip overflow-hidden">
                    <div
                      className="h-full rounded-full bg-content/85 transition-all"
                      style={{ width: `${Math.max(6, g.pct)}%` }}
                    />
                  </div>
                  <span className="w-12 text-right tabular-nums text-faint">
                    {g.count} ({g.pct}%)
                  </span>
                </div>
              ))}
            </div>
          ) : (
            <p className="text-xs text-faint">暂无片库分类数据，收藏几部影片后会在此呈现</p>
          )}
        </div>

        {/* 近 7 天活跃 */}
        <div className="space-y-2.5">
          <h3 className="text-xs font-semibold text-content">近 7 天观影活跃</h3>
          <div className="grid grid-cols-7 gap-2 items-end h-20 pt-2">
            {stats.recentDays.map((day) => {
              const hPct = Math.round((day.minutes / maxMinutes) * 100);
              return (
                <div key={day.label} className="flex flex-col items-center gap-1 h-full justify-end">
                  <div className="w-full flex-1 flex items-end">
                    <div
                      className="w-full rounded-t-md bg-content/80 transition-all"
                      style={{ height: `${Math.max(8, hPct)}%` }}
                      title={`${day.label}: ${day.minutes} 分钟`}
                    />
                  </div>
                  <span className="text-[10px] text-faint tabular-nums">{day.label}</span>
                </div>
              );
            })}
          </div>
        </div>

        {/* AI 个人观影口味报告 */}
        <div className="rounded-2xl bg-chip/60 border border-line/70 p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold text-content">AI 个人观影口味报告</h3>
              <p className="text-xs text-muted">结合你的片库评分与近期记录生成专属影评画像</p>
            </div>
            <button
              className="btn-primary btn-sm rounded-full shrink-0"
              disabled={aiLoading}
              onClick={() => void generateAiTasteReport()}
            >
              {aiLoading ? '生成中...' : aiReport ? '重新生成' : '一键生成'}
            </button>
          </div>
          {aiLoading && (
            <div className="flex items-center gap-2 text-xs text-muted py-2">
              <Spinner size="sm" />
              <span>正在分析你的观影偏好...</span>
            </div>
          )}
          {aiError && <p className="text-xs text-danger-solid">{aiError}</p>}
          {aiReport && (
            <p className="text-sm text-content leading-relaxed whitespace-pre-line">{aiReport}</p>
          )}
        </div>
      </div>
    </div>
  );
}
