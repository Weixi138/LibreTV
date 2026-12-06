import { NextResponse } from 'next/server';
import { guardAdminRequest } from '@/lib/api-guard';
import { getCache } from '@/lib/fetch-utils';
import { bumpDanmakuCacheEpoch } from '@/lib/danmaku';

export const runtime = 'nodejs';

/**
 * DELETE /api/admin/danmaku/cache
 * 后台「清空弹幕缓存」：递增缓存版本号，让所有已缓存的弹幕结果整体失效。
 * （缓存 Map 为模块私有，无法枚举删除，版本号方案等价且成本更低。）
 */
export async function DELETE(req: Request) {
  const auth = guardAdminRequest(req);
  if (auth.error) return auth.error;

  // 读取一次当前版本缓存仅为确认缓存可访问；实际失效靠版本号递增
  getCache('dm:any');
  bumpDanmakuCacheEpoch();
  return NextResponse.json({ success: true });
}