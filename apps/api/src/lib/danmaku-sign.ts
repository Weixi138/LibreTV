import crypto from 'node:crypto';

/**
 * 弹弹play v2 兼容源的签名头（仅服务端使用）。
 *
 * X-AppId / X-Timestamp / X-Signature = Base64(SHA256(AppId + Timestamp + Path + AppSecret))，
 * Path 不含 query（弹弹play 官方 v2 规范）。未配置密钥时返回空或仅 AppId/Timestamp，
 * 自建 danmu_api 等兼容源通常免签也能用。
 *
 * 单独成文件的原因：danmaku.ts 被客户端组件（弹幕设置 UI）引用，
 * 直接在那里 import node:crypto 会污染浏览器构建。
 */
export function buildDandanAuthHeaders(
  appId: string | undefined,
  appSecret: string | undefined,
  requestUrl: string,
  timestamp: number
): Record<string, string> {
  const id = (appId || '').trim();
  const secret = (appSecret || '').trim();
  if (!id) return {};
  const path = new URL(requestUrl).pathname;
  const ts = String(Math.floor(timestamp / 1000));
  if (!secret) return { 'X-AppId': id, 'X-Timestamp': ts };
  const signature = crypto
    .createHash('sha256')
    .update(`${id}${ts}${path}${secret}`, 'utf8')
    .digest('base64');
  return { 'X-AppId': id, 'X-Timestamp': ts, 'X-Signature': signature };
}