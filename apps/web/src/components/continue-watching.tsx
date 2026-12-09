'use client';

import Link from 'next/link';
import { useLiveQuery } from 'dexie-react-hooks';
import { db, getProfileHistory, type HistoryEntry } from '@/lib/db';
import { useAppStore } from '@/lib/store';
import { useAuth } from './auth';
import { buildWatchUrl, cn, formatTime } from '@/lib/utils';
import { SmartImage } from './smart-image';
import { Icon } from './icon';
import { MotionCard } from './motion';

function formatProgressLabel(item: HistoryEntry): string {
  if (item.totalEpisodes > 1) {
    const ep = `第 ${String(item.episodeIndex + 1).padStart(2, '0')} 集`;
    if (item.duration > 0 && item.playbackPosition > 0 && item.duration > item.playbackPosition) {
      const remMin = Math.max(1, Math.ceil((item.duration - item.playbackPosition) / 60));
      return `${ep} 剩 ${remMin} 分钟`;
    }
    return ep;
  }
  if (item.playbackPosition > 0) {
    return formatTime(item.playbackPosition);
  }
  return '继续观看';
}

/** 首页「继续观看」横栏：订阅本地 IndexedDB 最近 3 条观看记录，无记录时整段不渲染 */
export function ContinueWatching() {
  const imageProxyMode = useAppStore((s) => s.imageProxyMode);
  const customImageProxy = useAppStore((s) => s.customImageProxy);

  const { user } = useAuth();
  const profileId = user?.id || 'single-admin';
  const items = useLiveQuery(
    () => getProfileHistory(3, profileId),
    [profileId]
  );

  if (!items || items.length === 0) {
    return null;
  }

  return (
    <section aria-label="继续观看" className="mb-10">
      <h2 className="text-lg font-semibold text-content mb-4">继续观看</h2>
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-5 sm:gap-6">
        {items.map((item, idx) => {
          const pct =
            item.duration > 0 && item.playbackPosition > 0
              ? Math.min(100, Math.max(4, Math.round((item.playbackPosition / item.duration) * 100)))
              : 0;

          return (
            <MotionCard key={item.id} index={idx}>
              <Link
                href={buildWatchUrl({
                  sourceKey: item.sourceKey,
                  vodId: item.vodId,
                  index: item.episodeIndex,
                  title: item.title,
                  sourceUrl: item.sourceUrl,
                })}
                onClick={() => {
                  void db.history.update(item.id, { timestamp: Date.now() }).catch(() => {});
                }}
                className="group block focus-visible:outline-none"
              >
                <div className="aspect-[16/9] rounded-[14px] overflow-hidden relative bg-chip shadow-[0_4px_16px_rgba(17,19,21,0.06)] transition-shadow duration-300 group-hover:shadow-[0_12px_28px_rgba(17,19,21,0.12)] group-focus-visible:ring-2 group-focus-visible:ring-accent/50">
                  {item.pic ? (
                    <SmartImage
                      url={item.pic}
                      mode={imageProxyMode}
                      customProxy={customImageProxy}
                      alt={item.title}
                      className="w-full h-full object-cover object-[50%_25%] transition-transform duration-300 group-hover:scale-[1.04]"
                    />
                  ) : (
                  <div className="w-full h-full flex items-center justify-center text-faint">
                    <Icon name="playSolid" className="w-8 h-8 opacity-40" />
                  </div>
                )}

                {/* 居中磨砂圆形播放标：卡片内小角标改半透明纯色底，避免每张卡片各开一层 backdrop-blur */}
                <span
                  aria-hidden
                  className={cn(
                    'absolute inset-0 m-auto w-10 h-10 rounded-full bg-white/85 dark:bg-black/70 text-[#111315] dark:text-white flex items-center justify-center shadow-sm transition-opacity duration-200',
                    idx === 0 ? 'opacity-90' : 'opacity-0 group-hover:opacity-100'
                  )}
                >
                  <Icon name="playSolid" className="w-4 h-4 translate-x-[1px]" />
                </span>

                {/* 底边内嵌细进度条 */}
                {pct > 0 && (
                  <div className="absolute bottom-2.5 inset-x-3 h-1 rounded-full bg-black/35 overflow-hidden">
                    <div
                      className="h-full bg-[#111315]/90 dark:bg-white/90 rounded-full"
                      style={{ width: `${pct}%` }}
                    />
                  </div>
                )}
              </div>

              <div className="mt-2.5 flex items-baseline justify-between gap-3 px-0.5">
                <span className="text-sm font-semibold text-content truncate">{item.title}</span>
                <span className="text-xs text-muted tabular-nums shrink-0">
                  {formatProgressLabel(item)}
                </span>
              </div>
            </Link>
            </MotionCard>
          );
        })}
      </div>
    </section>
  );
}
