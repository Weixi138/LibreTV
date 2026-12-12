'use client';

import { Icon } from '../icon';
import { cn } from '@/lib/utils';
import {
  DANMAKU_NO_CATALOG_PROVIDER_HINT,
  type DanmakuDiagnostic,
  type DanmakuMeta,
  type DanmakuSearchAnime,
  type DanmakuSettings,
} from '@libretv/shared/danmaku';

interface DanmakuSectionProps {
  danmakuSettings: DanmakuSettings;
  onUpdateDanmaku: (patch: Partial<DanmakuSettings>) => void;
  danmakuCount: number;
  danmakuSources: string[];
  danmakuMatchedTitle?: string;
  danmakuDiagnostics: DanmakuDiagnostic[];
  danmakuMeta?: DanmakuMeta | null;
  danmakuHint?: string;
  danmakuLoading: boolean;
  onManualMatchEpisodeId: (episodeId: number, label: string) => void;
  // 由 DanmakuSubtitleTab 持久持有的局部交互态
  manualOpen: boolean;
  setManualOpen: (open: boolean) => void;
  searchKeyword: string;
  setSearchKeyword: (keyword: string) => void;
  searchResults: DanmakuSearchAnime[];
  searchHint?: string;
  searchingDanmaku: boolean;
  runDanmakuSearch: () => Promise<void>;
  blockedWordInput: string;
  setBlockedWordInput: (value: string) => void;
  blockedRegexInput: string;
  setBlockedRegexInput: (value: string) => void;
}

