/**
 * 换源防错集智能对齐：
 * 采集站常在正片前混入「先导片 / 预告 / 花絮 / PV / SP」，导致同名剧在不同源的下标错位 1~2 集。
 * 本模块通过识别非正片条目并按正片序数/集号对齐，保证热换源或手动换源时精确落到同一集。
 */

const EXTRA_EPISODE_PATTERN =
  /(先导|预告|花絮|彩蛋|特辑|幕后|宣传|定档|番外|总集篇|回顾|(?:^|[^a-z])(?:pv|cm|sp|mv|ncop|nced)(?:[^a-z]|$))/i;

/** 判断分集标题是否为先导/预告/花絮等非正片内容 */
export function isExtraOrPreviewEpisode(label: string | undefined | null): boolean {
  if (!label) return false;
  return EXTRA_EPISODE_PATTERN.test(label.trim());
}

/** 从分集标题中提取正片集数编号（非正片或无编号返回 null） */
export function extractMainEpisodeNumber(label: string | undefined | null): number | null {
  if (!label) return null;
  const trimmed = label.trim();
  if (!trimmed || isExtraOrPreviewEpisode(trimmed)) return null;

  const explicit = trimmed.match(/(?:第\s*0*(\d+)\s*[集话期章回]|(?:^|\b)(?:ep?|e)\s*0*(\d+)\b)/i);
  if (explicit) {
    const num = parseInt(explicit[1] || explicit[2], 10);
    return Number.isFinite(num) && num > 0 ? num : null;
  }

  const pureNum = trimmed.match(/^0*(\d+)$/);
  if (pureNum) {
    const num = parseInt(pureNum[1], 10);
    return Number.isFinite(num) && num > 0 ? num : null;
  }

  return null;
}

/** 从 URL 或分集标题推断标签 */
function inferLabel(urlOrLabel: string, explicitLabel?: string): string {
  if (explicitLabel && explicitLabel.trim()) return explicitLabel.trim();
  // 若传入形如 "第01集$https://..." 的 vod_play_url 原始项
  const dollar = urlOrLabel.indexOf('$');
  if (dollar > 0) return urlOrLabel.slice(0, dollar).trim();
  return '';
}

/**
 * 将当前源的 `currentIndex` 智能对齐到目标源的集数下标。
 */
export function alignEpisodeIndex(options: {
  currentEpisodes: string[];
  currentIndex: number;
  targetEpisodes: string[];
  currentLabels?: string[];
  targetLabels?: string[];
}): number {
  const { currentEpisodes, currentIndex, targetEpisodes, currentLabels, targetLabels } = options;
  if (targetEpisodes.length === 0) return 0;

  const safeCurrentIdx = Math.max(0, Math.min(currentIndex, Math.max(0, currentEpisodes.length - 1)));
  const currentLabel = inferLabel(currentEpisodes[safeCurrentIdx] ?? '', currentLabels?.[safeCurrentIdx]);

  // 1. 统计当前下标对应的「正片序数」（1-based）
  let mainOrdinal = 0;
  for (let i = 0; i <= safeCurrentIdx; i++) {
    const lbl = inferLabel(currentEpisodes[i] ?? '', currentLabels?.[i]);
    if (!isExtraOrPreviewEpisode(lbl)) {
      mainOrdinal += 1;
    }
  }
  const explicitNum = extractMainEpisodeNumber(currentLabel);
  const desiredMainNum = explicitNum ?? (mainOrdinal > 0 ? mainOrdinal : safeCurrentIdx + 1);

  // 2. 若目标源有标签，优先按显式集号匹配
  const resolvedTargetLabels = targetEpisodes.map((ep, idx) => inferLabel(ep, targetLabels?.[idx]));
  if (resolvedTargetLabels.some(Boolean)) {
    const byExplicit = resolvedTargetLabels.findIndex(
      (lbl) => extractMainEpisodeNumber(lbl) === desiredMainNum
    );
    if (byExplicit >= 0) return byExplicit;

    // 次选：跳过目标源的非正片后按正片序数落位
    let seenMain = 0;
    for (let i = 0; i < targetEpisodes.length; i++) {
      if (!isExtraOrPreviewEpisode(resolvedTargetLabels[i])) {
        seenMain += 1;
        if (seenMain === desiredMainNum) return i;
      }
    }
  }

  // 3. 目标源无集数标签时回退到期望正片下标
  return Math.max(0, Math.min(desiredMainNum - 1, targetEpisodes.length - 1));
}
