'use client';

import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { motion } from 'framer-motion';
import { ThemeToggle, useTheme } from './theme';
import { SPRING_SNAPPY } from './motion';
import { SourceManagerDrawer } from './source-manager';
import { HistoryPanel } from './history-panel';
import { requestShowDownloadManager } from './download-manager';
import { Icon, type IconName } from './icon';
import { SearchHistoryDropdown, useSearchHistory } from './search-history';
import { UserMenu } from './user-menu';
import { openCommandPalette } from './command-palette';
import { useAppStore } from '@/lib/store';
import { useAuth } from './auth';
import { SiteAnnouncement, AnnouncementBellButton } from './site-chrome';
import { cn } from '@/lib/utils';
import { MEDIA_CATEGORIES, MEDIA_CATEGORY_LABELS, type MediaCategory } from '@libretv/shared';

const NAV_ITEMS: Array<{ href: string; label: string; icon: IconName; desktopOnly?: boolean }> = [
  { href: '/', label: '发现', icon: 'home' },
  { href: '/discover', label: '分类', icon: 'filter' },
  { href: '/weekly', label: '本周更新', icon: 'calendar', desktopOnly: true },
  { href: '/anime', label: '动漫', icon: 'tv' },
  { href: '/shorts', label: '短剧', icon: 'playSolid', desktopOnly: true },
  { href: '/library', label: '片库', icon: 'clock' },
  { href: '/live', label: '直播', icon: 'bolt', desktopOnly: true },
];

/** 手机端底部 Dock 固定 5 项等分，其余入口收进「更多」浮层 */
const MOBILE_DOCK_ITEMS: Array<{ href: string; label: string; icon: IconName }> = [
  { href: '/', label: '发现', icon: 'home' },
  { href: '/discover', label: '分类', icon: 'filter' },
  { href: '/anime', label: '动漫', icon: 'tv' },
  { href: '/library', label: '片库', icon: 'clock' },
];

const MORE_NAV_ITEMS: Array<{ href: string; label: string; icon: IconName }> = [
  { href: '/weekly', label: '本周更新', icon: 'calendar' },
  { href: '/shorts', label: '短剧', icon: 'playSolid' },
  { href: '/live', label: '直播', icon: 'bolt' },
];

/**
 * 全端悬浮液态玻璃导航栏（v5）：
 * - PC / 平板：顶部居中悬浮液态玻璃胶囊（发现 / 分类 / 短剧 / 片库 / 直播 + 竖线 + 搜索胶囊 ⌘K + 工具图标）
 * - 手机端：顶部紧凑悬浮胶囊 + 底部悬浮主导航 Dock（safe-area-inset-bottom）
 */
