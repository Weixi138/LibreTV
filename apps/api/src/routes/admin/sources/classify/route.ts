import { NextResponse } from 'next/server';
import { guardAdminRequest } from '@/lib/api-guard';
import { getAllAdminVodSources } from '@/lib/server-store';
import { classifySources } from '@/lib/source-classifier';

export const runtime = 'nodejs';

/** POST /api/admin/sources/classify：AI 智能识别播放源分类，支持预览与一键写入 */
export async function POST(req: Request) {
  const auth = guardAdminRequest(req);
  if (auth.error) return auth.error;

  let body: { sourceKeys?: unknown; apply?: unknown };
  try {
    body = (await req.json()) as typeof body;
  } catch {
    return NextResponse.json({ error: '请求格式错误' }, { status: 400 });
  }

  const sourceKeys = Array.isArray(body.sourceKeys)
    ? body.sourceKeys.filter((key): key is string => typeof key === 'string' && key.length > 0).slice(0, 200)
    : undefined;

  const applied = body.apply === true;
  try {
    const suggestions = await classifySources(sourceKeys, { apply: applied });
    return NextResponse.json({
      suggestions,
      applied,
      // 一键写入后回传最新脱敏源数组，前端可直接刷新列表而不必丢弃旧数据
      ...(applied ? { sources: getAllAdminVodSources() } : {}),
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : '播放源分类失败' },
      { status: 502 }
    );
  }
}
