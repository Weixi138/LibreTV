'use client';

import type { AdminLiveSource, AdminSubscription, AdminVodSource } from '@/lib/admin-dto';

/** 私有源写入载荷：secret 只在新增/修改时携带，列表回填时留空表示沿用服务端既有凭据 */
export interface PrivateSourcePayload {
  key?: string;
  name: string;
  type: 'alist' | 'webdav';
  baseUrl: string;
  rootPath?: string;
  username?: string;
  secret?: string;
  enabled?: boolean;
}

/**
 * 统一保存入口：PUT /api/admin/sources 后回写全局状态。
 * 第四个参数留空时不携带 subscriptions 字段，避免覆盖服务端既有订阅。
 */
export type SaveAll = (
  nextVod: AdminVodSource[],
  nextLive: AdminLiveSource[],
  nextPrivatePayload?: PrivateSourcePayload[],
  nextSubscriptions?: AdminSubscription[],
  successMsg?: string
) => Promise<void>;
