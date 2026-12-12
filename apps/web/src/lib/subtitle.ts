export * from '@libretv/shared/subtitle';

import {
  hashSubtitleCues,
  parseSubtitleTranslationResponse,
  SUBTITLE_TARGET_LANG_LABEL,
  type SubtitleCue,
  type SubtitleLangMode,
} from '@libretv/shared/subtitle';
import { getSubtitleCache, saveSubtitleCache } from './db';
import { apiPath } from './client-api';

/**
 * 通过服务端强锁定场景调用 `/api/ai/chat` 分批翻译字幕，并持久化至 IndexedDB 缓存。
 * 请求经 `apiPath` 与 `credentials: 'include'` 发出，兼容前后端分域部署时的会话 Cookie 鉴权。
 */
export async function translateSubtitleCuesWithAi(
  cues: SubtitleCue[],
  options: {
    videoKey: string;
    targetLang?: Exclude<SubtitleLangMode, 'bilingual'>;
    signal?: AbortSignal;
    onProgress?: (done: number, total: number) => void;
  }
): Promise<{ cues: SubtitleCue[]; fromCache: boolean }> {
  const targetLang = options.targetLang ?? 'zh';
  const cacheId = `${options.videoKey}:${targetLang}:${hashSubtitleCues(cues)}`;

  const cached = await getSubtitleCache(cacheId);
  if (cached && cached.cues.length === cues.length) {
    options.onProgress?.(cues.length, cues.length);
    return { cues: cached.cues, fromCache: true };
  }

  const batchSize = 25;
  const translated = cues.map((c) => ({ ...c }));
  for (let i = 0; i < translated.length; i += batchSize) {
    if (options.signal?.aborted) {
      throw new DOMException('Aborted', 'AbortError');
    }
    const batch = translated.slice(i, i + batchSize);
    const payloadLines = batch.map((c, idx) => `${idx}: ${c.text.replace(/\n+/g, ' / ')}`).join('\n');

    const res = await fetch(apiPath('/api/ai/chat'), {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      signal: options.signal,
      body: JSON.stringify({
        stream: false,
        scene: 'companion',
        context: {
          targetLang: SUBTITLE_TARGET_LANG_LABEL[targetLang],
          title: '影视字幕翻译',
          antiSpoiler: false,
        },
        messages: [{ role: 'user', content: payloadLines }],
      }),
    });

    if (!res.ok) {
      const err = (await res.json().catch(() => ({}))) as { error?: string };
      throw new Error(err.error || `AI 翻译请求失败 (${res.status})`);
    }

    const data = (await res.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    const rawContent = data.choices?.[0]?.message?.content?.trim() || '';
    const parsedArray = parseSubtitleTranslationResponse(rawContent);

    if (parsedArray) {
      for (let j = 0; j < batch.length; j++) {
        if (parsedArray[j]) {
          translated[i + j].translated = parsedArray[j];
        }
      }
    }

    options.onProgress?.(Math.min(i + batch.length, translated.length), translated.length);
  }

  await saveSubtitleCache({
    id: cacheId,
    targetLang,
    cues: translated,
    updatedAt: Date.now(),
  });

  return { cues: translated, fromCache: false };
}
