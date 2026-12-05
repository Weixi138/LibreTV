'use client';

import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { ThemeToggle } from './theme';
import { SourceManagerDrawer } from './source-manager';
import { HistoryPanel } from './history-panel';
import { requestShowDownloadManager } from './download-manager';
import { Icon, type IconName } from './icon';
import { SearchHistoryDropdown, useSearchHistory } from './search-history';
import { UserMenu } from './user-menu';
import { cn } from '@/lib/utils';

/** 顶部居中悬浮液态玻璃导航栏（v5）：Logo、主导航、内嵌 ⌘K 搜索胶囊、工具图标 */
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
  const [menuOpen, setMenuOpen] = useState(false);
  const [query, setQuery] = useState(initialQuery ?? '');
  const [isMac, setIsMac] = useState(false);
  const desktopInputRef = useRef<HTMLInputElement>(null);
  const mobileInputRef = useRef<HTMLInputElement>(null);

  const searchHistory = useSearchHistory(query);

  useEffect(() => {
    if (initialQuery !== undefined) {
      setQuery(initialQuery);
    }
  }, [initialQuery]);

  useEffect(() => {
    setIsMac(/Mac|iPhone|iPad|iPod/i.test(navigator.platform || navigator.userAgent));
  }, []);

  // 全局 ⌘K / Ctrl+K 快捷键聚焦搜索框
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        const isDesktop = window.matchMedia('(min-width: 768px)').matches;
        const target = isDesktop ? desktopInputRef.current : mobileInputRef.current;
        target?.focus();
        target?.select();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const closeMenu = () => setMenuOpen(false);

  const submitSearch = (text: string) => {
    const q = text.trim().slice(0, 100);
    if (!q) return;
    searchHistory.close();
    closeMenu();
    router.push(`/?s=${encodeURIComponent(q)}`, { scroll: false });
    searchHistory.record(q);
  };

  const pickHistory = (text: string) => {
    setQuery(text);
    submitSearch(text);
  };

  const isDiscoverActive = pathname === '/' && !historyOpen && !settingsOpen;

  return (
    <>
      <header className="sticky top-3 sm:top-5 z-40 px-4 pointer-events-none">
        <div className="pointer-events-auto mx-auto max-w-[920px] h-[54px] px-3 sm:px-4 rounded-full floating-nav-glass flex items-center gap-2 sm:gap-3">
          {/* 品牌标识 */}
          <Link
            href="/"
            onClick={() => {
              setQuery('');
              closeMenu();
            }}
            aria-label="LibreTV 首页"
            className="flex items-center gap-2 shrink-0 pl-1 pr-1 text-content hover:opacity-80 transition-opacity"
          >
            <Icon name="playSolid" className="w-[18px] h-[18px] shrink-0" />
            <span className="font-bold tracking-tight text-[15px]">LibreTV</span>
          </Link>

          {/* 桌面端主导航 */}
          <nav className="hidden md:flex items-center gap-1 shrink-0" aria-label="主导航">
            <HeaderLink href="/" active={isDiscoverActive}>
              发现
            </HeaderLink>
            <HeaderLink href="/live" active={pathname === '/live'}>
              直播
            </HeaderLink>
            <button
              type="button"
              onClick={() => setHistoryOpen(true)}
              className={cn(
                'px-3.5 py-1.5 rounded-full text-sm font-medium transition-colors',
                historyOpen ? 'bg-accent text-on-accent' : 'text-muted hover:text-content hover:bg-hover'
              )}
            >
              历史
            </button>
          </nav>

          {/* 分隔竖线 */}
          <span className="hidden md:block h-4 w-px bg-line mx-0.5 shrink-0" aria-hidden />

          {/* 桌面端内嵌搜索胶囊 */}
          <form
            className="hidden md:block flex-1 max-w-[280px]"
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
                  <kbd className="hidden lg:inline-flex items-center px-1.5 py-0.5 text-[11px] font-sans text-faint bg-surface/80 border border-line rounded-md shrink-0">
                    {isMac ? '⌘K' : 'Ctrl K'}
                  </kbd>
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
            <ThemeToggle />
            <IconButton label="下载管理" onClick={requestShowDownloadManager}>
              <Icon name="download" />
            </IconButton>
            <IconButton label="设置" onClick={() => setSettingsOpen(true)}>
              <Icon name="gear" />
            </IconButton>
            <UserMenu onOpenSettings={() => setSettingsOpen(true)} />
          </div>

          {/* 移动端紧凑搜索框 */}
          <form
            className="md:hidden flex-1 min-w-0"
            onSubmit={(e) => {
              e.preventDefault();
              submitSearch(query);
            }}
          >
            <div className="rounded-full bg-chip/80 focus-within:bg-surface focus-within:ring-1 focus-within:ring-content/15 px-2.5 h-8 flex items-center gap-1.5">
              <Icon name="search" className="w-3.5 h-3.5 text-faint shrink-0" />
              <input
                ref={mobileInputRef}
                className="w-full min-w-0 bg-transparent text-sm text-content placeholder:text-faint focus:outline-none"
                aria-label="搜索影片"
                placeholder="搜索影片..."
                value={query}
                maxLength={100}
                onChange={(e) => setQuery(e.target.value)}
              />
              {query && (
                <button
                  type="button"
                  aria-label="清空搜索"
                  onClick={() => setQuery('')}
                  className="p-0.5 rounded-full text-faint hover:text-content shrink-0"
                >
                  <Icon name="close" className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          </form>

          {/* 移动端：头像 + 设置 + 汉堡菜单 */}
          <div className="md:hidden flex items-center gap-0.5 shrink-0">
            <UserMenu onOpenSettings={() => setSettingsOpen(true)} />
            <IconButton
              label="设置"
              onClick={() => {
                closeMenu();
                setSettingsOpen(true);
              }}
            >
              <Icon name="gear" />
            </IconButton>
            <IconButton
              label={menuOpen ? '关闭菜单' : '打开菜单'}
              expanded={menuOpen}
              onClick={() => setMenuOpen((v) => !v)}
            >
              <Icon name={menuOpen ? 'close' : 'menu'} />
            </IconButton>
          </div>
        </div>

        {/* 移动端悬浮展开菜单卡片 */}
        {menuOpen && (
          <nav
            aria-label="主菜单"
            className="pointer-events-auto md:hidden mt-2 mx-auto max-w-md rounded-2xl floating-nav-glass p-3 animate-fade-in"
          >
            <div className="grid grid-cols-2 gap-1.5">
              <MenuRow href="/" active={pathname === '/'} icon="home" onNavigate={closeMenu}>
                发现
              </MenuRow>
              <MenuRow href="/live" active={pathname === '/live'} icon="bolt" onNavigate={closeMenu}>
                直播
              </MenuRow>
              <MenuAction
                icon="clock"
                onClick={() => {
                  closeMenu();
                  setHistoryOpen(true);
                }}
              >
                观看历史
              </MenuAction>
              <MenuAction
                icon="download"
                onClick={() => {
                  closeMenu();
                  requestShowDownloadManager();
                }}
              >
                下载管理
              </MenuAction>
              <MenuRow href="/about" active={pathname === '/about'} icon="alert" onNavigate={closeMenu}>
                关于
              </MenuRow>
            </div>
            <div className="mt-2 flex items-center justify-between rounded-xl bg-chip px-3 py-2">
              <span className="text-xs text-muted">外观主题</span>
              <ThemeToggle />
            </div>
          </nav>
        )}
      </header>

      <SourceManagerDrawer open={settingsOpen} onClose={() => setSettingsOpen(false)} />
      <HistoryPanel open={historyOpen} onClose={() => setHistoryOpen(false)} />
    </>
  );
}

function HeaderLink({ href, active, children }: { href: string; active: boolean; children: React.ReactNode }) {
  return (
    <Link
      href={href}
      className={cn(
        'px-3.5 py-1.5 rounded-full text-sm font-medium transition-colors',
        active ? 'bg-accent text-on-accent' : 'text-muted hover:text-content hover:bg-hover'
      )}
    >
      {children}
    </Link>
  );
}

function IconButton({
  label,
  onClick,
  expanded,
  children,
}: {
  label: string;
  onClick: () => void;
  expanded?: boolean;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      className="p-2 rounded-full text-muted hover:text-content hover:bg-hover transition-colors"
      title={label}
      aria-label={label}
      aria-expanded={expanded}
      onClick={onClick}
    >
      {children}
    </button>
  );
}

function MenuRow({
  href,
  active,
  icon,
  onNavigate,
  children,
}: {
  href: string;
  active: boolean;
  icon: IconName;
  onNavigate: () => void;
  children: React.ReactNode;
}) {
  return (
    <Link
      href={href}
      onClick={onNavigate}
      className={cn(
        'flex items-center gap-2 rounded-xl px-3 py-2.5 text-sm transition-colors',
        active ? 'bg-accent text-on-accent font-medium' : 'text-muted hover:bg-hover hover:text-content'
      )}
    >
      <Icon name={icon} className="w-4 h-4 shrink-0" />
      {children}
    </Link>
  );
}

function MenuAction({
  icon,
  onClick,
  children,
}: {
  icon: IconName;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="flex items-center gap-2 rounded-xl px-3 py-2.5 text-sm text-muted hover:bg-hover hover:text-content transition-colors text-left"
    >
      <Icon name={icon} className="w-4 h-4 shrink-0" />
      {children}
    </button>
  );
}
