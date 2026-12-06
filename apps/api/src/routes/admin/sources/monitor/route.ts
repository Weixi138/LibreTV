import { NextResponse } from 'next/server';
import { guardAdminRequest } from '@/lib/api-guard';
import {
  getAllAdminVodSources,
  normalizeSourceMonitorConfig,
  readServerStore,
  updateServerStore,
} from '@/lib/server-store';
import { runMonitorCycle } from '@/lib/source-monitor';

export const runtime = 'nodejs';

function monitorState() {
  const store = readServerStore();
  return {
    config: store.sourceMonitorConfig,
    history: store.sourceMonitorHistory,
    sources: getAllAdminVodSources(),
  };
}

/** GET /api/admin/sources/monitor：巡检策略 + 最近 20 条记录 + 源健康快照 */
export async function GET(req: Request) {
  const auth = guardAdminRequest(req);
  if (auth.error) return auth.error;
  return NextResponse.json(monitorState());
}

/** PUT /api/admin/sources/monitor：后台动态调整巡检策略，立即生效 */
export async function PUT(req: Request) {
  const auth = guardAdminRequest(req);
  if (auth.error) return auth.error;
  let body: { config?: Record<string, unknown> };
  try {
    body = (await req.json()) as typeof body;
  } catch {
    return NextResponse.json({ error: '请求格式错误' }, { status: 400 });
  }
  const config = normalizeSourceMonitorConfig(body.config as never);
  updateServerStore((draft) => {
    draft.sourceMonitorConfig = config;
  });
  return NextResponse.json({ success: true, ...monitorState() });
}

/** POST /api/admin/sources/monitor：立即巡检 / 清理失效源 / 停用全部失效源 */
export async function POST(req: Request) {
  const auth = guardAdminRequest(req);
  if (auth.error) return auth.error;
  let body: { action?: string };
  try {
    body = (await req.json()) as typeof body;
  } catch {
    body = {};
  }

  if (body.action === 'run' || !body.action) {
    const summary = await runMonitorCycle();
    return NextResponse.json({ success: true, summary, ...monitorState() });
  }

  if (body.action === 'clear' || body.action === 'disable') {
    let affected = 0;
    updateServerStore((draft) => {
      const failedKeys = new Set(
        draft.sources
          .filter((s) => s.autoDisabled || s.lastOk === false)
          .map((s) => s.key)
      );
      affected = failedKeys.size;
      if (body.action === 'clear') {
        draft.sources = draft.sources.filter((s) => !failedKeys.has(s.key));
      } else {
        draft.sources = draft.sources.map((s) =>
          failedKeys.has(s.key)
            ? {
                ...s,
                enabled: false,
                autoDisabled: true,
                autoDisabledReason: '管理员手动停用全部失效源',
              }
            : s
        );
      }
    });
    return NextResponse.json({ success: true, affected, ...monitorState() });
  }

  return NextResponse.json({ error: '不支持的操作' }, { status: 400 });
}
