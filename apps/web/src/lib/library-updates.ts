import { api } from './client-api';
import { db, type LibraryEntry } from './db';
import type { SourceConfig } from './types';

/** 追更静默探测冷却时间：30 分钟 */
export const UPDATE_PROBE_COOLDOWN_MS = 30 * 60 * 1000;

/** 追更静默探测并发上限：2 */
export const UPDATE_PROBE_CONCURRENCY = 2;

export function shouldProbeUpdate(entry: LibraryEntry, now = Date.now()): boolean {
  if (entry.status !== 'watching') return false;
  if (!entry.sourceKey || !entry.vodId) return false;
  return now - (entry.lastCheckedAt ?? 0) >= UPDATE_PROBE_COOLDOWN_MS;
}

export function detectEpisodeUpdate(
  entry: Pick<LibraryEntry, 'latestEpisode' | 'totalEpisodes'>,
  fetchedEpisodeCount: number
): { hasNew: boolean; latestEpisode: number } {
  const prevKnown = Math.max(entry.latestEpisode || 0, entry.totalEpisodes || 0);
  const hasNew = fetchedEpisodeCount > prevKnown && fetchedEpisodeCount > 0;
  return {
    hasNew,
    latestEpisode: Math.max(prevKnown, fetchedEpisodeCount),
  };
}

export async function runWithConcurrency<T>(
  items: T[],
  limit: number,
  worker: (item: T) => Promise<void>
): Promise<void> {
  const safeLimit = Math.max(1, limit);
  let cursor = 0;
  const runners = Array.from({ length: Math.min(safeLimit, items.length) }, async () => {
    while (cursor < items.length) {
      const idx = cursor++;
      await worker(items[idx]);
    }
  });
  await Promise.all(runners);
}

/**
 * 对「在看」剧集做 30 分钟冷却、并发上限 2 的静默集数探测。
 * 返回本次新发现更新的条目列表（可用于触发推送通知）。
 */
export async function probeWatchingUpdates(
  entries: LibraryEntry[],
  resolveSourceFn: (entry: LibraryEntry) => SourceConfig | undefined,
  signal?: AbortSignal
): Promise<LibraryEntry[]> {
  const now = Date.now();
  const candidates = entries.filter((e) => shouldProbeUpdate(e, now));
  if (candidates.length === 0) return [];

  const updatedItems: LibraryEntry[] = [];

  await runWithConcurrency(candidates, UPDATE_PROBE_CONCURRENCY, async (entry) => {
    if (signal?.aborted) return;
    const source = resolveSourceFn(entry);
    if (!source) return;
    const checkedAt = Date.now();
    try {
      const detail = await api.detail(entry.vodId, source, signal);
      const count = detail.episodes.length;
      const { hasNew, latestEpisode } = detectEpisodeUpdate(entry, count);
      const nextHasUpdate = hasNew || Boolean(entry.hasUpdate && latestEpisode > (entry.watchedEpisode + 1));
      await db.library.update(entry.id, {
        lastCheckedAt: checkedAt,
        latestEpisode,
        totalEpisodes: Math.max(entry.totalEpisodes || 0, count),
        hasUpdate: nextHasUpdate,
      });
      if (hasNew) {
        updatedItems.push({
          ...entry,
          lastCheckedAt: checkedAt,
          latestEpisode,
          totalEpisodes: Math.max(entry.totalEpisodes || 0, count),
          hasUpdate: true,
        });
      }
    } catch {
      // 探测失败仅更新冷却时间戳，避免频繁重试拖慢页面
      await db.library.update(entry.id, { lastCheckedAt: checkedAt }).catch(() => {});
    }
  });

  return updatedItems;
}
