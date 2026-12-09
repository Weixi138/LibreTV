import { NextResponse } from 'next/server';
import { guardRequest } from '@/lib/api-guard';
import { cmsRequestHeaders, filterAdultResults, filterRelevantResults, normalizeTitle, parseSearchList } from '@/lib/cms-parser';
import { fetchUpstream, getCache, setCache } from '@/lib/fetch-utils';
import { checkUpstreamAllowed } from '@/lib/ssrf';
import { getEffectivePrivateSources } from '@/lib/server-store';
import { searchPrivateSource } from '@/lib/alist-source';
import type { SearchResponse, SearchStreamEvent, SourceConfig, SourceSearchOutcome } from '@/lib/types';
import { resolveServerSources } from '@/lib/source-resolver';
import type { VodSourceCategory } from '@libretv/shared';

export const runtime = 'nodejs';

interface SearchBody {
  wd: string;
  /** v4.0：优先按后台注册 key 分类解析，客户端 URL 仅在后台显式开启 legacy 时使用 */
  sourceKeys?: string[];
  categories?: VodSourceCategory[];
  sources?: SourceConfig[];
  filterAdult?: boolean;
  /** short：短剧专场模式，优先抓取源站「短剧」分类目录；ai：多别名并发聚合 */
  mode?: 'search' | 'short' | 'ai';
  /** AI 搜索意图解析出的别名，仅在 ai 模式下服务端并发检索 */
  aliases?: string[];
}

/** 搜索结果短缓存：同一关键词 + 同一组源在 TTL 内直接返回（播放页返回搜索页等场景） */
const SEARCH_CACHE_TTL = 60 * 1000;

/** 缓存键：mode + wd + 成人过滤 + 排序后的源地址集合（直接用完整字符串，避免哈希碰撞串缓存） */
function searchCacheKey(
  wd: string,
  sources: SourceConfig[],
  filterAdult: boolean,
  privateKeys: string[],
  mode: 'search' | 'short' = 'search'
): string {
  const urls = sources.map((s) => s.url.replace(/\/+$/, '')).sort().join('|');
  const priv = [...privateKeys].sort().join(',');
  return `search:${mode}:${wd}\n${filterAdult ? 1 : 0}\n${urls}\n${priv}`;
}

/**
 * 每个源最多抓取的页数。
 * 第一页响应会带回 pagecount（源站真实总页数），实际抓取页数 = min(pagecount, 该值)。
 * 默认 3；页与页之间并行请求，单页失败只丢弃该页。
 */
const SEARCH_MAX_PAGES = (() => {
  const n = parseInt(process.env.SEARCH_MAX_PAGES || '3', 10);
  if (!Number.isFinite(n)) return 3;
  return Math.min(50, Math.max(1, n));
})();

/**
 * 单源总死线（毫秒）：该源所有分页请求必须在时限内完成，到点中断在途请求并标记超时。
 * 没有它时慢源最坏要等「首页 8s + 后续页并行 8s」，拖垮整体响应。
 * 环境变量 SEARCH_SOURCE_TIMEOUT_MS 可配，默认 10s。
 */
const SEARCH_SOURCE_TIMEOUT_MS = (() => {
  const n = parseInt(process.env.SEARCH_SOURCE_TIMEOUT_MS || '10000', 10);
  if (!Number.isFinite(n)) return 10000;
  return Math.min(60000, Math.max(3000, n));
})();

/** AbortSignal.timeout / 源级死线中断均以 TimeoutError 语义呈现（直接抛出或挂在 cause 上） */
function isTimeoutError(err: unknown): boolean {
  const candidates: unknown[] = [err, err instanceof Error ? err.cause : undefined];
  return candidates.some((e) => e instanceof Error && (e.name === 'TimeoutError' || e.name === 'AbortError'));
}

/**
 * 服务端聚合搜索：并行请求所有选中源，任一源失败不影响整体。
 * 每个源先取第一页并读取 pagecount，再并行抓取后续页（上限 SEARCH_MAX_PAGES），
 * 整源受 SEARCH_SOURCE_TIMEOUT_MS 总死线约束。
 * 旧版在浏览器里打满 N 个请求（暴露用户 IP、无法缓存、超时失控），现全部上移。
 */
