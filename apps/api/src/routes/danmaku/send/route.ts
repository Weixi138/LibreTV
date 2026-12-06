import { NextResponse } from 'next/server';
import { guardUserRequest } from '@/lib/api-guard';
import { fetchUpstream } from '@/lib/fetch-utils';
import { checkUpstreamAllowed } from '@/lib/ssrf';
import { readServerStore } from '@/lib/server-store';
import { bumpDanmakuCacheEpoch } from '@/lib/danmaku';
import {
  checkDanmakuSendRateLimit,
  computeZxzDanmakuId,
  validateDanmakuSendInput,
} from '@/lib/danmaku-zxz';

export const runtime = 'nodejs';

interface SendDanmakuBody {
  player?: string;
  title?: string;
  episode?: number;
  danmakuId?: string;
  mediaUrl?: string;
  text?: string;
  color?: string;
  time?: number;
  type?: 'scroll' | 'top' | 'bottom' | number;
}

function getClientIp(req: Request): string {
  const xff = req.headers.get('x-forwarded-for');
  if (xff) return xff.split(',')[0].trim();
  const realIp = req.headers.get('x-real-ip');
  if (realIp) return realIp.trim();
  return 'unknown';
}

/**
 * POST /api/danmaku/send
 * - 校验用户登录态（guardUserRequest）
 * - 校验弹幕非空且 <= 80 字、过滤站内屏蔽词
 * - 按用户/IP 限流（每 3 秒 1 条）
 * - SSRF 校验后以 application/x-www-form-urlencoded 转发至已启用的 zxz-danmuku 源
 * - 发送成功后失效弹幕缓存并返回 ok
 */
export async function POST(req: Request) {
  const auth = guardUserRequest(req);
  if (auth.error) return auth.error;

  let body: SendDanmakuBody;
  try {
    body = (await req.json()) as SendDanmakuBody;
  } catch {
    return NextResponse.json({ error: '请求格式错误' }, { status: 400 });
  }

  const store = readServerStore();
  const blockedWords = store.danmakuConfig?.blockedWords ?? [];
  const validated = validateDanmakuSendInput(body, blockedWords);
  if (!validated.ok) {
    return NextResponse.json({ error: validated.error }, { status: 400 });
  }

  const actorKey = `${auth.session.userId || auth.session.username || 'member'}:${getClientIp(req)}`;
  const rateVerdict = checkDanmakuSendRateLimit(actorKey);
  if (!rateVerdict.allowed) {
    return NextResponse.json(
      { error: '发送过于频繁，请 3 秒后再试' },
      { status: 429 }
    );
  }

  const zxzProviders = (store.danmakuConfig?.providers ?? []).filter(
    (p) => p.enabled && p.type === 'zxz-danmuku' && /^https?:\/\//i.test(p.url || '')
  );
  if (zxzProviders.length === 0) {
    return NextResponse.json(
      { error: '未启用支持发送的公共弹幕库（zxz-danmuku）' },
      { status: 400 }
    );
  }

  const player = (body.player || '').trim() || computeZxzDanmakuId({
    title: body.title,
    episode: body.episode,
    danmakuId: body.danmakuId,
    mediaUrl: body.mediaUrl,
  });

  const formParams = new URLSearchParams({
    player,
    text: validated.data.text,
    color: validated.data.color,
    time: String(validated.data.time),
    type: validated.data.zxzType,
  });

  let sentCount = 0;
  let lastError = '弹幕发送失败';

  for (const provider of zxzProviders) {
    const base = provider.url.replace(/\/+$/, '');
    const targetUrl = `${base}/`;
    const verdict = await checkUpstreamAllowed(targetUrl);
    if (!verdict.ok) {
      lastError = verdict.reason || '弹幕源地址被安全策略拦截';
      continue;
    }

    try {
      const res = await fetchUpstream(targetUrl, {
        method: 'POST',
        timeoutMs: 7000,
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
          Accept: 'application/json, text/plain, */*',
          'User-Agent': 'LibreTV/4.0',
          ...(provider.headers ?? {}),
        },
        body: formParams.toString(),
      });
      if (res.ok) {
        sentCount += 1;
      } else {
        lastError = `HTTP ${res.status}`;
      }
    } catch (err) {
      lastError = err instanceof Error ? err.message : '网络请求失败';
    }
  }

  if (sentCount === 0) {
    return NextResponse.json({ error: lastError }, { status: 502 });
  }

  bumpDanmakuCacheEpoch();

  return NextResponse.json({
    ok: true,
    player,
    comment: {
      time: validated.data.time,
      text: validated.data.text,
      color: validated.data.color,
      mode: validated.data.mode,
      source: zxzProviders[0]?.name || '公共弹幕库',
      isSelf: true,
    },
  });
}
