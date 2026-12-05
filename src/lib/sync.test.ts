import { describe, expect, it } from 'vitest';
import { emptySyncPayload, mergeSyncPayloads, type UserSyncPayload } from './sync';

describe('mergeSyncPayloads', () => {
  it('merges library and history entries using last-write-wins', () => {
    const now = 1_700_000_000_000;
    const local: UserSyncPayload = {
      ...emptySyncPayload('u1'),
      library: [
        {
          id: 'u1:src1_v1',
          profileId: 'u1',
          sourceKey: 'src1',
          vodId: 'v1',
          title: '海街日记',
          status: 'watched',
          totalEpisodes: 1,
          watchedEpisode: 0,
          latestEpisode: 1,
          rating: 9.2,
          addedAt: now - 5000,
          updatedAt: now - 100,
        },
      ],
      bookmarks: [
        {
          id: 'u1:bm1',
          profileId: 'u1',
          sourceKey: 'src1',
          vodId: 'v1',
          title: '海街日记',
          episodeIndex: 0,
          timeSeconds: 120,
          note: '电车站台',
          createdAt: now - 200,
          updatedAt: now - 200,
        },
      ],
    };

    const remote: UserSyncPayload = {
      ...emptySyncPayload('u1'),
      library: [
        {
          id: 'u1:src1_v1',
          profileId: 'u1',
          sourceKey: 'src1',
          vodId: 'v1',
          title: '海街日记',
          status: 'wish',
          totalEpisodes: 1,
          watchedEpisode: 0,
          latestEpisode: 1,
          addedAt: now - 5000,
          updatedAt: now - 1000, // older than local
        },
        {
          id: 'u1:src1_v2',
          profileId: 'u1',
          sourceKey: 'src1',
          vodId: 'v2',
          title: '步履不停',
          status: 'watching',
          totalEpisodes: 1,
          watchedEpisode: 0,
          latestEpisode: 1,
          addedAt: now - 3000,
          updatedAt: now - 500,
        },
      ],
    };

    const merged = mergeSyncPayloads(local, remote, now);
    expect(merged.library).toHaveLength(2);
    const v1 = merged.library.find((x) => x.vodId === 'v1');
    expect(v1?.status).toBe('watched');
    expect(v1?.rating).toBe(9.2);
    expect(merged.bookmarks).toHaveLength(1);
  });

  it('propagates tombstones to delete older items and allows resurrection when re-added later', () => {
    const now = 1_700_000_000_000;
    const local: UserSyncPayload = {
      ...emptySyncPayload('u1'),
      tombstones: [
        { id: 'u1:src1_old', profileId: 'u1', table: 'library', deletedAt: now - 500 },
        { id: 'u1:src1_readd', profileId: 'u1', table: 'library', deletedAt: now - 2000 },
      ],
      library: [
        {
          id: 'u1:src1_readd',
          profileId: 'u1',
          sourceKey: 'src1',
          vodId: 'readd',
          title: '重加影片',
          status: 'wish',
          totalEpisodes: 1,
          watchedEpisode: 0,
          latestEpisode: 1,
          addedAt: now - 1000,
          updatedAt: now - 1000, // newer than tombstone
        },
      ],
    };

    const remote: UserSyncPayload = {
      ...emptySyncPayload('u1'),
      library: [
        {
          id: 'u1:src1_old',
          profileId: 'u1',
          sourceKey: 'src1',
          vodId: 'old',
          title: '已删影片',
          status: 'wish',
          totalEpisodes: 1,
          watchedEpisode: 0,
          latestEpisode: 1,
          addedAt: now - 3000,
          updatedAt: now - 1000, // older than tombstone
        },
      ],
    };

    const merged = mergeSyncPayloads(local, remote, now);
    expect(merged.library.map((x) => x.vodId)).toEqual(['readd']);
  });

  it('caps merged history at 100 entries sorted by newest timestamp', () => {
    const now = 1_700_000_000_000;
    const local = emptySyncPayload('u1');
    const remote = emptySyncPayload('u1');

    for (let i = 0; i < 70; i++) {
      local.history.push({
        id: `u1:s_${i}`,
        profileId: 'u1',
        sourceKey: 's',
        vodId: String(i),
        title: `Movie ${i}`,
        episodeIndex: 0,
        totalEpisodes: 1,
        playbackPosition: 100,
        duration: 1000,
        timestamp: now - i * 1000,
      });
    }
    for (let i = 70; i < 130; i++) {
      remote.history.push({
        id: `u1:s_${i}`,
        profileId: 'u1',
        sourceKey: 's',
        vodId: String(i),
        title: `Movie ${i}`,
        episodeIndex: 0,
        totalEpisodes: 1,
        playbackPosition: 100,
        duration: 1000,
        timestamp: now - i * 1000,
      });
    }

    const merged = mergeSyncPayloads(local, remote, now);
    expect(merged.history).toHaveLength(100);
    expect(merged.history[0].vodId).toBe('0');
    expect(merged.history[99].vodId).toBe('99');
  });
});
