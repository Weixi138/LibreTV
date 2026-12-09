import type {
  AdminVodSource,
  SourceMonitorConfig,
  SourceMonitorRecord,
} from '@libretv/shared';
import { fetchUpstream } from './fetch-utils';
import {
  getAllAdminVodSources,
  normalizeSourceMonitorConfig,
  readServerStore,
  updateServerStore,
} from './server-store';

const CONCURRENCY = 4;
const HISTORY_LIMIT = 20;
const RECOVER_INTERVAL_MS = 6 * 60 * 60 * 1000;
const LIST_TIMEOUT_MS = 8_000;
const PLAY_TIMEOUT_MS = 6_000;

export interface ProbeResult {
  key: string;
  ok: boolean;
  latencyMs: number;
  samplePlayable?: boolean;
  error?: string;
}

/** 连通 50 分 + 延迟最高 30 分 + m3u8 抽检 20 分；未开启深度抽检时按连通满分计 */
export function scoreHealth(
  ok: boolean,
  latencyMs: number,
  samplePlayable: boolean | undefined,
  deepProbeM3u8: boolean
): number {
  if (!ok) return 0;
  let latencyScore = 4;
  if (latencyMs <= 200) latencyScore = 30;
  else if (latencyMs <= 500) latencyScore = 24;
  else if (latencyMs <= 1000) latencyScore = 18;
  else if (latencyMs <= 2000) latencyScore = 10;
  const sampleScore = !deepProbeM3u8 || samplePlayable ? 20 : 0;
  return Math.min(100, 50 + latencyScore + sampleScore);
}

function appendQuery(url: string, query: string): string {
  return `${url.replace(/\/+$/, '')}${url.includes('?') ? '&' : '?'}${query}`;
}

function firstPlayUrl(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const candidates = raw
    .split('#')
    .map((segment) => segment.split('$').pop()?.trim() ?? '')
    .filter((url) => /^https?:\/\//i.test(url) && /\.m3u8(\?|$)/i.test(url));
  return candidates[0] ?? null;
}

export interface ProbeDeps {
  fetch?: typeof fetchUpstream;
}

/** 检测 ?ac=list 响应与延迟，并按配置抽检首条片源的 m3u8 是否可达 */
export async function probeSource(
  source: AdminVodSource,
  config: SourceMonitorConfig,
  deps: ProbeDeps = {}
): Promise<ProbeResult> {
  const upstream = deps.fetch ?? fetchUpstream;
  const start = Date.now();
  try {
    const listRes = await upstream(appendQuery(source.url, 'ac=list'), { timeoutMs: LIST_TIMEOUT_MS });
    if (!listRes.ok) {
      return {
        key: source.key,
        ok: false,
        latencyMs: Date.now() - start,
        error: `HTTP ${listRes.status}`,
      };
    }
    const latencyMs = Date.now() - start;
    let samplePlayable: boolean | undefined;
    if (config.deepProbeM3u8) {
      samplePlayable = false;
      try {
        const payload = (await upstream(appendQuery(source.url, 'ac=videolist&pg=1'), {
          timeoutMs: LIST_TIMEOUT_MS,
        }).then((res) => (res.ok ? res.json() : Promise.reject(new Error(`HTTP ${res.status}`))))) as {
          list?: Array<{ vod_play_url?: string }>;
        };
        const playUrl = firstPlayUrl(payload?.list?.[0]?.vod_play_url);
        if (playUrl) {
          const playRes = await upstream(playUrl, { timeoutMs: PLAY_TIMEOUT_MS });
          samplePlayable = playRes.ok;
        }
      } catch {
        samplePlayable = false;
      }
    }
    return { key: source.key, ok: true, latencyMs, samplePlayable };
  } catch (err) {
    return {
      key: source.key,
      ok: false,
      latencyMs: Date.now() - start,
      error: err instanceof Error ? err.message.slice(0, 160) : '巡检失败',
    };
  }
}

/** 根据单次探测结果计算源的新状态：连续失败熔断，成功时半开恢复 */
export function applyProbeResult(
  source: AdminVodSource,
  result: ProbeResult,
  config: SourceMonitorConfig,
  now: number
): AdminVodSource {
  const next: AdminVodSource = {
    ...source,
    latencyMs: result.latencyMs,
    lastCheckedAt: now,
    lastOk: result.ok,
    samplePlayable: result.samplePlayable,
    lastError: result.error,
    failStreak: result.ok ? 0 : (source.failStreak ?? 0) + 1,
  };

  if (result.ok) {
    next.healthScore = scoreHealth(true, result.latencyMs, result.samplePlayable, config.deepProbeM3u8);
    next.lastError = undefined;
    if (source.autoDisabled && config.autoRecover) {
      next.autoDisabled = false;
      next.autoDisabledReason = undefined;
      next.weight = source.autoDisabledPreviousWeight ?? source.weight;
      next.autoDisabledPreviousWeight = undefined;
    } else if (!config.autoRecover) {
      next.autoDisabled = source.autoDisabled;
      next.autoDisabledReason = source.autoDisabledReason;
    }
    return next;
  }

  next.healthScore = Math.max(0, Math.min(100, source.healthScore) - 25);
  if ((next.failStreak ?? 0) >= config.failThreshold && !source.autoDisabled) {
    next.autoDisabled = true;
    next.autoDisabledPreviousWeight = source.weight;
    next.weight = Math.max(1, Math.min(10, source.weight));
    next.autoDisabledReason = `连续 ${next.failStreak} 次巡检失败，已自动熔断降权`;
  }
  return next;
}

async function runWithConcurrency<T, R>(items: T[], limit: number, worker: (item: T) => Promise<R>): Promise<R[]> {
  const results = new Array<R>(items.length);
  let cursor = 0;
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (cursor < items.length) {
        const index = cursor++;
        results[index] = await worker(items[index]);
      }
    })
  );
  return results;
}

