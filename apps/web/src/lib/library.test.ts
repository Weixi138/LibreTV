import { describe, expect, it } from 'vitest';
import { runWithConcurrency } from '@libretv/shared/utils';
import {
  detectEpisodeUpdate,
  shouldProbeUpdate,
  UPDATE_PROBE_COOLDOWN_MS,
} from './library-updates';
import {
  findSeriesNeighbors,
  isEpisodeSpoilerProtected,
  parsePeopleTags,
  parseSeriesSignature,
} from './series-link';
import type { LibraryEntry } from './db';

function makeEntry(overrides: Partial<LibraryEntry> = {}): LibraryEntry {
  return {
    id: 'single-admin:s1_v1',
    profileId: 'single-admin',
    sourceKey: 's1',
    vodId: 'v1',
    title: '葬送的芙莉莲',
    status: 'watching',
    totalEpisodes: 12,
    watchedEpisode: 7,
    latestEpisode: 12,
    addedAt: 1000,
    updatedAt: 1000,
    ...overrides,
  };
}

describe('library-updates', () => {
  it('enforces 30-minute cooldown and watching-only probing', () => {
    const now = 10_000_000;
    expect(shouldProbeUpdate(makeEntry({ status: 'wish', lastCheckedAt: 0 }), now)).toBe(false);
    expect(shouldProbeUpdate(makeEntry({ status: 'watched', lastCheckedAt: 0 }), now)).toBe(false);
    expect(
      shouldProbeUpdate(makeEntry({ status: 'watching', lastCheckedAt: now - UPDATE_PROBE_COOLDOWN_MS + 1000 }), now)
    ).toBe(false);
    expect(
      shouldProbeUpdate(makeEntry({ status: 'watching', lastCheckedAt: now - UPDATE_PROBE_COOLDOWN_MS }), now)
    ).toBe(true);
  });

  it('detects new episodes when fetched count exceeds latest known episode', () => {
    expect(detectEpisodeUpdate({ totalEpisodes: 12, latestEpisode: 12 }, 12)).toEqual({
      hasNew: false,
      latestEpisode: 12,
    });
    expect(detectEpisodeUpdate({ totalEpisodes: 12, latestEpisode: 12 }, 14)).toEqual({
      hasNew: true,
      latestEpisode: 14,
    });
    expect(detectEpisodeUpdate({ totalEpisodes: 12, latestEpisode: 14 }, 14)).toEqual({
      hasNew: false,
      latestEpisode: 14,
    });
  });

  it('respects concurrency limit in runWithConcurrency', async () => {
    let active = 0;
    let maxActive = 0;
    const items = [1, 2, 3, 4, 5, 6];
    await runWithConcurrency(items, 2, async () => {
      active++;
      maxActive = Math.max(maxActive, active);
      await new Promise((r) => setTimeout(r, 10));
      active--;
    });
    expect(maxActive).toBeLessThanOrEqual(2);
  });
});

describe('series-link & anti-spoiler', () => {
  it('parses director and actor tags cleanly', () => {
    expect(parsePeopleTags('是枝裕和 / 绫濑遥, 长泽雅美、夏帆')).toEqual([
      '是枝裕和',
      '绫濑遥',
      '长泽雅美',
      '夏帆',
    ]);
    expect(parsePeopleTags('未知, 内详')).toEqual([]);
  });

  it('extracts series base title and order across seasons and sequels', () => {
    expect(parseSeriesSignature('沙丘')).toEqual({ baseTitle: '沙丘', order: 1 });
    expect(parseSeriesSignature('沙丘2')).toEqual({ baseTitle: '沙丘', order: 2 });
    expect(parseSeriesSignature('庆余年 第二季')).toEqual({ baseTitle: '庆余年', order: 2 });
    expect(parseSeriesSignature('怪奇物语 Season 4')).toEqual({ baseTitle: '怪奇物语', order: 4 });
  });

  it('finds prev and next neighbors in the same series universe', () => {
    const candidates = [
      { sourceKey: 's1', vodId: '1', title: '沙丘', year: '2021' },
      { sourceKey: 's1', vodId: '2', title: '沙丘2', year: '2024' },
      { sourceKey: 's1', vodId: '3', title: '沙丘3', year: '2026' },
      { sourceKey: 's1', vodId: '9', title: '海街日记', year: '2015' },
    ];
    const res = findSeriesNeighbors('沙丘2', candidates, '2');
    expect(res.prev?.title).toBe('沙丘');
    expect(res.next?.title).toBe('沙丘3');
  });

  it('gates unwatched episodes under Anti-Spoiler', () => {
    expect(isEpisodeSpoilerProtected(5, 7, true)).toBe(false);
    expect(isEpisodeSpoilerProtected(7, 7, true)).toBe(false);
    expect(isEpisodeSpoilerProtected(8, 7, true)).toBe(true);
    expect(isEpisodeSpoilerProtected(8, 7, false)).toBe(false);
  });
});
