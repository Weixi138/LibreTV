'use client';

import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { usePathname } from 'next/navigation';
import { AnimatePresence, motion } from 'framer-motion';
import type { AnnouncementItem } from '@/lib/types';
import { useAuth } from './auth';
import { Icon } from './icon';
import { SpringDialog, EASE_GALLERY } from './motion';
import { cn } from '@/lib/utils';

const READ_STORAGE_KEY = 'libretv-ann-read';
const SNOOZE_STORAGE_KEY = 'libretv-ann-snooze-until';
const BANNER_DISMISS_KEY = 'libretv-ann-banner-dismissed';

const LEVEL_BADGE: Record<AnnouncementItem['level'], { label: string; className: string }> = {
  info: { label: '信息', className: 'bg-info/12 text-info' },
  update: { label: '更新', className: 'bg-rating/15 text-rating' },
  warning: { label: '警示', className: 'bg-danger/12 text-danger' },
};

function readMap(): Record<string, number> {
  if (typeof window === 'undefined') return {};
  try {
    const raw = localStorage.getItem(READ_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, number>) : {};
  } catch {
    return {};
  }
}

function writeReadMap(map: Record<string, number>) {
  try {
    localStorage.setItem(READ_STORAGE_KEY, JSON.stringify(map));
  } catch {
    // ignore storage quota errors
  }
}

function isSnoozedToday(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    const raw = localStorage.getItem(SNOOZE_STORAGE_KEY);
    const ts = raw ? Number(raw) : 0;
    return Number.isFinite(ts) && ts > Date.now();
  } catch {
    return false;
  }
}

function snoozeUntilEndOfDay() {
  try {
    const end = new Date();
    end.setHours(23, 59, 59, 999);
    localStorage.setItem(SNOOZE_STORAGE_KEY, String(end.getTime()));
  } catch {
    // ignore
  }
}

/** 安全渲染多行纯文本并识别 http(s) 链接 */
function renderAnnouncementContent(content: string): ReactNode {
  const lines = content.split(/\r?\n/).filter((line) => line.trim().length > 0);
  const urlRegex = /(https?:\/\/[^\s]+)/g;

  return (
    <div className="space-y-1.5 text-sm text-muted leading-relaxed">
      {lines.map((line, i) => {
        const parts = line.split(urlRegex);
        return (
          <p key={i} className="break-words">
            {parts.map((part, idx) =>
              /^https?:\/\//i.test(part) ? (
                <a
                  key={idx}
                  href={part}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-content underline underline-offset-2 hover:opacity-80"
                >
                  {part}
                </a>
              ) : (
                <span key={idx}>{part}</span>
              )
            )}
          </p>
        );
      })}
    </div>
  );
}