export function Header({
  showSearch = true,
  initialQuery,
}: {
  /** 保留兼容旧调用方，v5 全站顶栏均常驻内嵌搜索 */
  showSearch?: boolean;
  /** 由首页传入当前 URL 搜索词，避免在非 Suspense 页面调用 useSearchParams */
  initialQuery?: string;
}) {
  void showSearch;
  const router = useRouter();
  const pathname = usePathname();
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [query, setQuery] = useState(initialQuery ?? '');
  const [searchScope, setSearchScope] = useState<MediaCategory | 'all'>('all');
  const [aiAggregate, setAiAggregate] = useState(false);
  const [isMac, setIsMac] = useState(false);
  const [mobileMoreOpen, setMobileMoreOpen] = useState(false);
  const incognitoMode = useAppStore((s) => s.incognitoMode);
  const updateSettings = useAppStore((s) => s.updateSettings);
  const { siteConfig } = useAuth();
  const { resolved: resolvedTheme, setTheme } = useTheme();
  const desktopInputRef = useRef<HTMLInputElement>(null);

  const searchHistory = useSearchHistory(query);

  useEffect(() => {
    if (initialQuery !== undefined) {
      setQuery(initialQuery);
    }
  }, [initialQuery]);

  useEffect(() => {
    setIsMac(/Mac|iPhone|iPad|iPod/i.test(navigator.platform || navigator.userAgent));
  }, []);

  // 响应命令板发出的打开设置 / 历史抽屉事件
  useEffect(() => {
    const onOpenSettings = () => setSettingsOpen(true);
    const onOpenHistory = () => setHistoryOpen(true);
    window.addEventListener('libretv:open-settings', onOpenSettings);
    window.addEventListener('libretv:open-history', onOpenHistory);
    return () => {
      window.removeEventListener('libretv:open-settings', onOpenSettings);
      window.removeEventListener('libretv:open-history', onOpenHistory);
    };
  }, []);

  const submitSearch = (text: string) => {
    const q = text.trim().slice(0, 100);
    if (!q) return;
    searchHistory.close();
    const params = new URLSearchParams({ s: q });
    if (searchScope !== 'all') params.set('scope', searchScope);
    if (aiAggregate) params.set('ai', '1');
    router.push(`/?${params.toString()}`, { scroll: false });
    searchHistory.record(q);
  };

  const pickHistory = (text: string) => {
    setQuery(text);
    submitSearch(text);
  };

  return (
    <>
      <SiteAnnouncement />
      <header className="site-header sticky top-[max(0.75rem,env(safe-area-inset-top))] sm:top-5 z-40 px-3 sm:px-4 pointer-events-none">
        <div className="pointer-events-auto mx-auto max-w-[1160px] h-[52px] sm:h-[54px] px-2.5 sm:px-4 rounded-full floating-nav-glass flex items-center gap-1.5 sm:gap-2.5">
          {/* 品牌标识：手机端只保留紧凑图标，把宽度让给搜索与头像 */}
          <Link
            href="/"
            onClick={() => setQuery('')}
            aria-label={`${siteConfig?.siteName || 'LibreTV'} 首页`}
            className="flex items-center gap-2 shrink-0 pl-0.5 pr-1 text-content hover:opacity-80 transition-opacity"
          >
            {siteConfig?.logoUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={siteConfig.logoUrl} alt="" className="w-[18px] h-[18px] rounded-[4px] object-cover shrink-0" />
            ) : (
              <Icon name="playSolid" className="w-[18px] h-[18px] shrink-0" />
            )}
            <span className="hidden md:inline font-brand font-bold tracking-tight text-[15px]">
              {siteConfig?.siteName || 'LibreTV'}
            </span>
          </Link>

          {/* 桌面端 & 平板端主导航（平板收起低频入口，避免 768px 溢出） */}
          <nav className="hidden md:flex items-center gap-0.5 lg:gap-0.5 shrink-0" aria-label="主导航">
            {NAV_ITEMS.map((item) => {
              const active =
                item.href === '/'
                  ? pathname === '/' && !historyOpen && !settingsOpen
                  : pathname.startsWith(item.href);
              return (
                <HeaderLink
                  key={item.href}
                  href={item.href}
                  active={active}
                  className={item.desktopOnly ? 'hidden lg:inline-flex' : undefined}
                >
                  {item.label}
                </HeaderLink>
              );
            })}
          </nav>

          {/* 分隔竖线 */}
          <span className="hidden md:block h-4 w-px bg-line mx-0.5 shrink-0" aria-hidden />

          {/* 搜前快捷范围选择与 AI 聚合搜 */}
          <div className="hidden lg:flex items-center gap-1.5 shrink-0">
            <select
              aria-label="搜索范围"
              value={searchScope}
              onChange={(e) => setSearchScope(e.target.value as MediaCategory | 'all')}
              className="h-8 rounded-full bg-chip/70 px-2 text-[11px] text-muted focus:outline-none"
            >
              <option value="all">全部范围</option>
              {MEDIA_CATEGORIES.map((category) => (
                <option key={category} value={category}>{MEDIA_CATEGORY_LABELS[category]}</option>
              ))}
            </select>
            <button
              type="button"
              onClick={() => setAiAggregate((v) => !v)}
              title="AI 聚合搜：按语义解析片名与别名并路由多源"
              className={cn(
                'h-8 px-2.5 rounded-full text-[11px] font-medium transition-colors',
                aiAggregate ? 'bg-accent text-on-accent' : 'bg-chip/70 text-muted hover:text-content'
              )}
            >
              AI 聚合搜
            </button>
          </div>

          {/* 桌面端 & 平板端内嵌搜索胶囊 */}
          <form
            className="hidden md:block flex-1 min-w-[100px] max-w-[160px] lg:max-w-[220px]"
            onSubmit={(e) => {
              e.preventDefault();
              submitSearch(query);
            }}
          >
            <div ref={searchHistory.containerRef} className="relative">
              <div className="rounded-full bg-chip/80 hover:bg-chip focus-within:bg-surface focus-within:ring-1 focus-within:ring-content/15 px-3 h-9 flex items-center gap-2 transition-colors">
                <Icon name="search" className="w-4 h-4 text-faint shrink-0" />
                <input
                  ref={desktopInputRef}
                  className="w-full min-w-0 bg-transparent text-sm text-content placeholder:text-faint focus:outline-none"
                  aria-label="搜索影片、剧集"
                  placeholder="搜索影片、剧集..."
                  value={query}
                  maxLength={100}
                  onChange={(e) => {
                    setQuery(e.target.value);
                    searchHistory.resetActive();
                  }}
                  onFocus={searchHistory.onFocus}
                  onKeyDown={(e) => searchHistory.onKeyDown(e, pickHistory)}
                  role="combobox"
                  aria-expanded={searchHistory.visible}
                  aria-controls="header-search-history"
                  aria-autocomplete="list"
                  aria-activedescendant={
                    searchHistory.visible && searchHistory.activeIndex >= 0
                      ? `header-search-history-${searchHistory.activeIndex}`
                      : undefined
                  }
                />
                {query ? (
                  <button
                    type="button"
                    aria-label="清空搜索"
                    onClick={() => {
                      setQuery('');
                      desktopInputRef.current?.focus();
                    }}
                    className="p-0.5 rounded-full text-faint hover:text-content transition-colors shrink-0"
                  >
                    <Icon name="close" className="w-3.5 h-3.5" />
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => openCommandPalette(query)}
                    title="唤起全局 AI 命令板 (⌘K / Ctrl+K)"
                    className="hidden lg:inline-flex items-center px-1.5 py-0.5 text-[11px] font-sans text-faint hover:text-content bg-surface/80 border border-line rounded-md shrink-0 transition-colors"
                  >
                    {isMac ? '⌘K' : 'Ctrl K'}
                  </button>
                )}
              </div>
              {searchHistory.visible && (
                <SearchHistoryDropdown
                  id="header-search-history"
                  matches={searchHistory.matches}
                  activeIndex={searchHistory.activeIndex}
                  onPick={pickHistory}
                  onRemove={searchHistory.remove}
                  onClearAll={searchHistory.clearAll}
                />
              )}
            </div>
          </form>

          {/* 桌面端右侧工具图标群 */}
          <div className="hidden md:flex items-center gap-0.5 ml-auto shrink-0">
            <IconButton label="全局命令板 (⌘K)" onClick={() => openCommandPalette(query)} className="hidden lg:inline-flex">
              <Icon name="cpu" />
            </IconButton>
            <IconButton
              label={incognitoMode ? '关闭无痕观影' : '开启无痕观影'}
              active={incognitoMode}
              onClick={() => updateSettings({ incognitoMode: !incognitoMode })}
              className="hidden lg:inline-flex"
            >
              <Icon name={incognitoMode ? 'eyeOff' : 'eye'} />
            </IconButton>
            <ThemeToggle />
            <AnnouncementBellButton />
            <IconButton label="观看历史" onClick={() => setHistoryOpen(true)} className="hidden lg:inline-flex">
              <Icon name="clock" />
            </IconButton>
            <IconButton label="下载管理" onClick={requestShowDownloadManager} className="hidden lg:inline-flex">
              <Icon name="download" />
            </IconButton>
            <IconButton label="设置" onClick={() => setSettingsOpen(true)}>
              <Icon name="gear" />
            </IconButton>
            <UserMenu onOpenSettings={() => setSettingsOpen(true)} />
          </div>

          {/* 移动端一体化搜索触发胶囊：不再塞 select / AI 按钮，点击直接拉起全局命令板 */}
          <button
            type="button"
            aria-label="搜索影片或唤起命令板"
            onClick={() => openCommandPalette(query)}
            className="md:hidden flex-1 min-w-0 h-8 rounded-full bg-chip/80 hover:bg-chip px-2.5 flex items-center gap-1.5 text-left transition-colors"
          >
            <Icon name="search" className="w-3.5 h-3.5 text-faint shrink-0" />
            <span className="flex-1 min-w-0 truncate text-[12px] text-faint">搜索影片</span>
            <span className="hidden min-[400px]:inline-flex items-center rounded-md border border-line bg-surface/80 px-1 py-0.5 text-[10px] font-sans text-faint shrink-0">
              {isMac ? '⌘K' : 'Ctrl K'}
            </span>
          </button>

          {/* 移动端右侧：最多 3 个紧凑图标（公告 / 主题 / 头像），其余入口折叠进底部「更多」 */}
          <div className="md:hidden flex items-center gap-0.5 shrink-0">
            <AnnouncementBellButton />
            <ThemeToggle />
            <UserMenu onOpenSettings={() => setSettingsOpen(true)} />
          </div>
        </div>
      </header>

      {/* 手机端底部悬浮液态玻璃主导航 Dock：固定 5 项等分，其余入口收进「更多」 */}
      <nav
        aria-label="移动端主导航"
        className="md:hidden fixed bottom-[max(0.85rem,env(safe-area-inset-bottom))] inset-x-3 mx-auto max-w-[400px] z-40 rounded-full floating-nav-glass px-1.5 py-1.5 flex items-center gap-0.5"
      >
        {MOBILE_DOCK_ITEMS.map((item) => {
          const active = item.href === '/' ? pathname === '/' : pathname.startsWith(item.href);
          return (
            <Link
              key={item.href}
              href={item.href}
              className={cn(
                'relative flex-1 min-w-0 flex items-center justify-center gap-1 py-1.5 px-1 rounded-full text-[11px] font-medium transition-colors whitespace-nowrap',
                active ? 'text-on-accent' : 'text-muted hover:text-content'
              )}
            >
              {active && (
                <motion.span
                  layoutId="mobile-dock-pill"
                  transition={SPRING_SNAPPY}
                  aria-hidden
                  className="absolute inset-0 rounded-full bg-accent shadow-sm"
                />
              )}
              <Icon name={item.icon} className="relative z-10 w-3.5 h-3.5 shrink-0" />
              <span className="relative z-10">{item.label}</span>
            </Link>
          );
        })}
        {(() => {
          const active = mobileMoreOpen || MORE_NAV_ITEMS.some((item) => pathname.startsWith(item.href));
          return (
            <button
              type="button"
              aria-expanded={mobileMoreOpen}
              aria-label="更多导航入口"
              onClick={() => setMobileMoreOpen((v) => !v)}
              className={cn(
                'relative flex-1 min-w-0 flex items-center justify-center gap-1 py-1.5 px-1 rounded-full text-[11px] font-medium transition-colors whitespace-nowrap',
                active ? 'text-on-accent' : 'text-muted hover:text-content'
              )}
            >
              {active && (
                <motion.span
                  layoutId="mobile-dock-pill"
                  transition={SPRING_SNAPPY}
                  aria-hidden
                  className="absolute inset-0 rounded-full bg-accent shadow-sm"
                />
              )}
              <Icon name="menu" className="relative z-10 w-3.5 h-3.5 shrink-0" />
              <span className="relative z-10">更多</span>
            </button>
          );
        })()}
      </nav>

      {/* 「更多」浮层：本周更新 / 短剧 / 直播 / 无痕 / 亮暗 / 设置 */}
      {mobileMoreOpen && (
        <div className="md:hidden fixed bottom-[calc(4.9rem+env(safe-area-inset-bottom))] inset-x-6 mx-auto max-w-[260px] z-50 rounded-2xl bg-surface-raised border border-line shadow-[0_16px_48px_rgba(17,19,21,0.18)] p-1.5 space-y-0.5 animate-fade-in">
          {MORE_NAV_ITEMS.map((item) => (
            <Link
              key={item.href}
              href={item.href}
              onClick={() => setMobileMoreOpen(false)}
              className="flex items-center gap-2.5 px-3 py-2 rounded-xl text-xs text-content hover:bg-hover transition-colors"
            >
              <Icon name={item.icon} className="w-4 h-4 shrink-0" />
              <span className="flex-1">{item.label}</span>
            </Link>
          ))}
          <span className="block h-px bg-line mx-2 my-1" aria-hidden />
          <button
            type="button"
            onClick={() => {
              updateSettings({ incognitoMode: !incognitoMode });
              setMobileMoreOpen(false);
            }}
            className="w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-xs text-content hover:bg-hover transition-colors"
          >
            <Icon name={incognitoMode ? 'eyeOff' : 'eye'} className="w-4 h-4 shrink-0" />
            <span className="flex-1 text-left">{incognitoMode ? '关闭无痕模式' : '无痕模式'}</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setTheme(resolvedTheme === 'dark' ? 'light' : 'dark');
              setMobileMoreOpen(false);
            }}
            className="w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-xs text-content hover:bg-hover transition-colors"
          >
            <Icon name="moon" className="w-4 h-4 shrink-0" />
            <span className="flex-1 text-left">{resolvedTheme === 'dark' ? '切换为浅色' : '切换为深色'}</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setSettingsOpen(true);
              setMobileMoreOpen(false);
            }}
            className="w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-xs text-content hover:bg-hover transition-colors"
          >
            <Icon name="gear" className="w-4 h-4 shrink-0" />
            <span className="flex-1 text-left">设置</span>
          </button>
        </div>
      )}

      <SourceManagerDrawer open={settingsOpen} onClose={() => setSettingsOpen(false)} />
      <HistoryPanel open={historyOpen} onClose={() => setHistoryOpen(false)} />    </>
  );
}