export function DanmakuSection({
  danmakuSettings,
  onUpdateDanmaku,
  danmakuCount,
  danmakuSources,
  danmakuMatchedTitle,
  danmakuDiagnostics,
  danmakuMeta,
  danmakuHint,
  danmakuLoading,
  onManualMatchEpisodeId,
  manualOpen,
  setManualOpen,
  searchKeyword,
  setSearchKeyword,
  searchResults,
  searchHint,
  searchingDanmaku,
  runDanmakuSearch,
  blockedWordInput,
  setBlockedWordInput,
  blockedRegexInput,
  setBlockedRegexInput,
}: DanmakuSectionProps) {
  return (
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
              danmakuSettings.enabled ? 'translate-x-[18px] left-0.5' : 'left-0.5'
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
      {/* 弹幕源状态徽标：把 meta 四个字段（有无全网聚合目录 / 已启用 / 已配置）如实呈现，
          避免「什么都没有」被误读成故障 */}
      {!danmakuLoading && danmakuCount === 0 && danmakuMeta && (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-chip text-[10px] text-muted tabular-nums">
          <Icon name="server" className="w-3 h-3" />
          {danmakuMeta.hasPublicCatalogProvider ? '含全网聚合目录源' : '仅站内公共弹幕库'}
          <span className="text-faint">
            {danmakuMeta.enabledProviders}/{danmakuMeta.configuredProviders}
          </span>
        </span>
      )}
      {danmakuHint && (
        <p className="rounded-xl bg-chip/70 border border-line/60 px-2.5 py-2 text-[11px] leading-relaxed text-muted">
          {danmakuHint}
        </p>
      )}
      {danmakuDiagnostics.length > 0 && (
        <div className="rounded-xl bg-chip/60 px-2.5 py-2 space-y-1">
          {danmakuDiagnostics.map((d, i) => (
            <p key={`${d.providerName}-${i}`} className="text-[11px] text-muted flex items-center justify-between gap-2 tabular-nums">
              <span className="inline-flex items-center gap-1.5 min-w-0 truncate">
                <span className={cn('inline-block w-1.5 h-1.5 rounded-full shrink-0', d.ok ? 'bg-emerald-500' : 'bg-danger')} />
                <span className="truncate text-content">{d.providerName}</span>
              </span>
              <span className="shrink-0 text-[10px] text-faint">
                {d.ok ? `已连通 · ${d.count.toLocaleString()} 条` : d.error || '未连通'}
              </span>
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

        <div className="flex items-center justify-between gap-2">
          <span className="text-muted shrink-0">描边/阴影</span>
          <div className="flex items-center gap-1">
            {(
              [
                { v: 'none', label: '无' },
                { v: 'thin', label: '细描边' },
                { v: 'shadow', label: '立体阴影' },
              ] as const
            ).map((opt) => (
              <button
                key={opt.v}
                type="button"
                onClick={() => onUpdateDanmaku({ strokeStyle: opt.v })}
                className={cn(
                  'px-2 py-0.5 rounded-full text-[10px]',
                  (danmakuSettings.strokeStyle ?? 'thin') === opt.v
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
          <span className="text-muted shrink-0">字重</span>
          <div className="flex items-center gap-1">
            {(
              [
                { v: 400, label: '细' },
                { v: 500, label: '中' },
                { v: 700, label: '粗' },
              ] as const
            ).map((opt) => (
              <button
                key={opt.v}
                type="button"
                onClick={() => onUpdateDanmaku({ fontWeight: opt.v })}
                className={cn(
                  'px-2.5 py-0.5 rounded-full text-[10px]',
                  (danmakuSettings.fontWeight ?? 500) === opt.v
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
          <span className="text-muted shrink-0">最大密度</span>
          <div className="flex items-center gap-1">
            {(
              [
                { v: 'low', label: '稀疏' },
                { v: 'normal', label: '标准' },
                { v: 'high', label: '密集' },
              ] as const
            ).map((opt) => (
              <button
                key={opt.v}
                type="button"
                onClick={() => onUpdateDanmaku({ maxDensity: opt.v })}
                className={cn(
                  'px-2 py-0.5 rounded-full text-[10px]',
                  (danmakuSettings.maxDensity ?? 'normal') === opt.v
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
          <span className="text-muted shrink-0">防重叠</span>
          <button
            type="button"
            role="switch"
            aria-checked={danmakuSettings.antiOverlap ?? true}
            onClick={() => onUpdateDanmaku({ antiOverlap: !(danmakuSettings.antiOverlap ?? true) })}
            className={cn(
              'w-8 h-[18px] rounded-full transition-colors relative',
              (danmakuSettings.antiOverlap ?? true) ? 'bg-rating' : 'bg-chip border border-line'
            )}
          >
            <span
              className={cn(
                'block w-3 h-3 rounded-full bg-white shadow transition-transform absolute top-0.5',
                (danmakuSettings.antiOverlap ?? true) ? 'translate-x-4 left-0.5' : 'left-0.5'
              )}
            />
          </button>
        </div>

        <div className="flex items-center justify-between gap-2">
          <span className="text-muted shrink-0">时间偏移</span>
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() =>
                onUpdateDanmaku({
                  timeOffsetSec: Math.max(-10, Math.round(((danmakuSettings.timeOffsetSec ?? 0) - 0.5) * 10) / 10),
                })
              }
              className="px-2 py-0.5 rounded-full bg-chip text-muted hover:text-content text-[10px] tabular-nums"
            >
              -0.5s
            </button>
            <button
              type="button"
              onClick={() => onUpdateDanmaku({ timeOffsetSec: 0 })}
              className="px-2 py-0.5 rounded-full bg-chip text-content text-[10px] tabular-nums min-w-[44px] text-center"
              title="点击归零"
            >
              {(danmakuSettings.timeOffsetSec ?? 0) >= 0 ? '+' : ''}
              {(danmakuSettings.timeOffsetSec ?? 0).toFixed(1)}s
            </button>
            <button
              type="button"
              onClick={() =>
                onUpdateDanmaku({
                  timeOffsetSec: Math.min(10, Math.round(((danmakuSettings.timeOffsetSec ?? 0) + 0.5) * 10) / 10),
                })
              }
              className="px-2 py-0.5 rounded-full bg-chip text-muted hover:text-content text-[10px] tabular-nums"
            >
              +0.5s
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
          {[
            { key: 'blockScroll' as const, label: '屏蔽滚动' },
            { key: 'blockTop' as const, label: '屏蔽顶部' },
            { key: 'blockBottom' as const, label: '屏蔽底部' },
            { key: 'blockColor' as const, label: '只看纯白' },
          ].map((item) => {
            const activeItem = Boolean(danmakuSettings[item.key]);
            return (
              <button
                key={item.key}
                type="button"
                onClick={() => onUpdateDanmaku({ [item.key]: !activeItem })}
                className={cn(
                  'px-2 py-0.5 rounded-full text-[10px] transition-colors',
                  activeItem ? 'bg-accent text-on-accent' : 'bg-chip text-muted hover:text-content'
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
                  blockedWords: Array.from(new Set([...(danmakuSettings.blockedWords ?? []), word])),
                });
                setBlockedWordInput('');
              }
            }}
          />
        </div>
        {(danmakuSettings.blockedWords ?? []).length > 0 && (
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

        {/* 正则屏蔽规则 */}
        <div className="flex items-center gap-1.5">
          <input
            className="input flex-1 text-[11px] h-7 px-2.5 font-mono"
            placeholder="添加正则屏蔽（如 ^打卡|剧透.*），回车确认"
            value={blockedRegexInput}
            onChange={(e) => setBlockedRegexInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && blockedRegexInput.trim()) {
                e.preventDefault();
                const pattern = blockedRegexInput.trim();
                onUpdateDanmaku({
                  blockedRegexes: Array.from(new Set([...(danmakuSettings.blockedRegexes ?? []), pattern])),
                });
                setBlockedRegexInput('');
              }
            }}
          />
        </div>
        {(danmakuSettings.blockedRegexes ?? []).length > 0 && (
          <div className="flex flex-wrap gap-1">
            {(danmakuSettings.blockedRegexes ?? []).map((re) => (
              <button
                key={re}
                type="button"
                onClick={() =>
                  onUpdateDanmaku({
                    blockedRegexes: (danmakuSettings.blockedRegexes ?? []).filter((x) => x !== re),
                  })
                }
                className="px-2 py-0.5 rounded-full bg-chip text-[10px] font-mono text-muted hover:text-content"
                title="点击移除正则"
              >
                /{re}/ ×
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
              searchHint === 'no_catalog_provider' ? (
                <p className="text-[11px] leading-relaxed text-muted rounded-lg bg-surface border border-line/60 px-2.5 py-2">
                  {DANMAKU_NO_CATALOG_PROVIDER_HINT}
                </p>
              ) : (
                <p className="text-[10px] text-faint text-center py-2">暂无匹配剧集</p>
              )
            )}
          </div>
        </div>
      )}
    </div>
  );
}
