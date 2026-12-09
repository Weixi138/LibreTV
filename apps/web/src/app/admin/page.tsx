'use client';

import Link from 'next/link';
import { Suspense, useCallback, useEffect, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { motion } from 'framer-motion';
import { useQueryClient } from '@tanstack/react-query';
import { useAuth } from '@/components/auth';
import { Icon, type IconName } from '@/components/icon';
import { SPRING_SNAPPY } from '@/components/motion';
import { ThemeToggle } from '@/components/theme';
import { useToast } from '@/components/toast';
import { api, STATUS_QUERY_KEY } from '@/lib/client-api';
import { applyEnvPresets } from '@/lib/subscription-sync';
import {
  adminJson,
  type AdminTab,
  type AiPoolData,
  type DanmakuData,
  type FeedbackItem,
  type OverviewData,
  type RegistrationData,
  type SiteData,
  type SourcesData,
  type SystemData,
  type UsersData,
} from '@/components/admin/admin-types';
import { SourcesPanel } from '@/components/admin/sources-panel';
import { AiPoolPanel } from '@/components/admin/ai-panel';
import {
  DanmakuPanel,
  SystemAndFeedbackPanel,
  UsersPanel,
} from '@/components/admin/users-danmaku-system';
import { SitePanel } from '@/components/admin/site-panel';
import { UsersAndRegistrationPanel } from '@/components/admin/registration-panel';
import { cn } from '@/lib/utils';

const NAV_ITEMS: { id: AdminTab; label: string; icon: IconName; title: string }[] = [
  { id: 'overview', label: '总览仪表盘', icon: 'home', title: '接口与 AI 中心' },
  { id: 'sources', label: '影视与直播源', icon: 'playSolid', title: '影视与直播接口中心' },
  { id: 'ai', label: 'AI 中转站池', icon: 'cpu', title: 'AI 中转站池与配额' },
  { id: 'danmaku', label: '弹幕与净化', icon: 'message', title: '弹幕与广告净化' },
  { id: 'site', label: '网站管理', icon: 'globe', title: '站点品牌、公告与安全策略' },
  { id: 'users', label: '用户与注册', icon: 'user', title: '成员账号、注册模式与设备会话' },
  { id: 'system', label: '待办与运维', icon: 'gear', title: '求片待办与系统运维' },
];

function normalizeTab(value: string | null): AdminTab {
  return NAV_ITEMS.some((item) => item.id === value) ? (value as AdminTab) : 'overview';
}

export default function AdminPage() {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen flex items-center justify-center text-sm text-muted">
          正在加载后台...
        </div>
      }
    >
      <AdminPageContent />
    </Suspense>
  );
}

