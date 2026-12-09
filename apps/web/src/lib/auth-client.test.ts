import { describe, expect, it } from 'vitest';
import { sanitizeRedirect, validateRegisterForm, validateUsername } from './auth-client';

describe('validateUsername', () => {
  it('3~32 位字母数字下划线短横线通过', () => {
    expect(validateUsername('abc')).toBeNull();
    expect(validateUsername('user_01-x')).toBeNull();
    expect(validateUsername('a'.repeat(32))).toBeNull();
  });

  it('空值、过短、过长与非法字符被拒绝', () => {
    expect(validateUsername('  ')).not.toBeNull();
    expect(validateUsername('ab')).not.toBeNull();
    expect(validateUsername('a'.repeat(33))).not.toBeNull();
    expect(validateUsername('bad name')).not.toBeNull();
    expect(validateUsername('中文名')).not.toBeNull();
    expect(validateUsername('a@b.com')).not.toBeNull();
  });
});

describe('validateRegisterForm', () => {
  const base = { username: 'alice', password: 'secret1', confirmPassword: 'secret1' } as const;

  it('开放注册下合法表单通过', () => {
    expect(validateRegisterForm({ ...base, mode: 'open' })).toBeNull();
  });

  it('确认密码不一致时拒绝', () => {
    expect(validateRegisterForm({ ...base, confirmPassword: 'secret2', mode: 'open' })).toBe(
      '两次输入的密码不一致'
    );
  });

  it('密码不足 6 位时拒绝', () => {
    expect(
      validateRegisterForm({ username: 'alice', password: '12345', confirmPassword: '12345', mode: 'open' })
    ).toBe('密码至少 6 位');
  });

  it('邀请码模式必须填写邀请码', () => {
    expect(validateRegisterForm({ ...base, mode: 'invite' })).toBe('请输入邀请码');
    expect(validateRegisterForm({ ...base, mode: 'invite', inviteCode: 'LTV-ABCD-2345' })).toBeNull();
  });

  it('审批模式仅在 requireReason 时强制填写理由', () => {
    expect(validateRegisterForm({ ...base, mode: 'approval' })).toBeNull();
    expect(validateRegisterForm({ ...base, mode: 'approval', requireReason: true })).toBe('请填写申请说明');
    expect(
      validateRegisterForm({ ...base, mode: 'approval', requireReason: true, reason: '朋友推荐' })
    ).toBeNull();
  });
});

describe('sanitizeRedirect', () => {
  it('保留站内相对路径', () => {
    expect(sanitizeRedirect('/watch?id=1')).toBe('/watch?id=1');
    expect(sanitizeRedirect('/admin')).toBe('/admin');
  });

  it('拒绝外部地址、协议相对地址与反斜杠绕过', () => {
    expect(sanitizeRedirect('https://evil.com')).toBe('/');
    expect(sanitizeRedirect('//evil.com')).toBe('/');
    expect(sanitizeRedirect('/\\evil.com')).toBe('/');
    expect(sanitizeRedirect('javascript:alert(1)')).toBe('/');
  });

  it('空值使用调用方兜底路径', () => {
    expect(sanitizeRedirect(null)).toBe('/');
    expect(sanitizeRedirect(undefined, '/library')).toBe('/library');
  });
});
