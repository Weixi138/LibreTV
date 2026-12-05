'use client';

import Link from 'next/link';
import { Header } from '@/components/header';
import { SiteFooter } from '@/components/site-footer';
import { Icon } from '@/components/icon';

export default function ShortsPage() {
  return (
    <div className="min-h-screen flex flex-col">
      <Header />
      <main className="flex-1 max-w-[1160px] w-full mx-auto px-4 sm:px-6 lg:px-8 py-6 pb-24 md:pb-10 flex items-center justify-center">
        <div className="rounded-2xl bg-surface border border-line/80 p-8 sm:p-12 max-w-md w-full text-center shadow-[0_8px_30px_rgba(17,19,21,0.05)]">
          <div className="w-12 h-12 rounded-2xl bg-chip flex items-center justify-center mx-auto mb-4">
            <Icon name="playSolid" className="w-6 h-6 text-content" />
          </div>
          <h1 className="font-display text-2xl font-bold text-content">短剧专场</h1>
          <p className="text-sm text-muted mt-2 leading-relaxed">
            9:16 竖屏沉浸短剧舞台与自动连播将在后续里程碑上线，现在可直接通过分类筛选「短剧」频道或聚合搜索观看。
          </p>
          <div className="mt-6 flex items-center justify-center gap-2.5">
            <Link href="/discover?channel=short" className="btn-primary btn-sm">
              浏览短剧分类
            </Link>
            <Link href="/?s=短剧" className="btn-ghost btn-sm">
              搜索短剧
            </Link>
          </div>
        </div>
      </main>
      <SiteFooter />
    </div>
  );
}
