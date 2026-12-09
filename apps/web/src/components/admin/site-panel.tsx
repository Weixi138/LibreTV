'use client';

import { useCallback, useEffect, useState } from 'react';
import type { SiteConfig } from '@/lib/admin-dto';
import type { AnnouncementItem } from '@/lib/types';
import { useAuth } from '@/components/auth';
import { useToast } from '@/components/toast';
import { Icon } from '@/components/icon';
import { adminJson } from './admin-types';
import { cn } from '@/lib/utils';

interface AnnouncementFormState {
  id?: string;
  title: string;
  content: string;
  level: AnnouncementItem['level'];
  displayMode: AnnouncementItem['displayMode'];
  pinned: boolean;
  enabled: boolean;
  versionTag: string;
  startsAt: string;
  endsAt: string;
}

const EMPTY_FORM: AnnouncementFormState = {
  title: '',
  content: '',
  level: 'update',
  displayMode: 'both',
  pinned: false,
  enabled: true,
  versionTag: '',
  startsAt: '',
  endsAt: '',
};

const LEVEL_META: Record<AnnouncementItem['level'], { label: string; badgeClass: string }> = {
  info: { label: '信息', badgeClass: 'bg-info/12 text-info' },
  update: { label: '更新', badgeClass: 'bg-rating/15 text-rating' },
  warning: { label: '警示', badgeClass: 'bg-danger/12 text-danger' },
};

const MODE_LABELS: Record<AnnouncementItem['displayMode'], string> = {
  banner: '顶部悬浮条',
  modal: '首页弹窗',
  both: '双重展示',
};

