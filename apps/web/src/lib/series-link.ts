export interface SeriesCandidate {
  sourceKey: string;
  vodId: string;
  title: string;
  pic?: string;
  sourceUrl?: string;
  year?: string;
  order: number;
}

const CN_NUM: Record<string, number> = {
  一: 1,
  二: 2,
  三: 3,
  四: 4,
  五: 5,
  六: 6,
  七: 7,
  八: 8,
  九: 9,
  十: 10,
};

const ROMAN_NUM: Record<string, number> = {
  I: 1,
  II: 2,
  III: 3,
  IV: 4,
  V: 5,
  VI: 6,
};

function parseCnOrDigit(token: string): number {
  const n = parseInt(token, 10);
  if (Number.isFinite(n)) return n;
  return CN_NUM[token] ?? 1;
}

/** 拆分导演/主演字符串为可点击标签 */
export function parsePeopleTags(raw?: string): string[] {
  if (!raw) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const part of raw.split(/[,，/、;；|]+/)) {
    const t = part.trim();
    if (!t || t === '未知' || t === '内详' || seen.has(t)) continue;
    seen.add(t);
    out.push(t);
  }
  return out.slice(0, 12);
}

/** 提取片名的系列基底名与序号（第X季/第X部/罗马数字/尾随数字） */
export function parseSeriesSignature(title: string): { baseTitle: string; order: number } {
  const cleaned = title
    .replace(/[（(][^）)]*[）)]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  // 第X季 / 第X部
  const cnSeason = cleaned.match(/^(.+?)\s*第([0-9]+|[一二三四五六七八九十]+)[季部集]\s*(?:[:：].*)?$/);
  if (cnSeason) {
    return {
      baseTitle: cnSeason[1].trim().toLowerCase(),
      order: parseCnOrDigit(cnSeason[2]),
    };
  }

  // Season X / Part X / S02
  const enSeason = cleaned.match(/^(.+?)\s*(?:season|part|s)\s*0*([1-9][0-9]?)\b/i);
  if (enSeason) {
    return {
      baseTitle: enSeason[1].trim().toLowerCase(),
      order: parseInt(enSeason[2], 10),
    };
  }

  // 尾随罗马数字 I..VI
  const roman = cleaned.match(/^(.+?)\s+(VI|IV|V|III|II|I)$/i);
  if (roman) {
    return {
      baseTitle: roman[1].trim().toLowerCase(),
      order: ROMAN_NUM[roman[2].toUpperCase()] ?? 1,
    };
  }

  // 尾随续集数字 2..20（排除年份）
  const trailingNum = cleaned.match(/^(.+?)\s*([2-9]|1[0-9]|20)$/);
  if (trailingNum && trailingNum[1].trim().length >= 2) {
    return {
      baseTitle: trailingNum[1].trim().toLowerCase(),
      order: parseInt(trailingNum[2], 10),
    };
  }

  return { baseTitle: cleaned.toLowerCase(), order: 1 };
}

/** 从片库/历史候选中查找同系列上一部与下一部 */
export function findSeriesNeighbors(
  currentTitle: string,
  candidates: Omit<SeriesCandidate, 'order'>[],
  currentVodId?: string
): { prev?: SeriesCandidate; next?: SeriesCandidate; all: SeriesCandidate[] } {
  const cur = parseSeriesSignature(currentTitle);
  if (!cur.baseTitle) return { all: [] };

  const matched: SeriesCandidate[] = [];
  const seenKey = new Set<string>();

  for (const c of candidates) {
    const sig = parseSeriesSignature(c.title);
    if (sig.baseTitle !== cur.baseTitle) continue;
    if (currentVodId && c.vodId === currentVodId) continue;
    const dedupKey = `${sig.order}:${c.title}`;
    if (seenKey.has(dedupKey)) continue;
    seenKey.add(dedupKey);
    matched.push({ ...c, order: sig.order });
  }

  matched.sort((a, b) => a.order - b.order || (a.year || '').localeCompare(b.year || ''));

  const prev = [...matched].reverse().find((m) => m.order < cur.order);
  const next = matched.find((m) => m.order > cur.order);

  return { prev, next, all: matched };
}

/** 判断某集是否受剧透防火墙保护（未看集数） */
export function isEpisodeSpoilerProtected(
  episodeIndex: number,
  watchedEpisode: number,
  antiSpoilerEnabled: boolean
): boolean {
  if (!antiSpoilerEnabled) return false;
  return episodeIndex > watchedEpisode;
}
