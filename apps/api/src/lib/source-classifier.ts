import type {
  AdminVodSource,
  SourceClassificationSuggestion,
  VodSourceCategory,
} from '@libretv/shared';
import { VOD_SOURCE_CATEGORIES, normalizeVodSourceCategory } from '@libretv/shared';
import { buildSystemPrompt, SCENE_LIMITS } from './ai-prompts';
import { proxyAiChat } from './ai-relay';
import { fetchUpstreamJson } from './fetch-utils';
import { getAllAdminVodSources, updateServerStore } from './server-store';

const CONCURRENCY = 4;
const SAMPLE_LIMIT = 15;
const FETCH_TIMEOUT_MS = 8_000;

export interface SourceSample {
  key: string;
  name: string;
  url: string;
  originalCategory: VodSourceCategory;
  categories: string[];
  titles: string[];
}

type FetchJson = (url: string, options?: { timeoutMs?: number }) => Promise<unknown>;

interface RawCmsResponse {
  code?: number;
  class?: Array<{ type_name?: string }>;
  list?: Array<{ vod_name?: string; type_name?: string }>;
}

export interface ClassificationResult {
  category: VodSourceCategory;
  confidence: number;
  tags: string[];
  summary: string;
  source: 'ai' | 'heuristic';
}

const KEYWORDS: Record<string, string[]> = {
  anime: ['动漫', '动画', '番剧', '国漫', '日漫', '剧场版', 'ova', 'anime', '卡通'],
  short: ['短剧', '微短剧', '竖屏', 'duanju', 'short'],
  variety_doc: ['综艺', '纪录片', '纪录', '真人秀', '脱口秀', '科普', '自然', 'doc'],
  movie_tv: ['电影', '电视剧', '院线', '国产剧', '欧美剧', '剧集', '动作片', '喜剧片', 'movie', 'tv'],
};

function countHits(sample: SourceSample, words: string[]): number {
  const haystack = [...sample.categories, ...sample.titles].join(' ').toLowerCase();
  return words.reduce((total, word) => {
    if (!haystack.includes(word)) return total;
    const occurrences = haystack.split(word).length - 1;
    return total + Math.min(3, occurrences);
  }, 0);
}

function clampPercent(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.min(100, Math.max(0, Math.round(value)));
}

/**
 * 内置启发式词频分类器：AI 未配置、超时或输出不合法时的无缝兜底。
 * 栏目名权重高于样本片名；返回 confidence 便于后台展示。
 */
export function heuristicClassify(sample: SourceSample): ClassificationResult {
  const weightedCategories = sample.categories.length * 3 + sample.titles.length;
  if (/私有|私人|alist|webdav|nas|网盘/i.test(`${sample.name} ${sample.url}`)) {
    return {
      category: 'private',
      confidence: 92,
      tags: ['私有库'],
      summary: '源名称或地址包含私有库、Alist、WebDAV、NAS 或网盘特征',
      source: 'heuristic',
    };
  }

  const scores = Object.fromEntries(
    Object.entries(KEYWORDS).map(([key, words]) => [key, countHits(sample, words)])
  ) as Record<keyof typeof KEYWORDS, number>;
  const total = Object.values(scores).reduce((sum, value) => sum + value, 0);
  const ratio = (key: keyof typeof KEYWORDS) => (total > 0 ? scores[key] / total : 0);

  if (ratio('anime') >= 0.55) {
    return {
      category: 'anime',
      confidence: clampPercent(50 + ratio('anime') * 45 + Math.min(5, weightedCategories)),
      tags: ['动漫', '番剧'],
      summary: `分类目录与样本中动漫词频占比 ${Math.round(ratio('anime') * 100)}%`,
      source: 'heuristic',
    };
  }
  if (ratio('short') >= 0.45) {
    return {
      category: 'short',
      confidence: clampPercent(50 + ratio('short') * 45 + Math.min(5, weightedCategories)),
      tags: ['短剧', '竖屏'],
      summary: `分类目录与样本中短剧词频占比 ${Math.round(ratio('short') * 100)}%`,
      source: 'heuristic',
    };
  }
  if (ratio('variety_doc') >= 0.55) {
    return {
      category: 'variety_doc',
      confidence: clampPercent(50 + ratio('variety_doc') * 45 + Math.min(5, weightedCategories)),
      tags: ['综艺', '纪录片'],
      summary: `分类目录与样本中综艺纪录片词频占比 ${Math.round(ratio('variety_doc') * 100)}%`,
      source: 'heuristic',
    };
  }
  if (ratio('movie_tv') >= 0.7) {
    return {
      category: 'movie_tv',
      confidence: clampPercent(50 + ratio('movie_tv') * 45 + Math.min(5, weightedCategories)),
      tags: ['电影', '电视剧'],
      summary: `分类目录与样本中影视词频占比 ${Math.round(ratio('movie_tv') * 100)}%，无明显动漫或短剧特征`,
      source: 'heuristic',
    };
  }
  return {
    category: 'general',
    confidence: clampPercent(45 + Math.min(20, weightedCategories)),
    tags: ['综合'],
    summary: '样本覆盖多种内容类型，未出现占优的细分特征，暂归为综合源',
    source: 'heuristic',
  };
}

function appendQuery(url: string, query: string): string {
  return `${url.replace(/\/+$/, '')}${url.includes('?') ? '&' : '?'}${query}`;
}

function asStringArray(value: unknown, limit: number): string[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
    .slice(0, limit)
    .map((item) => item.trim().slice(0, 80));
}

