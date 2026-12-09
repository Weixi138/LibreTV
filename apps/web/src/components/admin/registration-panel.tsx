'use client';

import { useEffect, useState } from 'react';
import type { AuthMode } from '@/lib/admin-dto';
import { useAuth } from '@/components/auth';
import { Icon } from '@/components/icon';
import { useToast } from '@/components/toast';
import { adminJson } from './admin-types';
import { cn } from '@/lib/utils';

export interface InviteCodeView {
  code: string;
  note?: string;
  maxUses: number;
  usedCount: number;
  expiresAt?: number;
  disabled: boolean;
  createdBy: string;
  createdAt: number;
}

export interface PendingRegistrationView {
  id: string;
  username: string;
  displayName: string;
  reason?: string;
  ip: string;
  createdAt: number;
}

export interface RegistrationConfigView {
  mode: 'closed' | 'invite' | 'approval' | 'open';
  defaultTeenMode: boolean;
  maxUsers: number;
  requireReason: boolean;
  inviteCodes: InviteCodeView[];
  pendingRegistrations: PendingRegistrationView[];
}

export type RegistrationData = RegistrationConfigView;

const MODE_OPTIONS = [
  { id: 'closed', label: '关闭注册', desc: '只能由管理员在后台添加账号' },
  { id: 'invite', label: '邀请码注册', desc: '凭有效邀请码直接注册并登录' },
  { id: 'approval', label: '审批注册', desc: '提交申请，管理员审批通过后生效' },
  { id: 'open', label: '开放注册', desc: '任何人可自由注册（人数上限可选）' },
] as const;

/**
 * 「用户与注册」面板的子区块：成员账号 / 注册管理与邀请码 / 待审批申请 / 活跃设备会话。
 * 注册管理部分直接对接 /api/admin/registration。
 */