function AdminPageContent() {
  const { checked, verified, user } = useAuth();
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const router = useRouter();
  const searchParams = useSearchParams();
  const [tab, setTab] = useState<AdminTab>(() => normalizeTab(searchParams.get('tab')));
  const [focusSignal, setFocusSignal] = useState(0);
  const [aiFocusSignal, setAiFocusSignal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [probing, setProbing] = useState(false);

  /** 切换 Tab 时同步 URL，保证 /admin?tab=sources、?tab=danmaku 深链可分享、可刷新 */
  const switchTab = useCallback(
    (next: AdminTab) => {
      setTab(next);
      const params = new URLSearchParams(window.location.search);
      if (next === 'overview') params.delete('tab');
      else params.set('tab', next);
      const qs = params.toString();
      router.replace(qs ? `/admin?${qs}` : '/admin', { scroll: false });
    },
    [router]
  );

  // 浏览器前进/后退或外部修改 URL 时回同步当前 Tab
  const tabParam = searchParams.get('tab');
  useEffect(() => {
    const next = normalizeTab(tabParam);
    setTab((prev) => (prev === next ? prev : next));
  }, [tabParam]);

  const syncFrontendPresets = useCallback(async () => {
    try {
      const status = await queryClient.fetchQuery({
        queryKey: STATUS_QUERY_KEY,
        queryFn: () => api.status(),
        staleTime: 0,
      });
      if (status) await applyEnvPresets(status, { verified: true });
    } catch {
      // 忽略刷新异常
    }
  }, [queryClient]);

  const [overview, setOverview] = useState<OverviewData | null>(null);
  const [sourcesData, setSourcesData] = useState<SourcesData | null>(null);
  const [aiData, setAiData] = useState<AiPoolData | null>(null);
  const [usersData, setUsersData] = useState<UsersData | null>(null);
  const [danmakuData, setDanmakuData] = useState<DanmakuData | null>(null);
  const [siteData, setSiteData] = useState<SiteData | null>(null);
  const [registrationData, setRegistrationData] = useState<RegistrationData | null>(null);
  const [feedbackItems, setFeedbackItems] = useState<FeedbackItem[]>([]);
  const [systemData, setSystemData] = useState<SystemData | null>(null);

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [ov, src, ai, usr, dm, site, reg, fb, sys] = await Promise.all([
        adminJson<OverviewData>('/api/admin/overview'),
        adminJson<SourcesData>('/api/admin/sources'),
        adminJson<AiPoolData>('/api/admin/ai'),
        adminJson<UsersData>('/api/admin/users'),
        adminJson<DanmakuData>('/api/admin/danmaku'),
        adminJson<SiteData>('/api/admin/site'),
        adminJson<RegistrationData>('/api/admin/registration'),
        adminJson<{ items: FeedbackItem[] }>('/api/admin/feedback'),
        adminJson<SystemData>('/api/admin/system'),
      ]);
      setOverview(ov);
      setSourcesData(src);
      setAiData(ai);
      setUsersData(usr);
      setDanmakuData(dm);
      setSiteData(site);
      setRegistrationData(reg);
      setFeedbackItems(fb.items);
      setSystemData(sys);
    } catch (err) {
      toast(err instanceof Error ? err.message : '加载后台数据失败', 'error');
    } finally {
      setLoading(false);
    }
  }, [toast]);

  useEffect(() => {
    if (checked && verified && user?.role === 'admin') {
      loadAll();
    } else if (checked) {
      setLoading(false);
    }
  }, [checked, verified, user?.role, loadAll]);

  const handleProbeAll = async () => {
    setProbing(true);
    try {
      await adminJson('/api/admin/sources', { method: 'POST' });
      toast('全量测活已完成', 'success');
      await loadAll();
    } catch (err) {
      toast(err instanceof Error ? err.message : '测活失败', 'error');
    } finally {
      setProbing(false);
    }
  };

  if (!checked) {
    return (
      <div className="min-h-screen flex items-center justify-center text-sm text-muted">
        正在校验会话权限...
      </div>
    );
  }

  if (!verified) {
    return (
      <div className="min-h-screen flex items-center justify-center px-4">
        <div className="rounded-2xl bg-surface border border-line p-8 max-w-sm w-full text-center shadow-[0_16px_48px_rgba(17,19,21,0.08)]">
          <Icon name="shield" className="w-10 h-10 mx-auto text-muted mb-3" />
          <h1 className="text-lg font-semibold text-content mb-1">需要管理员登录</h1>
          <p className="text-sm text-muted mb-5">请先登录管理员账号以访问管理后台</p>
          <Link href="/login?redirect=/admin" className="btn-primary w-full py-2.5">
            前往登录
          </Link>
        </div>
      </div>
    );
  }

  if (user?.role !== 'admin') {
    return (
      <div className="min-h-screen flex items-center justify-center px-4">
        <div className="rounded-2xl bg-surface border border-line p-8 max-w-sm w-full text-center shadow-[0_16px_48px_rgba(17,19,21,0.08)]">
          <Icon name="alert" className="w-10 h-10 mx-auto text-warning mb-3" />
          <h1 className="text-lg font-semibold text-content mb-1">仅管理员可访问</h1>
          <p className="text-sm text-muted mb-5">
            当前账号（{user?.displayName || '成员'}）为普通成员，无权修改全站后台配置
          </p>
          <Link href="/" className="btn-primary w-full py-2.5">
            返回影院首页
          </Link>
        </div>
      </div>
    );
  }

  const currentMeta = NAV_ITEMS.find((item) => item.id === tab) ?? NAV_ITEMS[0];

  return (
    <div className="min-h-screen px-4 sm:px-6 lg:px-8 py-5 sm:py-7 max-w-[1320px] mx-auto">
      <div className="flex flex-col lg:flex-row gap-6 items-start">
        {/* 左侧悬浮圆角侧栏（v5 珍珠白画廊语言） */}
        <aside className="w-full lg:w-[232px] shrink-0 rounded-[24px] bg-surface border border-line/80 p-4 shadow-[0_12px_36px_rgba(17,19,21,0.04)] lg:sticky lg:top-6">
          <div className="flex items-center justify-between px-2 py-1.5 mb-3">
            <Link href="/" className="flex items-center gap-2 text-content hover:opacity-80 transition-opacity">
              <Icon name="playSolid" className="w-[18px] h-[18px]" />
              <span className="font-brand font-bold tracking-tight text-[15px]">LibreTV</span>
            </Link>
            <span className="text-[11px] font-medium px-2 py-0.5 rounded-md bg-accent text-on-accent">
              后台
            </span>
          </div>

          <nav className="flex lg:flex-col gap-1 overflow-x-auto pb-1 lg:pb-0" aria-label="后台导航">
            {NAV_ITEMS.map((item) => {
              const active = tab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => switchTab(item.id)}
                  className={cn(
                    'relative flex items-center gap-2.5 rounded-xl px-3 py-2.5 text-sm font-medium transition-colors whitespace-nowrap shrink-0 text-left',
                    active
                      ? 'text-on-accent'
                      : 'text-muted hover:text-content hover:bg-hover/70'
                  )}
                >
                  {active && (
                    <motion.span
                      layoutId="admin-sidebar-pill"
                      transition={SPRING_SNAPPY}
                      aria-hidden
                      className="absolute inset-0 rounded-xl bg-accent shadow-sm"
                    />
                  )}
                  <Icon name={item.icon} className="relative z-10 w-4 h-4 shrink-0" />
                  <span className="relative z-10">{item.label}</span>
                  {item.id === 'system' && (overview?.users.pendingFeedback ?? 0) > 0 && (
                    <span
                      className={cn(
                        'relative z-10 ml-auto text-[11px] px-1.5 py-0.5 rounded-full tabular-nums',
                        active ? 'bg-white/20 text-on-accent' : 'bg-warning/15 text-warning'
                      )}
                    >
                      {overview?.users.pendingFeedback}
                    </span>
                  )}
                </button>
              );
            })}
          </nav>

          <div className="hidden lg:block mt-6 pt-4 border-t border-line/70">
            <Link
              href="/"
              className="flex items-center gap-2 rounded-xl px-3 py-2 text-sm text-muted hover:text-content hover:bg-hover transition-colors"
            >
              <Icon name="arrowLeft" className="w-4 h-4" />
              返回影院首页
            </Link>
          </div>
        </aside>

        {/* 右侧主内容画布 */}
        <main className="flex-1 min-w-0 w-full space-y-6">
          {/* 顶部标题与操作胶囊 */}
          <header className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-content">
                管理后台 · {currentMeta.title}
              </h1>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  if (tab === 'ai') {
                    setAiFocusSignal((n) => n + 1);
                    return;
                  }
                  switchTab('sources');
                  setFocusSignal((n) => n + 1);
                }}
                className="btn-primary h-9 text-xs sm:text-sm"
              >
                <Icon name="plus" className="w-4 h-4" />
                新增接口 / 中转站
              </button>
              <button
                type="button"
                onClick={handleProbeAll}
                disabled={probing}
                className="btn-ghost h-9 text-xs sm:text-sm bg-surface"
              >
                <Icon name="refresh" className={cn('w-3.5 h-3.5', probing && 'animate-spin')} />
                {probing ? '测活中...' : '全量测活'}
              </button>
              <ThemeToggle />
            </div>
          </header>

          {loading && !overview ? (
            <div className="rounded-2xl bg-surface border border-line/80 p-12 text-center text-sm text-muted">
              正在加载后台状态...
            </div>
          ) : (
            <>
              {/* 总览仪表盘 */}
              {tab === 'overview' && overview && (
                <div className="space-y-6">
                  {/* 4 张 KPI 卡片 */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
                    <KpiCard
                      label="在线影视源"
                      value={`${overview.sources.online} / ${overview.sources.total}`}
                      dot="success"
                      sub={
                        overview.sources.avgLatencyMs !== null
                          ? `平均延迟 ${overview.sources.avgLatencyMs}ms`
                          : '点击右上角全量测活'
                      }
                    />
                    <KpiCard
                      label="AI 中转站池"
                      value={`${overview.ai.onlineRelays} 节点在线`}
                      dot={overview.ai.onlineRelays > 0 ? 'warning' : 'muted'}
                      sub={`今日 ${overview.ai.todayCalls} 次 · 故障自动切换`}
                    />
                    <KpiCard
                      label="跨站弹幕源"
                      value={overview.danmaku.enabledProviders > 0 ? '已连通' : '未启用'}
                      dot={overview.danmaku.enabledProviders > 0 ? 'success' : 'muted'}
                      sub={overview.danmaku.providerNames.join(' / ') || '暂无启用源'}
                    />
                    <KpiCard
                      label="活跃成员"
                      value={`${Math.max(1, overview.users.totalUsers)} 人`}
                      dot="muted"
                      sub={`在线会话 ${overview.users.activeSessions} · 待办 ${overview.users.pendingFeedback} 条`}
                    />
                  </div>

                  {/* 双栏概览卡片（对齐 08-admin-console.png） */}
                  <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                    {/* 左卡：影视与短剧接口下发 */}
                    <section className="rounded-2xl bg-surface border border-line/80 p-5 sm:p-6">
                      <div className="flex items-center justify-between mb-4">
                        <h2 className="text-base font-semibold text-content">影视与短剧接口下发 (全局生效)</h2>
                        <button
                          type="button"
                          onClick={() => switchTab('sources')}
                          className="text-xs text-muted hover:text-content"
                        >
                          管理全部 →
                        </button>
                      </div>
                      <div className="divide-y divide-line/60">
                        {overview.previewVodSources.length === 0 && overview.previewLiveSources.length === 0 ? (
                          <p className="text-sm text-muted py-8 text-center">
                            尚未自定义源站，当前使用环境变量默认配置
                          </p>
                        ) : (
                          <>
                            {overview.previewVodSources.map((s) => (
                              <div key={s.key} className="py-3 flex items-center justify-between gap-3">
                                <div className="flex items-center gap-2.5 min-w-0">
                                  <Icon name="playSolid" className="w-4 h-4 text-content shrink-0" />
                                  <span className="text-sm font-medium text-content truncate">{s.name}</span>
                                </div>
                                <div className="flex items-center gap-3 shrink-0">
                                  <span className="text-xs text-muted tabular-nums">
                                    {s.category === 'short' ? '短剧' : '点播'}
                                    {typeof s.latencyMs === 'number' ? ` · ${s.latencyMs}ms` : ''}
                                  </span>
                                  <span
                                    className={cn(
                                      'w-2.5 h-2.5 rounded-full',
                                      s.enabled ? 'bg-success' : 'bg-faint'
                                    )}
                                  />
                                </div>
                              </div>
                            ))}
                            {overview.previewLiveSources.map((s) => (
                              <div key={s.key} className="py-3 flex items-center justify-between gap-3">
                                <div className="flex items-center gap-2.5 min-w-0">
                                  <Icon name="bolt" className="w-4 h-4 text-content shrink-0" />
                                  <span className="text-sm font-medium text-content truncate">{s.name}</span>
                                </div>
                                <div className="flex items-center gap-3 shrink-0">
                                  <span className="text-xs text-muted tabular-nums">
                                    IPTV 直播{typeof s.latencyMs === 'number' ? ` · ${s.latencyMs}ms` : ''}
                                  </span>
                                  <span
                                    className={cn(
                                      'w-2.5 h-2.5 rounded-full',
                                      s.enabled ? 'bg-success' : 'bg-faint'
                                    )}
                                  />
                                </div>
                              </div>
                            ))}
                          </>
                        )}
                      </div>
                    </section>

                    {/* 右卡：AI 中转站与安全配额 */}
                    <section className="rounded-2xl bg-surface border border-line/80 p-5 sm:p-6">
                      <div className="flex items-center justify-between mb-4">
                        <h2 className="text-base font-semibold text-content">AI 中转站与安全配额 (Key 仅存服务端)</h2>
                        <button
                          type="button"
                          onClick={() => switchTab('ai')}
                          className="text-xs text-muted hover:text-content"
                        >
                          配置池 →
                        </button>
                      </div>

                      <div className="space-y-2.5 mb-4">
                        {overview.ai.relays.length === 0 ? (
                          <p className="text-sm text-muted py-5 text-center rounded-xl border border-dashed border-line">
                            暂未配置 AI 中转站，点击右上角「配置池」添加
                          </p>
                        ) : (
                          overview.ai.relays.slice(0, 3).map((r) => (
                            <div
                              key={r.id}
                              className={cn(
                                'rounded-xl border px-3.5 py-2.5 flex items-center justify-between gap-3',
                                r.isPrimary ? 'border-success/60 bg-success/[0.03]' : 'border-line/80'
                              )}
                            >
                              <div className="min-w-0">
                                <div className="flex items-center gap-2">
                                  <span
                                    className={cn(
                                      'w-2 h-2 rounded-full shrink-0',
                                      r.lastOk === false ? 'bg-danger' : r.enabled ? 'bg-success' : 'bg-faint'
                                    )}
                                  />
                                  <span className="text-sm font-medium text-content truncate">
                                    {r.isPrimary ? '主力 · ' : '备用 · '}
                                    {r.name}
                                  </span>
                                </div>
                                <p className="text-xs text-faint truncate pl-4">{r.baseUrl}</p>
                              </div>
                              <div className="text-right shrink-0">
                                <p className="text-xs text-muted truncate max-w-[140px]">{r.defaultModel}</p>
                                {typeof r.latencyMs === 'number' && (
                                  <p className="text-xs text-faint tabular-nums">{r.latencyMs}ms</p>
                                )}
                              </div>
                            </div>
                          ))
                        )}
                      </div>

                      <div className="space-y-2 pt-3 border-t border-line/70 text-sm">
                        <div className="flex items-center justify-between">
                          <span className="text-muted">普通成员每日 AI 限额</span>
                          <span className="font-medium text-content tabular-nums">
                            {overview.ai.policy.memberDailyLimit > 0
                              ? `${overview.ai.policy.memberDailyLimit} 次 / 天`
                              : '不限制'}
                          </span>
                        </div>
                        <div className="flex items-center justify-between">
                          <span className="text-muted">允许成员自带个人 Key</span>
                          <span className="text-xs font-medium text-content">
                            {overview.ai.policy.allowMemberOwnKey ? '已允许' : '已关闭'}
                          </span>
                        </div>
                        <div className="flex items-center justify-between">
                          <span className="text-muted">隐藏 API Key 仅服务端转发</span>
                          <span className="inline-flex items-center gap-1 rounded-full bg-chip px-2.5 py-0.5 text-xs text-muted border border-line">
                            已启用
                          </span>
                        </div>
                      </div>
                    </section>
                  </div>
                </div>
              )}

              {tab === 'sources' && sourcesData && (
                <SourcesPanel
                  sources={sourcesData.sources}
                  liveSources={sourcesData.liveSources}
                  privateSources={sourcesData.privateSources ?? []}
                  subscriptions={sourcesData.subscriptions ?? []}
                  focusSignal={focusSignal}
                  onChange={(nextVod, nextLive, nextPriv, nextSubs) => {
                    setSourcesData({
                      ...sourcesData,
                      sources: nextVod,
                      liveSources: nextLive,
                      privateSources: nextPriv ?? sourcesData.privateSources,
                      subscriptions: nextSubs ?? sourcesData.subscriptions,
                    });
                    void loadAll();
                    void syncFrontendPresets();
                  }}
                  onProbeAll={handleProbeAll}
                  probing={probing}
                />
              )}

              {tab === 'ai' && aiData && (
                <AiPoolPanel
                  relays={aiData.relays}
                  policy={aiData.policy}
                  usage={aiData.usage}
                  focusSignal={aiFocusSignal}
                  onReload={loadAll}
                />
              )}

              {tab === 'danmaku' && danmakuData && (
                <DanmakuPanel
                  danmakuConfig={danmakuData.danmakuConfig}
                  adBlacklist={danmakuData.adBlacklist}
                  onReload={loadAll}
                />
              )}

              {tab === 'site' && siteData && (
                <SitePanel siteConfig={siteData.siteConfig} onReload={loadAll} />
              )}

              {tab === 'users' && usersData && registrationData && (
                <UsersAndRegistrationPanel
                  authMode={usersData.authMode}
                  users={usersData.users}
                  sessions={usersData.sessions}
                  registration={registrationData.registrationConfig}
                  onReload={loadAll}
                  renderUsers={
                    <UsersPanel
                      authMode={usersData.authMode}
                      users={usersData.users}
                      sessions={usersData.sessions}
                      onReload={loadAll}
                    />
                  }
                />
              )}

              {tab === 'system' && systemData && (
                <SystemAndFeedbackPanel
                  feedbackItems={feedbackItems}
                  systemData={systemData}
                  onReload={loadAll}
                />
              )}
            </>
          )}
        </main>
      </div>
    </div>
  );
}

function KpiCard({
  label,
  value,
  dot,
  sub,
}: {
  label: string;
  value: string;
  dot: 'success' | 'warning' | 'muted';
  sub: string;
}) {
  return (
    <div className="rounded-2xl bg-surface border border-line/80 p-5 shadow-[0_2px_10px_rgba(17,19,21,0.02)]">
      <p className="text-xs font-medium text-muted mb-2">{label}</p>
      <p className="text-2xl font-bold tracking-tight text-content tabular-nums mb-2">{value}</p>
      <div className="flex items-center gap-1.5 text-xs text-muted">
        <span
          className={cn(
            'w-2 h-2 rounded-full shrink-0',
            dot === 'success' ? 'bg-success' : dot === 'warning' ? 'bg-warning' : 'bg-faint'
          )}
        />
        <span className="truncate tabular-nums">{sub}</span>
      </div>
    </div>
  );
}
