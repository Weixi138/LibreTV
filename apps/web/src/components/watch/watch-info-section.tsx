'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Icon } from '@/components/icon';
import { useToast } from '@/components/toast';
import { sanitizeVodText } from '@libretv/shared/cms-parser';
import {
  addItemToCollection,
  upsertLibraryEntry,
  type CollectionEntry,
  type LibraryEntry,
  type LibraryStatus,
} from '@/lib/db';
import { findSeriesNeighbors, parsePeopleTags } from '@/lib/series-link';
import { scheduleSync } from '@/lib/sync-client';
import type { VideoInfo } from '@/lib/types';
import { buildWatchUrl, cn } from '@/lib/utils';

export interface WatchInfoSectionProps {
  videoTitle: string;
  sourceKey: string;
  sourceUrl?: string;
  vodId: string;
  episodesCount: number;
  currentIndex: number;
  profileId: string;
  info?: VideoInfo;
  libraryEntry?: LibraryEntry;
  collections: CollectionEntry[];
  colMenuOpen: boolean;
  setColMenuOpen: (v: boolean | ((prev: boolean) => boolean)) => void;
  seriesNeighbors: ReturnType<typeof findSeriesNeighbors>;
  onToggleLibrary: (status: LibraryStatus) => Promise<void>;
}

