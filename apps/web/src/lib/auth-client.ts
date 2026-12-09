import type { RegistrationMode } from './types';

/**
 * 登录 / 注册页与 LoginModal 共用的纯校验逻辑：
 * 与服务端 `/api/auth/register` 的用户名规则保持一致（3~32 位字母、数字、下划线或短横线）。
 */

export const USERNAME_RE = /^[a-zA-Z0-9_-]{3,32}$/;

export function validateUsername(raw: string): string | null {
  const value = raw.trim();
  if (!value) return '请输入用户名';
  if (!USERNAME_RE.test(value)) return '用户名为 3~32 位字母、数字、下划线或短横线';
  return null;
}

export interface RegisterFormInput {
  username: string;
  password: string;
  confirmPassword: string;
  mode: RegistrationMode;
  inviteCode?: string;
  reason?: string;
  requireReason?: boolean;
}

/** 注册表单前置校验：返回第一条错误文案，全部通过时返回 null */
export function validateRegisterForm(input: RegisterFormInput): string | null {
  const usernameError = validateUsername(input.username);
  if (usernameError) return usernameError;
  if (input.password.length < 6) return '密码至少 6 位';
  if (input.password !== input.confirmPassword) return '两次输入的密码不一致';
  if (input.mode === 'invite' && !input.inviteCode?.trim()) return '请输入邀请码';
  if (input.mode === 'approval' && input.requireReason && !input.reason?.trim()) {
    return '请填写申请说明';
  }
  return null;
}

/**
 * 只允许站内相对路径，防开放重定向：
 * `//evil.com`、`/\evil.com`、`https://evil.com` 等一律回落到 fallback。
 */
export function sanitizeRedirect(value: string | null | undefined, fallback = '/'): string {
  if (!value) return fallback;
  if (!value.startsWith('/')) return fallback;
  if (value.startsWith('//') || value.startsWith('/\\')) return fallback;
  return value;
}
