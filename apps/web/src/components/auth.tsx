'use client';

import Link from 'next/link';
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { api, onUnauthorized, STATUS_QUERY_KEY } from '@/lib/client-api';
import { setActiveProfileId } from '@/lib/db';
import { scheduleIdleSync } from '@/lib/sync-client';
import { applyEnvPresets } from '@/lib/subscription-sync';
import type {
  AnnouncementItem,
  AuthStatusResponse,
  AuthUserInfo,
  PublicSiteConfig,
  RegistrationMode,
} from '@/lib/types';
import { useToast } from './toast';
import { cn } from '@/lib/utils';

/**
 * 认证上下文：
 * - 页面加载时查询 /api/status 判断会话有效性、用户角色与站点模式；
 * - 任何 API 返回 401/503 时全局打开登录框。
 */

type SetupRequired = boolean;

interface AuthContextValue {
  checked: boolean;
  verified: boolean;
  /** 服务器未设置 PASSWORD，需要管理员配置 */
  setupRequired: SetupRequired;
  /** /api/status 返回的应用版本（构建时从 package.json 注入） */
  version: string | null;
  authMode: 'single' | 'multi';
  user: AuthUserInfo | null;
  aiConfigured: boolean;
  allowMemberOwnKey: boolean;
  /** 站点公开配置（品牌 / 公告 / 页脚 / 安全策略） */
  siteConfig: PublicSiteConfig | null;
  /** 当前生效的公告列表 */
  announcements: AnnouncementItem[];
  /** 注册模式：closed / invite / approval / open */
  registrationMode: RegistrationMode;
  requireReason: boolean;
  openLogin: () => void;
  logout: () => Promise<void>;
  refreshStatus: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue>({
  checked: false,
  verified: false,
  setupRequired: false,
  version: null,
  authMode: 'single',
  user: null,
  aiConfigured: false,
  allowMemberOwnKey: true,
  siteConfig: null,
  announcements: [],
  registrationMode: 'closed',
  requireReason: false,
  openLogin: () => {},
  logout: async () => {},
  refreshStatus: async () => {},
});

export function useAuth(): AuthContextValue {
  return useContext(AuthContext);
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [checked, setChecked] = useState(false);
  const [verified, setVerified] = useState(false);
  const [setupRequired, setSetupRequired] = useState(false);
  const [version, setVersion] = useState<string | null>(null);
  const [authMode, setAuthMode] = useState<'single' | 'multi'>('single');
  const [user, setUser] = useState<AuthUserInfo | null>(null);
  const [aiConfigured, setAiConfigured] = useState(false);
  const [allowMemberOwnKey, setAllowMemberOwnKey] = useState(true);
  const [siteConfig, setSiteConfig] = useState<PublicSiteConfig | null>(null);
  const [announcements, setAnnouncements] = useState<AnnouncementItem[]>([]);
  const [registrationMode, setRegistrationMode] = useState<RegistrationMode>('closed');
  const [requireReason, setRequireReason] = useState(false);
  const [modalOpen, setModalOpen] = useState(false);
  const { toast } = useToast();
  const queryClient = useQueryClient();

  const applyStatus = useCallback((s: AuthStatusResponse) => {
    setVerified(s.verified);
    setSetupRequired(!s.passwordRequired);
    setVersion(s.version);
    setAuthMode(s.authMode === 'multi' ? 'multi' : 'single');
    setUser(s.user ?? null);
    setActiveProfileId(s.user?.id);
    if (s.verified) {
      // 进页自动同步延后到空闲：不抢首屏数据 / 字体 / 封面图加载的带宽与主线程
      scheduleIdleSync(s.user?.id || 'single-admin');
    }
    setAiConfigured(Boolean(s.aiConfigured));
    setAllowMemberOwnKey(s.allowMemberOwnKey !== false);
    if (s.siteConfig) setSiteConfig(s.siteConfig);
    setAnnouncements(Array.isArray(s.announcements) ? s.announcements : []);
    if (s.registrationMode) setRegistrationMode(s.registrationMode);
    setRequireReason(Boolean(s.requireReason));
  }, []);

  const refreshStatus = useCallback(async () => {
    try {
      const s = await queryClient.fetchQuery<AuthStatusResponse>({
        queryKey: STATUS_QUERY_KEY,
        queryFn: () => api.status(),
        staleTime: 0,
      });
      applyStatus(s);
    } catch {
      // 忽略刷新失败
    }
  }, [queryClient, applyStatus]);

  useEffect(() => {
    let cancelled = false;
    queryClient
      .fetchQuery({ queryKey: STATUS_QUERY_KEY, queryFn: () => api.status() })
      .then((s) => {
        if (cancelled) return;
        applyStatus(s);
        setChecked(true);
      })
      .catch(() => {
        if (!cancelled) setChecked(true);
      });
    return () => {
      cancelled = true;
    };
  }, [queryClient, applyStatus]);

  useEffect(
    () =>
      onUnauthorized((event) => {
        const setup = (event as CustomEvent).detail === 'setup';
        setSetupRequired(setup);
        setVerified(false);
        setUser(null);
        setModalOpen(true);
      }),
    []
  );

  const openLogin = useCallback(() => setModalOpen(true), []);

  const logout = useCallback(async () => {
    try {
      await api.logout();
    } finally {
      setVerified(false);
      setUser(null);
      queryClient.invalidateQueries({ queryKey: STATUS_QUERY_KEY });
      toast('已退出登录', 'info');
    }
  }, [toast, queryClient]);

  const handleLoginSuccess = useCallback(
    async (loggedInUser?: AuthUserInfo) => {
      setVerified(true);
      setSetupRequired(false);
      if (loggedInUser) setUser(loggedInUser);
      setModalOpen(false);
      queryClient.invalidateQueries();
      toast('欢迎回到放映室', 'success');
      try {
        const status = await queryClient.fetchQuery<AuthStatusResponse>({
          queryKey: STATUS_QUERY_KEY,
          queryFn: () => api.status(),
          staleTime: 0,
        });
        if (status) {
          applyStatus(status);
          await applyEnvPresets(status, { verified: true });
        }
      } catch {
        // 补拉预置数据失败不影响登录后的正常使用
      }
    },
    [toast, queryClient, applyStatus]
  );

  // 稳定 value：AuthProvider 因登录框开关等自身状态重渲染时，
  // 不应带着全站 useAuth() 消费者一起重渲染
  const contextValue = useMemo<AuthContextValue>(
    () => ({
      checked,
      verified,
      setupRequired,
      version,
      authMode,
      user,
      aiConfigured,
      allowMemberOwnKey,
      siteConfig,
      announcements,
      registrationMode,
      requireReason,
      openLogin,
      logout,
      refreshStatus,
    }),
    [
      checked,
      verified,
      setupRequired,
      version,
      authMode,
      user,
      aiConfigured,
      allowMemberOwnKey,
      siteConfig,
      announcements,
      registrationMode,
      requireReason,
      openLogin,
      logout,
      refreshStatus,
    ]
  );

  return (
    <AuthContext.Provider
      value={contextValue}
    >
      {children}
      {modalOpen && (
        <LoginModal
          setupRequired={setupRequired}
          defaultMode={authMode}
          registrationMode={registrationMode}
          requireReason={requireReason}
          onSuccess={handleLoginSuccess}
          onClose={() => setModalOpen(false)}
        />
      )}
    </AuthContext.Provider>
  );
}

function LoginModal({
  setupRequired,
  defaultMode,
  registrationMode,
  requireReason,
  onSuccess,
  onClose,
}: {
  setupRequired: boolean;
  defaultMode: 'single' | 'multi';
  registrationMode: RegistrationMode;
  requireReason: boolean;
  onSuccess: (user?: AuthUserInfo) => void;
  onClose: () => void;
}) {
  const [mode, setMode] = useState<'single' | 'multi'>(defaultMode);
  const [authTab, setAuthTab] = useState<'login' | 'register'>('login');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [inviteCode, setInviteCode] = useState('');
  const [reason, setReason] = useState('');
  const [pendingMessage, setPendingMessage] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    inputRef.current?.focus();
  }, [mode]);

  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [onClose]);

  const submitRegister = async () => {
    if (loading) return;
    if (username.trim().length < 3) {
      setError('账号名需为 3~24 位字母、数字、下划线或短横线');
      return;
    }
    if (password.length < 6) {
      setError('密码至少 6 位');
      return;
    }
    setLoading(true);
    setError('');
    try {
      const res = await api.register({
        username: username.trim(),
        password,
        inviteCode: registrationMode === 'invite' ? inviteCode.trim() : undefined,
        reason: registrationMode === 'approval' ? reason.trim() : undefined,
        remember: true,
      });
      if (res.pending) {
        setPendingMessage(res.message || '申请已提交，请等待管理员审批');
        return;
      }
      onSuccess(res.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : '注册失败');
      setPassword('');
      inputRef.current?.focus();
    } finally {
      setLoading(false);
    }
  };

  const submit = async () => {
    if (!password.trim() || loading) return;
    if (mode === 'multi' && !username.trim()) {
      setError('请输入账号名');
      return;
    }
    setLoading(true);
    setError('');
    try {
      const res = await api.loginWithOptions({
        mode,
        username: mode === 'multi' ? username.trim() : undefined,
        password,
        remember: true,
      });
      onSuccess(res.user);
    } catch (err) {
      const msg = err instanceof Error ? err.message : '验证失败';
      setError(msg === '需要登录' ? '密码或账号错误' : msg);
      setPassword('');
      inputRef.current?.focus();
    } finally {
      setLoading(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[95] flex items-center justify-center bg-black/35 backdrop-blur-sm animate-fade-in"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className="bg-surface rounded-2xl border border-line p-7 w-full max-w-sm mx-4 shadow-[0_24px_60px_rgba(17,19,21,0.14)]"
        role="dialog"
        aria-modal="true"
        aria-label={setupRequired ? '需要配置密码' : '访问验证'}
      >
        {setupRequired ? (
          <>
            <h2 className="text-lg font-semibold text-content mb-3">需要配置密码</h2>
            <p className="text-sm text-muted leading-relaxed">
              为确保安全，必须设置 <code className="text-accent">PASSWORD</code> 环境变量才能使用本服务。
              请联系管理员在部署配置中添加该变量后重启服务。
            </p>
          </>
        ) : (
          <>
            <div className="flex items-center justify-between mb-1">
              <h2 className="text-lg font-semibold text-content">
                {authTab === 'register' ? '注册账号' : '访问验证'}
              </h2>
              <Link
                href="/login"
                onClick={onClose}
                className="text-xs text-muted hover:text-content transition-colors"
              >
                前往独立登录页 →
              </Link>
            </div>
            <p className="text-sm text-muted mb-4">
              {authTab === 'register' ? '注册后自动登录，片库与进度独立保存' : '私人影院 · 登录后自动同步片库与进度'}
            </p>

            {registrationMode !== 'closed' && (
              <div className="grid grid-cols-2 p-1 rounded-full bg-chip mb-3">
                <button
                  type="button"
                  onClick={() => {
                    setAuthTab('login');
                    setError('');
                    setPendingMessage('');
                  }}
                  className={cn(
                    'py-1.5 text-xs font-medium rounded-full transition-colors',
                    authTab === 'login' ? 'bg-accent text-on-accent' : 'text-muted hover:text-content'
                  )}
                >
                  登录
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setAuthTab('register');
                    setError('');
                    setPendingMessage('');
                  }}
                  className={cn(
                    'py-1.5 text-xs font-medium rounded-full transition-colors',
                    authTab === 'register' ? 'bg-accent text-on-accent' : 'text-muted hover:text-content'
                  )}
                >
                  注册账号
                </button>
              </div>
            )}

            {authTab === 'register' && registrationMode !== 'closed' ? (
              pendingMessage ? (
                <div className="rounded-xl bg-chip p-3.5 text-sm text-muted leading-relaxed">{pendingMessage}</div>
              ) : (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  submitRegister();
                }}
                className="space-y-3"
              >
                <input
                  type="text"
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  className="input w-full"
                  placeholder="账号名（3~24 位字母数字）"
                  autoComplete="username"
                />
                <input
                  type="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="input w-full"
                  placeholder="设置密码（至少 6 位）"
                  autoComplete="new-password"
                />
                {registrationMode === 'invite' && (
                  <input
                    type="text"
                    value={inviteCode}
                    onChange={(e) => setInviteCode(e.target.value)}
                    className="input w-full font-mono"
                    placeholder="邀请码（LTV-XXXX-XXXX）"
                  />
                )}
                {registrationMode === 'approval' && (
                  <textarea
                    value={reason}
                    onChange={(e) => setReason(e.target.value)}
                    className="input w-full min-h-[64px]"
                    placeholder={requireReason ? '申请说明（必填）' : '申请说明（可选）'}
                  />
                )}
                {error && <p className="text-sm text-danger">{error}</p>}
                <button type="submit" className="btn-primary w-full py-2.5" disabled={loading}>
                  {loading ? '提交中...' : registrationMode === 'approval' ? '提交注册申请' : '注册并登录'}
                </button>
              </form>
              )
            ) : (
            <>
            <div className="grid grid-cols-2 p-1 rounded-full bg-chip mb-4">
              <button
                type="button"
                onClick={() => {
                  setMode('multi');
                  setError('');
                }}
                className={cn(
                  'py-1.5 text-xs font-medium rounded-full transition-colors',
                  mode === 'multi' ? 'bg-accent text-on-accent' : 'text-muted hover:text-content'
                )}
              >
                账号登录
              </button>
              <button
                type="button"
                onClick={() => {
                  setMode('single');
                  setError('');
                }}
                className={cn(
                  'py-1.5 text-xs font-medium rounded-full transition-colors',
                  mode === 'single' ? 'bg-accent text-on-accent' : 'text-muted hover:text-content'
                )}
              >
                单密码模式
              </button>
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                submit();
              }}
              className="space-y-3"
            >
              {mode === 'multi' && (
                <input
                  type="text"
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  className="input w-full"
                  placeholder="账号名（如 admin）"
                  autoComplete="username"
                />
              )}
              <input
                ref={inputRef}
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="input w-full"
                placeholder="密码"
                autoComplete="current-password"
              />
              {error && <p className="text-sm text-danger">{error}</p>}
              <button type="submit" className="btn-primary w-full py-2.5" disabled={loading || !password.trim()}>
                {loading ? '验证中...' : '进入放映室'}
              </button>
            </form>
            </>
            )}
          </>
        )}
      </div>
    </div>
  );
}
