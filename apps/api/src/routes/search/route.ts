import { NextResponse } from 'next/server';
import { guardRequest } from '@/lib/api-guard';
import { cmsRequestHeaders, filterAdultResults, isRelevant, normalizeTitle, parseCmsClasses, parseSearchList, type CmsClassEntry } from '@libretv/shared/cms-parser';
import { fetchUpstream, getCache, setCache } from '@/lib/fetch-utils';
import { checkUpstreamAllowed } from '@/lib/ssrf';
import { getEffectivePrivateSources, getEffectiveVodSources } from '@/lib/server-store';
import { searchPrivateSource } from '@/lib/alist-source';
import type {
  SearchResponse,
  SearchResultItem,
  SearchStreamEvent,
  SourceConfig,
  SourceSearchOutcome,
} from '@/lib/types';
import { resolveServerSources } from '@/lib/source-resolver';
import { runWithConcurrency } from '@libretv/shared/utils';
import type { VodSourceCategory } from '@libretv/shared';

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

/** 短剧分类名关键词：源站「短剧 / 微短剧 / 竖屏剧」子类目都算 */
const SHORT_CLASS_RE = /短剧|微短剧|竖屏/;
/** 短剧分类里的成人 / 擦边子类目：整类跳过，绝不并入短剧专场 */
const SHORT_CLASS_EXCLUDE_RE = /擦边|伦理|福利|里番|无码|有码|成人|情色|自拍/;
/** 一次最多合并几个短剧子类目：再多只是重复打同一批首屏 */
const SHORT_MAX_CLASSES = 3;

/**
 * 挑出全部可用的短剧子类目：
 * type_name 命中 /短剧|微短剧|竖屏/ 且不含擦边 / 成人关键词，按 type_id 去重后最多取 3 个。
 * 之前只抓 shortClasses[0] 第 1 页，源站把短剧拆成「都市短剧 / 古装短剧」时只能看到其中一类。
 */
export function pickShortClasses(classes: CmsClassEntry[]): CmsClassEntry[] {
  const seen = new Set<string>();
  const out: CmsClassEntry[] = [];
  for (const entry of classes) {
    const name = entry.type_name?.trim() ?? '';
    if (!name || !SHORT_CLASS_RE.test(name) || SHORT_CLASS_EXCLUDE_RE.test(name)) continue;
    const key = String(entry.type_id);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(entry);
    if (out.length >= SHORT_MAX_CLASSES) break;
  }
  return out;
}

/**
 * 后台标记为 category === 'short' 的专用短剧源 key 集合。
 * 短剧专场有专用源时只打这些源（整站都是短剧，最准也最快）；
 * 没有专用源时才回落到普通源探测分类目录。
 */
function getShortSourceKeys(): Set<string> {
  return new Set(
    getEffectiveVodSources()
      .filter((source) => source.category === 'short' && source.isAdult !== true)
      .map((source) => source.key)
  );
}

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

/**
 * AI 多别名模式的并发上限。
 * AI 搜索的任务量是 terms.length × sources.length（最多 7 × N），
 * 不限流时会在限流器介入前瞬间打出几十上百个上游请求；普通模式仍是全源并行，不受此限制。
 */
const AI_SEARCH_CONCURRENCY = 12;

/** 客户端主动断开（req.signal / stream cancel）时统一的任务结果口径，不参与 timedOut 统计 */
const CANCELED_ERROR = '客户端已断开';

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
 *
 * parentSignal 为客户端断连信号：它只中止在途请求，不影响已有的超时/失败语义。
 */
