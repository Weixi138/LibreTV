/**
 * proxy-handlers 基线表征单测：
 * 锁定「未登录仅放行公开图片域、已登录可代理任意合法 URL」的鉴权边界，
 * 以及 m3u8 重写、图片透传缓存头、豆瓣 Referer 伪装等现状行为。
 *
 * 上游请求统一 mock `fetchWithSafeRedirects`，杜绝真实网络；SSRF 的
 * URL 字面量校验（isValidProxyUrl）保持真实实现。
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/fetch-utils', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/fetch-utils')>();
  return { ...actual, fetchWithSafeRedirects: vi.fn() };
});

import { handleProxyRequest } from './proxy-handlers';
import { fetchWithSafeRedirects } from '@/lib/fetch-utils';
import { SESSION_COOKIE, signSession } from '@/lib/auth';
import { resetServerStoreCache } from '@/lib/server-store';

const TEST_PASSWORD = 'test-password-123';
// 隔离数据目录：否则 readServerStore 会读到仓库真实的 data/libretv-store.json，
// 其 authMode 可能是 multi，导致 signSession 伪造的 uid 被判为已删除账号（C-03）。
const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'libretv-proxy-handlers-'));

function anonRequest(target: string, init: RequestInit = {}): Request {
  const url = `https://local.test/api/proxy?url=${encodeURIComponent(target)}`;
  return new Request(url, init);
}

function authedRequest(target: string, init: RequestInit = {}): Request {
  const { token } = signSession({ role: 'admin', uid: 'single-admin', username: 'admin' });
  const url = `https://local.test/api/proxy?url=${encodeURIComponent(target)}`;
  return new Request(url, {
    ...init,
    headers: { ...(init.headers as Record<string, string> | undefined), cookie: `${SESSION_COOKIE}=${token}` },
  });
}

function mockUpstream(res: Response, finalUrl: string): void {
  vi.mocked(fetchWithSafeRedirects).mockResolvedValueOnce({ res, finalUrl });
}

beforeEach(() => {
  process.env.LIBRETV_DATA_DIR = tempRoot;
  process.env.PASSWORD = TEST_PASSWORD;
  resetServerStoreCache();
  vi.mocked(fetchWithSafeRedirects).mockReset();
});

afterAll(() => {
  delete process.env.LIBRETV_DATA_DIR;
  delete process.env.PASSWORD;
  resetServerStoreCache();
  fs.rmSync(tempRoot, { recursive: true, force: true });
});

describe('handleProxyRequest 鉴权边界', () => {
  it('未登录访问非白名单域返回 401，且不发起上游请求', async () => {
    const res = await handleProxyRequest(anonRequest('https://cdn.example.com/video.m3u8'), 'https://cdn.example.com/video.m3u8');
    expect(res.status).toBe(401);
    expect(fetchWithSafeRedirects).not.toHaveBeenCalled();
  });

  it('未登录访问白名单公开图片域放行（豆瓣封面附带 Referer）', async () => {
    const target = 'https://img.doubanio.com/view/photo/s_ratio_poster.jpg';
    mockUpstream(new Response('img', { status: 200, headers: { 'content-type': 'image/jpeg' } }), target);

    const res = await handleProxyRequest(anonRequest(target), target);
    expect(res.status).toBe(200);
    expect(fetchWithSafeRedirects).toHaveBeenCalledTimes(1);

    const init = vi.mocked(fetchWithSafeRedirects).mock.calls[0][1] as { headers: Record<string, string> };
    expect(init.headers.Referer).toBe('https://movie.douban.com/');
  });

  it('未登录访问 Bangumi 图片域放行且不带 Referer', async () => {
    const target = 'https://lain.bgm.tv/pic/cover/l/abc.jpg';
    mockUpstream(new Response('img', { status: 200, headers: { 'content-type': 'image/jpeg' } }), target);

    const res = await handleProxyRequest(anonRequest(target), target);
    expect(res.status).toBe(200);
    const init = vi.mocked(fetchWithSafeRedirects).mock.calls[0][1] as { headers: Record<string, string> };
    expect(init.headers.Referer).toBeUndefined();
  });

  it('非白名单后缀绕过（evil-douban.com）返回 401', async () => {
    const target = 'https://evil-douban.com/x.jpg';
    const res = await handleProxyRequest(anonRequest(target), target);
    expect(res.status).toBe(401);
    expect(fetchWithSafeRedirects).not.toHaveBeenCalled();
  });

  it('已登录访问非法协议 URL 返回 400', async () => {
    const target = 'ftp://example.com/a.m3u8';
    const res = await handleProxyRequest(authedRequest(target), target);
    expect(res.status).toBe(400);
    expect(fetchWithSafeRedirects).not.toHaveBeenCalled();
  });
});

describe('handleProxyRequest 响应处理', () => {
  it('已登录 m3u8 文本重写为代理地址并设置 Cache-Control: no-store', async () => {
    const target = 'https://cdn.example.com/live/index.m3u8';
    const manifest = '#EXTM3U\n#EXT-X-VERSION:3\n#EXTINF:4.0,\nseg-1.ts\n';
    mockUpstream(
      new Response(manifest, { status: 200, headers: { 'content-type': 'application/vnd.apple.mpegurl' } }),
      target
    );

    const res = await handleProxyRequest(authedRequest(target), target);
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain('mpegurl');
    expect(res.headers.get('cache-control')).toBe('no-store');
    const body = await res.text();
    expect(body).toContain('/api/proxy?url=');
    expect(body).not.toContain('\nseg-1.ts\n');
  });

  it('已登录普通图片透传并设置长缓存', async () => {
    const target = 'https://cdn.example.com/poster.jpg';
    mockUpstream(
      new Response('raw-image-bytes', { status: 200, headers: { 'content-type': 'image/jpeg' } }),
      target
    );

    const res = await handleProxyRequest(authedRequest(target), target);
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('public, max-age=2592000');
    expect(res.headers.get('access-control-allow-origin')).toBe('*');
    expect(await res.text()).toBe('raw-image-bytes');
  });

  it('上游请求失败返回 502', async () => {
    const target = 'https://cdn.example.com/a.jpg';
    vi.mocked(fetchWithSafeRedirects).mockRejectedValue(new Error('boom'));
    const res = await handleProxyRequest(authedRequest(target), target);
    expect(res.status).toBe(502);
  });
});
