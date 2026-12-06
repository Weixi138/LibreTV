/**
 * 多语言字幕系统：
 * - 本地 .srt / .vtt / .ass(.ssa) 解析与实时转 WebVTT
 * - 自动探测 UTF-8 / UTF-16 / GB18030 / Shift-JIS 编码防乱码
 * - ±0.5s 时间轴微调、多语言显示模式（中英双语 / 简体中文 / English / 日本語）
 * - 调用 /api/ai/chat 分批翻译外语字幕为双语对照字幕并缓存到 IndexedDB
 */

export interface SubtitleCue {
  start: number;
  end: number;
  text: string;
  translated?: string;
}

export type SubtitleLangMode = 'bilingual' | 'zh' | 'en' | 'ja';

export interface SubtitleSettings {
  enabled: boolean;
  langMode: SubtitleLangMode;
  offsetSeconds: number;
  fontSize: number; // px, 14 ~ 30
  bottomOffset: number; // px, 24 ~ 120
}

export const DEFAULT_SUBTITLE_SETTINGS: SubtitleSettings = {
  enabled: true,
  langMode: 'bilingual',
  offsetSeconds: 0,
  fontSize: 18,
  bottomOffset: 54,
};

function scoreDecodedText(text: string, preferJapanese: boolean): number {
  let score = 0;
  let replacementCount = 0;
  let kanaCount = 0;
  let cjkCount = 0;

  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code === 0xfffd) {
      replacementCount += 1;
    } else if (code >= 0x3040 && code <= 0x30ff) {
      kanaCount += 1;
    } else if (code >= 0x4e00 && code <= 0x9fff) {
      cjkCount += 1;
    }
  }

  score -= replacementCount * 20;
  score += cjkCount * 1.5;
  score += kanaCount * (preferJapanese ? 4 : 0.8);
  return score;
}

/**
 * 自动探测字幕二进制编码并解码（支持 UTF-8 / UTF-16LE / UTF-16BE / GB18030 / Shift-JIS）。
 */
export function detectAndDecodeSubtitle(input: ArrayBuffer | Uint8Array): {
  text: string;
  encoding: string;
} {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  if (bytes.length === 0) return { text: '', encoding: 'utf-8' };

  // 1. BOM 优先
  if (bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
    return { text: new TextDecoder('utf-8').decode(bytes.subarray(3)), encoding: 'utf-8' };
  }
  if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) {
    return { text: new TextDecoder('utf-16le').decode(bytes.subarray(2)), encoding: 'utf-16le' };
  }
  if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
    return { text: new TextDecoder('utf-16be').decode(bytes.subarray(2)), encoding: 'utf-16be' };
  }

  // 2. 严格 UTF-8 尝试
  try {
    const utf8 = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    return { text: utf8, encoding: 'utf-8' };
  } catch {
    // 非合法 UTF-8，进入 GB18030 / Shift-JIS 评分
  }

  const candidates: Array<{ encoding: string; text: string; score: number }> = [];
  for (const enc of ['gb18030', 'shift-jis'] as const) {
    try {
      const decoded = new TextDecoder(enc).decode(bytes);
      candidates.push({
        encoding: enc,
        text: decoded,
        score: scoreDecodedText(decoded, enc === 'shift-jis'),
      });
    } catch {
      // 运行环境不支持该编码时跳过
    }
  }

  if (candidates.length === 0) {
    return { text: new TextDecoder('utf-8').decode(bytes), encoding: 'utf-8' };
  }

  candidates.sort((a, b) => b.score - a.score);
  return { text: candidates[0].text, encoding: candidates[0].encoding };
}

/** 解析时间串 `HH:MM:SS.mmm` / `MM:SS.mmm` / `H:MM:SS.cc` */
export function parseSubtitleTimestamp(raw: string): number {
  const cleaned = raw.trim().replace(',', '.');
  const parts = cleaned.split(':');
  if (parts.length === 2) {
    const min = parseInt(parts[0], 10);
    const sec = parseFloat(parts[1]);
    return Number.isFinite(min) && Number.isFinite(sec) ? min * 60 + sec : NaN;
  }
  if (parts.length === 3) {
    const hr = parseInt(parts[0], 10);
    const min = parseInt(parts[1], 10);
    const sec = parseFloat(parts[2]);
    return Number.isFinite(hr) && Number.isFinite(min) && Number.isFinite(sec)
      ? hr * 3600 + min * 60 + sec
      : NaN;
  }
  return NaN;
}

function stripRichTags(text: string): string {
  return text
    .replace(/\{[^}]*\}/g, '')
    .replace(/<[^>]+>/g, '')
    .replace(/\\N/g, '\n')
    .replace(/\\n/g, '\n')
    .replace(/\\h/g, ' ')
    .trim();
}

