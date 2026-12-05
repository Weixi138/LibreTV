'use client';

import { useState } from 'react';
import type { AuthMode, DanmakuConfig, FeedbackItem, ProxyConfig, PublicUser } from '@/lib/server-store';
import type { DeviceSessionInfo } from '@/lib/types';
import { Icon } from '@/components/icon';
import { useToast } from '@/components/toast';
import { adminJson } from './admin-types';
import { cn } from '@/lib/utils';

export function UsersPanel({
  authMode,
  users,
  sessions,
  onReload,
}: {
  authMode: AuthMode;
  users: PublicUser[];
  sessions: DeviceSessionInfo[];
  onReload: () => void;
}) {
  const { toast } = useToast();
  const [username, setUsername] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [password, setPassword] = useState('');
  const [role, setRole] = useState<'member' | 'admin'>('member');
  const [teenMode, setTeenMode] = useState(false);
  const [creating, setCreating] = useState(false);

  const switchMode = async (nextMode: AuthMode) => {
    try {
      await adminJson('/api/admin/users', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ authMode: nextMode }),
      });
      toast(`已切换为${nextMode === 'multi' ? '多账号模式' : '单密码模式'}`, 'success');
      onReload();
    } catch (err) {
      toast(err instanceof Error ? err.message : '切换失败', 'error');
    }
  };

  const createUser = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!username.trim() || password.length < 4) {
      toast('请填写有效账号名与至少 4 位密码', 'error');
      return;
    }
    setCreating(true);
    try {
      await adminJson('/api/admin/users', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          username: username.trim(),
          displayName: displayName.trim() || username.trim(),
          password,
          role,
          teenMode,
        }),
      });
      setUsername('');
      setDisplayName('');
      setPassword('');
      setTeenMode(false);
      toast('成员账号已创建', 'success');
      onReload();
    } catch (err) {
      toast(err instanceof Error ? err.message : '创建失败', 'error');
    } finally {
      setCreating(false);
    }
  };

  const patchUser = async (id: string, patch: Partial<PublicUser>) => {
    try {
      await adminJson('/api/admin/users', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id, ...patch }),
      });
      onReload();
    } catch (err) {
      toast(err instanceof Error ? err.message : '更新失败', 'error');
    }
  };

  const deleteUser = async (id: string) => {
    try {
      await adminJson('/api/admin/users', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id }),
      });
      toast('账号已删除', 'info');
      onReload();
    } catch (err) {
      toast(err instanceof Error ? err.message : '删除失败', 'error');
    }
  };

  const kickSession = async (sessionId: string) => {
    try {
      await adminJson('/api/auth/sessions', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sessionId }),
      });
      toast('已将该设备踢下线', 'success');
      onReload();
    } catch (err) {
      toast(err instanceof Error ? err.message : '操作失败', 'error');
    }
  };

  return (
    <div className="space-y-6">
      {/* 认证模式切换 */}
      <section className="rounded-2xl bg-surface border border-line/80 p-5 sm:p-6 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-base font-semibold text-content">登录认证模式</h2>
          <p className="text-xs text-muted mt-0.5">
            单密码模式 100% 兼容 .env PASSWORD；多账号模式支持按成员分配角色与青少年内容分级
          </p>
        </div>
        <div className="inline-flex p-1 rounded-full bg-chip">
          <button
            type="button"
            onClick={() => switchMode('single')}
            className={cn(
              'px-4 py-1.5 text-xs font-medium rounded-full transition-colors',
              authMode === 'single' ? 'bg-accent text-on-accent' : 'text-muted hover:text-content'
            )}
          >
            单密码模式
          </button>
          <button
            type="button"
            onClick={() => switchMode('multi')}
            className={cn(
              'px-4 py-1.5 text-xs font-medium rounded-full transition-colors',
              authMode === 'multi' ? 'bg-accent text-on-accent' : 'text-muted hover:text-content'
            )}
          >
            多账号模式
          </button>
        </div>
      </section>

      {/* 新增成员账号 */}
      <section className="rounded-2xl bg-surface border border-line/80 p-5 sm:p-6">
        <h3 className="text-base font-semibold text-content mb-3">成员账号管理</h3>
        <form onSubmit={createUser} className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 mb-5 p-3.5 rounded-xl bg-chip/60 border border-line/60">
          <input
            type="text"
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            placeholder="账号名（英文/数字）"
            className="input sm:col-span-3 bg-surface"
          />
          <input
            type="text"
            value={displayName}
            onChange={(e) => setDisplayName(e.target.value)}
            placeholder="显示昵称"
            className="input sm:col-span-3 bg-surface"
          />
          <input
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder="初始密码（≥4位）"
            className="input sm:col-span-2 bg-surface"
          />
          <select
            value={role}
            onChange={(e) => setRole(e.target.value as 'member' | 'admin')}
            className="input sm:col-span-2 bg-surface"
          >
            <option value="member">普通成员</option>
            <option value="admin">管理员</option>
          </select>
          <button type="submit" disabled={creating} className="btn-primary sm:col-span-2 h-10">
            <Icon name="plus" className="w-4 h-4" />
            新增
          </button>
          <label className="sm:col-span-12 flex items-center gap-2 text-xs text-muted cursor-pointer">
            <input
              type="checkbox"
              checked={teenMode}
              onChange={(e) => setTeenMode(e.target.checked)}
              className="rounded border-line accent-accent"
            />
            开启青少年内容分级锁（自动过滤成人源与敏感内容）
          </label>
        </form>

        <div className="divide-y divide-line/60">
          {users.length === 0 ? (
            <p className="text-sm text-muted py-4 text-center">暂无自定义成员账号（默认管理员可通过 .env PASSWORD 登录）</p>
          ) : (
            users.map((u) => (
              <div key={u.id} className="py-3 flex flex-wrap items-center justify-between gap-3">
                <div>
                  <div className="flex items-center gap-2">
                    <span className="text-sm font-medium text-content">{u.displayName}</span>
                    <span className="text-xs text-faint">@{u.username}</span>
                    <span className={cn('text-[11px] px-2 py-0.5 rounded-full', u.role === 'admin' ? 'bg-accent text-on-accent' : 'bg-chip text-muted')}>
                      {u.role === 'admin' ? '管理员' : '成员'}
                    </span>
                    {u.teenMode && (
                      <span className="text-[11px] px-2 py-0.5 rounded-full bg-warning/15 text-warning">
                        青少年模式
                      </span>
                    )}
                    {u.disabled && (
                      <span className="text-[11px] px-2 py-0.5 rounded-full bg-danger/15 text-danger">
                        已停用
                      </span>
                    )}
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => patchUser(u.id, { teenMode: !u.teenMode })}
                    className="btn-sm btn-ghost"
                  >
                    {u.teenMode ? '关闭青少年锁' : '开启青少年锁'}
                  </button>
                  <button
                    type="button"
                    onClick={() => patchUser(u.id, { disabled: !u.disabled })}
                    className="btn-sm btn-ghost"
                  >
                    {u.disabled ? '启用' : '停用'}
                  </button>
                  <button
                    type="button"
                    onClick={() => deleteUser(u.id)}
                    className="p-1.5 rounded-full text-faint hover:text-danger hover:bg-danger/10"
                    aria-label={`删除 ${u.username}`}
                  >
                    <Icon name="trash" className="w-4 h-4" />
                  </button>
                </div>
              </div>
            ))
          )}
        </div>
      </section>

      {/* 在线设备会话 */}
      <section className="rounded-2xl bg-surface border border-line/80 p-5 sm:p-6">
        <h3 className="text-base font-semibold text-content mb-3">全站活跃设备会话（{sessions.length}）</h3>
        <div className="divide-y divide-line/60">
          {sessions.length === 0 ? (
            <p className="text-sm text-muted py-4 text-center">暂无活跃设备</p>
          ) : (
            sessions.map((s) => (
              <div key={s.id} className="py-2.5 flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-sm font-medium text-content truncate">
                    {s.displayName} · {s.deviceName}
                  </p>
                  <p className="text-xs text-faint tabular-nums truncate">
                    IP {s.ip} · 登录于 {new Date(s.createdAt).toLocaleString()}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => kickSession(s.id)}
                  className="btn-sm btn-ghost text-danger hover:bg-danger/10 shrink-0"
                >
                  踢下线
                </button>
              </div>
            ))
          )}
        </div>
      </section>
    </div>
  );
}