async function searchSource(
  source: SourceConfig,
  wd: string,
  mode: 'search' | 'short' = 'search',
  parentSignal?: AbortSignal
): Promise<SourceSearchOutcome> {
  const start = Date.now();
  const finish = (outcome: Omit<SourceSearchOutcome, 'ms'>): SourceSearchOutcome => ({
    ...outcome,
    ms: Date.now() - start,
  });

  // 客户端已断开：排队中的任务不再发起任何上游请求
  if (parentSignal?.aborted) {
    return finish({ sourceKey: source.key, ok: false, list: [], error: CANCELED_ERROR });
  }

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

  // 客户端断连与单源死线共用同一个 controller：任何一方中止都立即切断该源在途请求；
  // 单独结算一个 canceled 分支，避免断连被误记为「超时」（isTimeoutError 含 AbortError）。
  let resolveCanceled: ((outcome: SourceSearchOutcome) => void) | undefined;
  const canceled = parentSignal
    ? new Promise<SourceSearchOutcome>((resolve) => { resolveCanceled = resolve; })
    : undefined;
  const onParentAbort = (): void => {
    controller.abort(new DOMException(CANCELED_ERROR, 'AbortError'));
    resolveCanceled?.(finish({ sourceKey: source.key, ok: false, list: [], error: CANCELED_ERROR }));
  };
  parentSignal?.addEventListener('abort', onParentAbort, { once: true });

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

  /**
   * 短剧目录：先探测 ?ac=list 分类目录，再合并全部非成人短剧子类目的首屏。
   * 标题大多不含「短剧」二字，所以不能只做关键词搜索；也不能只抓第一个子类目。
   */
  const fetchShortCatalog = async (): Promise<SearchResultItem[]> => {
    const clsRes = await fetchUpstream(`${base}?ac=list`, {
      timeoutMs: 5000,
      headers: cmsRequestHeaders(),
      signal: controller.signal,
    });
    if (!clsRes.ok) return [];
    const targets = pickShortClasses(parseCmsClasses(await clsRes.json()));
    if (targets.length === 0) return [];

    const lists = await Promise.all(
      targets.map(async (entry) => {
        try {
          const listRes = await fetchUpstream(
            `${base}?ac=videolist&t=${encodeURIComponent(String(entry.type_id))}&pg=1`,
            {
              timeoutMs: 6000,
              headers: cmsRequestHeaders(),
              signal: controller.signal,
            }
          );
          if (!listRes.ok) return [];
          return parseSearchList(await listRes.json(), source);
        } catch {
          return [];
        }
      })
    );

    // 同一部短剧常同时挂在多个子类目下：按 sourceKey_vodId 去重
    const seen = new Set<string>();
    const merged: SearchResultItem[] = [];
    for (const list of lists) {
      for (const item of list) {
        const key = `${item.sourceKey}_${item.vodId}`;
        if (seen.has(key)) continue;
        seen.add(key);
        merged.push(item);
      }
    }
    return merged;
  };

  const run = async (): Promise<SourceSearchOutcome> => {
    if (mode === 'short') {
      try {
        const shortCatalog = await fetchShortCatalog();
        if (shortCatalog.length > 0) {
          return { sourceKey: source.key, ok: true, list: shortCatalog };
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
    return await Promise.race(canceled ? [runPromise, deadline, canceled] : [runPromise, deadline]);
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
    // 监听器必须摘掉，否则短命 signal 会一直持有 searchSource 的闭包
    parentSignal?.removeEventListener('abort', onParentAbort);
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
    // isRelevant 与 filterRelevantResults（长度 > 0）完全等价：查询预处理为空时两边都放行，
    // 否则都是对同一个准备好的查询调 isRelevantPrepared。不再为每条结果分配单元素数组。
    list = list.filter((item) => terms.some((term) => isRelevant(item.name || '', term)));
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
 * 客户端断连信号汇合：req.signal（客户端断开）与流 cancel()（消费方主动取消）
 * 汇成一个 signal 交给搜索任务。父 signal 只挂一个 once 监听器，用完统一摘除。
 */
function createCancelBridge(parent: AbortSignal): {
  signal: AbortSignal;
  cancel: (reason?: unknown) => void;
  dispose: () => void;
} {
  const controller = new AbortController();
  const onParentAbort = (): void => controller.abort(parent.reason);
  if (parent.aborted) controller.abort(parent.reason);
  else parent.addEventListener('abort', onParentAbort, { once: true });
  return {
    signal: controller.signal,
    cancel: (reason?: unknown) => {
      if (!controller.signal.aborted) controller.abort(reason);
    },
    dispose: () => parent.removeEventListener('abort', onParentAbort),
  };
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
  const selectedSources = resolved.sources;
  const privateSources = getEffectivePrivateSources();
  if (selectedSources.length === 0 && privateSources.length === 0) {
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

  /**
   * 短剧专场：后台存在 category === 'short' 的专用短剧源时只拉这些源（整站都是短剧，
   * 命中率与速度都远高于普通源的关键词搜索）；一个专用源都没选中时才回退探测普通源。
   */
  const shortKeys = mode === 'short' ? getShortSourceKeys() : new Set<string>();
  const dedicatedShortSources = selectedSources.filter((source) => shortKeys.has(source.key));
  const sources =
    mode === 'short' && dedicatedShortSources.length > 0 ? dedicatedShortSources : selectedSources;

  const withRank = (outcome: SourceSearchOutcome, rank: number): SourceSearchOutcome => ({
    ...outcome,
    list: outcome.list.map((item) => ({ ...item, matchRank: rank })),
  });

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
  const cancelBridge = createCancelBridge(req.signal);
  const parentSignal = cancelBridge.signal;

  /** 排队中的任务在客户端断开后直接短路，不再发起任何上游请求 */
  const lazyTask = (
    sourceKey: string,
    run: () => Promise<SourceSearchOutcome>
  ): (() => Promise<SourceSearchOutcome>) => async () =>
    parentSignal.aborted
      ? { sourceKey, ok: false, list: [], error: CANCELED_ERROR, ms: 0 }
      : run();

  /**
   * 惰性任务表：返回「调用时才发起请求」的函数数组。
   * 之前 aiTasks() 直接返回已触发的 Promise[]，在限流器介入前就把
   * terms.length × sources.length 个请求全发了出去。
   */
  const buildTasks = (): Array<() => Promise<SourceSearchOutcome>> =>
    mode === 'ai'
      ? [
          ...privateSources.map((priv) =>
            lazyTask(priv.key, async () => withRank(await searchPrivateSource(priv, wd), 0))
          ),
          ...terms.flatMap((term, rank) =>
            sources.map((source) =>
              lazyTask(source.key, async () =>
                withRank(await searchSource(source, term, 'search', parentSignal), rank)
              )
            )
          ),
        ]
      : [
          ...privateSources.map((priv) => lazyTask(priv.key, () => searchPrivateSource(priv, wd))),
          ...sources.map((source) =>
            lazyTask(source.key, () => searchSource(source, wd, sourceMode, parentSignal))
          ),
        ];

  /**
   * 流式与非流式、AI 与普通模式共用同一套执行逻辑：
   * 逐任务结算即回调（流式据此推 source 事件）；AI 模式按 AI_SEARCH_CONCURRENCY 限流，
   * 普通模式并发上限取任务总数（保持原有全源并行，不改变普通搜索的延迟特征）。
   */
  const executeTasks = async (
    tasks: Array<() => Promise<SourceSearchOutcome>>,
    onOutcome?: (outcome: SourceSearchOutcome) => void
  ): Promise<SourceSearchOutcome[]> => {
    const limit = mode === 'ai' ? AI_SEARCH_CONCURRENCY : Math.max(1, tasks.length);
    const outcomes = new Array<SourceSearchOutcome>(tasks.length);
    await runWithConcurrency(tasks, limit, async (task, index) => {
      const outcome = await task();
      // outcomes 按下标回填，聚合顺序与任务构造顺序一致
      outcomes[index] = outcome;
      // 中间结果与最终结果共用去重和过滤规则，避免无关/成人条目短暂出现在页面上
      onOutcome?.(outcome);
      return outcome;
    });
    return outcomes;
  };

  if (!isStream) {
    try {
      const outcomes = await executeTasks(buildTasks());
      const payload = aggregateOutcomes(outcomes, wd, filterAdult, sourceMode, terms);
      // 客户端已断开时不写缓存：半途结果不能污染 60 秒搜索缓存
      if (!parentSignal.aborted) setCache(cacheKey, payload, SEARCH_CACHE_TTL);
      return NextResponse.json(payload);
    } finally {
      cancelBridge.dispose();
    }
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

      try {
        // AI 多别名与普通多源走同一套：任一任务结算即推送，不等待全部结算
        const outcomes = await executeTasks(buildTasks(), (outcome) => {
          const { list } = aggregateOutcomes([outcome], wd, filterAdult, sourceMode, terms);
          send({ type: 'source', ...outcome, list });
        });
        const payload = aggregateOutcomes(outcomes, wd, filterAdult, sourceMode, terms);
        // 客户端主动断开时严禁写缓存：不完整的半途结果会被下个请求当成完整结果
        if (!parentSignal.aborted) {
          setCache(cacheKey, payload, SEARCH_CACHE_TTL);
          send({ type: 'done', list: payload.list, failures: payload.failures });
        }
      } finally {
        closed = true;
        cancelBridge.dispose();
        try {
          controller.close();
        } catch { /* 已断开 */ }
      }
    },
    cancel() {
      // 客户端断开（消费方取消 stream）：立即中止所有在途搜索并停止后续排队任务
      cancelBridge.cancel(new DOMException(CANCELED_ERROR, 'AbortError'));
      cancelBridge.dispose();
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
