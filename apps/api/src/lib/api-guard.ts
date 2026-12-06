import { NextResponse } from 'next/server';
import {
  isPasswordConfigured,
  parseSessionFromCookieHeader,
  sessionFromCookieHeader,
  type ParsedSession,
} from './auth';

/** API Route 共享守卫：未配置密码返回 503，未登录返回 401 */
export function guardRequest(req: Request): NextResponse | null {
  if (!isPasswordConfigured()) {
    return NextResponse.json(
      { error: '服务器未设置 PASSWORD 环境变量' },
      { status: 503 }
    );
  }
  if (!sessionFromCookieHeader(req.headers.get('cookie'))) {
    return NextResponse.json({ error: '未登录' }, { status: 401 });
  }
  return null;
}

/** 管理员路由守卫：校验登录态且必须为 admin 角色 */
export function guardAdminRequest(
  req: Request
): { error: NextResponse; session?: undefined } | { error: null; session: ParsedSession } {
  if (!isPasswordConfigured()) {
    return {
      error: NextResponse.json(
        { error: '服务器未设置 PASSWORD 环境变量' },
        { status: 503 }
      ),
    };
  }
  const session = parseSessionFromCookieHeader(req.headers.get('cookie'));
  if (!session.valid) {
    return { error: NextResponse.json({ error: '未登录' }, { status: 401 }) };
  }
  if (session.role !== 'admin') {
    return { error: NextResponse.json({ error: '仅管理员可访问此接口' }, { status: 403 }) };
  }
  return { error: null, session };
}

/** 已登录用户守卫：返回解析后的 session */
export function guardUserRequest(
  req: Request
): { error: NextResponse; session?: undefined } | { error: null; session: ParsedSession } {
  if (!isPasswordConfigured()) {
    return {
      error: NextResponse.json(
        { error: '服务器未设置 PASSWORD 环境变量' },
        { status: 503 }
      ),
    };
  }
  const session = parseSessionFromCookieHeader(req.headers.get('cookie'));
  if (!session.valid) {
    return { error: NextResponse.json({ error: '未登录' }, { status: 401 }) };
  }
  return { error: null, session };
}

export function jsonError(message: string, status: number): NextResponse {
  return NextResponse.json({ error: message }, { status });
}
