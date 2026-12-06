import { NextResponse } from 'next/server';
import { guardRequest } from '@/lib/api-guard';
import { fetchDoubanRecommend, type DoubanSortCode } from '@/lib/douban';

export const runtime = 'nodejs';

const VALID_SORTS = new Set<DoubanSortCode>(['T', 'U', 'R', 'S']);

/** 豆瓣推荐：服务端直连 + 缓存，支持单标签与多维组合标签 + 排序码 */
export async function GET(req: Request) {
  const guarded = guardRequest(req);
  if (guarded) return guarded;

  const url = new URL(req.url);
  const type = url.searchParams.get('type') === 'tv' ? 'tv' : 'movie';
  const tag = (url.searchParams.get('tag') || '热门').slice(0, 40);
  const rawSort = url.searchParams.get('sort') as DoubanSortCode | null;
  const sort = rawSort && VALID_SORTS.has(rawSort) ? rawSort : undefined;
  const pageStart = Math.max(0, parseInt(url.searchParams.get('pageStart') || '0', 10) || 0);
  const pageSize = Math.min(50, Math.max(1, parseInt(url.searchParams.get('pageSize') || '25', 10) || 25));

  try {
    const items = await fetchDoubanRecommend(type, tag, pageStart, pageSize, sort);
    return NextResponse.json({ items });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : '豆瓣推荐获取失败' },
      { status: 502 }
    );
  }
}
