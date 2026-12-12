/**
 * server-store 子模块：AES-256-GCM 加解密、Key 掩码与 scrypt 密码哈希。
 *
 * 依赖方向：`./types`、`./storage`。
 */
import crypto from 'node:crypto';
import type { ServerStoreData } from './types';
import { readServerStore } from './storage';

/**
 * AES 候选密钥（按优先级）：
 * 1. PROXY_SECRET / PASSWORD 环境变量；
 * 2. 当前 store 的随机实例密钥（未配置 .env 密钥时绝不再退回静态字符串）；
 * 3. 历史版本在未传 store 时使用的静态 fallback key，仅用于平滑解密旧密文。
 */
function deriveAesKeys(store?: ServerStoreData): Buffer[] {
  const current = store ?? readServerStore();
  const bases = Array.from(
    new Set(
      [
        process.env.PROXY_SECRET,
        process.env.PASSWORD,
        current.instanceSecret,
        'libretv-local-store-key',
      ].filter((value): value is string => Boolean(value))
    )
  );
  return bases.map((base) => crypto.createHash('sha256').update(`${base}::aes-key-v1`).digest());
}

export function encryptApiKey(plain: string, store?: ServerStoreData): string {
  const trimmed = plain.trim();
  if (!trimmed) return '';
  const key = deriveAesKeys(store)[0];
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(trimmed, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `v1:${iv.toString('hex')}:${tag.toString('hex')}:${encrypted.toString('hex')}`;
}

export function decryptApiKey(encoded: string, store?: ServerStoreData): string {
  if (!encoded) return '';
  if (!encoded.startsWith('v1:')) return encoded;
  const parts = encoded.split(':');
  if (parts.length !== 4) return '';
  const iv = Buffer.from(parts[1], 'hex');
  const tag = Buffer.from(parts[2], 'hex');
  const data = Buffer.from(parts[3], 'hex');
  // 逐个候选密钥尝试：当前密钥解不开时回落到历史静态 key / 实例密钥密文
  for (const key of deriveAesKeys(store)) {
    try {
      const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
      decipher.setAuthTag(tag);
      return Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8');
    } catch {
      // 继续尝试下一个候选密钥
    }
  }
  return '';
}

export function maskApiKey(plain: string): string {
  const s = plain.trim();
  if (!s) return '';
  if (s.length <= 8) return `${'•'.repeat(Math.max(4, s.length - 2))}${s.slice(-2)}`;
  return `${s.slice(0, 3)}••••••••${s.slice(-4)}`;
}

export function hashUserPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `scrypt:${salt}:${derived}`;
}

export function verifyUserPassword(password: string, storedHash: string): boolean {
  if (!storedHash.startsWith('scrypt:')) return false;
  const [, salt, expectedHex] = storedHash.split(':');
  if (!salt || !expectedHex) return false;
  try {
    const actual = crypto.scryptSync(password, salt, 64);
    const expected = Buffer.from(expectedHex, 'hex');
    if (actual.length !== expected.length) return false;
    return crypto.timingSafeEqual(actual, expected);
  } catch {
    return false;
  }
}
