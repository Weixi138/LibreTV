import type { LiveChannel } from './types';

/**
 * 直播备源匹配与多屏槽位分配（纯函数）。
 *
 * 备源策略：同名频道优先（忽略「高清 / HD / 直播」等后缀与分隔符），
 * 其次看 tvg-id / rawName 完全一致。切换时排除当前地址与已尝试过的地址，
 * 避免在同一条坏源上反复循环。
 */

const NOISE_RE = /(高清|超清|蓝光|标清|流畅|直播|频道|备用|线路|hd|sd|fhd|uhd|4k|8k)/gi;

export function normalizeChannelName(name: string | undefined): string {
  return (name || '')
    .replace(NOISE_RE, '')
    .replace(/[\s\-_.·|/\\()（）[\]【】]+/g, '')
    .toLowerCase();
}

export interface BackupChannel extends LiveChannel {
  sourceUrl?: string;
}

/** 找出当前频道可用的同名 / 同 tvg-id 备源，优先精确同名 */
export function findBackupChannels(
  current: BackupChannel | undefined,
  channels: BackupChannel[],
  triedUrls: Iterable<string> = []
): BackupChannel[] {
  if (!current) return [];
  const tried = new Set(triedUrls);
  tried.add(current.url);
  const targetName = normalizeChannelName(current.name);
  const targetRaw = normalizeChannelName(current.rawName);
  const targetTvg = (current.tvgId || '').trim().toLowerCase();

  return channels
    .filter((c) => c.url && !tried.has(c.url))
    .filter((c) => {
      if (targetTvg && c.tvgId && c.tvgId.trim().toLowerCase() === targetTvg) return true;
      if (targetRaw && normalizeChannelName(c.rawName) === targetRaw) return true;
      return Boolean(targetName) && normalizeChannelName(c.name) === targetName;
    })
    .sort((a, b) => {
      const aExact = normalizeChannelName(a.name) === normalizeChannelName(current.name) ? 0 : 1;
      const bExact = normalizeChannelName(b.name) === normalizeChannelName(current.name) ? 0 : 1;
      if (aExact !== bExact) return aExact - bExact;
      return (a.group || '').localeCompare(b.group || '', 'zh');
    });
}

/**
 * 多屏槽位：
 * - 第 0 槽永远保留当前频道；
 * - 其余槽从频道列表里按顺序补不同地址的频道；
 * - 不足时留空（页面展示「选择频道」占位）。
 */
export function buildMultiSlots(
  current: BackupChannel | undefined,
  channels: BackupChannel[],
  slotCount: number
): Array<BackupChannel | undefined> {
  const count = Math.max(1, slotCount);
  const slots: Array<BackupChannel | undefined> = [current];
  const used = new Set<string>(current ? [current.url] : []);
  for (let i = 1; i < count; i++) {
    const next = channels.find((c) => c.url && !used.has(c.url));
    if (!next) {
      slots.push(undefined);
      continue;
    }
    used.add(next.url);
    slots.push(next);
  }
  return slots.slice(0, count);
}