function parseSrtOrVtt(content: string): SubtitleCue[] {
  const normalized = content.replace(/\r\n?/g, '\n').trim();
  const blocks = normalized.split(/\n{2,}/);
  const cues: SubtitleCue[] = [];

  for (const block of blocks) {
    const lines = block.split('\n').map((l) => l.trimEnd());
    if (lines.length === 0) continue;
    const first = lines[0].trim();
    if (first.startsWith('WEBVTT') || first.startsWith('NOTE') || first.startsWith('STYLE')) {
      continue;
    }

    const timeLineIdx = lines.findIndex((l) => l.includes('-->'));
    if (timeLineIdx < 0) continue;

    const timeLine = lines[timeLineIdx];
    const [rawStart, rawEndRest] = timeLine.split('-->');
    if (!rawStart || !rawEndRest) continue;
    const rawEnd = rawEndRest.trim().split(/\s+/)[0];
    const start = parseSubtitleTimestamp(rawStart);
    const end = parseSubtitleTimestamp(rawEnd);
    if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) continue;

    const text = stripRichTags(lines.slice(timeLineIdx + 1).join('\n'));
    if (!text) continue;
    cues.push({ start, end, text });
  }

  return cues.sort((a, b) => a.start - b.start);
}

function parseAss(content: string): SubtitleCue[] {
  const lines = content.replace(/\r\n?/g, '\n').split('\n');
  let formatFields: string[] = [];
  let inEvents = false;
  const cues: SubtitleCue[] = [];

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;
    if (line.startsWith('[')) {
      inEvents = line.toLowerCase() === '[events]';
      continue;
    }
    if (!inEvents) continue;

    if (line.toLowerCase().startsWith('format:')) {
      formatFields = line
        .slice(7)
        .split(',')
        .map((f) => f.trim().toLowerCase());
      continue;
    }
    if (!line.toLowerCase().startsWith('dialogue:')) continue;

    const payload = line.slice(9).trim();
    const fieldCount = formatFields.length || 10;
    const parts: string[] = [];
    let cursor = 0;
    for (let i = 0; i < fieldCount - 1; i++) {
      const comma = payload.indexOf(',', cursor);
      if (comma === -1) break;
      parts.push(payload.slice(cursor, comma).trim());
      cursor = comma + 1;
    }
    parts.push(payload.slice(cursor).trim());

    const startIdx = formatFields.indexOf('start');
    const endIdx = formatFields.indexOf('end');
    const textIdx = formatFields.indexOf('text');
    const sIdx = startIdx >= 0 ? startIdx : 1;
    const eIdx = endIdx >= 0 ? endIdx : 2;
    const tIdx = textIdx >= 0 ? textIdx : parts.length - 1;

    const start = parseSubtitleTimestamp(parts[sIdx] || '');
    const end = parseSubtitleTimestamp(parts[eIdx] || '');
    const text = stripRichTags(parts[tIdx] || '');
    if (!text || !Number.isFinite(start) || !Number.isFinite(end) || end <= start) continue;
    cues.push({ start, end, text });
  }

  return cues.sort((a, b) => a.start - b.start);
}

/** 自动识别并解析 .vtt / .srt / .ass(.ssa) */
export function parseSubtitle(content: string): SubtitleCue[] {
  if (!content || !content.trim()) return [];
  const head = content.slice(0, 600);
  if (/\[Script Info\]/i.test(head) || /\[Events\]/i.test(content) || /^Dialogue:/m.test(content)) {
    return parseAss(content);
  }
  return parseSrtOrVtt(content);
}