export interface MonitorCycleOptions {
  now?: number;
  sources?: AdminVodSource[];
  deps?: ProbeDeps;
  config?: SourceMonitorConfig;
}

export interface MonitorCycleSummary {
  checked: number;
  ok: number;
  failed: number;
  disabled: number;
  recovered: number;
  record: SourceMonitorRecord;
}

/** 执行一次全量巡检：并发上限 4，自动熔断与半开恢复，记录最近 20 条快照 */
export async function runMonitorCycle(options: MonitorCycleOptions = {}): Promise<MonitorCycleSummary> {
  const now = options.now ?? Date.now();
  const start = now;
  const config = normalizeSourceMonitorConfig(options.config ?? readServerStore().sourceMonitorConfig);
  const sources = options.sources ?? getAllAdminVodSources();
  const deps = options.deps ?? {};

  // 已熔断的源默认跳过；autoRecover 开启时每 6 小时做一次半开探测
  const targets = sources.filter((source) => {
    if (!source.autoDisabled) return true;
    if (!config.autoRecover) return false;
    return now - (source.lastCheckedAt ?? 0) >= RECOVER_INTERVAL_MS;
  });

  const results = await runWithConcurrency(targets, CONCURRENCY, (source) => probeSource(source, config, deps));
  const updated = new Map<string, AdminVodSource>();
  targets.forEach((source, index) => {
    updated.set(source.key, applyProbeResult(source, results[index], config, now));
  });

  let disabled = 0;
  let recovered = 0;
  for (const source of targets) {
    const next = updated.get(source.key)!;
    if (next.autoDisabled && !source.autoDisabled) disabled += 1;
    if (!next.autoDisabled && source.autoDisabled) recovered += 1;
  }

  const ok = results.filter((r) => r.ok).length;
  const okLatencies = results.filter((r) => r.ok).map((r) => r.latencyMs);
  const record: SourceMonitorRecord = {
    at: now,
    durationMs: Math.max(0, Date.now() - start),
    checked: targets.length,
    ok,
    failed: targets.length - ok,
    disabled,
    recovered,
    avgLatencyMs: okLatencies.length
      ? Math.round(okLatencies.reduce((sum, value) => sum + value, 0) / okLatencies.length)
      : undefined,
  };

  updateServerStore((draft) => {
    const base = draft.sourcesConfigured ? draft.sources : sources;
    draft.sourcesConfigured = true;
    draft.sources = base.map((source) => updated.get(source.key) ?? source);
    draft.sourceMonitorHistory = [...draft.sourceMonitorHistory, record].slice(-HISTORY_LIMIT);
  });

  return {
    checked: record.checked,
    ok: record.ok,
    failed: record.failed,
    disabled,
    recovered,
    record,
  };
}

let timer: ReturnType<typeof setInterval> | null = null;
let lastRunAt = 0;
/** 首轮巡检最早触发时间：避开容器冷启动与首屏请求高峰 */
let firstRunAt = 0;

/** 应用启动后挂载轻量定时器；策略每次触发时从后台配置实时读取 */
export function startSourceMonitor(): void {
  if (timer) return;
  firstRunAt = Date.now() + 180_000;
  timer = setInterval(() => {
    const config = readServerStore().sourceMonitorConfig;
    if (!config.enabled) return;
    if (Date.now() < firstRunAt) return;
    firstRunAt = 0;
    const elapsed = Date.now() - lastRunAt;
    if (elapsed < config.intervalMinutes * 60_000) return;
    lastRunAt = Date.now();
    void runMonitorCycle().catch((err) => {
      console.error('[source-monitor] cycle failed:', err instanceof Error ? err.message : err);
    });
  }, 60_000);
  timer.unref?.();
}

export function stopSourceMonitor(): void {
  if (timer) clearInterval(timer);
  timer = null;
  lastRunAt = 0;
  firstRunAt = 0;
}
