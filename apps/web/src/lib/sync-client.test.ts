import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * sync-client 单测：覆盖「进页自动同步」的两项优化——
 * 合并结果与本地快照一致时跳过 6 张表的 bulkPut；延迟 idle 调度对同一 profile 只发生一次。
 * IndexedDB 与 fetch 全部 mock，不产生真实请求。
 */

const state = vi.hoisted(() => ({
  bulkPuts: 0,
  fetchCalls: 0,
}));

vi.mock('./db', () => ({
  db: {
    transaction: vi.fn(async (...args: unknown[]) => {
      // 最后一个参数是事务回调
      const cb = args[args.length - 1] as () => Promise<void>;
      await cb();
    }),
    history: { bulkPut: vi.fn(async () => { state.bulkPuts += 1; }), bulkDelete: vi.fn(async () => {}) },
    progress: {
      bulkPut: vi.fn(async () => { state.bulkPuts += 1; }),
      toArray: vi.fn(async () => []),
    },
    library: { bulkPut: vi.fn(async () => { state.bulkPuts += 1; }), bulkDelete: vi.fn(async () => {}) },
    collections: { bulkPut: vi.fn(async () => { state.bulkPuts += 1; }), bulkDelete: vi.fn(async () => {}) },
    bookmarks: { bulkPut: vi.fn(async () => { state.bulkPuts += 1; }), bulkDelete: vi.fn(async () => {}) },
    syncTombstones: {
      bulkPut: vi.fn(async () => { state.bulkPuts += 1; }),
      where: vi.fn(() => ({ equals: () => ({ toArray: async () => [] }) })),
    },
  },
  getActiveProfileId: () => 'u1',
  getProfileHistory: vi.fn(async () => []),
  getProfileLibrary: vi.fn(async () => []),
  getProfileCollections: vi.fn(async () => []),
  getProfileBookmarks: vi.fn(async () => []),
  isCurrentProfile: () => true,
  MAX_HISTORY: 100,
}));

import { syncNow, syncPayloadsEqual, scheduleIdleSync } from './sync-client';
import { emptySyncPayload, type UserSyncPayload } from '@libretv/shared/sync';

const libraryRow = (id: string, updatedAt: number) => ({
  id,
  profileId: 'u1',
  sourceKey: 'src',
  vodId: id,
  title: `影片 ${id}`,
  status: 'watching' as const,
  totalEpisodes: 1,
  watchedEpisode: 0,
  latestEpisode: 1,
  addedAt: updatedAt,
  updatedAt,
});

function mockFetch(remote: UserSyncPayload): void {
  vi.stubGlobal('fetch', async () => {
    state.fetchCalls += 1;
    return new Response(JSON.stringify({ success: true, data: remote }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  });
}

beforeEach(() => {
  state.bulkPuts = 0;
  state.fetchCalls = 0;
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('syncPayloadsEqual', () => {
  it('忽略 updatedAt，只比较各表内容；按主键排序后顺序差异不算变更', () => {
    const a = { ...emptySyncPayload('u1'), updatedAt: 1, library: [libraryRow('a', 10), libraryRow('b', 20)] };
    const b = { ...emptySyncPayload('u1'), updatedAt: 2, library: [libraryRow('b', 20), libraryRow('a', 10)] };
    expect(syncPayloadsEqual(a, b)).toBe(true);
  });

  it('内容不同（字段值变化）时判为不一致', () => {
    const a = { ...emptySyncPayload('u1'), updatedAt: 1, library: [libraryRow('a', 10)] };
    const b = { ...emptySyncPayload('u1'), updatedAt: 1, library: [libraryRow('a', 11)] };
    expect(syncPayloadsEqual(a, b)).toBe(false);
  });
});

describe('syncNow', () => {
  it('服务端无新变化：合并结果与本地一致，跳过 6 张表 bulkPut', async () => {
    // 本地收集出来的 library 与远端一致（更新时间戳不同）→ merge 后内容一致
    mockFetch({ ...emptySyncPayload('u1'), library: [libraryRow('a', 10)] });
    const db = (await import('./db')) as unknown as { getProfileLibrary: ReturnType<typeof vi.fn> };
    db.getProfileLibrary.mockResolvedValue([libraryRow('a', 10)]);

    const res = await syncNow('u1');
    expect(res).not.toBeNull();
    expect(state.fetchCalls).toBe(1);
    expect(state.bulkPuts).toBe(0);
  });

  it('远端存在本地没有的新记录：全量落盘一次', async () => {
    mockFetch({ ...emptySyncPayload('u1'), library: [libraryRow('a', 10), libraryRow('b', 20)] });
    const db = (await import('./db')) as unknown as { getProfileLibrary: ReturnType<typeof vi.fn> };
    db.getProfileLibrary.mockResolvedValue([libraryRow('a', 10)]);

    const res = await syncNow('u1');
    expect(res?.library).toHaveLength(2);
    expect(state.bulkPuts).toBeGreaterThan(0);
  });
});

describe('scheduleIdleSync', () => {
  it('同一 profile 只调度一次；同步完成后的新 profile 会再次调度', async () => {
    const calls: string[] = [];
    vi.stubGlobal('fetch', async (_url: string, init: { body: string }) => {
      calls.push((JSON.parse(init.body) as { profileId: string }).profileId);
      return new Response(JSON.stringify({ success: true, data: emptySyncPayload('u1') }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    });
    // 不依赖真实定时器：窗口上的 setTimeout 同步执行
    vi.stubGlobal('window', {
      setTimeout: (fn: () => void) => {
        fn();
        return 0;
      },
    });

    // 重复进页：同一 profile 只发一次同步请求
    scheduleIdleSync('p1');
    scheduleIdleSync('p1');
    scheduleIdleSync('p1');
    // fetch 与 collectLocalSyncPayload 有多层 await：排空微任务队列
    for (let i = 0; i < 10; i++) await Promise.resolve();
    expect(calls.filter((p) => p === 'p1')).toHaveLength(1);

    // 上一个同步已结束（syncInFlight 已清空）：新 profile 应再调度一次
    scheduleIdleSync('p2');
    for (let i = 0; i < 10; i++) await Promise.resolve();
    expect(calls.filter((p) => p === 'p2')).toHaveLength(1);

    vi.unstubAllGlobals();
  });
});