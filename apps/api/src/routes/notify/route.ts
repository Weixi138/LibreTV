import { NextResponse } from 'next/server';
import { guardUserRequest } from '@/lib/api-guard';
import { checkUpstreamAllowed, isValidProxyUrl, runWithSSRFProtection } from '@/lib/ssrf';

export const runtime = 'nodejs';

export interface NotifyPayload {
  channel: 'telegram' | 'bark' | 'wecom';
  title: string;
  message: string;
  telegramBotToken?: string;
  telegramChatId?: string;
  barkUrl?: string;
  wecomWebhook?: string;
}

export async function POST(req: Request) {
  const guard = guardUserRequest(req);
  if (guard.error) return guard.error;

  let body: NotifyPayload;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: '请求格式错误' }, { status: 400 });
  }

  const title = String(body.title || 'LibreTV 追更提醒').trim();
  const message = String(body.message || '').trim();
  if (!message) {
    return NextResponse.json({ error: '通知内容不能为空' }, { status: 400 });
  }

  try {
    if (body.channel === 'telegram') {
      const token = String(body.telegramBotToken || '').trim();
      const chatId = String(body.telegramChatId || '').trim();
      if (!token || !chatId) {
        return NextResponse.json({ error: '请填写 Telegram Bot Token 与 Chat ID' }, { status: 400 });
      }
      const tgUrl = `https://api.telegram.org/bot${encodeURIComponent(token)}/sendMessage`;
      const res = await fetch(tgUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          chat_id: chatId,
          text: `${title}\n${message}`,
        }),
        signal: AbortSignal.timeout(10_000),
      });
      if (!res.ok) {
        return NextResponse.json({ error: `Telegram 推送失败（HTTP ${res.status}）` }, { status: 502 });
      }
      return NextResponse.json({ success: true });
    }

    if (body.channel === 'bark') {
      const base = String(body.barkUrl || '').trim().replace(/\/+$/, '');
      if (!base || !isValidProxyUrl(base)) {
        return NextResponse.json({ error: 'Bark 地址无效' }, { status: 400 });
      }
      const verdict = await checkUpstreamAllowed(base);
      if (!verdict.ok) {
        return NextResponse.json({ error: verdict.reason || 'Bark 地址不允许访问' }, { status: 403 });
      }
      const barkEndpoint = `${base}/${encodeURIComponent(title)}/${encodeURIComponent(message)}`;
      const res = await runWithSSRFProtection({}, () =>
        fetch(barkEndpoint, { method: 'GET', redirect: 'error', signal: AbortSignal.timeout(10_000) })
      );
      if (!res.ok) {
        return NextResponse.json({ error: `Bark 推送失败（HTTP ${res.status}）` }, { status: 502 });
      }
      return NextResponse.json({ success: true });
    }

    if (body.channel === 'wecom') {
      const webhook = String(body.wecomWebhook || '').trim();
      if (!webhook || !isValidProxyUrl(webhook)) {
        return NextResponse.json({ error: '企业微信 Webhook 地址无效' }, { status: 400 });
      }
      const verdict = await checkUpstreamAllowed(webhook);
      if (!verdict.ok) {
        return NextResponse.json({ error: verdict.reason || 'Webhook 地址不允许访问' }, { status: 403 });
      }
      const res = await runWithSSRFProtection({}, () =>
        fetch(webhook, {
          method: 'POST',
          redirect: 'error',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            msgtype: 'text',
            text: { content: `${title}\n${message}` },
          }),
          signal: AbortSignal.timeout(10_000),
        })
      );
      if (!res.ok) {
        return NextResponse.json({ error: `企业微信推送失败（HTTP ${res.status}）` }, { status: 502 });
      }
      return NextResponse.json({ success: true });
    }

    return NextResponse.json({ error: '未知通知渠道' }, { status: 400 });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : '推送请求失败' },
      { status: 502 }
    );
  }
}
