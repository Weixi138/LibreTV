export * from '@libretv/shared/subtitle';

import {
  translateSubtitleCuesWithAi as translateWithServerPrompt,
  type SubtitleCacheAdapter,
  type SubtitleCue,
  type SubtitleLangMode,
} from '@libretv/shared/subtitle';
import { getSubtitleCache, saveSubtitleCache } from './db';
import { API_BASE } from './client-api';

const cacheAdapter: SubtitleCacheAdapter = {
  get: async (id) => getSubtitleCache(id),
  save: async (entry) => saveSubtitleCache(entry),
};

/** 客户端包装：注入 IndexedDB 缓存与可选 API 域名，提示词仍由服务端锁定 */
export async function translateSubtitleCuesWithAi(
  cues: SubtitleCue[],
  options: {
    videoKey: string;
    targetLang?: Exclude<SubtitleLangMode, 'bilingual'>;
    signal?: AbortSignal;
    onProgress?: (done: number, total: number) => void;
  }
): Promise<{ cues: SubtitleCue[]; fromCache: boolean }> {
  return translateWithServerPrompt(cues, { ...options, cache: cacheAdapter, apiBase: API_BASE });
}
