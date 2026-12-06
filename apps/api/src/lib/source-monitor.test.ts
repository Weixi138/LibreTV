import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import type { AdminVodSource } from './server-store';
import {
  applyProbeResult,
  probeSource,
  runMonitorCycle,
  scoreHealth,
  type ProbeResult,
} from './source-monitor';
import { createDefaultSourceMonitorConfig, resetServerStoreCache, readServerStore, updateServerStore } from './server-store';

const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'libretv-monitor-test-'));
const config = createDefaultSourceMonitorConfig();

function source(overrides: Partial<AdminVodSource> = {}): AdminVodSource {
  return {
    key: 'src-1',
    name: '测试源',
    url: 'https://cms.example.com/api.php',
    category: 'general',
    tags: [],
    weight: 50,
    healthScore: 100,
    enabled: true,
    ...overrides,
  };
}

function result(overrides: Partial<ProbeResult> = {}): ProbeResult {
  return { key: 'src-1', ok: true, latencyMs: 120, samplePlayable: true, ...overrides };
}

beforeEach(() => {
  process.env.LIBRETV_DATA_DIR = tempRoot;
  process.env.PASSWORD = 'monitor-test-password';
  resetServerStoreCache();
  const file = path.join(tempRoot, 'libretv-store.json');
  if (fs.existsSync(file)) fs.unlinkSync(file);
});

afterAll(() => {
  delete process.env.LIBRETV_DATA_DIR;
  delete process.env.PASSWORD;
  resetServerStoreCache();
  fs.rmSync(tempRoot, { recursive: true, force: true });
});

describe('scoreHealth', () => {
  it('按连通、延迟与深度抽检计算 0 到 100 分', () => {
    expect(scoreHealth(false, 0, false, true)).toBe(0);
    expect(scoreHealth(true, 100, true, true)).toBe(100);
    expect(scoreHealth(true, 700, false, true)).toBe(68);
    expect(scoreHealth(true, 5000, undefined, false)).toBe(74);
  });
});

describe('applyProbeResult', () => {
  it('连续失败达到阈值后自动熔断并降权', () => {
    let current = source({ failStreak: 2, healthScore: 75 });
    current = applyProbeResult(current, result({ ok: false, latencyMs: 8000, error: 'HTTP 500' }), config, 1000);
    expect(current.autoDisabled).toBe(true);
    expect(current.failStreak).toBe(3);
    expect(current.weight).toBeLessThanOrEqual(10);
    expect(current.autoDisabledPreviousWeight).toBe(50);
    expect(current.healthScore).toBe(50);
  });

  it('半开探测成功后恢复权重与健康分', () => {
    const disabled = source({
      autoDisabled: true,
      autoDisabledPreviousWeight: 50,
      weight: 10,
      failStreak: 3,
      autoDisabledReason: '连续失败',
    });
    const recovered = applyProbeResult(disabled, result(), config, 2000);
    expect(recovered.autoDisabled).toBe(false);
    expect(recovered.weight).toBe(50);
    expect(recovered.failStreak).toBe(0);
    expect(recovered.healthScore).toBe(100);
  });
});

describe('probeSource', () => {
  it('检测栏目表与首条 m3u8，并给出延迟', async () => {
    const calls: string[] = [];
    const fakeFetch = async (url: string) => {
      calls.push(url);
      if (url.includes('ac=list')) {
        return new Response(JSON.stringify({ class: [{ type_name: '电影' }] }), { status: 200 });
      }
      if (url.includes('ac=videolist')) {
        return new Response(
          JSON.stringify({ list: [{ vod_play_url: '线路$https://vod.example.com/index.m3u8' }] }),
          { status: 200 }
        );
      }
      return new Response('ok', { status: 200 });
    };
    const probed = await probeSource(source(), config, { fetch: fakeFetch });
    expect(probed.ok).toBe(true);
    expect(probed.samplePlayable).toBe(true);
    expect(calls).toHaveLength(3);
  });
});

describe('runMonitorCycle', () => {
  it('并发巡检并保留最近 20 条记录，熔断后跳过半开窗口内源', async () => {
    const fakeFetch = async (url: string) =>
      url.includes('ac=list') ? new Response('{}', { status: 200 }) : new Response('', { status: 200 });
    const summary = await runMonitorCycle({
      now: 1_000_000,
      sources: [source()],
      deps: { fetch: fakeFetch },
      config,
    });
    expect(summary.checked).toBe(1);
    expect(summary.ok).toBe(1);
    expect(readServerStore().sourceMonitorHistory).toHaveLength(1);

    updateServerStore((draft) => {
      draft.sources[0].autoDisabled = true;
      draft.sources[0].lastCheckedAt = 1_000_000;
    });
    const skipped = await runMonitorCycle({ now: 1_000_000 + 60_000, config });
    expect(skipped.checked).toBe(0);
  });
});
