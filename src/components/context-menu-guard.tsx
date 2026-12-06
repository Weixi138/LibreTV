'use client';

import { useEffect } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api, STATUS_QUERY_KEY } from '@/lib/client-api';

/**
 * 全站右键守卫：默认禁用浏览器右键菜单（图片、链接、空白区一致），
 * 但输入框 / 文本域 / contenteditable 放行，避免影响搜索、登录与后台粘贴 URL/密钥。
 * 开关由后台「网站管理」的 siteConfig 控制；未拉取到配置时按默认（禁用 + 输入区放行）执行。
 */

interface GuardStatus {
  siteConfig?: {
    disableContextMenu?: boolean;
    allowInputContextMenu?: boolean;
  };
}

const INPUT_SELECTOR = 'input, textarea, [contenteditable="true"], [contenteditable=""]';

export function ContextMenuGuard() {
  const { data } = useQuery<GuardStatus>({
    queryKey: STATUS_QUERY_KEY,
    queryFn: () => api.status() as Promise<GuardStatus>,
    staleTime: 60_000,
  });

  const disable = data?.siteConfig?.disableContextMenu !== false;
  const allowInput = data?.siteConfig?.allowInputContextMenu !== false;

  useEffect(() => {
    if (!disable) return;
    const handler = (e: MouseEvent) => {
      if (allowInput && e.target instanceof Element && e.target.closest(INPUT_SELECTOR)) return;
      e.preventDefault();
    };
    // 捕获阶段拦截：先于页面内其他 contextmenu 监听生效
    document.addEventListener('contextmenu', handler, { capture: true });
    return () => document.removeEventListener('contextmenu', handler, { capture: true });
  }, [disable, allowInput]);

  return null;
}