function formatVttTimestamp(seconds: number): string {
  const clamped = Math.max(0, seconds);
  const h = Math.floor(clamped / 3600);
  const m = Math.floor((clamped % 3600) / 60);
  const s = Math.floor(clamped % 60);
  const ms = Math.round((clamped - Math.floor(clamped)) * 1000);
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${String(ms).padStart(3, '0')}`;
}

/** 按当前语言模式拆分单条字幕的显示行 */
export function getCueDisplayLines(cue: SubtitleCue, langMode: SubtitleLangMode): string[] {
  const origLines = cue.text
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);

  if (cue.translated) {
    if (langMode === 'zh') return [cue.translated];
    if (langMode === 'en' || langMode === 'ja') return origLines;
    return [cue.translated, ...origLines];
  }

  // 未经 AI 翻译的原生双语字幕（如第 1 行中文、第 2 行英文/日文）
  if (origLines.length >= 2) {
    if (langMode === 'zh') return [origLines[0]];
    if (langMode === 'en' || langMode === 'ja') return [origLines[origLines.length - 1]];
  }
  return origLines;
}

/** 转为标准 WebVTT 字符串（支持时间轴偏移与多语言模式） */
export function cuesToVtt(
  cues: SubtitleCue[],
  offsetSeconds = 0,
  langMode: SubtitleLangMode = 'bilingual'
): string {
  const lines = ['WEBVTT', ''];
  for (const cue of cues) {
    const start = Math.max(0, cue.start + offsetSeconds);
    const end = Math.max(start + 0.1, cue.end + offsetSeconds);
    const textLines = getCueDisplayLines(cue, langMode);
    if (textLines.length === 0) continue;
    lines.push(`${formatVttTimestamp(start)} --> ${formatVttTimestamp(end)}`);
    lines.push(...textLines);
    lines.push('');
  }
  return lines.join('\n');
}

/** 查找当前播放时刻命中的所有字幕条（应用时间轴微调 offsetSeconds） */
export function findActiveCues(
  cues: SubtitleCue[],
  currentTime: number,
  offsetSeconds = 0
): SubtitleCue[] {
  if (!Number.isFinite(currentTime) || cues.length === 0) return [];
  const adjusted = currentTime - offsetSeconds;
  return cues.filter((c) => adjusted >= c.start && adjusted <= c.end);
}

/** 计算字幕内容稳定哈希，用于 IndexedDB 翻译缓存键 */
export function hashSubtitleCues(cues: SubtitleCue[]): string {
  let hash = 2166136261;
  const sample = cues.slice(0, 60);
  for (const cue of sample) {
    const str = `${cue.start.toFixed(1)}:${cue.text}`;
    for (let i = 0; i < str.length; i++) {
      hash ^= str.charCodeAt(i);
      hash = Math.imul(hash, 16777619);
    }
  }
  return `${cues.length}_${(hash >>> 0).toString(16)}`;
}

const TARGET_LANG_LABEL: Record<Exclude<SubtitleLangMode, 'bilingual'>, string> = {
  zh: '简体中文',
  en: 'English',
  ja: '日本語',
};

/** 字幕缓存适配器由客户端注入，共享包本身不依赖 IndexedDB 或任何浏览器存储 */
export interface SubtitleCacheAdapter {
  get(id: string): Promise<{ cues: SubtitleCue[] } | undefined>;
  save(entry: { id: string; targetLang: string; cues: SubtitleCue[]; updatedAt: number }): Promise<void>;
}

/**
 * 通过服务端强锁定场景调用 `/api/ai/chat` 分批翻译字幕。
 * 缓存由调用方注入，System Prompt 完全由后端生成，前端不拼接任何提示词。
 */
export async function translateSubtitleCuesWithAi(
  cues: SubtitleCue[],
  options: {
    videoKey: string;
    targetLang?: Exclude<SubtitleLangMode, 'bilingual'>;
    signal?: AbortSignal;
    onProgress?: (done: number, total: number) => void;
    cache?: SubtitleCacheAdapter;
    apiBase?: string;
  }
): Promise<{ cues: SubtitleCue[]; fromCache: boolean }> {
  const targetLang = options.targetLang ?? 'zh';
  const cacheId = `${options.videoKey}:${targetLang}:${hashSubtitleCues(cues)}`;

  const cached = await options.cache?.get(cacheId);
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

    const res = await fetch(`${options.apiBase ?? ''}/api/ai/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: options.signal,
      body: JSON.stringify({
        stream: false,
        scene: 'companion',
        context: { targetLang: TARGET_LANG_LABEL[targetLang], title: '影视字幕翻译', antiSpoiler: false },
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
    const cleaned = rawContent.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '').trim();

    let parsedArray: string[] | null = null;
    try {
      const parsed = JSON.parse(cleaned);
      if (Array.isArray(parsed)) {
        parsedArray = parsed.map((v) => String(v ?? '').trim());
      }
    } catch {
      // 回退：按行匹配 `0: 译文`
      const lines = cleaned.split('\n').map((l) => l.replace(/^\d+[:：.\s]+/, '').trim()).filter(Boolean);
      if (lines.length > 0) parsedArray = lines;
    }

    if (parsedArray) {
      for (let j = 0; j < batch.length; j++) {
        if (parsedArray[j]) {
          translated[i + j].translated = parsedArray[j];
        }
      }
    }

    options.onProgress?.(Math.min(i + batch.length, translated.length), translated.length);
  }

  await options.cache?.save({
    id: cacheId,
    targetLang,
    cues: translated,
    updatedAt: Date.now(),
  });

  return { cues: translated, fromCache: false };
}
