'use client';

import { useEffect, useState } from 'react';
import type { SiteConfig } from '@/lib/server-store';
import { useToast } from '@/components/toast';
import { adminJson } from './admin-types';
import { cn } from '@/lib/utils';

/**
 * 后台「网站管理」Tab：
 * - 基础品牌信息（站点名 / 副标题 / Logo / 描述）
 * - 公告与页脚（轻公告条 / 页脚文案 / 备案号 / 隐藏 GitHub）
 * - 安全与访问策略（默认主题 / 防右键 / 输入框右键放行 / 维护模式）
 * 保存后经 /api/status 全站动态生效。
 */
export function SitePanel({ siteConfig, onReload }: { siteConfig: SiteConfig; onReload: () => void }) {
  const { toast } = useToast();
  const [draft, setDraft] = useState<SiteConfig>(siteConfig);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setDraft(siteConfig);
  }, [siteConfig]);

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
      onReload();
    } catch (err) {
      toast(err instanceof Error ? err.message : '保存失败', 'error');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-6">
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

      {/* 公告与页脚 */}
      <section className="rounded-2xl bg-surface border border-line/80 p-5 sm:p-6 space-y-3.5">
        <h2 className="text-base font-semibold text-content">公告与页脚</h2>
        <div className="flex flex-wrap items-center gap-4">
          <Toggle label="显示全站公告条" checked={draft.announcementEnabled} onChange={(v) => patch('announcementEnabled', v)} />
          <label className="flex items-center gap-2 text-xs text-muted">
            公告样式
            <select
              value={draft.announcementType}
              onChange={(e) => patch('announcementType', e.target.value as SiteConfig['announcementType'])}
              className="input h-8 bg-surface"
            >
              <option value="info">信息</option>
              <option value="warning">警示</option>
            </select>
          </label>
        </div>
        <Field label="公告内容">
          <input className="input w-full bg-surface" value={draft.announcementText} maxLength={200} onChange={(e) => patch('announcementText', e.target.value)} />
        </Field>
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