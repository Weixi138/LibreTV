'use client';

import { useEffect, useState } from 'react';
import type {
  AuthMode,
  DanmakuConfig,
  DanmakuProvider,
  DanmakuProviderType,
  FeedbackItem,
  ProxyConfig,
  PublicUser,
} from '@/lib/admin-dto';
import type { DeviceSessionInfo } from '@/lib/types';
import { useAuth } from '@/components/auth';
import { Icon } from '@/components/icon';
import { useToast } from '@/components/toast';
import { adminJson } from './admin-types';
import { cn } from '@/lib/utils';
import { apiPath } from '@/lib/client-api';

/** 提交弹幕源时可携带一次性的明文 AppSecret，服务端收到后立即加密落库 */
type ProviderDraft = DanmakuProvider & { appSecret?: string };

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
  const [providers, setProviders] = useState<DanmakuProvider[]>(danmakuConfig.providers);
  const [wordsText, setWordsText] = useState(danmakuConfig.blockedWords.join(', '));
  const [adText, setAdText] = useState(adBlacklist.join('\n'));
  const [saving, setSaving] = useState(false);
  const [testTitle, setTestTitle] = useState('葬送的芙莉莲');
  const [testEpisode, setTestEpisode] = useState(1);
  const [testingId, setTestingId] = useState<string | null>(null);

  // 新弹幕源表单
  const [formName, setFormName] = useState('');
  const [formType, setFormType] = useState<DanmakuProviderType>('dandan-compat');
  const [formUrl, setFormUrl] = useState('');
  const [formAppId, setFormAppId] = useState('');
  const [formAppSecret, setFormAppSecret] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);

  useEffect(() => {
    setProviders(danmakuConfig.providers);
  }, [danmakuConfig.providers]);

  const saveProviders = async (next: DanmakuProvider[], extra?: { words?: string; ad?: string }) => {
    setSaving(true);
    try {
      await adminJson('/api/admin/danmaku', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          danmakuConfig: {
            providers: next,
            blockedWords: (extra?.words ?? wordsText).split(/[,，\n]/).map((s) => s.trim()).filter(Boolean),
            subtitleSources: danmakuConfig.subtitleSources,
          },
          adBlacklist: (extra?.ad ?? adText).split(/\s+/).map((s) => s.trim()).filter(Boolean),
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

  const resetForm = () => {
    setEditingId(null);
    setFormName('');
    setFormUrl('');
    setFormAppId('');
    setFormAppSecret('');
    setFormType('dandan-compat');
  };

  /** 部署环境注入的内置 danmu-api 侧车地址（docker-compose 的 danmu-api 服务） */
  const builtinSidecarUrl = danmakuConfig.fallbackUrl || 'http://danmu-api:9321';

  /**
   * 快捷填充：把「聚合全网弹幕」的地址一键填进表单。
   * 手抄地址最容易踩的坑是漏端口或写了宿主机地址——容器里只能走服务名。
   */
  const quickFill = (url: string, name: string) => {
    setFormType('dandan-compat');
    setFormUrl(url);
    if (!formName.trim()) setFormName(name);
  };

  const startEdit = (p: DanmakuProvider) => {
    setEditingId(p.id);
    setFormName(p.name);
    setFormType(p.type);
    setFormUrl(p.url);
    setFormAppId(p.appId ?? '');
    // 编辑时密钥输入框留空表示沿用服务端既有密钥
    setFormAppSecret('');
  };

  const addProvider = async () => {
    // dandan-compat 允许留空：服务端会自动回落读取部署环境注入的 danmu-api 侧车地址
    const urlBlankButCompat = formType === 'dandan-compat' && !formUrl.trim();
    if (!formName.trim() || (!/^https?:\/\//i.test(formUrl.trim()) && !urlBlankButCompat)) {
      toast('请填写源名称与有效的 http(s) 接口地址（dandan-compat 可留空以跟随部署环境）', 'error');
      return;
    }
    const secret = formAppSecret.trim();
    if (editingId) {
      const next: ProviderDraft[] = providers.map((p): ProviderDraft =>
        p.id === editingId
          ? {
              ...p,
              name: formName.trim(),
              type: formType,
              url: formUrl.trim(),
              appId: formAppId.trim() || undefined,
              ...(secret ? { appSecret: secret } : {}),
            }
          : p
      );
      await saveProviders(next);
      resetForm();
      return;
    }
    const next: ProviderDraft[] = [
      ...providers,
      {
        id: `dm_${Date.now()}`,
        name: formName.trim(),
        type: formType,
        url: formUrl.trim(),
        appId: formAppId.trim() || undefined,
        appSecret: secret || undefined,
        priority: providers.length * 10,
        enabled: true,
      },
    ];
    await saveProviders(next);
    resetForm();
  };

  const removeProvider = async (id: string) => {
    await saveProviders(providers.filter((p) => p.id !== id));
  };

  const toggleProvider = async (id: string) => {
    await saveProviders(providers.map((p) => (p.id === id ? { ...p, enabled: !p.enabled } : p)));
  };

  const moveProvider = async (id: string, direction: -1 | 1) => {
    const idx = providers.findIndex((p) => p.id === id);
    const target = idx + direction;
    if (idx < 0 || target < 0 || target >= providers.length) return;
    const next = [...providers];
    [next[idx], next[target]] = [next[target], next[idx]];
    await saveProviders(next.map((p, i) => ({ ...p, priority: i * 10 })));
  };

  const testProvider = async (id: string) => {
    setTestingId(id);
    try {
      const res = await adminJson<{ ok: boolean; count: number; latencyMs: number; error?: string }>(
        '/api/admin/danmaku/test',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ providerId: id, title: testTitle, episode: testEpisode }),
        }
      );
      if (res.ok) {
        toast(`${res.latencyMs}ms · 命中 ${res.count} 条弹幕`, 'success');
      } else {
        toast(res.error || '测活失败', 'error');
      }
      onReload();
    } catch (err) {
      toast(err instanceof Error ? err.message : '测活失败', 'error');
    } finally {
      setTestingId(null);
    }
  };

  const clearDanmakuCache = async () => {
    try {
      await adminJson('/api/admin/danmaku/cache', { method: 'DELETE' });
      toast('弹幕缓存已清空', 'success');
    } catch (err) {
      toast(err instanceof Error ? err.message : '清缓存失败', 'error');
    }
  };

  return (
    <div className="space-y-6">
      {/* 跨站弹幕源管理 */}
      <section className="rounded-2xl bg-surface border border-line/80 p-5 sm:p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-semibold text-content">跨站弹幕源管理</h2>
            <p className="text-xs text-muted mt-0.5">
              支持公共弹幕库（zxz-danmuku 双向读写）、自建弹弹play 兼容源（danmu_api）、通用 URL 模板与 B站 XML
            </p>
            <p className="text-xs text-muted mt-1">
              dandan-compat 源（danmu_api 兼容层）支持聚合腾讯视频、爱奇艺、优酷、芒果TV、B站全网弹幕；
              地址留空即自动跟随部署环境注入的侧车地址（当前：{danmakuConfig.fallbackUrl || '未配置'}）
            </p>
          </div>
          <button type="button" onClick={clearDanmakuCache} className="btn-ghost btn-sm">
            <Icon name="refresh" className="w-3.5 h-3.5" />
            清空弹幕缓存
          </button>
        </div>

        {/* 新增表单 */}
        <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 p-3.5 rounded-xl bg-chip/60 border border-line/60">
          <input
            type="text"
            value={formName}
            onChange={(e) => setFormName(e.target.value)}
            placeholder="源名称"
            className="input sm:col-span-2 bg-surface"
          />
          <select
            value={formType}
            onChange={(e) => {
              const nextType = e.target.value as DanmakuProviderType;
              setFormType(nextType);
              if (nextType === 'zxz-danmuku' && !editingId && !formUrl.trim()) {
                setFormUrl('https://danmu.zxz.ee/');
                if (!formName.trim()) setFormName('公共弹幕库 (danmu.zxz.ee)');
              }
            }}
            className="input sm:col-span-2 bg-surface"
          >
            <option value="zxz-danmuku">zxz 公共弹幕库</option>
            <option value="dandan-compat">弹弹play 兼容</option>
            <option value="direct-template">URL 模板</option>
            <option value="xml-url">B站 XML</option>
          </select>
          <input
            type="text"
            value={formUrl}
            onChange={(e) => setFormUrl(e.target.value)}
            placeholder={formType === 'zxz-danmuku' ? 'https://danmu.zxz.ee/' : '接口地址 URL'}
            className="input sm:col-span-4 bg-surface"
          />
          <input
            type="text"
            value={formAppId}
            onChange={(e) => setFormAppId(e.target.value)}
            placeholder="AppId（可选）"
            className="input sm:col-span-2 bg-surface"
          />
          <input
            type="password"
            value={formAppSecret}
            onChange={(e) => setFormAppSecret(e.target.value)}
            placeholder={editingId ? 'AppSecret（留空则保留原密钥）' : 'AppSecret（可选）'}
            className="input sm:col-span-2 bg-surface"
          />
          <div className="sm:col-span-12 flex flex-wrap items-center gap-2">
            <span className="text-[11px] text-faint">快捷填充</span>
            <button
              type="button"
              onClick={() => quickFill(builtinSidecarUrl, '内置 danmu_api 侧车（全网弹幕）')}
              className="btn-sm btn-ghost"
            >
              <Icon name="bolt" className="w-3.5 h-3.5" />
              填入内置侧车 {builtinSidecarUrl}
            </button>
            <button
              type="button"
              onClick={() => quickFill('http://127.0.0.1:9321', '自建 danmu_api（全网弹幕）')}
              className="btn-sm btn-ghost"
            >
              <Icon name="server" className="w-3.5 h-3.5" />
              填入自建 danmu_api 模板
            </button>
            <button
              type="button"
              onClick={() => {
                setFormType('dandan-compat');
                setFormUrl('');
              }}
              className="btn-sm btn-ghost"
            >
              <Icon name="refresh" className="w-3.5 h-3.5" />
              留空跟随部署环境
            </button>
          </div>
          <div className="sm:col-span-12 text-[11px] text-muted bg-surface/80 border border-line/60 rounded-xl px-3 py-2 leading-relaxed">
            {formType === 'zxz-danmuku' && (
              <span>
                <strong className="text-content font-medium">zxz-danmuku 协议：</strong>
                支持 <code className="font-mono">GET ?mode=artplayer&amp;type=json&amp;id=...</code> 拉取与 <code className="font-mono">POST /</code> 双向发送弹幕；自动按归一化片名+集数生成 MD5，或使用播放页绑定的 B站/腾讯/爱奇艺/优酷/芒果TV 链接。
              </span>
            )}
            {formType === 'dandan-compat' && (
              <span>
                <strong className="text-content font-medium">dandan-compat 协议：</strong>
                对接自建 danmu_api 或弹弹play v2 兼容接口（<code className="font-mono">/api/v2/search/episodes</code> 与 <code className="font-mono">/api/v2/comment/&#123;id&#125;</code>），可选配置 AppId / AppSecret 签名。
                <br />
                该协议支持聚合<strong className="text-content font-medium">腾讯视频、爱奇艺、优酷、芒果TV、B站全网弹幕</strong>；
                用户在播放页绑定官方播放链接后，链接会透传给 danmu_api 的匹配能力，省去按片名猜集数。
                地址留空时自动跟随部署环境注入的 danmu-api 侧车（当前：<code className="font-mono">{danmakuConfig.fallbackUrl || '未注入 DANMAKU_INTERNAL_URL'}</code>）。
              </span>
            )}
            {formType === 'direct-template' && (
              <span>
                <strong className="text-content font-medium">direct-template 协议：</strong>
                支持 <code className="font-mono">&#123;title&#125;</code>、<code className="font-mono">&#123;episode&#125;</code>、<code className="font-mono">&#123;episodeId&#125;</code>、<code className="font-mono">&#123;url&#125;</code> 占位符，兼容 JSON 数组与 XML 响应。
              </span>
            )}
            {formType === 'xml-url' && (
              <span>
                <strong className="text-content font-medium">xml-url 协议：</strong>
                解析标准 B站 XML（<code className="font-mono">&lt;d p=&quot;...&quot;&gt;文本&lt;/d&gt;</code>），支持相同 URL 模板占位符。
              </span>
            )}
          </div>
          <div className="sm:col-span-12 flex flex-wrap gap-2">
            <button
              type="button"
              onClick={addProvider}
              disabled={saving}
              className="btn-primary flex-1 h-10"
            >
              <Icon name={editingId ? 'check' : 'plus'} className="w-4 h-4" />
              {editingId ? '保存修改' : '添加弹幕源'}
            </button>
            {editingId && (
              <button type="button" onClick={resetForm} disabled={saving} className="btn-ghost h-10">
                取消编辑
              </button>
            )}
          </div>
        </div>

        {/* 测活参数 */}
        <div className="flex flex-wrap items-center gap-2 text-xs text-muted">
          <span>测活片名</span>
          <input
            type="text"
            value={testTitle}
            onChange={(e) => setTestTitle(e.target.value)}
            className="input h-8 w-40 bg-surface"
          />
          <span>集数</span>
          <input
            type="number"
            min={1}
            value={testEpisode}
            onChange={(e) => setTestEpisode(Math.max(1, Number(e.target.value) || 1))}
            className="input h-8 w-16 bg-surface tabular-nums"
          />
        </div>

        <div className="divide-y divide-line/60">
          {providers.length === 0 ? (
            <p className="text-sm text-muted py-6 text-center">暂无弹幕源，请在上方添加</p>
          ) : (
            providers.map((p, i) => (
              <div key={p.id} className="py-3 flex flex-wrap items-center gap-3">
                <span
                  className={cn(
                    'w-2.5 h-2.5 rounded-full shrink-0',
                    !p.enabled ? 'bg-faint' : p.lastOk === false ? 'bg-danger' : p.lastOk ? 'bg-success' : 'bg-warning'
                  )}
                />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="text-sm font-medium text-content truncate">{p.name}</span>
                    <span className="text-[11px] px-2 py-0.5 rounded-full bg-success/10 text-success">
                      {DANMAKU_TYPE_LABEL[p.type]}
                    </span>
                    {!p.enabled && (
                      <span className="text-[11px] px-2 py-0.5 rounded-full bg-chip text-faint">已停用</span>
                    )}
                  </div>
                  <p className="text-xs text-faint truncate mt-0.5">{p.url || '未配置接口地址'}</p>
                  <p className="text-[11px] text-faint tabular-nums mt-0.5">
                    {p.lastCheckedAt
                      ? `最近测活 ${new Date(p.lastCheckedAt).toLocaleString()} · ${
                          p.lastOk ? `${p.lastCount ?? 0} 条 / ${p.latencyMs ?? 0}ms` : p.lastError || '失败'
                        }`
                      : '尚未测活'}
                  </p>
                </div>
                <div className="flex items-center gap-1 shrink-0">
                  <button type="button" onClick={() => moveProvider(p.id, -1)} disabled={i === 0} className="p-1.5 rounded-full text-faint hover:text-content disabled:opacity-30" aria-label="上移">
                    <Icon name="chevronDown" className="w-3.5 h-3.5 rotate-180" />
                  </button>
                  <button type="button" onClick={() => moveProvider(p.id, 1)} disabled={i === providers.length - 1} className="p-1.5 rounded-full text-faint hover:text-content disabled:opacity-30" aria-label="下移">
                    <Icon name="chevronDown" className="w-3.5 h-3.5" />
                  </button>
                  <button type="button" onClick={() => startEdit(p)} className="p-1.5 rounded-full text-faint hover:text-content" aria-label="编辑">
                    <Icon name="edit" className="w-3.5 h-3.5" />
                  </button>
                  <button type="button" onClick={() => testProvider(p.id)} disabled={testingId === p.id} className="btn-sm btn-ghost">
                    {testingId === p.id ? '测活中...' : '测活'}
                  </button>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={p.enabled}
                    onClick={() => toggleProvider(p.id)}
                    className={cn('w-10 h-6 rounded-full p-0.5 transition-colors', p.enabled ? 'bg-success' : 'bg-chip border border-line')}
                  >
                    <span className={cn('block w-5 h-5 rounded-full bg-white shadow transition-transform', p.enabled ? 'translate-x-4' : 'translate-x-0')} />
                  </button>
                  <button type="button" onClick={() => removeProvider(p.id)} className="p-1.5 rounded-full text-faint hover:text-danger" aria-label="删除">
                    <Icon name="trash" className="w-4 h-4" />
                  </button>
                </div>
              </div>
            ))
          )}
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
        <button type="button" onClick={() => saveProviders(providers)} disabled={saving} className="btn-primary">
          {saving ? '保存中...' : '保存弹幕配置'}
        </button>
      </section>

      {/* 广告分片域名黑名单 */}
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
        <button type="button" onClick={() => saveProviders(providers)} disabled={saving} className="btn-primary">
          {saving ? '保存中...' : '保存黑名单'}
        </button>
      </section>
    </div>
  );
}

const DANMAKU_TYPE_LABEL: Record<DanmakuProviderType, string> = {
  'dandan-compat': '弹弹play 兼容',
  'direct-template': 'URL 模板',
  'xml-url': 'B站 XML',
  'zxz-danmuku': 'zxz 公共弹幕库',
};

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
