export * from '@libretv/shared/weekly';

import { clearCacheByPrefix } from './fetch-utils';

/** 本周更新聚合缓存的 key 前缀 */
export const WEEKLY_CACHE_PREFIX = 'weekly:';

/** 后台修改播放源后主动失效本周更新缓存 */
export function clearWeeklyCache(): void {
  clearCacheByPrefix(WEEKLY_CACHE_PREFIX);
}
