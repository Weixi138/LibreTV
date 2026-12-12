import crypto from 'node:crypto';
import { normalizeTitle } from '@libretv/shared/cms-parser';
import { intColorToHex, type DanmakuMode } from '@libretv/shared/danmaku';

/**
 * 为 zxz-danmuku 协议生成稳定的视频弹幕库 ID：
 * 1. 若调用方显式指定 danmakuId，直接使用；
 * 2. 若已绑定外部平台 URL（B站/腾讯/爱奇艺/优酷/芒果TV），直接以该 URL 作为 id；
 * 3. 否则基于归一化片名与集数生成 32 位小写 MD5：md5("libretv:" + normalizeTitle(title) + ":" + episode)。
 */
export function computeZxzDanmakuId(params: {
  title?: string;
  episode?: number;
  danmakuId?: string;
  mediaUrl?: string;
}): string {
  const explicit = (params.danmakuId || '').trim();
  if (explicit) return explicit;

  const mediaUrl = (params.mediaUrl || '').trim();
  if (mediaUrl) return mediaUrl;

  const ep = Math.max(1, Math.floor(Number(params.episode) || 1));
  const norm = normalizeTitle(params.title || '');
  return crypto.createHash('md5').update(`libretv:${norm}:${ep}`).digest('hex');
}

export interface DanmakuSendRateVerdict {
  allowed: boolean;
  retryAfterMs: number;
}

const SEND_RATE_LIMIT_MS = 3000;
const lastSendByActor = new Map<string, number>();

/** 按用户/IP 限流：每 3 秒最多发送 1 条弹幕 */
export function checkDanmakuSendRateLimit(
  actorKey: string,
  now = Date.now(),
  windowMs = SEND_RATE_LIMIT_MS
): DanmakuSendRateVerdict {
  if (lastSendByActor.size > 2000) {
    for (const [k, ts] of lastSendByActor.entries()) {
      if (now - ts >= windowMs * 4) lastSendByActor.delete(k);
    }
  }
  const prev = lastSendByActor.get(actorKey) ?? 0;
  const elapsed = now - prev;
  if (elapsed < windowMs) {
    return { allowed: false, retryAfterMs: windowMs - elapsed };
  }
  lastSendByActor.set(actorKey, now);
  return { allowed: true, retryAfterMs: 0 };
}

/** 测试辅助：重置发送限流状态 */
export function resetDanmakuSendRateLimit(): void {
  lastSendByActor.clear();
}

export interface ValidatedDanmakuSendPayload {
  text: string;
  color: string;
  time: number;
  mode: DanmakuMode;
  zxzType: 'right' | 'top' | 'bottom';
}

export function validateDanmakuSendInput(
  raw: {
    text?: unknown;
    color?: unknown;
    time?: unknown;
    type?: unknown;
  },
  blockedWords: string[] = []
): { ok: true; data: ValidatedDanmakuSendPayload } | { ok: false; error: string } {
  const text = typeof raw.text === 'string' ? raw.text.trim() : '';
  if (!text) {
    return { ok: false, error: '弹幕内容不能为空' };
  }
  if (text.length > 80) {
    return { ok: false, error: '弹幕内容不能超过 80 字' };
  }

  const lowered = text.toLowerCase();
  const normalizedBlocked = blockedWords.map((w) => w.trim().toLowerCase()).filter(Boolean);
  if (normalizedBlocked.some((w) => lowered.includes(w))) {
    return { ok: false, error: '弹幕内容包含站内屏蔽词' };
  }

  const rawTime = Number(raw.time ?? 0);
  const time = Number.isFinite(rawTime) && rawTime >= 0 ? Math.round(rawTime * 100) / 100 : 0;
  const color = intColorToHex(
    typeof raw.color === 'string' || typeof raw.color === 'number' ? raw.color : '#FFFFFF'
  );

  const rawType = raw.type;
  let mode: DanmakuMode = 'scroll';
  let zxzType: 'right' | 'top' | 'bottom' = 'right';
  if (rawType === 'top' || rawType === 1 || rawType === 5) {
    mode = 'top';
    zxzType = 'top';
  } else if (rawType === 'bottom' || rawType === 2 || rawType === 4) {
    mode = 'bottom';
    zxzType = 'bottom';
  }

  return {
    ok: true,
    data: { text, color, time, mode, zxzType },
  };
}
