import type { VodSourceCategory } from '@libretv/shared';
import {
  getEffectiveVodSources,
  isLegacyClientSourcesAllowed,
  type AdminVodSource,
} from './server-store';
import type { SourceConfig } from './types';

export interface SourceSelectionRequest {
  sourceKeys?: string[];
  categories?: VodSourceCategory[];
  /** 仅为兼容旧客户端保留；默认被服务端忽略 */
  sources?: SourceConfig[];
}

export interface SourceSelectionResult {
  sources: SourceConfig[];
  /** 是否使用了后台显式开启的 legacy 兼容路径 */
  legacy: boolean;
}

/** 仅接受后台已注册、已启用且未熔断的源；绝不使用客户端提交的任意 URL */
export function resolveServerSources(body: SourceSelectionRequest): SourceSelectionResult | { error: string } {
  const effective = getEffectiveVodSources() as AdminVodSource[];
  const requestedKeys = Array.isArray(body.sourceKeys)
    ? body.sourceKeys.filter((k): k is string => typeof k === 'string' && k.length > 0)
    : [];
  const requestedCategories = Array.isArray(body.categories)
    ? body.categories.filter((c): c is VodSourceCategory => typeof c === 'string' && c.length > 0)
    : [];

  let selected = effective;
  if (requestedKeys.length > 0) {
    const keys = new Set(requestedKeys);
    selected = selected.filter((s) => keys.has(s.key));
  }
  if (requestedCategories.length > 0) {
    const categories = new Set(requestedCategories);
    selected = selected.filter((s) => categories.has(s.category));
  }

  if (selected.length > 0) {
    return { sources: selected.map((s) => ({ ...s })), legacy: false };
  }

  // 未选中任何已注册源时，只有后台显式打开 legacy 开关才回退到客户端源列表
  if (isLegacyClientSourcesAllowed() && Array.isArray(body.sources)) {
    const legacySources = body.sources
      .filter((s): s is SourceConfig => Boolean(s) && typeof s.url === 'string' && /^https?:\/\//i.test(s.url))
      .slice(0, 50)
      .map((s) => ({ ...s }));
    if (legacySources.length > 0) return { sources: legacySources, legacy: true };
  }

  return { error: '未找到可用的后台播放源，请联系管理员在后台启用或检查个人勾选' };
}