function HeaderLink({
  href,
  active,
  children,
  className,
}: {
  href: string;
  active: boolean;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <Link
      href={href}
      className={cn(
        'relative inline-flex px-3 py-1.5 rounded-full text-sm font-medium transition-colors whitespace-nowrap',
        active ? 'text-on-accent' : 'text-muted hover:text-content hover:bg-hover/60',
        className
      )}
    >
      {active && (
        <motion.span
          layoutId="header-nav-pill"
          transition={SPRING_SNAPPY}
          aria-hidden
          className="absolute inset-0 rounded-full bg-accent shadow-sm"
        />
      )}
      <span className="relative z-10">{children}</span>
    </Link>
  );
}

function IconButton({
  label,
  onClick,
  expanded,
  active,
  children,
  className,
}: {
  label: string;
  onClick: () => void;
  expanded?: boolean;
  active?: boolean;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <button
      type="button"
      className={cn(
        'inline-flex items-center justify-center p-2 rounded-full transition-colors',
        active
          ? 'bg-accent text-on-accent hover:bg-accent-hover'
          : 'text-muted hover:text-content hover:bg-hover',
        className
      )}
      title={label}
      aria-label={label}
      aria-pressed={active}
      aria-expanded={expanded}
      onClick={onClick}
    >
      {children}
    </button>
  );
}
