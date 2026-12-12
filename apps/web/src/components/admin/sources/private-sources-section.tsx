'use client';

import { useState } from 'react';
import type { AdminLiveSource, AdminVodSource, PublicPrivateMediaSource } from '@/lib/admin-dto';
import { Icon } from '@/components/icon';
import { useToast } from '@/components/toast';
import { cn } from '@/lib/utils';
import type { PrivateSourcePayload, SaveAll } from './types';

/** 私有 NAS / Alist / WebDAV 私人源区块：凭据仅服务端加密保存 */
export function PrivateSourcesSection({
  sources,
  liveSources,
  privateSources,
  saving,
  saveAll,
}: {
  sources: AdminVodSource[];
  liveSources: AdminLiveSource[];
  privateSources: PublicPrivateMediaSource[];
  saving: boolean;
  saveAll: SaveAll;
}) {
  const { toast } = useToast();

  // 单条添加：私有 NAS / Alist / WebDAV
  const [privName, setPrivName] = useState('');
  const [privType, setPrivType] = useState<'alist' | 'webdav'>('alist');
  const [privUrl, setPrivUrl] = useState('');
  const [privRoot, setPrivRoot] = useState('/');
  const [privUser, setPrivUser] = useState('');
  const [privSecret, setPrivSecret] = useState('');

  return (
    <>

      {/* 4. 私有 NAS / Alist / WebDAV 混合源 */}
      <section className="rounded-2xl bg-surface border border-line/80 p-5 sm:p-6">
        <div className="mb-4">
          <div className="flex items-center gap-2">
            <h2 className="text-base font-semibold text-content">私有 NAS / Alist / WebDAV 私人源</h2>
            <span className="text-[11px] font-medium px-2 py-0.5 rounded-full bg-accent text-on-accent">
              最高优先级
            </span>
          </div>
          <p className="text-xs text-muted mt-0.5">
            接入个人 Alist 或 WebDAV 媒体目录，聚合搜索时私有真 4K 置顶秒播，无命中时无缝回落公网采集站；凭据加密存服务端，永不下发前端。
          </p>
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!privName.trim() || !/^https?:\/\//.test(privUrl.trim())) {
              toast('请填写有效名称和 http(s):// 服务地址', 'error');
              return;
            }
            const nextPayload: PrivateSourcePayload[] = [
              ...privateSources.map((p) => ({
                key: p.key,
                name: p.name,
                type: p.type,
                baseUrl: p.baseUrl,
                rootPath: p.rootPath,
                username: p.username,
                enabled: p.enabled,
              })),
              {
                key: `priv_${Date.now()}`,
                name: privName.trim(),
                type: privType,
                baseUrl: privUrl.trim().replace(/\/+$/, ''),
                rootPath: privRoot.trim() || '/',
                username: privUser.trim() || undefined,
                secret: privSecret.trim() || undefined,
                enabled: true,
              },
            ];
            setPrivName('');
            setPrivUrl('');
            setPrivRoot('/');
            setPrivUser('');
            setPrivSecret('');
            void saveAll(sources, liveSources, nextPayload);
          }}
          className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 mb-5 p-3.5 rounded-xl bg-chip/60 border border-line/60"
        >
          <input
            type="text"
            value={privName}
            onChange={(e) => setPrivName(e.target.value)}
            placeholder="名称（如 客厅 NAS · 真4K）"
            className="input sm:col-span-3 bg-surface"
          />
          <select
            value={privType}
            onChange={(e) => setPrivType(e.target.value as 'alist' | 'webdav')}
            className="input sm:col-span-2 bg-surface"
          >
            <option value="alist">Alist</option>
            <option value="webdav">WebDAV</option>
          </select>
          <input
            type="url"
            value={privUrl}
            onChange={(e) => setPrivUrl(e.target.value)}
            placeholder="http://192.168.1.10:5244"
            className="input sm:col-span-4 bg-surface"
          />
          <input
            type="text"
            value={privRoot}
            onChange={(e) => setPrivRoot(e.target.value)}
            placeholder="根目录 /movies"
            className="input sm:col-span-3 bg-surface"
          />
          <input
            type="text"
            value={privUser}
            onChange={(e) => setPrivUser(e.target.value)}
            placeholder="用户名（WebDAV 可选）"
            className="input sm:col-span-4 bg-surface"
          />
          <input
            type="password"
            value={privSecret}
            onChange={(e) => setPrivSecret(e.target.value)}
            placeholder="Token 或密码（仅服务端加密保存）"
            className="input sm:col-span-6 bg-surface"
          />
          <button type="submit" disabled={saving} className="btn-primary sm:col-span-2 h-10">
            <Icon name="plus" className="w-4 h-4" />
            添加
          </button>
        </form>

        <div className="divide-y divide-line/60">
          {privateSources.length === 0 ? (
            <p className="text-sm text-muted py-4 text-center">暂无私有 NAS/Alist 源，当前仅使用公网采集站</p>
          ) : (
            privateSources.map((p) => (
              <div key={p.key} className="py-3 flex items-center justify-between gap-3">
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <span
                      className={cn(
                        'w-2 h-2 rounded-full shrink-0',
                        p.lastOk === false ? 'bg-danger' : p.enabled ? 'bg-success' : 'bg-faint'
                      )}
                    />
                    <span className="text-sm font-medium text-content truncate">{p.name}</span>
                    <span className="text-[11px] px-2 py-0.5 rounded-full bg-chip text-muted border border-line uppercase">
                      {p.type}
                    </span>
                    {p.hasSecret && (
                      <span className="text-[11px] px-2 py-0.5 rounded-full bg-chip text-faint">
                        密钥 {p.secretMasked}
                      </span>
                    )}
                  </div>
                  <p className="text-xs text-faint mt-0.5 truncate tabular-nums">
                    {p.baseUrl} · 目录 {p.rootPath}
                    {typeof p.latencyMs === 'number' && ` · ${p.latencyMs}ms`}
                  </p>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    role="switch"
                    aria-checked={p.enabled}
                    onClick={() => {
                      const nextPayload: PrivateSourcePayload[] = privateSources.map((x) => ({
                        key: x.key,
                        name: x.name,
                        type: x.type,
                        baseUrl: x.baseUrl,
                        rootPath: x.rootPath,
                        username: x.username,
                        enabled: x.key === p.key ? !x.enabled : x.enabled,
                      }));
                      void saveAll(sources, liveSources, nextPayload);
                    }}
                    className={cn(
                      'w-10 h-6 rounded-full p-0.5 transition-colors',
                      p.enabled ? 'bg-success' : 'bg-chip border border-line'
                    )}
                  >
                    <span
                      className={cn(
                        'block w-5 h-5 rounded-full bg-white shadow transition-transform',
                        p.enabled ? 'translate-x-4' : 'translate-x-0'
                      )}
                    />
                  </button>
                  <button
                    type="button"
                    aria-label={`删除 ${p.name}`}
                    onClick={() => {
                      const nextPayload: PrivateSourcePayload[] = privateSources
                        .filter((x) => x.key !== p.key)
                        .map((x) => ({
                          key: x.key,
                          name: x.name,
                          type: x.type,
                          baseUrl: x.baseUrl,
                          rootPath: x.rootPath,
                          username: x.username,
                          enabled: x.enabled,
                        }));
                      void saveAll(sources, liveSources, nextPayload);
                    }}
                    className="p-1.5 rounded-full text-faint hover:text-danger hover:bg-danger/10 transition-colors"
                  >
                    <Icon name="trash" className="w-4 h-4" />
                  </button>
                </div>
              </div>
            ))
          )}
        </div>
      </section>
    </>
  );
}
