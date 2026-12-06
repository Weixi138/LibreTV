'use client';

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { VOD_SOURCE_CATEGORY_LABELS, type VodSourceCategory } from '@libretv/shared';
import { api, STATUS_QUERY_KEY } from '@/lib/client-api';
import { useAppStore } from '@/lib/store';
import { cn } from '@/lib/utils';
import { Drawer } from './drawer';
import { Icon } from './icon';
import { useAuth } from './auth';

type SettingsTab = 'sources' | 'prefs' | 'data';

const TABS: Array<{ id: SettingsTab; label: string }> = [
  { id: 'sources', label: '播放源偏好' },
  { id: 'prefs', label: '观影与播放器' },
  { id: 'data', label: '数据与备份' },
];

const CATEGORY_ORDER: VodSourceCategory[] = [
  'general',
  'movie_tv',
  'anime',
  'short',
  'variety_doc',
  'private',
];

/**
 * v4.0 设置抽屉：播放源由后台统一维护，前台仅提供只读健康视图与个人勾选。
 * 此处不再存在任何点播源 / 直播源 / 订阅的添加、编辑或删除表单。
 */
export function SourceManagerDrawer({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  const [tab, setTab] = useState<SettingsTab>('sources');
  const { user } = useAuth();
  const selectedKeys = useAppStore((s) => s.selectedKeys);
  const toggleSourceSelected = useAppStore((s) => s.toggleSourceSelected);
  const setSelectedKeys = useAppStore((s) => s.setSelectedKeys);
  const updateSettings = useAppStore((s) => s.updateSettings);
  const recommendSource = useAppStore((s) => s.recommendSource);
  const imageProxyMode = useAppStore((s) => s.imageProxyMode);
  const autoplayNext = useAppStore((s) => s.autoplayNext);
  const yellowFilter = useAppStore((s) => s.yellowFilter);
  const adFilter = useAppStore((s) => s.adFilter);
  const miniProgressBar = useAppStore((s) => s.miniProgressBar);
  const autoSkipSegments = useAppStore((s) => s.autoSkipSegments);
  const playerCustomSettings = useAppStore((s) => s.playerCustomSettings);

  const { data: status } = useQuery({
    queryKey: STATUS_QUERY_KEY,
    queryFn: () => api.status(),
    enabled: open,
  });

  const sources = useMemo(() => {
    if (status?.vodSources?.length) return status.vodSources;
    return (status?.defaultSources || []).map((s) => ({
      key: s.key,
      name: s.name,
      category: 'general' as VodSourceCategory,
      tags: [],
      weight: 50,
      healthScore: 100,
      latencyMs: undefined,
      isAdult: Boolean(s.isAdult),
    }));
  }, [status]);

  useEffect(() => {
    if (!open || selectedKeys.length > 0 || sources.length === 0) return;
    setSelectedKeys(sources.map((s) => s.key));
  }, [open, selectedKeys.length, sources, setSelectedKeys]);

  const grouped = CATEGORY_ORDER.map((category) => ({
    category,
    items: sources.filter((s) => s.category === category),
  })).filter((group) => group.items.length > 0);

  return (
    <Drawer
      open={open}
      onClose={onClose}
      title="设置"
      width="max-w-lg"
      subheader={
        <div className="flex gap-1 overflow-x-auto px-4 pb-2">
          {TABS.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setTab(item.id)}
              className={cn(
                'shrink-0 rounded-full px-3.5 py-1.5 text-sm transition-colors',
                tab === item.id
                  ? 'bg-accent text-on-accent font-medium'
                  : 'text-muted hover:bg-hover hover:text-content'
              )}
            >
              {item.label}
            </button>
          ))}
        </div>
      }
    >
      {tab === 'sources' && (
        <div className="space-y-5">
          {user?.role === 'admin' && (
            <Link
              href="/admin?tab=sources"
              onClick={onClose}
              className="flex items-center justify-between rounded-2xl border border-line bg-card px-4 py-3 text-sm text-content transition-colors hover:bg-hover"
            >
              <span>播放源由后台统一维护，前往管理后台编辑</span>
              <Icon name="link" className="h-4 w-4 text-muted" />
            </Link>
          )}

          <div className="rounded-2xl border border-line bg-card px-4 py-3 text-xs leading-relaxed text-muted">
            这里仅展示后台已启用且未熔断的播放源。勾选只影响你自己的搜索范围，不会修改全局配置。私有源凭据始终保留在服务端。
          </div>

          {grouped.length === 0 && (
            <p className="rounded-2xl bg-chip px-4 py-6 text-center text-sm text-muted">
              后台尚未下发播放源，请联系管理员配置。
            </p>
          )}

          {grouped.map((group) => (
            <section key={group.category} className="space-y-2">
              <h3 className="text-xs font-medium text-muted">
                {VOD_SOURCE_CATEGORY_LABELS[group.category]}
                <span className="ml-1 tabular-nums">{group.items.length}</span>
              </h3>
              <div className="overflow-hidden rounded-2xl border border-line bg-card">
                {group.items.map((source) => {
                  const checked = selectedKeys.length === 0 || selectedKeys.includes(source.key);
                  return (
                    <label
                      key={source.key}
                      className="flex cursor-pointer items-center gap-3 border-b border-line px-4 py-3 last:border-b-0 hover:bg-hover"
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => toggleSourceSelected(source.key)}
                        className="h-4 w-4 accent-[var(--c-content)]"
                      />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm text-content">{source.name}</span>
                        <span className="mt-1 flex items-center gap-3 text-xs text-faint tabular-nums">
                          <span>健康分 {source.healthScore}</span>
                          {source.latencyMs !== undefined && <span>延迟 {source.latencyMs} ms</span>}
                          <span>权重 {source.weight}</span>
                        </span>
                      </span>
                      {source.isAdult && (
                        <span className="rounded-full bg-chip px-2 py-0.5 text-[11px] text-muted">成人</span>
                      )}
                    </label>
                  );
                })}
              </div>
            </section>
          ))}

          <button
            type="button"
            onClick={() => setSelectedKeys(sources.map((s) => s.key))}
            className="w-full rounded-full border border-line bg-surface py-2.5 text-sm text-content transition-colors hover:bg-hover"
          >
            恢复全部默认勾选
          </button>
        </div>
      )}

      {tab === 'prefs' && (
        <div className="space-y-3">
          <SelectRow
            label="首页推荐来源"
            value={recommendSource}
            onChange={(value) => updateSettings({ recommendSource: value as 'douban' | 'bangumi' | 'hot-list' })}
            options={[
              ['douban', '豆瓣'],
              ['bangumi', 'Bangumi'],
              ['hot-list', '影视热榜'],
            ]}
          />
          <SelectRow
            label="封面加载方式"
            value={imageProxyMode}
            onChange={(value) => updateSettings({ imageProxyMode: value as 'direct' | 'proxy' | 'custom' })}
            options={[
              ['direct', '直连'],
              ['proxy', '服务端代理'],
              ['custom', '自定义代理'],
            ]}
          />
          <ToggleRow label="自动播放下一集" checked={autoplayNext} onChange={(v) => updateSettings({ autoplayNext: v })} />
          <ToggleRow label="低俗内容过滤" checked={yellowFilter} onChange={(v) => updateSettings({ yellowFilter: v })} />
          <ToggleRow label="广告域名过滤" checked={adFilter} onChange={(v) => updateSettings({ adFilter: v })} />
          <ToggleRow label="自动跳过片头片尾" checked={autoSkipSegments} onChange={(v) => updateSettings({ autoSkipSegments: v })} />
          <ToggleRow label="底部细进度条" checked={miniProgressBar} onChange={(v) => updateSettings({ miniProgressBar: v })} />
          <SelectRow
            label="播放器主题"
            value={playerCustomSettings.theme}
            onChange={(value) =>
              updateSettings({
                playerCustomSettings: {
                  ...playerCustomSettings,
                  theme: value as 'glass-light' | 'cinema-dark' | 'minimal',
                },
              })
            }
            options={[
              ['glass-light', '极简磨砂白'],
              ['cinema-dark', '暗夜影院'],
              ['minimal', '纯净沉浸'],
            ]}
          />
          <SelectRow
            label="HLS 缓冲策略"
            value={playerCustomSettings.bufferProfile}
            onChange={(value) =>
              updateSettings({
                playerCustomSettings: {
                  ...playerCustomSettings,
                  bufferProfile: value as 'fast' | 'balanced' | 'stable',
                },
              })
            }
            options={[
              ['fast', '极速起播'],
              ['balanced', '均衡'],
              ['stable', '稳态大缓存'],
            ]}
          />
          <SelectRow
            label="长按倍速"
            value={String(playerCustomSettings.longPressRate)}
            onChange={(value) =>
              updateSettings({
                playerCustomSettings: {
                  ...playerCustomSettings,
                  longPressRate: Number(value) as 2 | 2.5 | 3,
                },
              })
            }
            options={[
              ['2', '2x'],
              ['2.5', '2.5x'],
              ['3', '3x'],
            ]}
          />
          <SelectRow
            label="双击手势"
            value={playerCustomSettings.doubleClickAction}
            onChange={(value) =>
              updateSettings({
                playerCustomSettings: {
                  ...playerCustomSettings,
                  doubleClickAction: value as 'fullscreen' | 'playpause',
                },
              })
            }
            options={[
              ['fullscreen', '全屏/退出'],
              ['playpause', '暂停/播放'],
            ]}
          />
          <ToggleRow
            label="卡顿无感热换源"
            checked={playerCustomSettings.autoSwitchOnStall}
            onChange={(v) =>
              updateSettings({
                playerCustomSettings: { ...playerCustomSettings, autoSwitchOnStall: v },
              })
            }
          />
        </div>
      )}

      {tab === 'data' && (
        <div className="space-y-3 text-sm leading-relaxed text-muted">
          <p className="rounded-2xl border border-line bg-card px-4 py-3">
            观看历史、播放进度、片库与片单保存在本机浏览器中；服务端仅保存账号、全局播放源与后台策略。
          </p>
          <p className="rounded-2xl border border-line bg-card px-4 py-3">
            多账号模式下个人数据按账号隔离。清除浏览器站点数据会同时清除本机观影记录，请提前自行备份。
          </p>
        </div>
      )}
    </Drawer>
  );
}

export const SettingsDrawer = SourceManagerDrawer;

function ToggleRow({
  label,
  checked,
  onChange,
}: {
  label: string;
  checked: boolean;
  onChange: (value: boolean) => void;
}) {
  return (
    <label className="flex cursor-pointer items-center justify-between rounded-2xl border border-line bg-card px-4 py-3 text-sm text-content">
      <span>{label}</span>
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} className="h-4 w-4 accent-[var(--c-content)]" />
    </label>
  );
}

function SelectRow({
  label,
  value,
  onChange,
  options,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  options: Array<[string, string]>;
}) {
  return (
    <label className="flex items-center justify-between gap-4 rounded-2xl border border-line bg-card px-4 py-3 text-sm text-content">
      <span>{label}</span>
      <select value={value} onChange={(e) => onChange(e.target.value)} className="rounded-full bg-chip px-3 py-1.5 text-sm text-content">
        {options.map(([id, text]) => (
          <option key={id} value={id}>{text}</option>
        ))}
      </select>
    </label>
  );
}