/** 并发拉取单源的栏目表与前 15 条片名样本，全部经 fetchUpstreamJson 的 SSRF + 超时保护 */
export async function fetchSourceSample(
  source: AdminVodSource,
  fetchJson: FetchJson = fetchUpstreamJson
): Promise<SourceSample> {
  const [classData, videoData] = await Promise.all([
    fetchJson(appendQuery(source.url, 'ac=list'), { timeoutMs: FETCH_TIMEOUT_MS }) as Promise<RawCmsResponse>,
    fetchJson(appendQuery(source.url, 'ac=videolist&pg=1'), { timeoutMs: FETCH_TIMEOUT_MS }) as Promise<RawCmsResponse>,
  ]);
  const categories = asStringArray(
    (classData?.class ?? []).map((item) => item?.type_name).filter(Boolean),
    40
  );
  const titles = asStringArray(
    (videoData?.list ?? []).map((item) => item?.vod_name).filter(Boolean),
    SAMPLE_LIMIT
  );
  return {
    key: source.key,
    name: source.name,
    url: source.url,
    originalCategory: source.category,
    categories,
    titles,
  };
}

function parseStructuredJson(content: string): Record<string, unknown> | null {
  const cleaned = content
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/, '')
    .trim();
  const start = cleaned.indexOf('{');
  const end = cleaned.lastIndexOf('}');
  if (start < 0 || end <= start) return null;
  try {
    const parsed: unknown = JSON.parse(cleaned.slice(start, end + 1));
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

type AiClassify = (sample: SourceSample) => Promise<ClassificationResult | null>;

/** 调用服务端锁定的 source_classify 场景，AI 不可用时返回 null 由调用方降级 */
export async function callAiClassify(sample: SourceSample): Promise<ClassificationResult | null> {
  const systemPrompt = buildSystemPrompt('source_classify', {
    query: `播放源名称：${sample.name}\n分类目录：${sample.categories.join('、') || '无'}\n样本片名：${sample.titles.join('、') || '无'}`,
  });
  const limits = SCENE_LIMITS.source_classify;
  const result = await proxyAiChat({
    userId: 'admin-source-classifier',
    role: 'admin',
    messages: [
      { role: 'system', content: systemPrompt },
      { role: 'user', content: JSON.stringify({ name: sample.name, categories: sample.categories, titles: sample.titles }) },
    ],
    stream: false,
    temperature: limits.temperature,
    maxTokens: limits.maxTokens,
    signal: AbortSignal.timeout(12_000),
  });
  if (!result.ok) return null;
  const body = (await result.response.json().catch(() => null)) as {
    choices?: Array<{ message?: { content?: string } }>;
  } | null;
  const content = body?.choices?.[0]?.message?.content;
  if (typeof content !== 'string') return null;
  const parsed = parseStructuredJson(content);
  if (!parsed || typeof parsed.category !== 'string') return null;
  if (!(VOD_SOURCE_CATEGORIES as readonly string[]).includes(parsed.category)) return null;
  return {
    category: parsed.category as VodSourceCategory,
    confidence: clampPercent(Number(parsed.confidence) || 70),
    tags: asStringArray(parsed.tags, 6),
    summary: typeof parsed.summary === 'string' ? parsed.summary.slice(0, 240) : 'AI 未给出分类理由',
    source: 'ai',
  };
}

export interface ClassifyOptions {
  apply?: boolean;
  useAi?: boolean;
  fetchJson?: FetchJson;
  aiClassify?: AiClassify;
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

/** 对目标源执行 AI 优先、启发式兜底的分类，可一键写回后台配置 */
export async function classifySources(
  sourceKeys?: string[],
  options: ClassifyOptions = {}
): Promise<SourceClassificationSuggestion[]> {
  const all = getAllAdminVodSources();
  const keys = Array.isArray(sourceKeys) && sourceKeys.length > 0 ? new Set(sourceKeys) : null;
  const targets = all.filter((source) => !keys || keys.has(source.key));
  const fetchJson = options.fetchJson ?? fetchUpstreamJson;
  const aiClassify = options.aiClassify ?? callAiClassify;

  const suggestions = await runWithConcurrency(targets, CONCURRENCY, async (source) => {
    let sample: SourceSample;
    try {
      sample = await fetchSourceSample(source, fetchJson);
    } catch {
      sample = {
        key: source.key,
        name: source.name,
        url: source.url,
        originalCategory: source.category,
        categories: [],
        titles: [],
      };
    }
    let result: ClassificationResult | null = null;
    if (options.useAi !== false) {
      try {
        result = await aiClassify(sample);
      } catch {
        result = null;
      }
    }
    const final = result ?? heuristicClassify(sample);
    return {
      key: source.key,
      name: source.name,
      originalCategory: normalizeVodSourceCategory(source.category),
      category: final.category,
      confidence: final.confidence,
      tags: final.tags,
      summary: final.summary,
      source: final.source,
    } satisfies SourceClassificationSuggestion;
  });

  if (options.apply && suggestions.length > 0) {
    const byKey = new Map(suggestions.map((item) => [item.key, item]));
    updateServerStore((draft) => {
      for (const source of draft.sources) {
        const suggestion = byKey.get(source.key);
        if (!suggestion) continue;
        source.category = suggestion.category;
        source.tags = suggestion.tags;
        source.aiClassified = true;
        source.aiConfidence = suggestion.confidence;
        source.aiSummary = suggestion.summary;
      }
    });
  }

  return suggestions;
}
