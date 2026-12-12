'use client';

import { useState } from 'react';
import type { FeedbackItem, ProxyConfig } from '@/lib/admin-dto';
import { Icon } from '@/components/icon';
import { useToast } from '@/components/toast';
import { adminJson } from './admin-types';
import { cn } from '@/lib/utils';
import { apiPath } from '@/lib/client-api';

export function SystemAndFeedbackPanel({
  feedbackItems,
  systemData,
  onReload,
}: {
  feedbackItems: FeedbackItem[];
  systemData: { proxyConfig: ProxyConfig; envProxy: string; envNoProxy: string };
  onReload: () => void;
}) {
  const { toast } = useToast();
  const [upstreamProxy, setUpstreamProxy] = useState(systemData.proxyConfig.upstreamProxy);
  const [noProxy, setNoProxy] = useState(systemData.proxyConfig.noProxy);
  const [imageMode, setImageMode] = useState<'direct' | 'proxy' | ''>(systemData.proxyConfig.imageMode ?? '');
  const [recommendSource, setRecommendSource] = useState<'douban' | 'hot-list' | ''>(() => {
    // Bangumi 推荐源已下线：历史配置读取后回落影视榜单，保存时写回可用值
    const current = systemData.proxyConfig.recommendSource;
    if (current === 'douban') return 'douban';
    if (current) return 'hot-list';
    return '';
  });
  const [saving, setSaving] = useState(false);

  const saveSystem = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await adminJson('/api/admin/system', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          upstreamProxy,
          noProxy,
          imageMode: imageMode || null,
          recommendSource: recommendSource || null,
        }),
      });
      toast('系统与代理配置已保存', 'success');
      onReload();
    } catch (err) {
      toast(err instanceof Error ? err.message : '保存失败', 'error');
    } finally {
      setSaving(false);
    }
  };

  const updateFeedback = async (id: string, status: FeedbackItem['status']) => {
    try {
      await adminJson('/api/admin/feedback', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id, status }),
      });
      onReload();
    } catch (err) {
      toast(err instanceof Error ? err.message : '更新失败', 'error');
    }
  };

  const deleteFeedback = async (id: string) => {
    try {
      await adminJson('/api/admin/feedback', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id }),
      });
      onReload();
    } catch (err) {
      toast(err instanceof Error ? err.message : '删除失败', 'error');
    }
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
      {/* 求片 / 报修待办队列 */}
      <section className="lg:col-span-7 rounded-2xl bg-surface border border-line/80 p-5 sm:p-6">
        <h2 className="text-base font-semibold text-content mb-1">求片 / 报修待办队列</h2>
        <p className="text-xs text-muted mb-4">来自家庭成员的找片需求与失效线路反馈</p>

        {feedbackItems.length === 0 ? (
          <p className="text-sm text-muted py-8 text-center">暂无待办反馈</p>
        ) : (
          <div className="space-y-2.5">
            {feedbackItems.map((item) => (
              <div key={item.id} className="rounded-xl border border-line/80 bg-card p-3.5">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="flex items-center gap-2">
                      <span
                        className={cn(
                          'text-[11px] px-2 py-0.5 rounded-full font-medium',
                          item.type === 'request' ? 'bg-info/15 text-info' : 'bg-warning/15 text-warning'
                        )}
                      >
                        {item.type === 'request' ? '求片' : '报修'}
                      </span>
                      <span className="text-sm font-medium text-content">{item.title}</span>
                      <span
                        className={cn(
                          'text-[11px] px-2 py-0.5 rounded-full',
                          item.status === 'resolved'
                            ? 'bg-success/15 text-success'
                            : item.status === 'dismissed'
                              ? 'bg-chip text-faint'
                              : 'bg-accent text-on-accent'
                        )}
                      >
                        {item.status === 'resolved' ? '已处理' : item.status === 'dismissed' ? '已忽略' : '待处理'}
                      </span>
                    </div>
                    {item.detail && <p className="text-xs text-muted mt-1.5">{item.detail}</p>}
                    <p className="text-[11px] text-faint mt-1 tabular-nums">
                      提交人：{item.submittedBy} · {new Date(item.createdAt).toLocaleString()}
                    </p>
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    {item.status === 'pending' && (
                      <button
                        type="button"
                        onClick={() => updateFeedback(item.id, 'resolved')}
                        className="btn-sm btn-primary"
                      >
                        标记完成
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => deleteFeedback(item.id)}
                      className="p-1.5 rounded-full text-faint hover:text-danger hover:bg-danger/10"
                      aria-label="删除"
                    >
                      <Icon name="trash" className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* 代理配置与一键脱敏导出 */}
      <section className="lg:col-span-5 rounded-2xl bg-surface border border-line/80 p-5 sm:p-6 space-y-5">
        <div>
          <h2 className="text-base font-semibold text-content mb-1">代理与全局默认策略</h2>
          <p className="text-xs text-muted">未填写时沿用环境变量（当前 env 代理：{systemData.envProxy || '未设置'}）</p>
        </div>

        <form onSubmit={saveSystem} className="space-y-3">
          <div>
            <label className="block text-xs text-muted mb-1">出网代理 URL（HTTPS_PROXY）</label>
            <input
              type="text"
              value={upstreamProxy}
              onChange={(e) => setUpstreamProxy(e.target.value)}
              placeholder="http://127.0.0.1:7890"
              className="input w-full bg-surface"
            />
          </div>
          <div>
            <label className="block text-xs text-muted mb-1">直连白名单（NO_PROXY）</label>
            <input
              type="text"
              value={noProxy}
              onChange={(e) => setNoProxy(e.target.value)}
              placeholder="localhost,127.0.0.1,.local"
              className="input w-full bg-surface"
            />
          </div>
          <div className="grid grid-cols-2 gap-2.5">
            <div>
              <label className="block text-xs text-muted mb-1">默认封面加载</label>
              <select
                value={imageMode}
                onChange={(e) => setImageMode(e.target.value as 'direct' | 'proxy' | '')}
                className="input w-full bg-surface"
              >
                <option value="">跟随环境变量</option>
                <option value="direct">直连</option>
                <option value="proxy">服务端代理</option>
              </select>
            </div>
            <div>
              <label className="block text-xs text-muted mb-1">默认首页榜单</label>
              <select
                value={recommendSource}
                onChange={(e) => setRecommendSource(e.target.value as 'douban' | 'hot-list' | '')}
                className="input w-full bg-surface"
              >
                <option value="">跟随环境变量</option>
                <option value="hot-list">影视榜单</option>
                <option value="douban">豆瓣</option>
              </select>
            </div>
          </div>
          <button type="submit" disabled={saving} className="btn-primary w-full">
            {saving ? '保存中...' : '保存运维配置'}
          </button>
        </form>

        <div className="pt-4 border-t border-line/70">
          <h3 className="text-sm font-semibold text-content mb-1">一键脱敏配置导出</h3>
          <p className="text-xs text-muted mb-3">
            自动剥离所有 AI API Key、账号密码哈希与代理凭证，仅导出安全结构供迁移或分享
          </p>
          <a
            href={apiPath('/api/admin/system?export=sanitized')}
            className="btn-ghost w-full justify-center"
          >
            <Icon name="download" className="w-4 h-4" />
            下载脱敏配置 JSON
          </a>
        </div>
      </section>
    </div>
  );
}
