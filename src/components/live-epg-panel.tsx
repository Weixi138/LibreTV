'use client';

import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api } from '@/lib/client-api';
import { cn } from '@/lib/utils';
import type { EpgProgram } from '@/lib/types';
import {
  EPG_REMINDERS_EVENT,
  addEpgReminder,
  isEpgReminded,
  loadEpgReminders,
  reminderId,
  removeEpgReminder,
  requestNotificationPermission,
  takeDueEpgReminders,
  showEpgNotification,
} from '@/lib/epg-reminders';
import { useToast } from './toast';
import { EmptyState, ErrorState, Spinner } from './states';

/**
 * EPG 节目单面板：当前节目（含播放进度条）+ 接下来节目列表 + 简介展开。
 * 仅在频道带 tvg-id 且来源订阅配置了 EPG 地址时查询；无数据优雅降级。
 */

function fmtTime(ms: number): string {
  const d = new Date(ms);
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  return `${hh}:${mm}`;
}

export function LiveEpgPanel({
  epgUrl,
  tvgId,
  channelName = '',
  channelUrl = '',
}: {
  epgUrl?: string;
  tvgId?: string;
  /** 预约提醒用的频道名/地址：写入提醒条目，点击可回到该频道 */
  channelName?: string;
  channelUrl?: string;
}) {
  const { toast } = useToast();
  const [now, setNow] = useState(() => Date.now());
  const [expandedDesc, setExpandedDesc] = useState(false);
  const [reminders, setReminders] = useState(() => loadEpgReminders());

  // 30s 心跳刷新进度
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(timer);
  }, []);

  // 预约提醒：到点后用浏览器通知；未授权/被拒时回落 Toast
  useEffect(() => {
    const check = () => {
      const { due } = takeDueEpgReminders(Date.now(), loadEpgReminders());
      for (const reminder of due) {
        const notified = showEpgNotification(reminder);
        if (!notified) {
          toast(`预约节目即将开始：${reminder.channelName}《${reminder.title}》`, 'info', {
            duration: 8000,
          });
        }
      }
      if (due.length > 0) setReminders(loadEpgReminders());
    };
    check();
    const timer = setInterval(check, 30_000);
    return () => clearInterval(timer);
  }, [toast]);

  // 其它面板增删预约后同步勾选态
  useEffect(() => {
    const sync = () => setReminders(loadEpgReminders());
    window.addEventListener(EPG_REMINDERS_EVENT, sync);
    return () => window.removeEventListener(EPG_REMINDERS_EVENT, sync);
  }, []);

  const enabled = Boolean(epgUrl && tvgId);
  const epgQuery = useQuery({
    queryKey: ['liveEpg', epgUrl, tvgId],
    queryFn: ({ signal }) => api.liveEpg(epgUrl!, tvgId!, false, signal),
    enabled,
    staleTime: 10 * 60_000,
  });

  if (!enabled) {
    return (
      <EmptyState
        variant="plain"
        title="该频道未配置节目单数据（需来源订阅提供 EPG 地址且频道带 tvg-id）"
        className="!py-4"
      />
    );
  }

  if (epgQuery.isLoading) {
    return (
      <div className="flex items-center justify-center py-6">
        <Spinner size="sm" />
      </div>
    );
  }

  if (epgQuery.isError) {
    return <ErrorState message="节目单加载失败" onRetry={() => epgQuery.refetch()} className="!py-4" />;
  }

  const data = epgQuery.data;
  const current = data?.current;
  const upcoming: EpgProgram[] = (data?.programs ?? []).filter((p) => p.start > now).slice(0, 5);

  /** 预约/取消预约：首次预约时申请通知权限（失败静默回落 Toast，不打断操作） */
  const toggleReminder = async (program: EpgProgram) => {
    const id = reminderId({ tvgId, channelUrl, start: program.start });
    if (isEpgReminded(id, reminders)) {
      setReminders(removeEpgReminder(id));
      toast('已取消节目预约', 'info');
      return;
    }
    if (program.start - Date.now() <= 0) {
      toast('该节目已开始，无需预约', 'warning');
      return;
    }
    const permission = await requestNotificationPermission();
    setReminders(
      addEpgReminder({
        id,
        title: program.title,
        channelName: channelName || tvgId || '直播频道',
        channelUrl,
        tvgId,
        epg: epgUrl,
        start: program.start,
      })
    );
    toast(
      permission ? '已预约，开播前 1 分钟通过系统通知提醒' : '已预约，开播前 1 分钟通过应用内提示提醒',
      'success'
    );
  };

  const progress = current ? Math.min(100, Math.max(0, ((now - current.start) / (current.stop - current.start)) * 100)) : 0;

  return (
    <div className="space-y-3">
      {current ? (
        <div className="bg-card border border-line rounded-lg p-3">
          <div className="flex items-center gap-2 mb-1.5">
            <span className="text-[10px] font-semibold text-danger bg-danger/10 px-1.5 py-0.5 rounded-full">
              正在播出
            </span>
            <span className="text-[10px] text-faint">
              {fmtTime(current.start)} - {fmtTime(current.stop)}
            </span>
          </div>
          <button
            className="text-sm font-medium text-content w-full text-left"
            aria-expanded={expandedDesc}
            onClick={() => setExpandedDesc((v) => !v)}
          >
            {current.title}
          </button>
          {current.desc && expandedDesc && (
            <p className="text-xs text-muted mt-1.5 leading-relaxed animate-fade-in">{current.desc}</p>
          )}
          {/* 已播进度条 */}
          <div className="mt-2.5 h-1 rounded-full bg-chip overflow-hidden">
            <div
              className="h-full bg-accent rounded-full transition-all duration-500"
              style={{ width: `${progress}%` }}
            />
          </div>
          <div className="flex justify-between text-[10px] text-faint mt-1">
            <span>{fmtTime(current.start)}</span>
            <span>{Math.round(progress)}%</span>
            <span>{fmtTime(current.stop)}</span>
          </div>
        </div>
      ) : (
        <p className="text-xs text-faint text-center py-2">当前时段暂无节目数据</p>
      )}

      {upcoming.length > 0 && (
        <div>
          <h4 className="text-xs font-semibold text-content mb-1.5">接下来</h4>
          <ul className="space-y-1">
            {upcoming.map((p) => {
              const reminded = isEpgReminded(reminderId({ tvgId, channelUrl, start: p.start }), reminders);
              return (
                <li
                  key={`${p.start}-${p.title}`}
                  className={cn(
                    'flex items-center gap-2 text-xs px-2 py-1.5 rounded-md',
                    'text-muted hover:bg-hover transition-colors'
                  )}
                  title={p.desc || p.title}
                >
                  <span className="text-faint tabular-nums shrink-0">{fmtTime(p.start)}</span>
                  <span className="text-content truncate flex-1 min-w-0">{p.title}</span>
                  <button
                    type="button"
                    onClick={() => void toggleReminder(p)}
                    aria-pressed={reminded}
                    className={cn(
                      'shrink-0 rounded-full px-2 py-0.5 text-[10px] border transition-colors',
                      reminded
                        ? 'bg-accent text-on-accent border-accent'
                        : 'bg-surface text-faint border-line hover:text-content hover:bg-hover'
                    )}
                  >
                    {reminded ? '已预约' : '预约'}
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </div>
  );
}
