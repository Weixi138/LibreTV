// 由脚本根据 apps/api/src/routes 目录生成，保持与原有 Next.js 路由路径一一兼容。
export interface RouteModule {
  [key: string]: unknown
}

export interface RouteEntry {
  path: string;
  load: () => Promise<RouteModule>;
}

export const routeEntries: RouteEntry[] = [
  { path: '/api/party/:roomId/events', load: () => import('./party/[roomId]/events/route') },
  { path: '/api/admin/danmaku/cache', load: () => import('./admin/danmaku/cache/route') },
  { path: '/api/party/:roomId/state', load: () => import('./party/[roomId]/state/route') },
  { path: '/api/admin/danmaku/test', load: () => import('./admin/danmaku/test/route') },
  { path: '/api/admin/registration', load: () => import('./admin/registration/route') },
  { path: '/api/party/:roomId/chat', load: () => import('./party/[roomId]/chat/route') },
  { path: '/api/bangumi/calendar', load: () => import('./bangumi/calendar/route') },
  { path: '/api/live/stream/:url', load: () => import('./live/stream/[url]/route') },
  { path: '/api/admin/announcements', load: () => import('./admin/announcements/route') },
  { path: '/api/admin/feedback', load: () => import('./admin/feedback/route') },
  { path: '/api/admin/overview', load: () => import('./admin/overview/route') },
  { path: '/api/admin/danmaku', load: () => import('./admin/danmaku/route') },
  { path: '/api/admin/sources', load: () => import('./admin/sources/route') },
  { path: '/api/admin/sources/classify', load: () => import('./admin/sources/classify/route') },
  { path: '/api/admin/sources/monitor', load: () => import('./admin/sources/monitor/route') },
  { path: '/api/auth/register', load: () => import('./auth/register/route') },
  { path: '/api/auth/sessions', load: () => import('./auth/sessions/route') },
  { path: '/api/live/playlist', load: () => import('./live/playlist/route') },
  { path: '/api/ad-blacklist', load: () => import('./ad-blacklist/route') },
  { path: '/api/admin/system', load: () => import('./admin/system/route') },
  { path: '/api/share/:token', load: () => import('./share/[token]/route') },
  { path: '/api/admin/users', load: () => import('./admin/users/route') },
  { path: '/api/live/stream', load: () => import('./live/stream/route') },
  { path: '/api/source/test', load: () => import('./source/test/route') },
  { path: '/api/source-list', load: () => import('./source-list/route') },
  { path: '/api/sync/webdav', load: () => import('./sync/webdav/route') },
  { path: '/api/admin/site', load: () => import('./admin/site/route') },
  { path: '/api/live/probe', load: () => import('./live/probe/route') },
  { path: '/api/proxy/:url', load: () => import('./proxy/[url]/route') },
  { path: '/api/ai/models', load: () => import('./ai/models/route') },
  { path: '/api/admin/ai', load: () => import('./admin/ai/route') },
  { path: '/api/feedback', load: () => import('./feedback/route') },
  { path: '/api/hot-list', load: () => import('./hot-list/route') },
  { path: '/api/live/epg', load: () => import('./live/epg/route') },
  { path: '/api/ai/chat', load: () => import('./ai/chat/route') },
  { path: '/api/ai/test', load: () => import('./ai/test/route') },
  { path: '/api/danmaku/send', load: () => import('./danmaku/send/route') },
  { path: '/api/danmaku', load: () => import('./danmaku/route') },
  { path: '/api/publish', load: () => import('./publish/route') },
  { path: '/api/quality', load: () => import('./quality/route') },
  { path: '/api/detail', load: () => import('./detail/route') },
  { path: '/api/douban', load: () => import('./douban/route') },
  { path: '/api/notify', load: () => import('./notify/route') },
  { path: '/api/search', load: () => import('./search/route') },
  { path: '/api/status', load: () => import('./status/route') },
  { path: '/api/weekly', load: () => import('./weekly/route') },
  { path: '/api/anime', load: () => import('./anime/route') },
  { path: '/api/party', load: () => import('./party/route') },
  { path: '/api/proxy', load: () => import('./proxy/route') },
  { path: '/api/share', load: () => import('./share/route') },
  { path: '/api/auth', load: () => import('./auth/route') },
  { path: '/api/sync', load: () => import('./sync/route') },
]