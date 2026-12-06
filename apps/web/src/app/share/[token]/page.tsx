'use client';

import { useEffect, useState } from 'react';
import { useParams } from 'next/navigation';
import Link from 'next/link';
import { Header } from '@/components/header';
import { SiteFooter } from '@/components/site-footer';
import { SmartImage } from '@/components/smart-image';
import { Icon } from '@/components/icon';
import { Spinner } from '@/components/states';
import { useAppStore } from '@/lib/store';
import { buildWatchUrl } from '@/lib/utils';
import type { CollectionItem } from '@/lib/db';

interface SharedCollectionView {
  token: string;
  name: string;
  description?: string;
  ownerName: string;
  itemCount: number;
  hasPassword: boolean;
  updatedAt: number;
  items?: CollectionItem[];
}

export default function SharedCollectionPage() {
  const params = useParams<{ token: string }>();
  const token = params?.token || '';
  const imageProxyMode = useAppStore((s) => s.imageProxyMode);
  const customImageProxy = useAppStore((s) => s.customImageProxy);

  const [data, setData] = useState<SharedCollectionView | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [password, setPassword] = useState('');
  const [unlocking, setUnlocking] = useState(false);

  useEffect(() => {
    if (!token) return;
    setLoading(true);
    setError('');
    fetch(`/api/share/${encodeURIComponent(token)}`)
      .then(async (res) => {
        const json = (await res.json()) as {
          success?: boolean;
          collection?: SharedCollectionView;
          error?: string;
        };
        if (!res.ok || !json.collection) {
          throw new Error(json.error || '分享链接不存在或已失效');
        }
        setData(json.collection);
      })
      .catch((err) => {
        setError(err instanceof Error ? err.message : '加载失败');
      })
      .finally(() => setLoading(false));
  }, [token]);

  const handleUnlock = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!password.trim()) return;
    setUnlocking(true);
    setError('');
    try {
      const res = await fetch(`/api/share/${encodeURIComponent(token)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password }),
      });
      const json = (await res.json()) as {
        success?: boolean;
        collection?: SharedCollectionView;
        error?: string;
      };
      if (!res.ok || !json.collection) {
        setError(json.error || '密码错误');
      } else {
        setData(json.collection);
      }
    } catch {
      setError('验证失败，请稍后重试');
    } finally {
      setUnlocking(false);
    }
  };

  return (
    <div className="min-h-screen flex flex-col">
      <Header />
      <main className="flex-1 max-w-[1160px] w-full mx-auto px-4 sm:px-6 lg:px-8 py-8 pb-24 md:pb-12">
        {loading ? (
          <div className="py-20 flex justify-center">
            <Spinner size="lg" />
          </div>
        ) : !data ? (
          <div className="rounded-2xl bg-surface border border-line/80 p-12 text-center max-w-md mx-auto">
            <Icon name="alert" className="w-8 h-8 mx-auto text-faint mb-3" />
            <h1 className="text-base font-semibold text-content">无法访问片单</h1>
            <p className="text-xs text-muted mt-1 mb-5">{error || '分享链接不存在或已失效'}</p>
            <Link href="/" className="btn-primary btn-sm rounded-full">
              返回首页
            </Link>
          </div>
        ) : data.hasPassword && !data.items ? (
          <div className="rounded-2xl bg-surface border border-line/80 p-8 max-w-md mx-auto text-center space-y-4">
            <Icon name="shield" className="w-8 h-8 mx-auto text-content" />
            <div>
              <h1 className="font-display text-2xl font-bold text-content">{data.name}</h1>
              <p className="text-xs text-muted mt-1">
                由 {data.ownerName} 分享 · 共 {data.itemCount} 部影片
              </p>
            </div>
            <form onSubmit={handleUnlock} className="space-y-3">
              <input
                type="password"
                className="input w-full text-center"
                placeholder="输入访问密码解锁片单"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                autoFocus
              />
              {error && <p className="text-xs text-danger-solid">{error}</p>}
              <button
                type="submit"
                disabled={unlocking}
                className="btn-primary w-full rounded-full"
              >
                {unlocking ? '验证中...' : '解锁查看'}
              </button>
            </form>
          </div>
        ) : (
          <div className="space-y-7">
            <div className="flex flex-wrap items-end justify-between gap-4 border-b border-line pb-5">
              <div>
                <h1 className="font-display text-3xl sm:text-4xl font-bold tracking-tight text-content">
                  {data.name}
                </h1>
                {data.description && (
                  <p className="text-sm text-muted mt-2 max-w-2xl">{data.description}</p>
                )}
                <p className="text-xs text-faint mt-2">
                  分享自 {data.ownerName} · 共 {data.items?.length ?? data.itemCount} 部影片 · 只读分享
                </p>
              </div>
              <Link href="/library" className="btn-ghost btn-sm rounded-full">
                前往我的片库
              </Link>
            </div>

            {data.items && data.items.length > 0 ? (
              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-x-5 gap-y-7">
                {data.items.map((item) => (
                  <Link
                    key={`${item.sourceKey}_${item.vodId}`}
                    href={buildWatchUrl({
                      sourceKey: item.sourceKey,
                      sourceUrl: item.sourceUrl,
                      vodId: item.vodId,
                      index: 0,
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
                      {item.year && (
                        <span className="text-xs text-faint tabular-nums shrink-0">{item.year}</span>
                      )}
                    </div>
                  </Link>
                ))}
              </div>
            ) : (
              <div className="rounded-2xl bg-surface border border-line/80 p-12 text-center">
                <p className="text-sm text-muted">该片单暂无影片</p>
              </div>
            )}
          </div>
        )}
      </main>
      <SiteFooter />
    </div>
  );
}
