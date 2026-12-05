'use client';

import Link from 'next/link';
import { useLiveQuery } from 'dexie-react-hooks';
import { Header } from '@/components/header';
import { SiteFooter } from '@/components/site-footer';
import { SmartImage } from '@/components/smart-image';
import { Icon } from '@/components/icon';
import { db } from '@/lib/db';
import { useAppStore } from '@/lib/store';
import { buildWatchUrl } from '@/lib/utils';

export default function LibraryPage() {
  const historyList = useLiveQuery(() => db.history.orderBy('timestamp').reverse().limit(30).toArray(), [], []);
  const imageProxyMode = useAppStore((s) => s.imageProxyMode);
  const customImageProxy = useAppStore((s) => s.customImageProxy);

  return (
    <div className="min-h-screen flex flex-col">
      <Header />
      <main className="flex-1 max-w-[1160px] w-full mx-auto px-4 sm:px-6 lg:px-8 py-6 pb-24 md:pb-10 space-y-6">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h1 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-content">
              我的片库
            </h1>
            <p className="text-xs text-muted mt-1">
              本地观看记录与在看剧集（更多在看 / 想看 / 已看 / 影记画册将在下一阶段上线）
            </p>
          </div>
          <Link href="/discover" className="btn-ghost btn-sm">
            去分类找片
          </Link>
        </div>

        {historyList && historyList.length > 0 ? (
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-x-5 gap-y-7">
            {historyList.map((item) => (
              <Link
                key={item.id}
                href={buildWatchUrl({
                  sourceKey: item.sourceKey,
                  sourceUrl: item.sourceUrl,
                  vodId: item.vodId,
                  index: item.episodeIndex,
                  title: item.title,
                })}
                className="group block"
              >
                <div className="aspect-[2/3] rounded-[12px] overflow-hidden bg-chip shadow-[0_6px_20px_rgba(17,19,21,0.08)] group-hover:shadow-[0_12px_28px_rgba(17,19,21,0.14)] group-hover:-translate-y-0.5 transition-all">
                  {item.pic ? (
                    <SmartImage
                      url={item.pic}
                      mode={imageProxyMode}
                      customProxy={customImageProxy}
                      alt={item.title}
                      className="w-full h-full object-cover"
                    />
                  ) : (
                    <div className="w-full h-full flex items-center justify-center text-faint">
                      <Icon name="playSolid" className="w-8 h-8 opacity-40" />
                    </div>
                  )}
                </div>
                <div className="mt-2 flex items-baseline justify-between gap-2">
                  <span className="text-sm font-medium text-content truncate">{item.title}</span>
                  <span className="text-xs text-muted tabular-nums shrink-0">
                    第 {String(item.episodeIndex + 1).padStart(2, '0')} 集
                  </span>
                </div>
              </Link>
            ))}
          </div>
        ) : (
          <div className="rounded-2xl bg-surface border border-line/80 p-12 text-center">
            <Icon name="clock" className="w-8 h-8 mx-auto text-faint mb-3" />
            <p className="text-sm font-medium text-content">片库暂无观看记录</p>
            <p className="text-xs text-muted mt-1 mb-4">播放任意影片或剧集后会自动沉淀到这里</p>
            <Link href="/discover" className="btn-primary btn-sm">
              浏览分类与本周更新
            </Link>
          </div>
        )}
      </main>
      <SiteFooter />
    </div>
  );
}
