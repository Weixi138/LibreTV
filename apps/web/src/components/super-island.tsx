'use client';

import { useRouter } from 'next/navigation';
import { useEffect } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { Icon, type IconName } from './icon';
import { useLiveActivityStore, type LiveActivityKind } from '@/lib/live-activity';
import { requestShowDownloadManager } from './download-manager';
import { SPRING_SNAPPY, TRANSITION_GALLERY } from './motion';
import { cn } from '@/lib/utils';

const KIND_ICON: Record<LiveActivityKind, IconName> = {
  download: 'download',
  update: 'bolt',
  ai: 'cpu',
  source: 'refresh',
  audio: 'playSolid',
  cast: 'link',
};

/**
 * 应用内超级岛（In-App HyperIsland）。
 * 手机端顶部居中悬浮胶囊；有实时活动时以物理弹簧形变为深墨黑胶囊，
 * 下载类显示环形百分比，其余显示状态图标与短文案；点击展开精简控制卡。
 * 尊重 prefers-reduced-motion（由全局 MotionConfig 控制）。
 */
export function SuperIsland() {
  const router = useRouter();
  const activity = useLiveActivityStore((s) => s.activity);
  const expanded = useLiveActivityStore((s) => s.expanded);
  const setExpanded = useLiveActivityStore((s) => s.setExpanded);
  const clearActivity = useLiveActivityStore((s) => s.clearActivity);

  useEffect(() => {
    if (!expanded) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setExpanded(false);
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [expanded, setExpanded]);

  // 超级岛激活时让顶部悬浮导航整体下移，避免胶囊与导航文字/图标重影。
  useEffect(() => {
    const root = document.documentElement;
    root.style.setProperty('--super-island-offset', activity ? '3.5rem' : '0px');
    return () => {
      root.style.removeProperty('--super-island-offset');
    };
  }, [activity]);

  const progress = Math.max(0, Math.min(100, Math.round(activity?.progress ?? 0)));
  const icon = activity ? KIND_ICON[activity.kind] : 'bolt';

  const runAction = () => {
    if (!activity) return;
    if (activity.actionUrl) {
      router.push(activity.actionUrl);
      clearActivity();
      return;
    }
    if (activity.kind === 'download') {
      requestShowDownloadManager();
      clearActivity();
      return;
    }
    setExpanded(false);
  };

  return (
    <div className="md:hidden fixed top-[max(0.5rem,env(safe-area-inset-top))] inset-x-3 z-[60] flex justify-center pointer-events-none">
      <AnimatePresence>
        {activity && (
          <motion.div
            key={activity.kind}
            layout
            initial={{ opacity: 0, y: -16, scale: 0.88 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -14, scale: 0.9 }}
            transition={SPRING_SNAPPY}
            role="status"
            aria-live="polite"
            className={cn(
              'pointer-events-auto bg-[#111315] text-white shadow-[0_12px_32px_rgba(17,19,21,0.32)]',
              'border border-white/12 overflow-hidden',
              expanded ? 'w-full max-w-sm rounded-3xl p-3.5' : 'rounded-full px-3.5 py-2'
            )}
          >
            <motion.button
              layout="position"
              type="button"
              onClick={() => setExpanded(!expanded)}
              aria-expanded={expanded}
              className="w-full flex items-center gap-2.5 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/50 rounded-full"
            >
              {activity.kind === 'download' ? (
                <span className="relative w-7 h-7 shrink-0 flex items-center justify-center">
                  <svg viewBox="0 0 36 36" className="w-7 h-7 -rotate-90" aria-hidden>
                    <circle cx="18" cy="18" r="15" fill="none" stroke="rgba(255,255,255,0.18)" strokeWidth="3" />
                    <circle
                      cx="18"
                      cy="18"
                      r="15"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="3"
                      strokeLinecap="round"
                      pathLength={100}
                      strokeDasharray={`${progress} 100`}
                    />
                  </svg>
                  <Icon name="download" className="absolute w-3.5 h-3.5" />
                </span>
              ) : (
                <span className="w-7 h-7 shrink-0 rounded-full bg-white/10 flex items-center justify-center">
                  <Icon name={icon} className="w-3.5 h-3.5" />
                </span>
              )}

              <span className="min-w-0 flex-1">
                <span className="block text-xs font-semibold truncate">{activity.title}</span>
                {activity.detail && !expanded && (
                  <span className="block text-[10px] text-white/60 truncate">{activity.detail}</span>
                )}
              </span>

              <span className="shrink-0 text-[10px] text-white/70 tabular-nums">
                {activity.kind === 'download'
                  ? `${progress}%`
                  : activity.kind === 'ai'
                    ? '思考中'
                    : '实时'}
              </span>
              <motion.span
                animate={{ rotate: expanded ? 180 : 0 }}
                transition={SPRING_SNAPPY}
                className="shrink-0 text-white/60 inline-flex"
              >
                <Icon name="chevronDown" className="w-3.5 h-3.5" />
              </motion.span>
            </motion.button>

            <AnimatePresence initial={false}>
              {expanded && (
                <motion.div
                  initial={{ opacity: 0, height: 0 }}
                  animate={{ opacity: 1, height: 'auto' }}
                  exit={{ opacity: 0, height: 0 }}
                  transition={TRANSITION_GALLERY}
                  className="overflow-hidden"
                >
                  <div className="mt-3 pt-3 border-t border-white/10 space-y-2.5">
                    {activity.detail && (
                      <p className="text-[11px] leading-relaxed text-white/60">{activity.detail}</p>
                    )}
                    {activity.kind === 'download' && (
                      <div className="h-1 rounded-full bg-white/15 overflow-hidden">
                        <div
                          className="h-full rounded-full bg-white transition-[width] duration-300"
                          style={{ width: `${progress}%` }}
                        />
                      </div>
                    )}
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={runAction}
                        className="flex-1 rounded-full bg-white text-[#111315] px-3 py-1.5 text-xs font-semibold hover:bg-white/90 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/60"
                      >
                        {activity.actionLabel || (activity.kind === 'download' ? '查看下载' : '完成')}
                      </button>
                      <button
                        type="button"
                        onClick={() => clearActivity()}
                        aria-label="关闭超级岛提示"
                        className="p-1.5 rounded-full text-white/60 hover:text-white hover:bg-white/10 transition-colors"
                      >
                        <Icon name="close" className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                </motion.div>
              )}
            </AnimatePresence>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