export function WatchInfoSection({
  videoTitle,
  sourceKey,
  sourceUrl,
  vodId,
  profileId,
  info,
  libraryEntry,
  collections,
  colMenuOpen,
  setColMenuOpen,
  seriesNeighbors,
  onToggleLibrary,
}: WatchInfoSectionProps) {
  const router = useRouter();
  const { toast } = useToast();
  const [descRevealed, setDescRevealed] = useState(false);

  // 兜底清洗：接口已清洗过，但本地缓存的旧详情/旧片库记录可能仍是原始富文本
  const desc = sanitizeVodText(info?.desc);
  const directors = parsePeopleTags(sanitizeVodText(info?.director));
  const actors = parsePeopleTags(sanitizeVodText(info?.actor));
  const antiSpoiler = Boolean(libraryEntry?.status === 'watching' && (libraryEntry.antiSpoiler ?? true));

  return (
    <section className="mt-4 rounded-2xl bg-surface border border-line/80 p-4 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          {(
            [
              { key: 'watching', label: '在看' },
              { key: 'wish', label: '想看' },
              { key: 'watched', label: '已看' },
            ] as { key: LibraryStatus; label: string }[]
          ).map((opt) => {
            const active = libraryEntry?.status === opt.key;
            return (
              <button
                key={opt.key}
                type="button"
                onClick={() => void onToggleLibrary(opt.key)}
                className={cn(
                  'px-3 py-1 rounded-full text-xs font-medium transition-colors',
                  active ? 'bg-accent text-on-accent' : 'bg-chip text-muted hover:text-content'
                )}
              >
                {active ? `✓ ${opt.label}` : opt.label}
              </button>
            );
          })}

          {vodId && (
            <div className="relative">
              <button
                type="button"
                onClick={() => setColMenuOpen((v) => !v)}
                className="px-3 py-1 rounded-full text-xs font-medium bg-chip text-muted hover:text-content transition-colors"
              >
                + 加入片单
              </button>
              {colMenuOpen && (
                <div className="absolute left-0 bottom-full mb-1.5 w-52 rounded-2xl bg-surface-raised border border-line shadow-xl p-2 z-20 space-y-1">
                  {collections.length > 0 ? (
                    collections.map((col) => (
                      <button
                        key={col.id}
                        type="button"
                        onClick={async () => {
                          await addItemToCollection(col.id, {
                            sourceKey,
                            sourceUrl,
                            vodId,
                            title: videoTitle,
                            pic: info?.cover,
                            typeName: info?.typeName,
                            year: info?.year,
                          });
                          scheduleSync(profileId);
                          setColMenuOpen(false);
                          toast(`已加入片单「${col.name}」`, 'success');
                        }}
                        className="w-full text-left px-2.5 py-1.5 rounded-lg text-xs hover:bg-hover truncate"
                      >
                        {col.name}
                      </button>
                    ))
                  ) : (
                    <div className="px-2 py-1.5 text-xs text-faint">请先在片库中新建片单</div>
                  )}
                </div>
              )}
            </div>
          )}
        </div>

        {libraryEntry?.status === 'watching' && (
          <button
            type="button"
            onClick={async () => {
              await upsertLibraryEntry({ ...libraryEntry, antiSpoiler: !antiSpoiler });
              scheduleSync(profileId);
              toast(!antiSpoiler ? '已开启剧透防火墙' : '已关闭剧透防火墙', 'info');
            }}
            className={cn(
              'px-2.5 py-1 rounded-full text-xs transition-colors',
              antiSpoiler ? 'bg-accent text-on-accent' : 'bg-chip text-muted hover:text-content'
            )}
          >
            {antiSpoiler ? '防剧透已开' : '防剧透已关'}
          </button>
        )}
      </div>

      {(directors.length > 0 || actors.length > 0) && (
        <div className="flex flex-wrap items-center gap-1.5 text-xs">
          {directors.map((d) => (
            <button
              key={`d-${d}`}
              type="button"
              onClick={() => router.push(`/?s=${encodeURIComponent(d)}`)}
              className="px-2.5 py-0.5 rounded-full bg-chip text-content hover:bg-hover transition-colors"
              title={`搜索导演「${d}」`}
            >
              导演 · {d}
            </button>
          ))}
          {actors.map((a) => (
            <button
              key={`a-${a}`}
              type="button"
              onClick={() => router.push(`/?s=${encodeURIComponent(a)}`)}
              className="px-2.5 py-0.5 rounded-full bg-chip text-muted hover:text-content hover:bg-hover transition-colors"
              title={`搜索主演「${a}」`}
            >
              {a}
            </button>
          ))}
        </div>
      )}

      {desc && (
        <p
          onClick={() => antiSpoiler && setDescRevealed((v) => !v)}
          className={cn(
            'text-xs text-muted leading-relaxed line-clamp-3 transition-all',
            antiSpoiler && !descRevealed && 'blur-[3px] hover:blur-none cursor-pointer select-none'
          )}
        >
          {desc}
        </p>
      )}

      {(seriesNeighbors.prev || seriesNeighbors.next) && (
        <div className="pt-2 border-t border-line/70 flex flex-wrap items-center gap-2 text-xs">
          <span className="text-faint">同系列串联：</span>
          {seriesNeighbors.prev && (
            <Link
              href={buildWatchUrl({
                sourceKey: seriesNeighbors.prev.sourceKey,
                sourceUrl: seriesNeighbors.prev.sourceUrl,
                vodId: seriesNeighbors.prev.vodId,
                index: 0,
                title: seriesNeighbors.prev.title,
              })}
              className="px-2.5 py-1 rounded-full bg-chip text-content hover:bg-hover"
            >
              ← 上一部：{seriesNeighbors.prev.title}
            </Link>
          )}
          {seriesNeighbors.next && (
            <Link
              href={buildWatchUrl({
                sourceKey: seriesNeighbors.next.sourceKey,
                sourceUrl: seriesNeighbors.next.sourceUrl,
                vodId: seriesNeighbors.next.vodId,
                index: 0,
                title: seriesNeighbors.next.title,
              })}
              className="px-2.5 py-1 rounded-full bg-accent text-on-accent"
            >
              下一部：{seriesNeighbors.next.title} →
            </Link>
          )}
        </div>
      )}
    </section>
  );
}

export function BackButton() {
  const router = useRouter();
  return (
    <button
      className="p-2 -ml-2 rounded-md text-muted hover:text-content hover:bg-hover transition-colors"
      onClick={() => {
        if (window.history.length > 1) router.back();
        else router.push('/');
      }}
      aria-label="返回"
    >
      <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7" />
      </svg>
    </button>
  );
}

/** 首页按钮：直达首页，避免从外链进入时逐级 back */
export function HomeButton() {
  return (
    <Link
      href="/"
      className="p-2 rounded-md text-muted hover:text-content hover:bg-hover transition-colors"
      aria-label="回首页"
      title="回首页"
    >
      <Icon name="home" className="w-5 h-5" />
    </Link>
  );
}
