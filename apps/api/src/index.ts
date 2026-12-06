import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { logger } from 'hono/logger';
import { serve } from '@hono/node-server';
import { routeEntries, type RouteModule } from './routes/registry.generated';
import { startSourceMonitor } from './lib/source-monitor';

const here = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(here, '../../..');

if (!process.env.APP_VERSION) {
  try {
    const pkg = JSON.parse(readFileSync(path.join(rootDir, 'package.json'), 'utf8')) as { version?: string };
    process.env.APP_VERSION = pkg.version || 'dev';
  } catch {
    process.env.APP_VERSION = 'dev';
  }
}

const allowedOrigins = (process.env.CORS_ORIGINS || 'http://localhost:3000,http://127.0.0.1:3000')
  .split(',')
  .map((item) => item.trim())
  .filter(Boolean);

const app = new Hono();

app.use('*', logger());
app.use(
  '*',
  cors({
    origin: (origin) => {
      if (!origin) return null;
      if (allowedOrigins.includes('*')) return origin;
      return allowedOrigins.includes(origin) ? origin : null;
    },
    credentials: true,
    allowHeaders: ['Content-Type', 'Authorization', 'X-Requested-With'],
    allowMethods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    exposeHeaders: ['X-LibreTV-Relay', 'X-LibreTV-Model', 'X-Accel-Buffering'],
  })
);

app.get('/api/health', (c) =>
  c.json({
    ok: true,
    service: 'libretv-api',
    version: process.env.APP_VERSION || 'dev',
    timestamp: Date.now(),
  })
);

type RouteHandler = (
  req: Request,
  context?: { params: Promise<Record<string, string>> }
) => Response | Promise<Response>;

const HTTP_METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'] as const;

for (const entry of routeEntries) {
  const moduleCache = new Map<string, RouteModule>();
  app.all(entry.path, async (c) => {
    const method = c.req.method.toUpperCase();
    if (!HTTP_METHODS.includes(method as (typeof HTTP_METHODS)[number])) {
      return c.json({ error: '方法不允许' }, 405);
    }
    let mod = moduleCache.get(entry.path);
    if (!mod) {
      mod = await entry.load();
      moduleCache.set(entry.path, mod);
    }
    const handler = mod[method] as RouteHandler | undefined;
    if (typeof handler !== 'function') {
      return c.json({ error: '方法不允许' }, 405);
    }
    const response = await handler(c.req.raw, { params: Promise.resolve(c.req.param()) });
    return response;
  });
}

app.notFound((c) => c.json({ error: '接口不存在' }, 404));

app.onError((err, c) => {
  console.error('[api] unhandled error:', err);
  return c.json(
    { error: '服务器内部错误', detail: process.env.NODE_ENV === 'development' ? err.message : undefined },
    500
  );
});

const port = Number(process.env.API_PORT || 8081);
const host = process.env.API_HOST || '0.0.0.0';

if (process.env.NODE_ENV !== 'test') {
  startSourceMonitor();
  serve({ fetch: app.fetch, port, hostname: host }, (info) => {
    console.log(`LibreTV API listening on http://${host}:${info.port}`);
  });
}

export default app;