export function RegistrationPanel({
  config,
  onReload,
}: {
  config: RegistrationConfigView;
  onReload: () => void;
}) {
  const { toast } = useToast();
  const { refreshStatus } = useAuth();
  const [mode, setMode] = useState(config.mode);
  const [defaultTeenMode, setDefaultTeenMode] = useState(config.defaultTeenMode);
  const [maxUsers, setMaxUsers] = useState(config.maxUsers);
  const [requireReason, setRequireReason] = useState(config.requireReason);
  const [savingPolicy, setSavingPolicy] = useState(false);

  const [inviteCount, setInviteCount] = useState(1);
  const [inviteMaxUses, setInviteMaxUses] = useState(1);
  const [inviteNote, setInviteNote] = useState('');
  const [inviteExpires, setInviteExpires] = useState(0);
  const [generating, setGenerating] = useState(false);

  useEffect(() => {
    setMode(config.mode);
    setDefaultTeenMode(config.defaultTeenMode);
    setMaxUsers(config.maxUsers);
    setRequireReason(config.requireReason);
  }, [config]);

  const savePolicy = async () => {
    setSavingPolicy(true);
    try {
      await adminJson('/api/admin/registration', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mode, defaultTeenMode, maxUsers, requireReason }),
      });
      toast('注册策略已保存', 'success');
      // 前台 /api/status 缓存仍是旧注册模式：立即刷新，无需等 60 秒 staleTime
      void refreshStatus();
      onReload();
    } catch (err) {
      toast(err instanceof Error ? err.message : '保存失败', 'error');
    } finally {
      setSavingPolicy(false);
    }
  };

  const createInvites = async () => {
    setGenerating(true);
    try {
      await adminJson('/api/admin/registration', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'create-invite',
          count: inviteCount,
          maxUses: inviteMaxUses,
          note: inviteNote.trim() || undefined,
          expiresInDays: inviteExpires,
        }),
      });
      toast(`已生成 ${inviteCount} 个邀请码`, 'success');
      setInviteNote('');
      onReload();
    } catch (err) {
      toast(err instanceof Error ? err.message : '生成失败', 'error');
    } finally {
      setGenerating(false);
    }
  };

  const approve = async (pendingId: string) => {
    try {
      await adminJson('/api/admin/registration', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'approve', pendingId }),
      });
      toast('已通过该注册申请', 'success');
      // 审批通过会把站点切到多账号模式，前台登录页的 authMode 需即时刷新
      void refreshStatus();
      onReload();
    } catch (err) {
      toast(err instanceof Error ? err.message : '操作失败', 'error');
    }
  };

  const reject = async (pendingId: string) => {
    try {
      await adminJson('/api/admin/registration', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'reject', pendingId }),
      });
      toast('已拒绝该注册申请', 'info');
      onReload();
    } catch (err) {
      toast(err instanceof Error ? err.message : '操作失败', 'error');
    }
  };

  const copyCode = async (code: string) => {
    try {
      await navigator.clipboard.writeText(code);
      toast(`已复制邀请码 ${code}`, 'success');
    } catch {
      toast('复制失败，请手动选择复制', 'error');
    }
  };

  const toggleCode = async (code: string, disabled: boolean) => {
    try {
      await adminJson('/api/admin/registration', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code, disabled }),
      });
      onReload();
    } catch (err) {
      toast(err instanceof Error ? err.message : '操作失败', 'error');
    }
  };

  const deleteCode = async (code: string) => {
    try {
      await adminJson('/api/admin/registration', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code }),
      });
      toast('邀请码已删除', 'info');
      onReload();
    } catch (err) {
      toast(err instanceof Error ? err.message : '删除失败', 'error');
    }
  };

  return (
    <div className="space-y-6">
      {/* 注册模式与策略 */}
      <section className="rounded-2xl bg-surface border border-line/80 p-5 sm:p-6 space-y-4">
        <div>
          <h2 className="text-base font-semibold text-content">注册模式与准入策略</h2>
          <p className="text-xs text-muted mt-0.5">决定访客在登录页与登录弹窗中看到的注册入口</p>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
          {MODE_OPTIONS.map((opt) => {
            const active = mode === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                onClick={() => setMode(opt.id)}
                className={cn(
                  'rounded-xl border px-3.5 py-3 text-left transition-colors',
                  active
                    ? 'border-accent bg-accent text-on-accent'
                    : 'border-line bg-surface text-content hover:bg-hover'
                )}
              >
                <p className="text-sm font-semibold">{opt.label}</p>
                <p className={cn('text-[11px] mt-1 leading-snug', active ? 'text-on-accent/80' : 'text-muted')}>
                  {opt.desc}
                </p>
              </button>
            );
          })}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label className="block text-xs text-muted mb-1">注册人数上限（0 = 不限）</label>
            <input
              type="number"
              min={0}
              value={maxUsers}
              onChange={(e) => setMaxUsers(Math.max(0, Number(e.target.value) || 0))}
              className="input w-full bg-surface tabular-nums"
            />
          </div>
          <div className="flex flex-col justify-end gap-2">
            <label className="flex items-center gap-2 text-xs text-muted cursor-pointer">
              <input
                type="checkbox"
                checked={defaultTeenMode}
                onChange={(e) => setDefaultTeenMode(e.target.checked)}
                className="rounded border-line accent-accent"
              />
              新注册用户默认开启青少年内容锁
            </label>
            <label className="flex items-center gap-2 text-xs text-muted cursor-pointer">
              <input
                type="checkbox"
                checked={requireReason}
                onChange={(e) => setRequireReason(e.target.checked)}
                className="rounded border-line accent-accent"
              />
              审批注册时必须填写申请说明
            </label>
          </div>
        </div>

        <button type="button" onClick={savePolicy} disabled={savingPolicy} className="btn-primary">
          {savingPolicy ? '保存中...' : '保存注册策略'}
        </button>
      </section>

      {/* 邀请码生成 */}
      <section className="rounded-2xl bg-surface border border-line/80 p-5 sm:p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-base font-semibold text-content">邀请码管理（{config.inviteCodes.length}）</h2>
          <span className="text-[11px] text-muted">单批最多 20 个</span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 p-3.5 rounded-xl bg-chip/60 border border-line/60">
          <input
            type="number"
            min={1}
            max={20}
            value={inviteCount}
            onChange={(e) => setInviteCount(Math.min(20, Math.max(1, Number(e.target.value) || 1)))}
            placeholder="数量"
            className="input sm:col-span-1 bg-surface tabular-nums"
          />
          <input
            type="number"
            min={0}
            value={inviteMaxUses}
            onChange={(e) => setInviteMaxUses(Math.max(0, Number(e.target.value) || 0))}
            placeholder="可用次数(0=无限)"
            className="input sm:col-span-2 bg-surface tabular-nums"
          />
          <input
            type="number"
            min={0}
            value={inviteExpires}
            onChange={(e) => setInviteExpires(Math.max(0, Number(e.target.value) || 0))}
            placeholder="有效天数(0=永久)"
            className="input sm:col-span-2 bg-surface tabular-nums"
          />
          <input
            type="text"
            value={inviteNote}
            onChange={(e) => setInviteNote(e.target.value)}
            placeholder="备注（可选）"
            className="input sm:col-span-4 bg-surface"
          />
          <button
            type="button"
            onClick={createInvites}
            disabled={generating}
            className="btn-primary sm:col-span-3 h-10"
          >
            <Icon name="plus" className="w-4 h-4" />
            生成邀请码
          </button>
        </div>

        {config.inviteCodes.length === 0 ? (
          <p className="text-sm text-muted py-4 text-center">暂无邀请码</p>
        ) : (
          <div className="divide-y divide-line/60">
            {config.inviteCodes.map((c) => {
              const expired = Boolean(c.expiresAt && c.expiresAt <= Date.now());
              const usedUp = c.maxUses !== 0 && c.usedCount >= c.maxUses;
              const dead = c.disabled || expired || usedUp;
              return (
                <div key={c.code} className="py-2.5 flex flex-wrap items-center gap-2.5">
                  <span className={cn('text-sm font-mono font-medium tabular-nums', dead ? 'text-faint line-through' : 'text-content')}>
                    {c.code}
                  </span>
                  <span className="text-[11px] text-muted tabular-nums">
                    {c.maxUses === 0 ? `已用 ${c.usedCount}（不限次）` : `剩余 ${Math.max(0, c.maxUses - c.usedCount)}/${c.maxUses} 次`}
                  </span>
                  {c.note && <span className="text-[11px] text-faint truncate max-w-[10rem]">{c.note}</span>}
                  {c.expiresAt && (
                    <span className="text-[11px] text-faint tabular-nums">
                      {expired ? '已过期' : `至 ${new Date(c.expiresAt).toLocaleDateString()}`}
                    </span>
                  )}
                  <div className="ml-auto flex items-center gap-1.5">
                    <button type="button" onClick={() => copyCode(c.code)} className="btn-sm btn-ghost">
                      复制
                    </button>
                    <button
                      type="button"
                      onClick={() => toggleCode(c.code, !c.disabled)}
                      className="btn-sm btn-ghost"
                    >
                      {c.disabled ? '启用' : '作废'}
                    </button>
                    <button
                      type="button"
                      onClick={() => deleteCode(c.code)}
                      className="p-1.5 rounded-full text-faint hover:text-danger"
                      aria-label="删除邀请码"
                    >
                      <Icon name="trash" className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* 待审批申请 */}
      <section className="rounded-2xl bg-surface border border-line/80 p-5 sm:p-6 space-y-3">
        <h2 className="text-base font-semibold text-content">
          待审批申请（{config.pendingRegistrations.length}）
        </h2>
        {config.pendingRegistrations.length === 0 ? (
          <p className="text-sm text-muted py-4 text-center">暂无待审批申请</p>
        ) : (
          <div className="space-y-2">
            {config.pendingRegistrations.map((p) => (
              <div key={p.id} className="rounded-xl border border-line/80 bg-card p-3.5 flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="text-sm font-medium text-content">{p.displayName}</span>
                    <span className="text-xs text-faint">@{p.username}</span>
                  </div>
                  {p.reason && <p className="text-xs text-muted mt-1">{p.reason}</p>}
                  <p className="text-[11px] text-faint mt-1 tabular-nums">
                    IP {p.ip} · {new Date(p.createdAt).toLocaleString()}
                  </p>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <button type="button" onClick={() => approve(p.id)} className="btn-sm btn-primary">
                    通过
                  </button>
                  <button type="button" onClick={() => reject(p.id)} className="btn-sm btn-ghost">
                    拒绝
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}

/** 用户与注册面板：成员账号 + 注册管理 两个胶囊子区块 */
export function UsersAndRegistrationPanel({
  authMode,
  users,
  sessions,
  registration,
  onReload,
  renderUsers,
}: {
  authMode: AuthMode;
  users: unknown[];
  sessions: unknown[];
  registration: RegistrationConfigView;
  onReload: () => void;
  renderUsers: React.ReactNode;
}) {
  void authMode;
  void users;
  void sessions;
  const [tab, setTab] = useState<'members' | 'registration'>('members');
  return (
    <div className="space-y-5">
      <div className="inline-flex p-1 rounded-full bg-chip">
        <button
          type="button"
          onClick={() => setTab('members')}
          className={cn(
            'px-4 py-1.5 text-xs font-medium rounded-full transition-colors',
            tab === 'members' ? 'bg-accent text-on-accent' : 'text-muted hover:text-content'
          )}
        >
          成员账号
        </button>
        <button
          type="button"
          onClick={() => setTab('registration')}
          className={cn(
            'px-4 py-1.5 text-xs font-medium rounded-full transition-colors',
            tab === 'registration' ? 'bg-accent text-on-accent' : 'text-muted hover:text-content'
          )}
        >
          注册管理与邀请码
          {registration.pendingRegistrations.length > 0 && (
            <span className="ml-1.5 text-[10px] px-1.5 py-0.5 rounded-full bg-warning/20 text-warning tabular-nums">
              {registration.pendingRegistrations.length}
            </span>
          )}
        </button>
      </div>

      {tab === 'members' ? renderUsers : <RegistrationPanel config={registration} onReload={onReload} />}
    </div>
  );
}