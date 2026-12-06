/**
 * Next.js Route Handler 兼容层。
 * 原路由基于标准 Request/Response 编写，这里仅补齐 NextResponse 的静态 json 工厂
 * 与 cookies.set 语法，使全部既有接口在独立 Hono 服务中原样运行。
 */

export class NextResponse extends Response {
  static json(body: unknown, init?: ResponseInit): NextResponse {
    const headers = new Headers(init?.headers);
    if (!headers.has('content-type')) headers.set('content-type', 'application/json; charset=utf-8');
    return new NextResponse(JSON.stringify(body), { ...init, headers });
  }

  static redirect(url: string | URL, init?: ResponseInit | number): NextResponse {
    const options: ResponseInit = typeof init === 'number' ? { status: init } : (init ?? {});
    const headers = new Headers(options.headers);
    headers.set('Location', String(url));
    return new NextResponse(null, { ...options, status: options.status ?? 307, headers });
  }

  readonly cookies = {
    set: (name: string, value: string, options?: {
      httpOnly?: boolean;
      secure?: boolean;
      sameSite?: 'lax' | 'strict' | 'none';
      maxAge?: number;
      path?: string;
      expires?: Date;
      domain?: string;
    }) => {
      const parts = [`${name}=${value}`, `Path=${options?.path ?? '/'}`];
      if (options?.httpOnly) parts.push('HttpOnly');
      if (options?.secure) parts.push('Secure');
      if (options?.sameSite) parts.push(`SameSite=${options.sameSite[0]?.toUpperCase()}${options.sameSite.slice(1)}`);
      if (options?.maxAge !== undefined) parts.push(`Max-Age=${options.maxAge}`);
      if (options?.expires) parts.push(`Expires=${options.expires.toUTCString()}`);
      if (options?.domain) parts.push(`Domain=${options.domain}`);
      this.headers.append('Set-Cookie', parts.join('; '));
    },
  };
}

export type NextRequest = Request;
