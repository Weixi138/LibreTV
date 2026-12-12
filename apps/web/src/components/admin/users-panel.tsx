'use client';

import { useState } from 'react';
import type { AuthMode, PublicUser } from '@/lib/admin-dto';
import type { DeviceSessionInfo } from '@/lib/types';
import { useAuth } from '@/components/auth';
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
  const { refreshStatus } = useAuth();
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
      // authMode 会随 /api/status 下发，前台登录页需立即拿到新值
      void refreshStatus();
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
