/**
 * EPG 节目预约提醒（纯 localStorage，仅页面存活期间生效）。
 * 浏览器通知不可用时回落到应用内 Toast；同一节目只提醒一次。
 */

export interface EpgReminder {
  /** `${tvgId || channelUrl}@${start}`，同一节目的稳定标识 */
  id: string;
  title: string;
  channelName: string;
  channelUrl: string;
  tvgId?: string;
  epg?: string;
  /** 节目开始时间（epoch ms） */
  start: number;
}

const STORAGE_KEY = 'libretv:epg-reminders';
/** 提前多久提醒（毫秒） */
const LEAD_MS = 60_000;
/** 过期多久后直接丢弃，避免长期堆积无效预约 */
const STALE_MS = 30 * 60_000;

function storageAvailable(): boolean {
  return typeof window !== 'undefined' && typeof window.localStorage !== 'undefined';
}

export function reminderId(program: { tvgId?: string; channelUrl: string; start: number }): string {
  return `${program.tvgId || program.channelUrl}@${program.start}`;
}

export function loadEpgReminders(): EpgReminder[] {
  if (!storageAvailable()) return [];
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    const parsed = raw ? (JSON.parse(raw) as unknown) : [];
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (r): r is EpgReminder =>
        Boolean(r) &&
        typeof (r as EpgReminder).id === 'string' &&
        typeof (r as EpgReminder).title === 'string' &&
        typeof (r as EpgReminder).start === 'number'
    );
  } catch {
    return [];
  }
}

export function saveEpgReminders(list: EpgReminder[]): void {
  if (!storageAvailable()) return;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(list));
  } catch {
    /* 配额满等场景静默：提醒不是核心功能 */
  }
}

/** 监听其它面板/标签页对预约列表的修改 */
export const EPG_REMINDERS_EVENT = 'libretv:epg-reminders-changed';

function emitChanged(): void {
  if (typeof window !== 'undefined') window.dispatchEvent(new Event(EPG_REMINDERS_EVENT));
}

export function addEpgReminder(reminder: EpgReminder): EpgReminder[] {
  const list = loadEpgReminders().filter((r) => r.id !== reminder.id);
  list.push(reminder);
  saveEpgReminders(list);
  emitChanged();
  return list;
}

export function removeEpgReminder(id: string): EpgReminder[] {
  const list = loadEpgReminders().filter((r) => r.id !== id);
  saveEpgReminders(list);
  emitChanged();
  return list;
}

export function isEpgReminded(id: string, list = loadEpgReminders()): boolean {
  return list.some((r) => r.id === id);
}

/**
 * 取出到点的提醒并从存储中移除；返回剩余未到点/未过期的列表。
 * 到点窗口：开始前 1 分钟到开始后 30 分钟，过期未触发的一并清理。
 */
export function takeDueEpgReminders(
  now: number,
  list = loadEpgReminders()
): { due: EpgReminder[]; remaining: EpgReminder[] } {
  const due: EpgReminder[] = [];
  const remaining: EpgReminder[] = [];
  for (const reminder of list) {
    if (now >= reminder.start - LEAD_MS) {
      if (now > reminder.start + STALE_MS) continue;
      due.push(reminder);
    } else {
      remaining.push(reminder);
    }
  }
  if (due.length > 0) {
    saveEpgReminders(remaining);
    emitChanged();
  }
  return { due, remaining };
}

/** 申请浏览器通知权限；不支持或已被拒绝时返回 false，调用方回落 Toast */
export async function requestNotificationPermission(): Promise<boolean> {
  if (typeof window === 'undefined' || !('Notification' in window)) return false;
  if (Notification.permission === 'granted') return true;
  if (Notification.permission === 'denied') return false;
  try {
    return (await Notification.requestPermission()) === 'granted';
  } catch {
    return false;
  }
}

/** 发送浏览器通知（失败返回 false，由调用方决定是否继续用 Toast） */
export function showEpgNotification(reminder: EpgReminder): boolean {
  if (typeof window === 'undefined' || !('Notification' in window)) return false;
  if (Notification.permission !== 'granted') return false;
  try {
    const notification = new Notification(`节目即将开始：${reminder.title}`, {
      body: `${reminder.channelName} · ${new Date(reminder.start).toLocaleTimeString('zh-CN', {
        hour: '2-digit',
        minute: '2-digit',
      })} 开播`,
      tag: reminder.id,
    });
    // 点击通知直接回到该频道（保留 EPG 参数，节目单还能继续用）
    notification.onclick = () => {
      window.focus();
      if (reminder.channelUrl) {
        const sp = new URLSearchParams({ url: reminder.channelUrl, name: reminder.channelName });
        if (reminder.tvgId) sp.set('tvgId', reminder.tvgId);
        if (reminder.epg) sp.set('epg', reminder.epg);
        window.location.href = `/live?${sp.toString()}`;
      }
      notification.close();
    };
    return true;
  } catch {
    return false;
  }
}
