'use client';

import { useEffect } from 'react';
import { usePathname } from 'next/navigation';
import { useAuth } from './auth';
import { useAppStore } from '@/lib/store';
import { Icon } from './icon';
import { cn } from '@/lib/utils';

/** 全站公告条：仅当后台开启公告且本次会话未关闭时显示 */
export function SiteAnnouncement() {
  const { siteConfig } = useAuth();
  const announcementDismissedText = useAppStore((s) => s.announcementDismissedText);
  const updateSettings = useAppStore((s) => s.updateSettings);

  // 记录被关闭的公告正文：管理员改写公告后，正文变化会让这次关闭自动失效
  if (
    !siteConfig?.announcementEnabled ||
    !siteConfig.announcementText ||
    announcementDismissedText === siteConfig.announcementText
  )
    return null;

  return (
    <div className="mx-auto max-w-[1160px] w-full px-3 sm:px-4 pt-3">
      <div
        className={cn(
          'flex items-center justify-between gap-3 rounded-full border px-4 py-1.5 text-xs',
          siteConfig.announcementType === 'warning'
            ? 'bg-warning/10 border-warning/30 text-warning'
            : 'bg-surface border-line text-muted'
        )}
        role="status"
      >
        <span className="truncate">{siteConfig.announcementText}</span>
        <button
          type="button"
          onClick={() => updateSettings({ announcementDismissedText: siteConfig.announcementText })}
          className="shrink-0 p-0.5 rounded-full hover:bg-hover"
          aria-label="关闭公告"
        >
          <Icon name="close" className="w-3 h-3" />
        </button>
      </div>
    </div>
  );
}

/**
 * 维护模式：非管理员访问前台时展示极简珍珠白维护页，附管理员登录入口。
 * 管理员与登录页本身不受拦截，便于恢复服务。
 */
export function MaintenanceGate({ children }: { children: React.ReactNode }) {
  const { siteConfig, user } = useAuth();
  const pathname = usePathname();

  // 登录页必须放行：管理员在未登录状态被维护页拦下后，要靠 /login 才能进入后台恢复服务
  if (pathname?.startsWith('/login')) return <>{children}</>;
  if (!siteConfig?.maintenanceMode) return <>{children}</>;
  if (user?.role === 'admin') return <>{children}</>;

  return (
    <div className="min-h-screen flex flex-col items-center justify-center px-4 text-center">
      <div className="max-w-sm">
        <div className="w-14 h-14 rounded-full bg-chip flex items-center justify-center mx-auto mb-5 text-content">
          <Icon name="gear" className="w-7 h-7" />
        </div>
        <h1 className="text-xl font-bold text-content mb-2">{siteConfig.siteName || 'LibreTV'}</h1>
        <p className="text-sm text-muted leading-relaxed">
          {siteConfig.maintenanceMessage || '影院正在维护中，请稍后再来。'}
        </p>
        <a
          href="/login?redirect=/admin"
          className="btn-ghost btn-sm mt-6 inline-flex items-center gap-1.5"
        >
          管理员登录
        </a>
      </div>
    </div>
  );
}

/** 同步 document.title 与 favicon（站点品牌化） */
export function SiteBrandSync() {
  const { siteConfig } = useAuth();

  useEffect(() => {
    if (!siteConfig) return;
    const title = siteConfig.siteName || 'LibreTV';
    const subtitle = siteConfig.siteSubtitle;
    document.title = subtitle ? `${title} · ${subtitle}` : title;

    if (siteConfig.faviconUrl) {
      let link = document.querySelector<HTMLLinkElement>('link[rel="icon"]');
      if (!link) {
        link = document.createElement('link');
        link.rel = 'icon';
        document.head.appendChild(link);
      }
      link.href = siteConfig.faviconUrl;
    }
  }, [siteConfig]);

  return null;
}