async function searchSource(
  source: SourceConfig,
  wd: string,
  mode: 'search' | 'short' = 'search'
): Promise<SourceSearchOutcome> {
  const start = Date.now();
  const finish = (outcome: Omit<SourceSearchOutcome, 'ms'>): SourceSearchOutcome => ({
    ...outcome,
    ms: Date.now() - start,
  });

  if (!/^https?:\/\//.test(source.url || '')) {
    return finish({ sourceKey: source.key, ok: false, list: [], error: '无效的源地址' });
  }
  // 用户可控地址发起服务端请求，必须先过 SSRF 校验（协议白名单 + 内网/保留地址）
  const verdict = await checkUpstreamAllowed(source.url);
  if (!verdict.ok) {
    return finish({ sourceKey: source.key, ok: false, list: [], error: verdict.reason });
  }

  // 死线到点中断该源所有在途分页请求，避免后台继续空耗
  const controller = new AbortController();
  let deadlineTimer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<SourceSearchOutcome>((resolve) => {
    deadlineTimer = setTimeout(() => {
      controller.abort(new DOMException('源搜索超时', 'TimeoutError'));
      resolve(
        finish({
          sourceKey: source.key,
          ok: false,
          list: [],
          error: `请求超时（>${Math.round(SEARCH_SOURCE_TIMEOUT_MS / 1000)}s）`,
          timedOut: true,
        })
      );
    }, SEARCH_SOURCE_TIMEOUT_MS);
  });

  const base = source.url.replace(/\/+$/, '');
  const fetchPage = async (page: number) => {
    const api = `${base}?ac=videolist&wd=${encodeURIComponent(wd)}&pg=${page}`;
    const res = await fetchUpstream(api, {
      timeoutMs: 8000,
      headers: cmsRequestHeaders(),
      signal: controller.signal,
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return res.json();
  };

  const run = async (): Promise<SourceSearchOutcome> => {
    if (mode === 'short') {
      // 短剧模式：先探测源站分类目录中的「短剧」类目，直接拉取最新短剧列表（标题大多不含「短剧」二字）
      try {
        const clsRes = await fetchUpstream(`${base}?ac=list`, {
          timeoutMs: 5000,
          headers: cmsRequestHeaders(),
          signal: controller.signal,
        });
        if (clsRes.ok) {
          const clsData = (await clsRes.json()) as {
            class?: Array<{ type_id?: string | number; type_name?: string }>;
          };
          const shortClasses = (clsData.class ?? []).filter(
            (c) =>
              c.type_id != null &&
              typeof c.type_name === 'string' &&
              /短剧|微短剧/.test(c.type_name) &&
              !/擦边|伦理|福利/.test(c.type_name)
          );
          if (shortClasses.length > 0) {
            const targetClass = shortClasses[0];
            const listRes = await fetchUpstream(
              `${base}?ac=videolist&t=${encodeURIComponent(String(targetClass.type_id))}&pg=1`,
              {
                timeoutMs: 6000,
                headers: cmsRequestHeaders(),
                signal: controller.signal,
              }
            );
            if (listRes.ok) {
              const parsed = parseSearchList(await listRes.json(), source);
              if (parsed.length > 0) {
                return { sourceKey: source.key, ok: true, list: parsed };
              }
            }
          }
        }
      } catch {
        // 分类探测失败则回落常规关键词搜索
      }
    }

    const first = await fetchPage(1);
    const list = parseSearchList(first, source);
    // 源站真实总页数与配置上限取较小者；pagecount 缺失或非法时视为 1 页
    const rawPageCount = parseInt(String((first as { pagecount?: unknown }).pagecount ?? '1'), 10);
    const maxPages = mode === 'short' ? 1 : SEARCH_MAX_PAGES;
    const pageCount = Math.min(Number.isFinite(rawPageCount) ? Math.max(1, rawPageCount) : 1, maxPages);
    if (pageCount > 1) {
      const extraPages = await Promise.all(
        Array.from({ length: pageCount - 1 }, (_, i) => i + 2).map(async (page) => {
          try {
            return parseSearchList(await fetchPage(page), source);
          } catch {
            return [];
          }
        })
      );
      list.push(...extraPages.flat());
    }
    return { sourceKey: source.key, ok: true, list };
  };

  try {
    // 死线先到时 run 仍会在后台被 abort 并 reject，必须先挂 catch 防未处理 rejection
    const runPromise = run()
      .then(finish)
      .catch((err: unknown): SourceSearchOutcome =>
        finish({
          sourceKey: source.key,
          ok: false,
          list: [],
          error: err instanceof Error ? err.message : '请求失败',
          timedOut: isTimeoutError(err),
        })
      );
    return await Promise.race([runPromise, deadline]);
  } catch (err) {
    return finish({
      sourceKey: source.key,
      ok: false,
      list: [],
      error: err instanceof Error ? err.message : '请求失败',
      timedOut: isTimeoutError(err),
    });
  } finally {
    if (deadlineTimer) clearTimeout(deadlineTimer);
  }
}

/** 合并 + 去重 + 过滤 + 排序，stream 与非 stream 两种模式共用 */
function aggregateOutcomes(
  outcomes: SourceSearchOutcome[],
  wd: string,
  filterAdult: boolean,
  mode: 'search' | 'short' = 'search',
  keywords: string[] = [wd]
): SearchResponse {
  const seen = new Set<string>();
  let list = outcomes.flatMap((o) => o.list).filter((item) => {
    const key = `${item.sourceKey}_${item.vodId}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });

  list = filterAdultResults(list, filterAdult);
  // 常规搜索按标题相关性过滤；短剧分类模式返回的是真实短剧目录，标题通常不含「短剧」字样，不做标题硬过滤
  if (mode !== 'short') {
    const terms = keywords.length > 0 ? keywords : [wd];
    list = list.filter((item) => terms.some((term) => filterRelevantResults([item], term).length > 0));
  }

  // 私有 NAS/Alist 源优先，其次 AI 别名相关度、精确命中，最后按名称稳定排序
  const exact = normalizeTitle(wd);
  list.sort((a, b) => {
    const aPriv = a.isPrivate ? 0 : 1;
    const bPriv = b.isPrivate ? 0 : 1;
    if (aPriv !== bPriv) return aPriv - bPriv;
    const aRank = a.matchRank ?? 9;
    const bRank = b.matchRank ?? 9;
    if (aRank !== bRank) return aRank - bRank;
    const aExact = normalizeTitle(a.name || '') === exact ? 0 : 1;
    const bExact = normalizeTitle(b.name || '') === exact ? 0 : 1;
    if (aExact !== bExact) return aExact - bExact;
    const nameCompare = (a.name || '').localeCompare(b.name || '', 'zh-Hans-CN');
    if (nameCompare !== 0) return nameCompare;
    return (a.sourceName || '').localeCompare(b.sourceName || '', 'zh-Hans-CN');
  });

  const failures = outcomes
    .filter((o) => !o.ok)
    .map((o) => ({ sourceKey: o.sourceKey, error: o.error || '请求失败', timedOut: o.timedOut }));

  return { list, failures };
}

/**
 * 服务端聚合搜索：
 * - 默认返回完整 JSON（换源流程使用）；
 * - `?stream=1` 以 NDJSON 逐源推送（完成一个推一条，健康源的结果不再等坏源超时），
 *   最终推送聚合后的 done 事件并写入短缓存。
 */
export async function POST(req: Request) {
  const guarded = guardRequest(req);
  if (guarded) return guarded;

  let body: SearchBody;
  try {
    body = (await req.json()) as SearchBody;
  } catch {
    return NextResponse.json({ error: '请求格式错误' }, { status: 400 });
  }

  const wd = (body.wd || '').trim();
  if (!wd || wd.length > 100) {
    return NextResponse.json({ error: '搜索关键词无效' }, { status: 400 });
  }
  const resolved = resolveServerSources(body);
  if ('error' in resolved) {
    return NextResponse.json({ error: resolved.error }, { status: 400 });
  }
  const sources = resolved.sources;
  const privateSources = getEffectivePrivateSources();
  if (sources.length === 0 && privateSources.length === 0) {
    return NextResponse.json({ error: '请至少选择一个点播源' }, { status: 400 });
  }
  const filterAdult = body.filterAdult !== false;
  const mode: 'search' | 'short' | 'ai' =
    body.mode === 'ai' ? 'ai' : body.mode === 'short' ? 'short' : 'search';
  const aliases = Array.isArray(body.aliases)
    ? body.aliases
        .filter((alias): alias is string => typeof alias === 'string' && alias.trim().length > 0)
        .map((alias) => alias.trim().slice(0, 100))
        .filter((alias) => normalizeTitle(alias) !== normalizeTitle(wd))
        .slice(0, 6)
    : [];
  const terms = mode === 'ai' ? [wd, ...aliases] : [wd];
  const sourceMode: 'search' | 'short' = mode === 'short' ? 'short' : 'search';

  const withRank = (outcome: SourceSearchOutcome, rank: number): SourceSearchOutcome => ({
    ...outcome,
    list: outcome.list.map((item) => ({ ...item, matchRank: rank })),
  });
  /** AI 模式下的所有检索任务（私有源 + 各别名×各公网源），每个任务结算时带上别名排名 */
  const aiTasks = (): Array<Promise<SourceSearchOutcome>> => [
    ...privateSources.map(async (priv) => withRank(await searchPrivateSource(priv, wd), 0)),
    ...terms.flatMap((term, rank) =>
      sources.map(async (source) => withRank(await searchSource(source, term, 'search'), rank))
    ),
  ];
  const runAiOutcomes = async (): Promise<SourceSearchOutcome[]> => Promise.all(aiTasks());

  const cacheKey = searchCacheKey(
    terms.join('|'),
    sources,
    filterAdult,
    privateSources.map((p) => p.key),
    sourceMode
  );
  const cached = getCache<SearchResponse>(cacheKey);
  if (cached) {
    // 流式模式下缓存命中也要走 done 事件，客户端解析逻辑保持单一
    if (new URL(req.url).searchParams.get('stream') === '1') {
      const event: SearchStreamEvent = { type: 'done', list: cached.list, failures: cached.failures };
      return new Response(JSON.stringify(event) + '\n', {
        headers: { 'Content-Type': 'application/x-ndjson; charset=utf-8', 'Cache-Control': 'no-store' },
      });
    }
    return NextResponse.json(cached);
  }

  const isStream = new URL(req.url).searchParams.get('stream') === '1';
  if (!isStream) {
    const outcomes =
      mode === 'ai'
        ? await runAiOutcomes()
        : await Promise.all([
            ...privateSources.map((p) => searchPrivateSource(p, wd)),
            ...sources.map((source) => searchSource(source, wd, sourceMode)),
          ]);
    const payload = aggregateOutcomes(outcomes, wd, filterAdult, sourceMode, terms);
    setCache(cacheKey, payload, SEARCH_CACHE_TTL);
    return NextResponse.json(payload);
  }

  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      let closed = false;
      const send = (event: SearchStreamEvent) => {
        if (closed) return;
        try {
          controller.enqueue(encoder.encode(JSON.stringify(event) + '\n'));
        } catch {
          closed = true; // 客户端已断开
        }
      };

      // AI 多别名模式：边搜边推，任一源（含任一等价别名）完成即推送，不等待全部别名×全部源结算
      if (mode === 'ai') {
        const tasks = aiTasks();
        const outcomes = new Array<SourceSearchOutcome>(tasks.length);
        await Promise.all(
          tasks.map(async (task, index) => {
            const outcome = await task;
            outcomes[index] = outcome;
            const { list } = aggregateOutcomes([outcome], wd, filterAdult, sourceMode, terms);
            send({ type: 'source', ...outcome, list });
          })
        );
        const payload = aggregateOutcomes(outcomes, wd, filterAdult, sourceMode, terms);
        setCache(cacheKey, payload, SEARCH_CACHE_TTL);
        send({ type: 'done', list: payload.list, failures: payload.failures });
        closed = true;
        try {
          controller.close();
        } catch { /* 已断开 */ }
        return;
      }

      // 逐源结算即推送（私有 NAS 源与公网源并行）；outcomes 按下标回填保证聚合顺序稳定
      const total = privateSources.length + sources.length;
      const outcomes: SourceSearchOutcome[] = new Array(total);
      await Promise.all([
        ...privateSources.map(async (priv, idx) => {
          const outcome = await searchPrivateSource(priv, wd);
          outcomes[idx] = outcome;
          const { list } = aggregateOutcomes([outcome], wd, filterAdult, sourceMode);
          send({ type: 'source', ...outcome, list });
        }),
        ...sources.map(async (source, i) => {
          const outcome = await searchSource(source, wd, sourceMode);
          outcomes[privateSources.length + i] = outcome;
          // 中间结果与最终结果共用去重和过滤规则，避免无关/成人条目短暂出现在页面上。
          const { list } = aggregateOutcomes([outcome], wd, filterAdult, sourceMode);
          send({ type: 'source', ...outcome, list });
        }),
      ]);

      const payload = aggregateOutcomes(outcomes, wd, filterAdult, sourceMode);
      setCache(cacheKey, payload, SEARCH_CACHE_TTL);
      send({ type: 'done', list: payload.list, failures: payload.failures });
      closed = true;
      try {
        controller.close();
      } catch { /* 已断开 */ }
    },
  });

  return new Response(stream, {
    headers: {
      'Content-Type': 'application/x-ndjson; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Accel-Buffering': 'no',
    },
  });
}
