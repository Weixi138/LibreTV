'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { useQueryClient } from '@tanstack/react-query';
import { api, STATUS_QUERY_KEY } from '@/lib/client-api';
import { sanitizeRedirect, validateUsername, validateRegisterForm } from '@/lib/auth-client';
import { applyEnvPresets } from '@/lib/subscription-sync';
import type { AuthStatusResponse } from '@/lib/types';
import { useAuth } from '@/components/auth';
import { Icon } from '@/components/icon';
import { ThemeToggle } from '@/components/theme';
import { useToast } from '@/components/toast';
import { cn } from '@/lib/utils';

export type AuthMode = 'login' | 'register';

/**
 * v5 珍珠白画廊认证卡片：/login 与 /register 共用同一套视觉与登录/注册表单。
 * 注册 Tab 在任何 registrationMode 下都保留可见，closed 时展示状态说明卡。
 */
export function AuthCard({ defaultTab = 'login' }: { defaultTab?: AuthMode }) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { checked, verified, setupRequired, authMode, user, siteConfig, registrationMode, requireReason, refreshStatus } =
    useAuth();
  const { toast } = useToast();
  const queryClient = useQueryClient();

  const [tab, setTab] = useState<AuthMode>(defaultTab);
  const [mode, setMode] = useState<'single' | 'multi'>(authMode);
  const [username, setUsername] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [inviteCode, setInviteCode] = useState('');
  const [registerReason, setRegisterReason] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [remember, setRemember] = useState(true);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [pendingMessage, setPendingMessage] = useState('');

  useEffect(() => {
    setMode(authMode);
  }, [authMode]);

  // 深链：/login?tab=register 或 ?mode=register 自动切换到注册 Tab
  useEffect(() => {
    const deepLink = searchParams.get('tab') || searchParams.get('mode');
    if (deepLink === 'register') setTab('register');
  }, [searchParams]);

  const usernameError = tab === 'register' && username.length > 0 ? validateUsername(username) : null;

  const switchTab = (next: AuthMode) => {
    setTab(next);
    setError('');
    setPendingMessage('');
  };

  /** 登录/注册成功后统一刷新状态、应用预置订阅并按安全 redirectTo 跳转 */
  const finish = async (target: string, message: string) => {
    // refreshStatus 同步 AuthProvider 上下文，并把最新 /api/status 写入 React Query 缓存
    await refreshStatus();
    const status = queryClient.getQueryData<AuthStatusResponse>(STATUS_QUERY_KEY);
    try {
      if (status) await applyEnvPresets(status, { verified: true });
    } catch {
      // 补拉预置数据失败不影响登录后的正常使用
    }
    toast(message, 'success');
    router.replace(target);
  };

  const handleRegister = async (e: React.FormEvent) => {
    e.preventDefault();
    if (loading || registrationMode === 'closed') return;
    const invalid = validateRegisterForm({
      username,
      password,
      confirmPassword,
      mode: registrationMode,
      inviteCode,
      reason: registerReason,
      requireReason,
    });
    if (invalid) {
      setError(invalid);
      return;
    }
    setLoading(true);
    setError('');
    try {
      const res = await api.register({
        username: username.trim(),
        displayName: displayName.trim() || undefined,
        password,
        inviteCode: registrationMode === 'invite' ? inviteCode.trim() : undefined,
        reason: registrationMode === 'approval' ? registerReason.trim() : undefined,
        remember,
      });
      if (res.pending) {
        setPendingMessage(res.message || '申请已提交，请等待管理员审批');
        return;
      }
      await finish(sanitizeRedirect(searchParams.get('redirect')), '注册成功，欢迎加入放映室');
    } catch (err) {
      setError(err instanceof Error ? err.message : '注册失败');
    } finally {
      setLoading(false);
    }
  };

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!password.trim() || loading) return;
    if (mode === 'multi' && !username.trim()) {
      setError('请输入账号名');
      return;
    }
    setLoading(true);
    setError('');
    try {
      await api.loginWithOptions({
        mode,
        username: mode === 'multi' ? username.trim() : undefined,
        password,
        remember,
      });
      await finish(sanitizeRedirect(searchParams.get('redirect')), '欢迎回到放映室');
    } catch (err) {
      setError(err instanceof Error ? err.message : '登录失败，请检查凭证');
    } finally {
      setLoading(false);
    }
  };

  const isRegister = tab === 'register';

  return (
    <div className="min-h-screen flex flex-col justify-between px-4 py-6 sm:py-10">
      {/* 顶部极简返回栏 */}
      <div className="mx-auto w-full max-w-[440px] flex items-center justify-between">
        <Link
          href="/"
          className="inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-sm text-muted hover:text-content hover:bg-hover transition-colors"
        >
          <Icon name="arrowLeft" className="w-4 h-4" />
          返回影院首页
        </Link>
        <ThemeToggle />
      </div>

      {/* 居中画廊认证卡片 */}
      <main className="mx-auto w-full max-w-[440px] my-8">
        <div className="rounded-[24px] bg-surface border border-line/80 p-5 sm:p-6 shadow-[0_20px_60px_rgba(17,19,21,0.07)]">
          {/* 顶部电影感剧照舞台（纯矢量/光学渐变，零外部依赖） */}
          <div className="relative aspect-[16/9] w-full rounded-[16px] overflow-hidden mb-6 bg-gradient-to-br from-[#DCE8F5] via-[#EEF3F8] to-[#F7E9DC] dark:from-[#1F2733] dark:via-[#222630] dark:to-[#2B2420] border border-line/60">
            <svg
              viewBox="0 0 640 360"
              className="w-full h-full object-cover"
              aria-hidden
              preserveAspectRatio="xMidYMid slice"
            >
              <defs>
                <linearGradient id="auth-sky" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="#CBE0F5" stopOpacity="0.9" />
                  <stop offset="55%" stopColor="#E9F2FA" stopOpacity="0.85" />
                  <stop offset="100%" stopColor="#FDF6EC" stopOpacity="0.9" />
                </linearGradient>
                <linearGradient id="auth-sea" x1="0" y1="0" x2="1" y2="1">
                  <stop offset="0%" stopColor="#4A90C4" stopOpacity="0.85" />
                  <stop offset="100%" stopColor="#72B5DF" stopOpacity="0.7" />
                </linearGradient>
              </defs>
              <rect width="640" height="360" fill="url(#auth-sky)" />
              <circle cx="490" cy="90" r="44" fill="#FFF7E6" opacity="0.75" />
              <path d="M0 215 Q160 198 340 212 T640 205 L640 360 L0 360 Z" fill="url(#auth-sea)" />
              <path d="M0 230 Q180 140 360 185 T640 165 L640 218 Q420 226 0 235 Z" fill="#84A98C" opacity="0.45" />
              <path d="M0 278 L640 236" stroke="#111315" strokeWidth="2.5" strokeOpacity="0.22" />
              <path d="M0 288 L640 246" stroke="#111315" strokeWidth="2" strokeOpacity="0.14" />
              <rect x="405" y="218" width="136" height="44" rx="8" fill="#1F6F54" opacity="0.9" />
              <rect x="415" y="227" width="24" height="16" rx="3" fill="#F8F9FB" opacity="0.9" />
              <rect x="445" y="227" width="24" height="16" rx="3" fill="#F8F9FB" opacity="0.9" />
              <rect x="475" y="227" width="24" height="16" rx="3" fill="#F8F9FB" opacity="0.9" />
              <rect x="505" y="227" width="24" height="16" rx="3" fill="#F8F9FB" opacity="0.9" />
              <rect x="405" y="247" width="136" height="5" fill="#F3E5AB" opacity="0.85" />
            </svg>
            <div className="absolute inset-0 bg-gradient-to-t from-black/15 via-transparent to-transparent pointer-events-none" />
          </div>

          {/* 品牌标题 */}
          <div className="text-center mb-6">
            <div className="inline-flex items-center justify-center gap-2.5 text-content mb-1.5">
              {siteConfig?.logoUrl ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={siteConfig.logoUrl} alt="" className="w-7 h-7 rounded-md object-cover" />
              ) : (
                <Icon name="playSolid" className="w-7 h-7" />
              )}
              <span className="font-display text-3xl font-bold tracking-tight">
                {siteConfig?.siteName || 'LibreTV'}
              </span>
            </div>
            <p className="text-xs sm:text-sm text-muted">
              {siteConfig?.siteSubtitle || '私人影院'} · 登录后自动同步片库与进度
            </p>
          </div>

          {verified && user && (
            <div className="mb-5 rounded-xl bg-chip/80 border border-line px-3.5 py-2.5 flex items-center justify-between gap-2 text-xs">
              <span className="text-muted">
                当前已登录：<strong className="text-content">{user.displayName}</strong>
                {user.role === 'admin' ? '（管理员）' : '（成员）'}
              </span>
              <Link href={user.role === 'admin' ? '/admin' : '/'} className="text-content font-medium hover:underline">
                直接进入 →
              </Link>
            </div>
          )}

          {setupRequired ? (
            <div className="rounded-2xl bg-chip p-4 text-sm text-muted leading-relaxed space-y-2">
              <p className="font-medium text-content">首次部署初始化</p>
              <p>
                服务器尚未配置 <code className="text-content font-medium">PASSWORD</code> 环境变量或成员账号。
                请在部署配置中添加后重启服务；初始化完成后即可在此登录，或由管理员在
                <code className="text-content font-medium"> /admin</code> → 用户与注册中开启注册。
              </p>
            </div>
          ) : (
            <>
              {/* 登录 / 注册 顶层胶囊：任何 registrationMode 下都保留注册入口 */}
              <div className="grid grid-cols-2 p-1 rounded-full bg-chip mb-3" role="tablist" aria-label="登录或注册">
                <button
                  type="button"
                  role="tab"
                  aria-selected={tab === 'login'}
                  onClick={() => switchTab('login')}
                  className={cn(
                    'py-2 text-sm font-medium rounded-full transition-all',
                    tab === 'login' ? 'bg-accent text-on-accent shadow-sm' : 'text-muted hover:text-content'
                  )}
                >
                  登录
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={tab === 'register'}
                  onClick={() => switchTab('register')}
                  className={cn(
                    'py-2 text-sm font-medium rounded-full transition-all',
                    tab === 'register' ? 'bg-accent text-on-accent shadow-sm' : 'text-muted hover:text-content'
                  )}
                >
                  注册账号
                </button>
              </div>

              {isRegister && !checked ? (
                <div className="rounded-2xl bg-chip p-4 text-sm text-muted">正在读取站点注册策略...</div>
              ) : isRegister && registrationMode === 'closed' ? (
                <div className="rounded-2xl bg-chip p-4 space-y-3">
                  <p className="text-sm font-medium text-content">当前站点暂未开放自助注册</p>
                  <p className="text-sm text-muted leading-relaxed">
                    请联系管理员获取账号；管理员可在 <code className="text-content font-medium">/admin</code>
                    → 用户与注册中切换开放注册、邀请码注册或审核注册。
                  </p>
                  <button type="button" onClick={() => switchTab('login')} className="btn-primary w-full h-10 text-sm">
                    返回登录
                  </button>
                </div>
              ) : isRegister ? (
                pendingMessage ? (
                  <div className="rounded-2xl bg-chip p-4 space-y-3">
                    <div className="flex items-center gap-2 text-content">
                      <Icon name="checkCircle" className="w-5 h-5 text-success" />
                      <p className="text-sm font-medium">申请已提交</p>
                    </div>
                    <p className="text-sm text-muted leading-relaxed">{pendingMessage}</p>
                    <button type="button" onClick={() => switchTab('login')} className="btn-ghost w-full h-10 text-sm">
                      返回登录
                    </button>
                  </div>
                ) : (
                  <form onSubmit={handleRegister} className="space-y-3.5">
                    <div>
                      <div className="relative">
                        <span className="absolute left-3.5 top-1/2 -translate-y-1/2 text-faint pointer-events-none">
                          <Icon name="user" className="w-4 h-4" />
                        </span>
                        <input
                          type="text"
                          value={username}
                          onChange={(e) => setUsername(e.target.value)}
                          className="input w-full pl-10 h-11 rounded-xl bg-surface"
                          placeholder="用户名（3~32 位字母数字下划线）"
                          autoComplete="username"
                        />
                      </div>
                      {usernameError && <p className="text-xs text-danger mt-1 px-1">{usernameError}</p>}
                    </div>
                    <div className="relative">
                      <span className="absolute left-3.5 top-1/2 -translate-y-1/2 text-faint pointer-events-none">
                        <Icon name="edit" className="w-4 h-4" />
                      </span>
                      <input
                        type="text"
                        value={displayName}
                        onChange={(e) => setDisplayName(e.target.value)}
                        className="input w-full pl-10 h-11 rounded-xl bg-surface"
                        placeholder="显示昵称（可选）"
                      />
                    </div>
                    <div className="relative">
                      <span className="absolute left-3.5 top-1/2 -translate-y-1/2 text-faint pointer-events-none">
                        <Icon name="lock" className="w-4 h-4" />
                      </span>
                      <input
                        type={showPassword ? 'text' : 'password'}
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        className="input w-full pl-10 pr-10 h-11 rounded-xl bg-surface"
                        placeholder="设置密码（至少 6 位）"
                        autoComplete="new-password"
                      />
                      <button
                        type="button"
                        aria-label={showPassword ? '隐藏密码' : '显示密码'}
                        onClick={() => setShowPassword((v) => !v)}
                        className="absolute right-3 top-1/2 -translate-y-1/2 text-faint hover:text-content p-1"
                      >
                        <Icon name={showPassword ? 'eyeOff' : 'eye'} className="w-4 h-4" />
                      </button>
                    </div>
                    <div className="relative">
                      <span className="absolute left-3.5 top-1/2 -translate-y-1/2 text-faint pointer-events-none">
                        <Icon name="lock" className="w-4 h-4" />
                      </span>
                      <input
                        type={showPassword ? 'text' : 'password'}
                        value={confirmPassword}
                        onChange={(e) => setConfirmPassword(e.target.value)}
                        className="input w-full pl-10 h-11 rounded-xl bg-surface"
                        placeholder="确认密码"
                        autoComplete="new-password"
                      />
                    </div>
                    {registrationMode === 'invite' && (
                      <div className="relative">
                        <span className="absolute left-3.5 top-1/2 -translate-y-1/2 text-faint pointer-events-none">
                          <Icon name="ticket" className="w-4 h-4" />
                        </span>
                        <input
                          type="text"
                          value={inviteCode}
                          onChange={(e) => setInviteCode(e.target.value)}
                          className="input w-full pl-10 pr-24 h-11 rounded-xl bg-surface font-mono"
                          placeholder="邀请码（LTV-XXXX-XXXX）"
                        />
                        <span className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[10px] px-2 py-0.5 rounded-full bg-warning/15 text-warning font-medium">
                          邀请制开放
                        </span>
                      </div>
                    )}
                    {registrationMode === 'approval' && (
                      <textarea
                        value={registerReason}
                        onChange={(e) => setRegisterReason(e.target.value)}
                        className="input w-full min-h-[72px] rounded-xl bg-surface"
                        placeholder={requireReason ? '申请说明（必填）' : '申请说明（可选）'}
                      />
                    )}
                    {error && <p className="text-sm text-danger bg-danger/10 rounded-xl px-3 py-2">{error}</p>}
                    <button type="submit" disabled={loading} className="btn-primary w-full h-11 text-sm font-medium">
                      {loading
                        ? '提交中...'
                        : registrationMode === 'approval'
                          ? '提交注册申请'
                          : '创建账号并进入'}
                    </button>
                  </form>
                )
              ) : (
                <>
                  {/* 模式切换胶囊 */}
                  <div className="grid grid-cols-2 p-1 rounded-full bg-chip mb-5" role="tablist" aria-label="登录模式">
                    <button
                      type="button"
                      role="tab"
                      aria-selected={mode === 'multi'}
                      onClick={() => {
                        setMode('multi');
                        setError('');
                      }}
                      className={cn(
                        'py-2 text-sm font-medium rounded-full transition-all',
                        mode === 'multi' ? 'bg-accent text-on-accent shadow-sm' : 'text-muted hover:text-content'
                      )}
                    >
                      账号登录
                    </button>
                    <button
                      type="button"
                      role="tab"
                      aria-selected={mode === 'single'}
                      onClick={() => {
                        setMode('single');
                        setError('');
                      }}
                      className={cn(
                        'py-2 text-sm font-medium rounded-full transition-all',
                        mode === 'single' ? 'bg-accent text-on-accent shadow-sm' : 'text-muted hover:text-content'
                      )}
                    >
                      单密码模式
                    </button>
                  </div>

                  <form onSubmit={handleLogin} className="space-y-3.5">
                    {mode === 'multi' && (
                      <div className="relative">
                        <span className="absolute left-3.5 top-1/2 -translate-y-1/2 text-faint pointer-events-none">
                          <Icon name="user" className="w-4 h-4" />
                        </span>
                        <input
                          type="text"
                          value={username}
                          onChange={(e) => setUsername(e.target.value)}
                          className="input w-full pl-10 h-11 rounded-xl bg-surface"
                          placeholder="账号名（如 admin）"
                          autoComplete="username"
                          autoFocus
                        />
                      </div>
                    )}

                    <div className="relative">
                      <span className="absolute left-3.5 top-1/2 -translate-y-1/2 text-faint pointer-events-none">
                        <Icon name="shield" className="w-4 h-4" />
                      </span>
                      <input
                        type={showPassword ? 'text' : 'password'}
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        className="input w-full pl-10 pr-10 h-11 rounded-xl bg-surface"
                        placeholder={mode === 'single' ? '请输入访问密码' : '请输入密码'}
                        autoComplete="current-password"
                        autoFocus={mode === 'single'}
                      />
                      <button
                        type="button"
                        aria-label={showPassword ? '隐藏密码' : '显示密码'}
                        onClick={() => setShowPassword((v) => !v)}
                        className="absolute right-3 top-1/2 -translate-y-1/2 text-faint hover:text-content p-1"
                      >
                        <Icon name={showPassword ? 'eyeOff' : 'eye'} className="w-4 h-4" />
                      </button>
                    </div>

                    <label className="flex items-center gap-2 text-xs text-muted cursor-pointer select-none pt-0.5">
                      <input
                        type="checkbox"
                        checked={remember}
                        onChange={(e) => setRemember(e.target.checked)}
                        className="w-4 h-4 rounded border-line accent-accent"
                      />
                      记住会话 90 天
                    </label>

                    {error && <p className="text-sm text-danger bg-danger/10 rounded-xl px-3 py-2">{error}</p>}

                    <button
                      type="submit"
                      disabled={loading || !password.trim()}
                      className="btn-primary w-full h-11 text-sm font-medium mt-2"
                    >
                      {loading ? '正在进入...' : '进入放映室'}
                    </button>
                  </form>
                </>
              )}
            </>
          )}
        </div>
      </main>

      <footer className="text-center text-xs text-faint">
        LibreTV · Luminous Gallery v5
      </footer>
    </div>
  );
}