/** 公告中心弹窗：查看全部生效公告历史 */
export function AnnouncementCenterModal({
  open,
  onClose,
  announcements,
  unreadIds,
  onMarkAllRead,
}: {
  open: boolean;
  onClose: () => void;
  announcements: AnnouncementItem[];
  unreadIds: Set<string>;
  onMarkAllRead: () => void;
}) {
  return (
    <SpringDialog open={open} onClose={onClose} className="max-w-lg p-5 sm:p-6" ariaLabel="站点公告中心">
      <div className="flex items-center justify-between gap-3 pb-3 border-b border-line/80">
        <div className="flex items-center gap-2">
          <Icon name="bell" className="w-4 h-4 text-content" />
          <h2 className="text-base font-semibold text-content">站点公告中心</h2>
          {unreadIds.size > 0 && (
            <span className="px-2 py-0.5 rounded-full bg-danger/12 text-danger text-[11px] font-medium tabular-nums">
              {unreadIds.size} 条未读
            </span>
          )}
        </div>
        <div className="flex items-center gap-2">
          {unreadIds.size > 0 && (
            <button type="button" onClick={onMarkAllRead} className="btn-ghost btn-sm text-xs">
              全部已读
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            aria-label="关闭公告中心"
            className="p-1.5 rounded-full text-muted hover:text-content hover:bg-hover transition-colors"
          >
            <Icon name="close" className="w-4 h-4" />
          </button>
        </div>
      </div>

      <div className="mt-4 max-h-[60vh] overflow-y-auto scrollbar-thin space-y-3 pr-1">
        {announcements.length === 0 ? (
          <div className="py-10 text-center text-sm text-muted">暂无生效中的站点公告</div>
        ) : (
          announcements.map((item) => {
            const badge = LEVEL_BADGE[item.level];
            const isUnread = unreadIds.has(item.id);
            return (
              <article
                key={item.id}
                className={cn(
                  'rounded-xl border p-4 space-y-2 transition-colors',
                  isUnread ? 'border-accent/25 bg-page/70' : 'border-line/80 bg-surface'
                )}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className={cn('px-2 py-0.5 rounded-full text-[11px] font-medium', badge.className)}>
                      {badge.label}
                    </span>
                    <h3 className="text-sm font-semibold text-content">{item.title}</h3>
                    {item.versionTag && (
                      <span className="px-2 py-0.5 rounded-full bg-chip text-muted text-[11px] tabular-nums">
                        {item.versionTag}
                      </span>
                    )}
                    {item.pinned && (
                      <span className="px-2 py-0.5 rounded-full bg-accent text-on-accent text-[10px]">
                        置顶
                      </span>
                    )}
                  </div>
                  {isUnread && <span className="w-2 h-2 rounded-full bg-danger shrink-0" aria-label="未读" />}
                </div>
                {renderAnnouncementContent(item.content)}
                <div className="text-[11px] text-faint tabular-nums pt-0.5">
                  更新于 {new Date(item.updatedAt).toLocaleDateString('zh-CN')}
                </div>
              </article>
            );
          })
        )}
      </div>
    </SpringDialog>
  );
}

/** Header 右侧线性铃铛按钮（有未读公告时显示柔和红点） */
export function AnnouncementBellButton() {
  const { announcements } = useAuth();
  const [readVersion, setReadVersion] = useState(0);
  const [open, setOpen] = useState(false);

  const readMapState = useMemo(() => {
    void readVersion;
    return readMap();
  }, [readVersion]);

  const unreadIds = useMemo(() => {
    const set = new Set<string>();
    for (const item of announcements) {
      if ((readMapState[item.id] ?? 0) < item.updatedAt) {
        set.add(item.id);
      }
    }
    return set;
  }, [announcements, readMapState]);

  const markAllRead = useCallback(() => {
    const next = readMap();
    for (const item of announcements) {
      next[item.id] = item.updatedAt;
    }
    writeReadMap(next);
    setReadVersion((v) => v + 1);
  }, [announcements]);

  const handleOpen = () => {
    setOpen(true);
  };

  if (announcements.length === 0) return null;

  return (
    <>
      <button
        type="button"
        onClick={handleOpen}
        title="站点公告"
        aria-label={unreadIds.size > 0 ? `站点公告（${unreadIds.size} 条未读）` : '站点公告'}
        className="relative p-2 rounded-full text-muted hover:text-content hover:bg-hover transition-colors"
      >
        <Icon name="bell" className="w-5 h-5" />
        {unreadIds.size > 0 && (
          <span
            aria-hidden
            className="absolute top-1.5 right-1.5 w-2 h-2 rounded-full bg-danger ring-2 ring-surface"
          />
        )}
      </button>
      <AnnouncementCenterModal
        open={open}
        onClose={() => {
          setOpen(false);
          markAllRead();
        }}
        announcements={announcements}
        unreadIds={unreadIds}
        onMarkAllRead={markAllRead}
      />
    </>
  );
}

/**
 * 公告系统 2.0 前台入口：
 * 1. 顶部悬浮磨砂玻璃公告条（多条每 6 秒柔和轮播，带小圆点指示与点击展开详情）
 * 2. 首页首次/更新弹窗公告（displayMode 为 modal 或 both 且未读时优雅弹出）
 */
export function SiteAnnouncement() {
  const { announcements } = useAuth();
  const pathname = usePathname();
  const [bannerIndex, setBannerIndex] = useState(0);
  const [paused, setPaused] = useState(false);
  const [bannerDismissedSig, setBannerDismissedSig] = useState('');
  const [centerOpen, setCenterOpen] = useState(false);
  const [readVersion, setReadVersion] = useState(0);
  const [snoozed, setSnoozed] = useState(false);

  useEffect(() => {
    setSnoozed(isSnoozedToday());
    try {
      setBannerDismissedSig(sessionStorage.getItem(BANNER_DISMISS_KEY) || '');
    } catch {
      // ignore
    }
  }, []);

  const bannerItems = useMemo(
    () => announcements.filter((a) => a.displayMode === 'banner' || a.displayMode === 'both'),
    [announcements]
  );

  const bannerSignature = useMemo(
    () => bannerItems.map((a) => `${a.id}:${a.updatedAt}`).join('|'),
    [bannerItems]
  );

  useEffect(() => {
    setBannerIndex(0);
  }, [bannerSignature]);

  useEffect(() => {
    if (bannerItems.length <= 1 || paused) return;
    if (typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      return;
    }
    const timer = window.setInterval(() => {
      setBannerIndex((prev) => (prev + 1) % bannerItems.length);
    }, 6000);
    return () => window.clearInterval(timer);
  }, [bannerItems.length, paused]);

  const readMapState = useMemo(() => {
    void readVersion;
    return readMap();
  }, [readVersion]);

  const unreadIds = useMemo(() => {
    const set = new Set<string>();
    for (const item of announcements) {
      if ((readMapState[item.id] ?? 0) < item.updatedAt) {
        set.add(item.id);
      }
    }
    return set;
  }, [announcements, readMapState]);

  const activeModalItem = useMemo(() => {
    if (pathname !== '/' || snoozed) return null;
    return (
      announcements.find(
        (a) =>
          (a.displayMode === 'modal' || a.displayMode === 'both') &&
          (readMapState[a.id] ?? 0) < a.updatedAt
      ) ?? null
    );
  }, [announcements, pathname, snoozed, readMapState]);

  const markRead = useCallback((item: AnnouncementItem) => {
    const next = readMap();
    next[item.id] = item.updatedAt;
    writeReadMap(next);
    setReadVersion((v) => v + 1);
  }, []);

  const markAllRead = useCallback(() => {
    const next = readMap();
    for (const item of announcements) {
      next[item.id] = item.updatedAt;
    }
    writeReadMap(next);
    setReadVersion((v) => v + 1);
  }, [announcements]);

  const dismissBanner = () => {
    setBannerDismissedSig(bannerSignature);
    try {
      sessionStorage.setItem(BANNER_DISMISS_KEY, bannerSignature);
    } catch {
      // ignore
    }
  };

  const showBanner = bannerItems.length > 0 && bannerDismissedSig !== bannerSignature;
  const currentBanner = bannerItems[bannerIndex % Math.max(1, bannerItems.length)];

  return (
    <>
      {showBanner && currentBanner && (
        <div
          className="mx-auto max-w-[1160px] w-full px-3 sm:px-4 pt-3"
          onMouseEnter={() => setPaused(true)}
          onMouseLeave={() => setPaused(false)}
        >
          <div
            role="status"
            className="floating-nav-glass rounded-full px-3.5 sm:px-4 py-1.5 flex items-center justify-between gap-3 text-xs"
          >
            <button
              type="button"
              onClick={() => setCenterOpen(true)}
              className="flex items-center gap-2 min-w-0 flex-1 text-left focus-visible:outline-none"
            >
              <span
                className={cn(
                  'px-2 py-0.5 rounded-full text-[10px] font-medium shrink-0',
                  LEVEL_BADGE[currentBanner.level].className
                )}
              >
                {LEVEL_BADGE[currentBanner.level].label}
              </span>
              <AnimatePresence mode="wait" initial={false}>
                <motion.span
                  key={`${currentBanner.id}-${currentBanner.updatedAt}`}
                  initial={{ opacity: 0, y: 4 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -4 }}
                  transition={{ duration: 0.22, ease: EASE_GALLERY }}
                  className="truncate text-content font-medium"
                >
                  {currentBanner.title}
                  <span className="text-muted font-normal ml-2 hidden sm:inline">
                    {currentBanner.content.split(/\r?\n/)[0]}
                  </span>
                </motion.span>
              </AnimatePresence>
            </button>

            <div className="flex items-center gap-2 shrink-0">
              {bannerItems.length > 1 && (
                <div className="hidden sm:flex items-center gap-1">
                  {bannerItems.map((item, idx) => (
                    <button
                      key={item.id}
                      type="button"
                      aria-label={`切换到第 ${idx + 1} 条公告`}
                      onClick={() => setBannerIndex(idx)}
                      className={cn(
                        'rounded-full transition-all',
                        idx === bannerIndex ? 'w-3 h-1.5 bg-content' : 'w-1.5 h-1.5 bg-content/25'
                      )}
                    />
                  ))}
                </div>
              )}
              <button
                type="button"
                onClick={dismissBanner}
                aria-label="关闭公告条"
                className="p-0.5 rounded-full text-muted hover:text-content hover:bg-hover transition-colors"
              >
                <Icon name="close" className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 首页首次 / 更新弹窗公告 */}
      <SpringDialog
        open={Boolean(activeModalItem)}
        onClose={() => {
          if (activeModalItem) markRead(activeModalItem);
        }}
        className="max-w-md p-6"
        ariaLabel={activeModalItem?.title || '站点公告'}
      >
        {activeModalItem && (
          <div className="space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div className="space-y-1.5">
                <div className="flex items-center gap-2">
                  <span
                    className={cn(
                      'px-2.5 py-0.5 rounded-full text-[11px] font-medium',
                      LEVEL_BADGE[activeModalItem.level].className
                    )}
                  >
                    {LEVEL_BADGE[activeModalItem.level].label}
                  </span>
                  {activeModalItem.versionTag && (
                    <span className="px-2.5 py-0.5 rounded-full bg-chip text-muted text-[11px] font-medium tabular-nums">
                      {activeModalItem.versionTag}
                    </span>
                  )}
                </div>
                <h2 className="text-xl font-bold text-content tracking-tight">{activeModalItem.title}</h2>
              </div>
              <button
                type="button"
                onClick={() => markRead(activeModalItem)}
                aria-label="关闭弹窗"
                className="p-1.5 rounded-full text-muted hover:text-content hover:bg-hover transition-colors"
              >
                <Icon name="close" className="w-4 h-4" />
              </button>
            </div>

            <div className="max-h-[45vh] overflow-y-auto scrollbar-thin pr-1">
              {renderAnnouncementContent(activeModalItem.content)}
            </div>

            <div className="flex items-center justify-end gap-2.5 pt-2">
              <button
                type="button"
                onClick={() => {
                  snoozeUntilEndOfDay();
                  setSnoozed(true);
                }}
                className="btn-ghost text-xs sm:text-sm"
              >
                今日不再提示
              </button>
              <button
                type="button"
                onClick={() => markRead(activeModalItem)}
                className="btn-primary text-xs sm:text-sm"
              >
                我知道了
              </button>
            </div>
          </div>
        )}
      </SpringDialog>

      <AnnouncementCenterModal
        open={centerOpen}
        onClose={() => {
          setCenterOpen(false);
          markAllRead();
        }}
        announcements={announcements}
        unreadIds={unreadIds}
        onMarkAllRead={markAllRead}
      />
    </>
  );
}