export function DanmakuPanel({
  danmakuConfig,
  adBlacklist,
  onReload,
}: {
  danmakuConfig: DanmakuConfig;
  adBlacklist: string[];
  onReload: () => void;
}) {
  const { toast } = useToast();
  const [wordsText, setWordsText] = useState(danmakuConfig.blockedWords.join(', '));
  const [adText, setAdText] = useState(adBlacklist.join('\n'));
  const [saving, setSaving] = useState(false);

  const save = async (nextProviders = danmakuConfig.providers) => {
    setSaving(true);
    try {
      await adminJson('/api/admin/danmaku', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          danmakuConfig: {
            providers: nextProviders,
            blockedWords: wordsText.split(/[,，\n]/).map((s) => s.trim()).filter(Boolean),
            subtitleSources: danmakuConfig.subtitleSources,
          },
          adBlacklist: adText.split(/\s+/).map((s) => s.trim()).filter(Boolean),
        }),
      });
      toast('弹幕与广告净化配置已保存', 'success');
      onReload();
    } catch (err) {
      toast(err instanceof Error ? err.message : '保存失败', 'error');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
      <section className="rounded-2xl bg-surface border border-line/80 p-5 sm:p-6 space-y-4">
        <h2 className="text-base font-semibold text-content">跨站弹幕源与屏蔽词</h2>
        <div className="divide-y divide-line/60">
          {danmakuConfig.providers.map((p) => (
            <div key={p.id} className="py-2.5 flex items-center justify-between gap-3">
              <div>
                <p className="text-sm font-medium text-content">{p.name}</p>
                {p.url && <p className="text-xs text-faint">{p.url}</p>}
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={p.enabled}
                onClick={() =>
                  save(danmakuConfig.providers.map((x) => (x.id === p.id ? { ...x, enabled: !x.enabled } : x)))
                }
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
            </div>
          ))}
        </div>

        <div>
          <label className="block text-xs font-medium text-muted mb-1.5">全局弹幕屏蔽词（逗号分隔）</label>
          <textarea
            value={wordsText}
            onChange={(e) => setWordsText(e.target.value)}
            placeholder="剧透, 广告, 加微信..."
            className="input w-full min-h-[90px]"
          />
        </div>
        <button type="button" onClick={() => save()} disabled={saving} className="btn-primary">
          {saving ? '保存中...' : '保存弹幕配置'}
        </button>
      </section>

      <section className="rounded-2xl bg-surface border border-line/80 p-5 sm:p-6 space-y-4">
        <div>
          <h2 className="text-base font-semibold text-content">广告分片域名黑名单</h2>
          <p className="text-xs text-muted mt-0.5">每行一个域名，下发至播放器拦截恶意插播广告分片</p>
        </div>
        <textarea
          value={adText}
          onChange={(e) => setAdText(e.target.value)}
          placeholder={'ad.example.com\ntracker.bad.net'}
          className="input w-full min-h-[180px] font-mono text-xs"
        />
        <button type="button" onClick={() => save()} disabled={saving} className="btn-primary">
          {saving ? '保存中...' : '保存黑名单'}
        </button>
      </section>
    </div>
  );
}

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
  const [recommendSource, setRecommendSource] = useState<'douban' | 'bangumi' | 'hot-list' | ''>(
    systemData.proxyConfig.recommendSource ?? ''
  );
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
                onChange={(e) => setRecommendSource(e.target.value as 'douban' | 'bangumi' | 'hot-list' | '')}
                className="input w-full bg-surface"
              >
                <option value="">跟随环境变量</option>
                <option value="hot-list">影视榜单</option>
                <option value="douban">豆瓣</option>
                <option value="bangumi">Bangumi</option>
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
            href="/api/admin/system?export=sanitized"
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
