import { NextResponse } from 'next/server';
import { guardUserRequest } from '@/lib/api-guard';
import { checkUpstreamAllowed, isValidProxyUrl, runWithSSRFProtection } from '@/lib/ssrf';

export const runtime = 'nodejs';

function buildBasicAuth(username?: string, password?: string): Record<string, string> {
  if (!username && !password) return {};
  const token = Buffer.from(`${username || ''}:${password || ''}`, 'utf8').toString('base64');
  return { Authorization: `Basic ${token}` };
}

export async function POST(req: Request) {
  const guard = guardUserRequest(req);
  if (guard.error) return guard.error;

  let body: {
    action?: 'upload' | 'download';
    url?: string;
    username?: string;
    password?: string;
    content?: string;
  };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: '请求格式错误' }, { status: 400 });
  }

  const rawUrl = String(body.url || '').trim();
  if (!rawUrl || !isValidProxyUrl(rawUrl)) {
    return NextResponse.json({ error: 'WebDAV 地址无效（需为 http/https URL）' }, { status: 400 });
  }
  const verdict = await checkUpstreamAllowed(rawUrl);
  if (!verdict.ok) {
    return NextResponse.json({ error: verdict.reason || '目标地址不允许访问' }, { status: 403 });
  }

  const targetUrl = rawUrl.endsWith('.json')
    ? rawUrl
    : `${rawUrl.replace(/\/+$/, '')}/libretv-backup.json`;

  const headers: Record<string, string> = {
    ...buildBasicAuth(body.username, body.password),
  };

  try {
    if (body.action === 'upload') {
      if (typeof body.content !== 'string' || !body.content) {
        return NextResponse.json({ error: '备份内容不能为空' }, { status: 400 });
      }
      const res = await runWithSSRFProtection({}, () =>
        fetch(targetUrl, {
          method: 'PUT',
          redirect: 'error',
          headers: {
            ...headers,
            'Content-Type': 'application/json; charset=utf-8',
          },
          body: body.content,
          signal: AbortSignal.timeout(15_000),
        })
      );
      if (!res.ok) {
        return NextResponse.json({ error: `WebDAV 上传失败（HTTP ${res.status}）` }, { status: 502 });
      }
      return NextResponse.json({ success: true, targetUrl });
    }

    if (body.action === 'download') {
      const res = await runWithSSRFProtection({}, () =>
        fetch(targetUrl, {
          method: 'GET',
          redirect: 'error',
          headers,
          signal: AbortSignal.timeout(15_000),
        })
      );
      if (!res.ok) {
        return NextResponse.json({ error: `WebDAV 拉取失败（HTTP ${res.status}）` }, { status: 502 });
      }
      const content = await res.text();
      return NextResponse.json({ success: true, content });
    }

    return NextResponse.json({ error: '不支持的操作类型' }, { status: 400 });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'WebDAV 请求失败' },
      { status: 502 }
    );
  }
}