function toDateTimeLocal(ts?: number): string {
  if (!ts) return '';
  const d = new Date(ts);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/**
 * 后台「网站管理」Tab：
 * - 公告系统 2.0（多公告 CRUD、级别/展示方式/置顶/定时/版本号 + 实时效果预览）
 * - 基础品牌信息（站点名 / 副标题 / Logo / 描述）
 * - 页脚与安全策略（页脚文案 / 备案号 / 默认主题 / 防右键 / 维护模式）
 */
export function SitePanel({ siteConfig, onReload }: { siteConfig: SiteConfig; onReload: () => void }) {
  const { toast } = useToast();
  const { refreshStatus } = useAuth();
  const [draft, setDraft] = useState<SiteConfig>(siteConfig);
  const [saving, setSaving] = useState(false);

  // 公告系统 2.0
  const [announcements, setAnnouncements] = useState<AnnouncementItem[]>([]);
  const [loadingAnn, setLoadingAnn] = useState(true);
  const [editing, setEditing] = useState<AnnouncementFormState | null>(null);
  const [submittingAnn, setSubmittingAnn] = useState(false);

  useEffect(() => {
    setDraft(siteConfig);
  }, [siteConfig]);

  const loadAnnouncements = useCallback(async () => {
    setLoadingAnn(true);
    try {
      const res = await adminJson<{ items: AnnouncementItem[] }>('/api/admin/announcements');
      setAnnouncements(res.items ?? []);
    } catch {
      // 忽略首次加载错误
    } finally {
      setLoadingAnn(false);
    }
  }, []);

  useEffect(() => {
    void loadAnnouncements();
  }, [loadAnnouncements]);

  const patch = <K extends keyof SiteConfig>(key: K, value: SiteConfig[K]) =>
    setDraft((prev) => ({ ...prev, [key]: value }));

  const save = async () => {
    setSaving(true);
    try {
      await adminJson('/api/admin/site', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ siteConfig: draft }),
      });
      toast('网站配置已保存，全站即时生效', 'success');
      // 舒适品牌/公告/维护模式等字段来自 /api/status：立即刷新缓存
      void refreshStatus();
      onReload();
    } catch (err) {
      toast(err instanceof Error ? err.message : '保存失败', 'error');
    } finally {
      setSaving(false);
    }
  };

  const openCreateAnnouncement = () => setEditing({ ...EMPTY_FORM });

  const openEditAnnouncement = (item: AnnouncementItem) => {
    setEditing({
      id: item.id,
      title: item.title,
      content: item.content,
      level: item.level,
      displayMode: item.displayMode,
      pinned: item.pinned,
      enabled: item.enabled,
      versionTag: item.versionTag ?? '',
      startsAt: toDateTimeLocal(item.startsAt),
      endsAt: toDateTimeLocal(item.endsAt),
    });
  };

  const submitAnnouncement = async () => {
    if (!editing) return;
    if (!editing.title.trim() || !editing.content.trim()) {
      toast('请填写公告标题和正文', 'error');
      return;
    }
    setSubmittingAnn(true);
    try {
      const payload = {
        id: editing.id,
        title: editing.title.trim(),
        content: editing.content.trim(),
        level: editing.level,
        displayMode: editing.displayMode,
        pinned: editing.pinned,
        enabled: editing.enabled,
        versionTag: editing.versionTag.trim(),
        startsAt: editing.startsAt ? new Date(editing.startsAt).getTime() : '',
        endsAt: editing.endsAt ? new Date(editing.endsAt).getTime() : '',
      };
      const res = await adminJson<{ items: AnnouncementItem[] }>('/api/admin/announcements', {
        method: editing.id ? 'PUT' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      setAnnouncements(res.items ?? []);
      setEditing(null);
      toast(editing.id ? '公告已更新' : '公告已发布', 'success');
      // 公告随 /api/status 下发：立即刷新，前台横幅/弹窗无需等缓存过期
      void refreshStatus();
      onReload();
    } catch (err) {
      toast(err instanceof Error ? err.message : '公告保存失败', 'error');
    } finally {
      setSubmittingAnn(false);
    }
  };

  const toggleAnnouncementEnabled = async (item: AnnouncementItem) => {
    try {
      const res = await adminJson<{ items: AnnouncementItem[] }>('/api/admin/announcements', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: item.id, enabled: !item.enabled }),
      });
      setAnnouncements(res.items ?? []);
      void refreshStatus();
      onReload();
    } catch (err) {
      toast(err instanceof Error ? err.message : '切换失败', 'error');
    }
  };

  const deleteAnnouncement = async (id: string) => {
    try {
      const res = await adminJson<{ items: AnnouncementItem[] }>(
        `/api/admin/announcements?id=${encodeURIComponent(id)}`,
        { method: 'DELETE' }
      );
      setAnnouncements(res.items ?? []);
      toast('公告已删除', 'info');
      void refreshStatus();
      onReload();
    } catch (err) {
      toast(err instanceof Error ? err.message : '删除失败', 'error');
    }
  };

  return (
    <div className="space-y-6">
      {/* 公告系统 2.0 */}
      <section className="rounded-2xl bg-surface border border-line/80 p-5 sm:p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-content">公告系统 2.0</h2>
            <p className="text-xs text-muted mt-0.5">
              支持多条公告、置顶排序、定时上下线、顶部悬浮条与首页弹窗双重触达
            </p>
          </div>
          <button type="button" onClick={openCreateAnnouncement} className="btn-primary btn-sm">
            <Icon name="plus" className="w-3.5 h-3.5" />
            新增公告
          </button>
        </div>

        {/* 编辑 / 新增表单 + 实时预览 */}
        {editing && (
          <div className="rounded-2xl bg-page/70 border border-line p-4 sm:p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold text-content">
                {editing.id ? '编辑公告' : '新建公告'}
              </h3>
              <button
                type="button"
                onClick={() => setEditing(null)}
                className="p-1 rounded-full text-muted hover:text-content hover:bg-hover"
                aria-label="取消编辑"
              >
                <Icon name="close" className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <Field label="公告标题">
                <input
                  className="input w-full bg-surface"
                  value={editing.title}
                  maxLength={80}
                  placeholder="例如：版本更新 v4.0.0"
                  onChange={(e) => setEditing({ ...editing, title: e.target.value })}
                />
              </Field>
              <Field label="版本标签（可选）">
                <input
                  className="input w-full bg-surface"
                  value={editing.versionTag}
                  maxLength={24}
                  placeholder="例如：v4.0.0"
                  onChange={(e) => setEditing({ ...editing, versionTag: e.target.value })}
                />
              </Field>
              <Field label="公告级别">
                <select
                  className="input w-full bg-surface"
                  value={editing.level}
                  onChange={(e) => setEditing({ ...editing, level: e.target.value as AnnouncementItem['level'] })}
                >
                  <option value="info">信息通知</option>
                  <option value="update">版本更新</option>
                  <option value="warning">重要警示</option>
                </select>
              </Field>
              <Field label="展示方式">
                <select
                  className="input w-full bg-surface"
                  value={editing.displayMode}
                  onChange={(e) =>
                    setEditing({ ...editing, displayMode: e.target.value as AnnouncementItem['displayMode'] })
                  }
                >
                  <option value="banner">仅顶部悬浮条</option>
                  <option value="modal">仅首页弹窗</option>
                  <option value="both">顶部悬浮条 + 首页弹窗</option>
                </select>
              </Field>
              <Field label="定时生效（可选）">
                <input
                  type="datetime-local"
                  className="input w-full bg-surface"
                  value={editing.startsAt}
                  onChange={(e) => setEditing({ ...editing, startsAt: e.target.value })}
                />
              </Field>
              <Field label="定时过期（可选）">
                <input
                  type="datetime-local"
                  className="input w-full bg-surface"
                  value={editing.endsAt}
                  onChange={(e) => setEditing({ ...editing, endsAt: e.target.value })}
                />
              </Field>
            </div>

            <Field label="公告正文（支持多行与 http(s) 链接自动识别）">
              <textarea
                rows={4}
                maxLength={2000}
                className="input w-full bg-surface resize-y"
                placeholder="输入公告正文内容，每行可作为一条更新要点..."
                value={editing.content}
                onChange={(e) => setEditing({ ...editing, content: e.target.value })}
              />
            </Field>

            <div className="flex flex-wrap items-center gap-6">
              <Toggle
                label="置顶显示"
                checked={editing.pinned}
                onChange={(v) => setEditing({ ...editing, pinned: v })}
              />
              <Toggle
                label="立即启用"
                checked={editing.enabled}
                onChange={(v) => setEditing({ ...editing, enabled: v })}
              />
            </div>

            {/* 实时效果预览 */}
            <div className="rounded-xl border border-line/80 bg-surface p-3.5 space-y-2.5">
              <div className="text-[11px] font-medium text-faint">实时效果预览</div>
              <div className="flex items-center justify-between gap-3 rounded-full floating-nav-glass px-4 py-1.5 text-xs">
                <div className="flex items-center gap-2 min-w-0">
                  <span className={cn('px-2 py-0.5 rounded-full text-[10px] font-medium shrink-0', LEVEL_META[editing.level].badgeClass)}>
                    {LEVEL_META[editing.level].label}
                  </span>
                  <span className="font-medium text-content truncate">
                    {editing.title || '公告标题预览'}
                  </span>
                  <span className="text-muted truncate hidden sm:inline">
                    {editing.content.split('\n')[0] || '公告正文摘要预览'}
                  </span>
                </div>
                {editing.versionTag && (
                  <span className="text-[10px] text-faint tabular-nums shrink-0">{editing.versionTag}</span>
                )}
              </div>
            </div>

            <div className="flex items-center justify-end gap-2">
              <button type="button" onClick={() => setEditing(null)} className="btn-ghost btn-sm">
                取消
              </button>
              <button
                type="button"
                onClick={submitAnnouncement}
                disabled={submittingAnn}
                className="btn-primary btn-sm"
              >
                {submittingAnn ? '提交中...' : editing.id ? '保存修改' : '发布公告'}
              </button>
            </div>
          </div>
        )}

        {/* 公告列表 */}
        {loadingAnn ? (
          <div className="py-6 text-center text-xs text-muted">加载公告列表...</div>
        ) : announcements.length === 0 ? (
          <div className="rounded-xl border border-dashed border-line py-8 text-center text-xs text-muted">
            暂无公告，点击右上角「新增公告」即可发布。
          </div>
        ) : (
          <div className="space-y-2.5">
            {announcements.map((item) => (
              <div
                key={item.id}
                className={cn(
                  'rounded-xl border border-line/80 p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 transition-colors',
                  item.enabled ? 'bg-surface' : 'bg-chip/40 opacity-75'
                )}
              >
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className={cn('px-2 py-0.5 rounded-full text-[11px] font-medium', LEVEL_META[item.level].badgeClass)}>
                      {LEVEL_META[item.level].label}
                    </span>
                    <span className="text-sm font-semibold text-content truncate">{item.title}</span>
                    {item.versionTag && (
                      <span className="text-[11px] px-2 py-0.5 rounded-full bg-chip text-muted tabular-nums">
                        {item.versionTag}
                      </span>
                    )}
                    {item.pinned && (
                      <span className="text-[11px] px-2 py-0.5 rounded-full bg-accent text-on-accent">
                        置顶
                      </span>
                    )}
                    <span className="text-[11px] text-faint">{MODE_LABELS[item.displayMode]}</span>
                  </div>
                  <p className="text-xs text-muted line-clamp-2 whitespace-pre-line">{item.content}</p>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => void toggleAnnouncementEnabled(item)}
                    className={cn(
                      'btn-sm rounded-full px-3 text-xs border transition-colors',
                      item.enabled
                        ? 'border-success/30 bg-success/10 text-success'
                        : 'border-line bg-chip text-muted'
                    )}
                  >
                    {item.enabled ? '已启用' : '已停用'}
                  </button>
                  <button
                    type="button"
                    onClick={() => openEditAnnouncement(item)}
                    className="btn-ghost btn-sm"
                  >
                    编辑
                  </button>
                  <button
                    type="button"
                    onClick={() => void deleteAnnouncement(item.id)}
                    className="btn-ghost btn-sm text-danger hover:text-danger"
                  >
                    删除
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* 基础品牌信息 */}
      <section className="rounded-2xl bg-surface border border-line/80 p-5 sm:p-6 space-y-3.5">
        <h2 className="text-base font-semibold text-content">基础品牌信息</h2>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <Field label="站点名称">
            <input className="input w-full bg-surface" value={draft.siteName} maxLength={30} onChange={(e) => patch('siteName', e.target.value)} />
          </Field>
          <Field label="站点副标题">
            <input className="input w-full bg-surface" value={draft.siteSubtitle} maxLength={40} onChange={(e) => patch('siteSubtitle', e.target.value)} />
          </Field>
          <Field label="Logo 图片地址（留空使用默认三角图标）">
            <input className="input w-full bg-surface" value={draft.logoUrl} placeholder="https://..." onChange={(e) => patch('logoUrl', e.target.value)} />
          </Field>
          <Field label="Favicon 图标地址">
            <input className="input w-full bg-surface" value={draft.faviconUrl} placeholder="https://..." onChange={(e) => patch('faviconUrl', e.target.value)} />
          </Field>
          <Field label="站点描述（SEO）" className="sm:col-span-2">
            <input className="input w-full bg-surface" value={draft.siteDescription} maxLength={160} onChange={(e) => patch('siteDescription', e.target.value)} />
          </Field>
        </div>
      </section>

      {/* 页脚文案 */}
      <section className="rounded-2xl bg-surface border border-line/80 p-5 sm:p-6 space-y-3.5">
        <h2 className="text-base font-semibold text-content">页脚与版权</h2>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <Field label="页脚自定义文案（留空则使用站点名）">
            <input className="input w-full bg-surface" value={draft.footerText} maxLength={80} onChange={(e) => patch('footerText', e.target.value)} />
          </Field>
          <Field label="备案号 / 版权补充">
            <input className="input w-full bg-surface" value={draft.icpRecord} maxLength={80} onChange={(e) => patch('icpRecord', e.target.value)} />
          </Field>
        </div>
        <Toggle label="隐藏页脚 GitHub 链接与更新检测" checked={draft.hideGithubLink} onChange={(v) => patch('hideGithubLink', v)} />
      </section>

      {/* 安全与访问策略 */}
      <section className="rounded-2xl bg-surface border border-line/80 p-5 sm:p-6 space-y-3.5">
        <h2 className="text-base font-semibold text-content">安全与访问策略</h2>
        <div className="flex flex-wrap items-center gap-5">
          <label className="flex items-center gap-2 text-xs text-muted">
            默认主题
            <select
              value={draft.defaultTheme}
              onChange={(e) => patch('defaultTheme', e.target.value as SiteConfig['defaultTheme'])}
              className="input h-8 bg-surface"
            >
              <option value="light">浅色（推荐）</option>
              <option value="dark">深色</option>
              <option value="system">跟随系统</option>
            </select>
          </label>
        </div>
        <Toggle
          label="全站禁用右键菜单"
          checked={draft.disableContextMenu}
          onChange={(v) => patch('disableContextMenu', v)}
        />
        <Toggle
          label="输入框 / 文本域允许右键粘贴"
          checked={draft.allowInputContextMenu}
          onChange={(v) => patch('allowInputContextMenu', v)}
        />
        <Toggle label="维护模式（仅管理员可访问前台）" checked={draft.maintenanceMode} onChange={(v) => patch('maintenanceMode', v)} />
        <Field label="维护提示文案">
          <input className="input w-full bg-surface" value={draft.maintenanceMessage} maxLength={200} onChange={(e) => patch('maintenanceMessage', e.target.value)} />
        </Field>
      </section>

      <button type="button" onClick={save} disabled={saving} className="btn-primary">
        {saving ? '保存中...' : '保存全站配置'}
      </button>
    </div>
  );
}

function Field({ label, className, children }: { label: string; className?: string; children: React.ReactNode }) {
  return (
    <label className={cn('block', className)}>
      <span className="block text-xs text-muted mb-1">{label}</span>
      {children}
    </label>
  );
}

function Toggle({ label, checked, onChange }: { label: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className="flex items-center justify-between gap-3 text-xs text-content cursor-pointer py-0.5">
      <span>{label}</span>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        onClick={() => onChange(!checked)}
        className={cn('relative w-9 h-5 rounded-full transition-colors shrink-0', checked ? 'bg-success' : 'bg-chip border border-line')}
      >
        <span
          className={cn(
            'absolute top-0.5 w-4 h-4 rounded-full bg-white shadow transition-transform',
            checked ? 'translate-x-4 left-0.5' : 'left-0.5'
          )}
        />
      </button>
    </label>
  );
}
