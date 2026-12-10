'use client';

import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { api } from '@/lib/client-api';
import type { DeviceSessionInfo } from '@/lib/types';
import { useAppStore } from '@/lib/store';
import { useAuth } from './auth';
import { Icon } from './icon';
import { useToast } from './toast';
import { Switch } from './settings-shared';
import { cn } from '@/lib/utils';

/**
 * 悬浮导航栏右侧「个人头像下拉菜单」：
 * - 展示当前成员身份与青少年模式状态；
 * - 收纳顶栏不再单独摆放的低频入口：无痕观影、观看历史、下载管理、
 *   个人中心与源设置、管理后台（仅 admin）、设备管理、求片/报修与退出登录；
 * - 无痕观影开启时在头像角落常驻一枚极轻状态圆点。
 */
export function UserMenu({
  onOpenSettings,
  onOpenHistory,
  onOpenDownloads,
}: {
  onOpenSettings: () => void;
  onOpenHistory: () => void;
  onOpenDownloads: () => void;
}) {
  const { verified, user, logout } = useAuth();
  const incognitoMode = useAppStore((s) => s.incognitoMode);
  const updateSettings = useAppStore((s) => s.updateSettings);
  const [open, setOpen] = useState(false);
  const [devicesOpen, setDevicesOpen] = useState(false);
  const [feedbackOpen, setFeedbackOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    window.addEventListener('mousedown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('mousedown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  if (!verified) {
    return (
      <div className="ml-1 inline-flex items-center gap-1.5 shrink-0">
        <Link
          href="/register"
          className="hidden md:inline-flex items-center rounded-full px-3 py-1.5 text-xs font-medium text-content border border-line bg-surface/70 hover:bg-hover transition-colors"
        >
          注册
        </Link>
        <Link
          href="/login"
          className="inline-flex items-center gap-1.5 rounded-full bg-accent text-on-accent px-3 py-1.5 text-xs font-medium hover:bg-accent-hover transition-colors shrink-0"
        >
          <Icon name="user" className="w-3.5 h-3.5" />
          登录
        </Link>
      </div>
    );
  }

  const initial = (user?.displayName || user?.username || 'A').slice(0, 1).toUpperCase();

  return (
    <>
      <div ref={containerRef} className="relative ml-1 shrink-0">
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          aria-label={incognitoMode ? '个人菜单（无痕观影中）' : '个人菜单'}
          aria-expanded={open}
          className={cn(
            'relative w-8 h-8 rounded-full flex items-center justify-center text-xs font-semibold transition-all border',
            open
              ? 'bg-accent text-on-accent border-accent'
              : 'bg-chip text-content border-line hover:bg-hover'
          )}
        >
          {initial}
          {incognitoMode && (
            <span
              aria-hidden
              className="absolute -bottom-0.5 -right-0.5 w-[7px] h-[7px] rounded-full bg-rating ring-2 ring-surface"
            />
          )}
        </button>

        {open && (
          <div
            role="menu"
            className="absolute right-0 mt-2.5 w-60 rounded-2xl bg-surface-raised border border-line p-2 shadow-[0_16px_48px_rgba(17,19,21,0.12)] animate-fade-in z-50"
          >
            {/* 用户身份摘要 */}
            <div className="px-3 py-2.5 border-b border-line/70 mb-1">
              <div className="flex items-center justify-between gap-2">
                <span className="text-sm font-semibold text-content truncate">
                  {user?.displayName || '管理员'}
                </span>
                <span
                  className={cn(
                    'text-[10px] px-2 py-0.5 rounded-full font-medium shrink-0',
                    user?.role === 'admin'
                      ? 'bg-accent text-on-accent'
                      : 'bg-chip text-muted'
                  )}
                >
                  {user?.role === 'admin' ? '管理员' : '成员'}
                </span>
              </div>
              <p className="text-xs text-faint mt-0.5 truncate">
                @{user?.username || 'admin'}
                {user?.teenMode ? ' · 青少年模式' : ''}
              </p>
            </div>

            {user?.role === 'admin' && (
              <Link
                href="/admin"
                onClick={() => setOpen(false)}
                className="flex items-center gap-2.5 rounded-xl px-3 py-2 text-sm text-content hover:bg-hover transition-colors font-medium"
              >
                <Icon name="shield" className="w-4 h-4 text-muted" />
                管理后台
              </Link>
            )}

            <div className="my-1 border-t border-line/70" />

            {/* 无痕观影：开关式入口，顶栏不再单放按钮 */}
            <div className="flex items-center gap-2.5 rounded-xl px-3 py-1.5">
              <Icon name={incognitoMode ? 'eyeOff' : 'eye'} className="w-4 h-4 shrink-0 text-muted" />
              <span className="flex-1 min-w-0 text-sm text-muted">无痕观影</span>
              <Switch
                checked={incognitoMode}
                onChange={(value) => updateSettings({ incognitoMode: value })}
                label="无痕观影"
                title="开启后不写入观看历史与搜索记录"
              />
            </div>

            <button
              type="button"
              onClick={() => {
                setOpen(false);
                onOpenHistory();
              }}
              className="w-full flex items-center gap-2.5 rounded-xl px-3 py-2 text-sm text-muted hover:text-content hover:bg-hover transition-colors text-left"
            >
              <Icon name="clock" className="w-4 h-4" />
              观看历史
            </button>

            <button
              type="button"
              onClick={() => {
                setOpen(false);
                onOpenDownloads();
              }}
              className="w-full flex items-center gap-2.5 rounded-xl px-3 py-2 text-sm text-muted hover:text-content hover:bg-hover transition-colors text-left"
            >
              <Icon name="download" className="w-4 h-4" />
              下载管理
            </button>

            <button
              type="button"
              onClick={() => {
                setOpen(false);
                onOpenSettings();
              }}
              className="w-full flex items-center gap-2.5 rounded-xl px-3 py-2 text-sm text-muted hover:text-content hover:bg-hover transition-colors text-left"
            >
              <Icon name="gear" className="w-4 h-4" />
              个人中心与源设置
            </button>

            <button
              type="button"
              onClick={() => {
                setOpen(false);
                setDevicesOpen(true);
              }}
              className="w-full flex items-center gap-2.5 rounded-xl px-3 py-2 text-sm text-muted hover:text-content hover:bg-hover transition-colors text-left"
            >
              <Icon name="server" className="w-4 h-4" />
              已登录设备管理
            </button>

            <button
              type="button"
              onClick={() => {
                setOpen(false);
                setFeedbackOpen(true);
              }}
              className="w-full flex items-center gap-2.5 rounded-xl px-3 py-2 text-sm text-muted hover:text-content hover:bg-hover transition-colors text-left"
            >
              <Icon name="message" className="w-4 h-4" />
              求片 / 线路报修
            </button>

            <div className="my-1 border-t border-line/70" />

            <button
              type="button"
              onClick={async () => {
                setOpen(false);
                await logout();
              }}
              className="w-full flex items-center gap-2.5 rounded-xl px-3 py-2 text-sm text-danger hover:bg-danger/10 transition-colors text-left"
            >
              <Icon name="logout" className="w-4 h-4" />
              退出登录
            </button>
          </div>
        )}
      </div>

      {devicesOpen && <DeviceSessionsModal onClose={() => setDevicesOpen(false)} />}
      {feedbackOpen && <FeedbackModal onClose={() => setFeedbackOpen(false)} />}
    </>
  );
}

function DeviceSessionsModal({ onClose }: { onClose: () => void }) {
  const { toast } = useToast();
  const [sessions, setSessions] = useState<DeviceSessionInfo[]>([]);
  const [loading, setLoading] = useState(true);
  const [kicking, setKicking] = useState<string | null>(null);

  const load = async () => {
    setLoading(true);
    try {
      const res = await api.sessions();
      setSessions(res.sessions);
    } catch (err) {
      toast(err instanceof Error ? err.message : '加载设备列表失败', 'error');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const kick = async (sessionId: string) => {
    setKicking(sessionId);
    try {
      await api.revokeSession(sessionId);
      setSessions((prev) => prev.filter((s) => s.id !== sessionId));
      toast('已将该设备踢下线', 'success');
    } catch (err) {
      toast(err instanceof Error ? err.message : '操作失败', 'error');
    } finally {
      setKicking(null);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[95] flex items-center justify-center bg-black/35 backdrop-blur-sm animate-fade-in p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="bg-surface rounded-2xl border border-line p-6 w-full max-w-lg shadow-[0_24px_60px_rgba(17,19,21,0.14)]">
        <div className="flex items-center justify-between mb-4">
          <div>
            <h3 className="text-base font-semibold text-content">已登录设备管理</h3>
            <p className="text-xs text-muted mt-0.5">可随时将陌生或旧设备单独踢下线</p>
          </div>
          <button type="button" onClick={onClose} aria-label="关闭" className="p-1.5 rounded-full text-muted hover:bg-hover">
            <Icon name="close" className="w-4 h-4" />
          </button>
        </div>

        <div className="space-y-2.5 max-h-[55vh] overflow-y-auto scrollbar-thin pr-1">
          {loading ? (
            <p className="text-sm text-muted py-6 text-center">加载中...</p>
          ) : sessions.length === 0 ? (
            <p className="text-sm text-muted py-6 text-center">暂无活跃设备会话</p>
          ) : (
            sessions.map((s) => (
              <div
                key={s.id}
                className="flex items-center justify-between gap-3 rounded-xl border border-line/80 bg-card px-3.5 py-3"
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="text-sm font-medium text-content truncate">{s.deviceName}</span>
                    {s.isCurrent && (
                      <span className="text-[10px] px-2 py-0.5 rounded-full bg-success/15 text-success font-medium">
                        当前设备
                      </span>
                    )}
                  </div>
                  <p className="text-xs text-faint mt-0.5 tabular-nums truncate">
                    {s.displayName} · IP {s.ip} · {new Date(s.createdAt).toLocaleString()}
                  </p>
                </div>
                {!s.isCurrent && (
                  <button
                    type="button"
                    disabled={kicking === s.id}
                    onClick={() => kick(s.id)}
                    className="btn-sm btn-ghost text-danger hover:bg-danger/10 shrink-0"
                  >
                    {kicking === s.id ? '处理中...' : '踢下线'}
                  </button>
                )}
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
}

function FeedbackModal({ onClose }: { onClose: () => void }) {
  const { toast } = useToast();
  const [type, setType] = useState<'request' | 'repair'>('request');
  const [title, setTitle] = useState('');
  const [detail, setDetail] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim() || submitting) return;
    setSubmitting(true);
    try {
      await api.submitFeedback({ type, title: title.trim(), detail: detail.trim() });
      toast('已提交至管理员待办队列', 'success');
      onClose();
    } catch (err) {
      toast(err instanceof Error ? err.message : '提交失败', 'error');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[95] flex items-center justify-center bg-black/35 backdrop-blur-sm animate-fade-in p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="bg-surface rounded-2xl border border-line p-6 w-full max-w-md shadow-[0_24px_60px_rgba(17,19,21,0.14)]">
        <div className="flex items-center justify-between mb-4">
          <div>
            <h3 className="text-base font-semibold text-content">求片 / 线路报修</h3>
            <p className="text-xs text-muted mt-0.5">直达管理员后台待办队列</p>
          </div>
          <button type="button" onClick={onClose} aria-label="关闭" className="p-1.5 rounded-full text-muted hover:bg-hover">
            <Icon name="close" className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={submit} className="space-y-3.5">
          <div className="grid grid-cols-2 p-1 rounded-full bg-chip">
            <button
              type="button"
              onClick={() => setType('request')}
              className={cn(
                'py-1.5 text-xs font-medium rounded-full transition-colors',
                type === 'request' ? 'bg-accent text-on-accent' : 'text-muted hover:text-content'
              )}
            >
              想看求片
            </button>
            <button
              type="button"
              onClick={() => setType('repair')}
              className={cn(
                'py-1.5 text-xs font-medium rounded-full transition-colors',
                type === 'repair' ? 'bg-accent text-on-accent' : 'text-muted hover:text-content'
              )}
            >
              源站/线路报修
            </button>
          </div>

          <input
            type="text"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder={type === 'request' ? '片名 / 年份（如 沙丘 2 4K）' : '失效片名或源站名称'}
            className="input w-full"
            maxLength={120}
            autoFocus
          />

          <textarea
            value={detail}
            onChange={(e) => setDetail(e.target.value)}
            placeholder="补充说明（可选，如期望清晰度、报错信息等）"
            className="input w-full min-h-[88px] resize-none"
            maxLength={600}
          />

          <div className="flex justify-end gap-2 pt-1">
            <button type="button" onClick={onClose} className="btn-ghost">
              取消
            </button>
            <button type="submit" disabled={submitting || !title.trim()} className="btn-primary">
              {submitting ? '提交中...' : '提交反馈'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}