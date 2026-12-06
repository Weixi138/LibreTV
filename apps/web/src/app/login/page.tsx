'use client';

import Link from 'next/link';
import { Suspense, useEffect, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { useQueryClient } from '@tanstack/react-query';
import { api, STATUS_QUERY_KEY } from '@/lib/client-api';
import { useAuth } from '@/components/auth';
import { Icon } from '@/components/icon';
import { ThemeToggle } from '@/components/theme';
import { useToast } from '@/components/toast';
import { cn } from '@/lib/utils';

export default function LoginPage() {
  return (
    <Suspense fallback={<div className="min-h-screen bg-page" />}>
      <LoginContent />
    </Suspense>
  );
}

function LoginContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const redirectTo = searchParams.get('redirect') || '/';
  const { verified, setupRequired, authMode, user, refreshStatus, siteConfig, registrationMode, requireReason } =
    useAuth();
  const { toast } = useToast();
  const queryClient = useQueryClient();

  const [mode, setMode] = useState<'single' | 'multi'>(authMode);
  const [authTab, setAuthTab] = useState<'login' | 'register'>('login');
  const [username, setUsername] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [password, setPassword] = useState('');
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

  const handleRegister = async (e: React.FormEvent) => {
    e.preventDefault();
    if (loading) return;
    if (password.length < 6) {
      setError('密码至少 6 位');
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
      await refreshStatus();
      queryClient.invalidateQueries({ queryKey: STATUS_QUERY_KEY });
      toast('注册成功，欢迎加入放映室', 'success');
      router.replace('/');
    } catch (err) {
      setError(err instanceof Error ? err.message : '注册失败');
    } finally {
      setLoading(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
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
      await refreshStatus();
      queryClient.invalidateQueries({ queryKey: STATUS_QUERY_KEY });
      toast('欢迎回到放映室', 'success');
      const safeTarget = redirectTo.startsWith('/') && !redirectTo.startsWith('//') ? redirectTo : '/';
      router.replace(safeTarget);
    } catch (err) {
      setError(err instanceof Error ? err.message : '登录失败，请检查凭证');
    } finally {
      setLoading(false);
    }
  };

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

      {/* 居中画廊登录卡片 */}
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
                <linearGradient id="sky" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="#CBE0F5" stopOpacity="0.9" />
                  <stop offset="55%" stopColor="#E9F2FA" stopOpacity="0.85" />
                  <stop offset="100%" stopColor="#FDF6EC" stopOpacity="0.9" />
                </linearGradient>
                <linearGradient id="sea" x1="0" y1="0" x2="1" y2="1">
                  <stop offset="0%" stopColor="#4A90C4" stopOpacity="0.85" />
                  <stop offset="100%" stopColor="#72B5DF" stopOpacity="0.7" />
                </linearGradient>
              </defs>
              <rect width="640" height="360" fill="url(#sky)" />
              <circle cx="490" cy="90" r="44" fill="#FFF7E6" opacity="0.75" />
              <path d="M0 215 Q160 198 340 212 T640 205 L640 360 L0 360 Z" fill="url(#sea)" />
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
            <div className="rounded-2xl bg-chip p-4 text-sm text-muted leading-relaxed">
              服务器尚未配置 <code className="text-content font-medium">PASSWORD</code> 环境变量或成员账号。
              请在部署配置中添加后重启服务。
            </div>
          ) : (
            <>
              {/* 登录 / 注册 顶层胶囊：仅当站点开放注册时显示 */}
              {registrationMode !== 'closed' && (
                <div className="grid grid-cols-2 p-1 rounded-full bg-chip mb-3" role="tablist" aria-label="登录或注册">
                  <button
                    type="button"
                    role="tab"
                    aria-selected={authTab === 'login'}
                    onClick={() => {
                      setAuthTab('login');
                      setError('');
                      setPendingMessage('');
                    }}
                    className={cn(
                      'py-2 text-sm font-medium rounded-full transition-all',
                      authTab === 'login' ? 'bg-accent text-on-accent shadow-sm' : 'text-muted hover:text-content'
                    )}
                  >
                    登录
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={authTab === 'register'}
                    onClick={() => {
                      setAuthTab('register');
                      setError('');
                      setPendingMessage('');
                    }}
                    className={cn(
                      'py-2 text-sm font-medium rounded-full transition-all',
                      authTab === 'register' ? 'bg-accent text-on-accent shadow-sm' : 'text-muted hover:text-content'
                    )}
                  >
                    注册账号
                  </button>
                </div>
              )}

              {authTab === 'register' && registrationMode !== 'closed' ? (
                pendingMessage ? (
                  <div className="rounded-2xl bg-chip p-4 text-sm text-muted leading-relaxed">
                    {pendingMessage}
                  </div>
                ) : (
                  <form onSubmit={handleRegister} className="space-y-3.5">
                    <input
                      type="text"
                      value={username}
                      onChange={(e) => setUsername(e.target.value)}
                      className="input w-full h-11 rounded-xl bg-surface"
                      placeholder="账号名（3~24 位字母数字）"
                      autoComplete="username"
                    />
                    <input
                      type="text"
                      value={displayName}
                      onChange={(e) => setDisplayName(e.target.value)}
                      className="input w-full h-11 rounded-xl bg-surface"
                      placeholder="显示昵称（可选）"
                    />
                    <input
                      type={showPassword ? 'text' : 'password'}
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      className="input w-full h-11 rounded-xl bg-surface"
                      placeholder="设置密码（至少 6 位）"
                      autoComplete="new-password"
                    />
                    {registrationMode === 'invite' && (
                      <input
                        type="text"
                        value={inviteCode}
                        onChange={(e) => setInviteCode(e.target.value)}
                        className="input w-full h-11 rounded-xl bg-surface font-mono"
                        placeholder="邀请码（LTV-XXXX-XXXX）"
                      />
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
                          : '注册并登录'}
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
                    mode === 'multi'
                      ? 'bg-accent text-on-accent shadow-sm'
                      : 'text-muted hover:text-content'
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
                    mode === 'single'
                      ? 'bg-accent text-on-accent shadow-sm'
                      : 'text-muted hover:text-content'
                  )}
                >
                  单密码模式
                </button>
              </div>

              <form onSubmit={handleSubmit} className="space-y-3.5">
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

                {error && (
                  <p className="text-sm text-danger bg-danger/10 rounded-xl px-3 py-2">{error}</p>
                )}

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
