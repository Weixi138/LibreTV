/**
 * 跨屏接力 URL 编解码（纯函数）。
 *
 * 目标是在同一 LibreTV 部署内把「片源 + 集数 + 精确秒数」交给另一台设备：
 * - 完整版附带 sourceUrl / detail，便于对方没有该源时也能直接解析；
 * - 紧凑版只保留 source / id / index / position / room，交给二维码使用（容量更小）。
 * 播放页已支持 ?position= 秒级续播，因此打开链接即可无缝接着看。
 */

export interface HandoffParams {
  sourceKey: string;
  vodId?: string;
  index?: number;
  title?: string;
  sourceUrl?: string;
  detail?: string;
  /** 一起看房间号 */
  room?: string;
  /** 精确秒数（向下取整，>= 0） */
  position?: number;
}

export interface ParsedHandoff {
  sourceKey: string;
  vodId?: string;
  index: number;
  title?: string;
  sourceUrl?: string;
  detail?: string;
  room?: string;
  position: number;
}

function normalizeIndex(value: number | undefined): number {
  return Number.isFinite(value) ? Math.max(0, Math.floor(value as number)) : 0;
}

function normalizePosition(value: number | undefined): number {
  return Number.isFinite(value) ? Math.max(0, Math.floor(value as number)) : 0;
}

function appendCommon(sp: URLSearchParams, params: HandoffParams): void {
  sp.set('source', params.sourceKey);
  if (params.vodId) sp.set('id', params.vodId);
  if (typeof params.index === 'number') sp.set('index', String(normalizeIndex(params.index)));
  sp.set('position', String(normalizePosition(params.position)));
  if (params.room) sp.set('room', params.room);
}

/** 完整接力地址：适合复制链接 / 浏览器往返 */
export function buildHandoffUrl(origin: string, params: HandoffParams): string {
  const sp = new URLSearchParams();
  appendCommon(sp, params);
  if (params.title) sp.set('title', params.title.slice(0, 80));
  if (params.sourceUrl) sp.set('sourceUrl', params.sourceUrl);
  if (params.detail) sp.set('detail', params.detail);
  return `${origin.replace(/\/+$/, '')}/watch?${sp.toString()}`;
}

/** 紧凑接力地址：二维码容量优先，仍包含片源、集数与精确秒数 */
export function buildCompactHandoffUrl(origin: string, params: HandoffParams): string {
  const sp = new URLSearchParams();
  appendCommon(sp, params);
  return `${origin.replace(/\/+$/, '')}/watch?${sp.toString()}`;
}

/** 解析完整 / 紧凑接力地址；无 source（且无直链参数）时返回 null */
export function parseHandoffUrl(input: string, baseOrigin = 'http://localhost'): ParsedHandoff | null {
  if (!input) return null;
  let url: URL;
  try {
    url = new URL(input, baseOrigin);
  } catch {
    return null;
  }
  if (!/^https?:$/.test(url.protocol)) return null;
  if (url.pathname !== '/watch') return null;
  const sourceKey = url.searchParams.get('source')?.trim() || '';
  if (!sourceKey) return null;
  const indexRaw = parseInt(url.searchParams.get('index') || '0', 10);
  const positionRaw = parseInt(url.searchParams.get('position') || '0', 10);
  return {
    sourceKey,
    vodId: url.searchParams.get('id') || undefined,
    index: Number.isFinite(indexRaw) ? Math.max(0, indexRaw) : 0,
    title: url.searchParams.get('title') || undefined,
    sourceUrl: url.searchParams.get('sourceUrl') || undefined,
    detail: url.searchParams.get('detail') || undefined,
    room: url.searchParams.get('room') || undefined,
    position: Number.isFinite(positionRaw) ? Math.max(0, positionRaw) : 0,
  };
}
