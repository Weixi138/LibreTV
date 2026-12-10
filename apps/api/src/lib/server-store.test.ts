import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import {
  addFeedbackItem,
  checkMemberAiQuota,
  decryptApiKey,
  encryptApiKey,
  exportSanitizedConfig,
  getEffectiveDanmakuProviders,
  getEffectiveVodSources,
  getFallbackDanmakuApiUrl,
  hashUserPassword,
  isSessionRevokedInStore,
  maskApiKey,
  readServerStore,
  recordAiUsage,
  recordSession,
  resetServerStoreCache,
  revokeSessionById,
  toPublicAiRelay,
  updateServerStore,
  verifyUserPassword,
} from './server-store';

const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'libretv-store-test-'));

beforeEach(() => {
  process.env.LIBRETV_DATA_DIR = tempRoot;
  process.env.PASSWORD = 'unit-test-pw';
  resetServerStoreCache();
  const filePath = path.join(tempRoot, 'libretv-store.json');
  if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
});

afterAll(() => {
  delete process.env.LIBRETV_DATA_DIR;
  delete process.env.PASSWORD;
  delete process.env.DEFAULT_SOURCES;
  delete process.env.DANMAKU_INTERNAL_URL;
  delete process.env.DEFAULT_DANMAKU_API_URL;
  resetServerStoreCache();
  fs.rmSync(tempRoot, { recursive: true, force: true });
});

describe('server-store', () => {
  it('未初始化后台源时无缝回落到 DEFAULT_SOURCES 环境变量', () => {
    process.env.DEFAULT_SOURCES = JSON.stringify([
      { name: '环境变量源', url: 'https://env.example.com/api.php/provide/vod' },
    ]);
    const fallback = getEffectiveVodSources();
    expect(fallback).toHaveLength(1);
    expect(fallback[0].name).toBe('环境变量源');

    updateServerStore((draft) => {
      draft.sourcesConfigured = true;
      draft.sources = [
        { key: 'adm_1', name: '后台源', url: 'https://adm.example.com/vod', category: 'general', tags: [], weight: 50, healthScore: 100, enabled: true },
        { key: 'adm_2', name: '禁用源', url: 'https://off.example.com/vod', category: 'general', tags: [], weight: 50, healthScore: 100, enabled: false },
      ];
    });
    const active = getEffectiveVodSources();
    expect(active).toHaveLength(1);
    expect(active[0].name).toBe('后台源');
  });

  it('旧数据 providers 为空时自动补齐默认公共弹幕源', () => {
    fs.writeFileSync(
      path.join(tempRoot, 'libretv-store.json'),
      JSON.stringify({ danmakuConfig: { providers: [] } }),
      'utf8'
    );
    resetServerStoreCache();
    const store = readServerStore();
    expect(store.danmakuConfig.providers.length).toBeGreaterThan(0);
    expect(store.danmakuConfig.providers.some((p) => p.id === 'zxz-danmuku-public')).toBe(true);
  });

  it('AI API Key 加密落盘且脱敏视图绝不泄露明文或密文', () => {
    const store = readServerStore();
    const rawKey = 'sk-test-secret-1234567890abcdef';
    const encrypted = encryptApiKey(rawKey, store);
    expect(encrypted).toMatch(/^v1:/);
    expect(encrypted).not.toContain(rawKey);
    expect(decryptApiKey(encrypted, store)).toBe(rawKey);

    const masked = maskApiKey(rawKey);
    expect(masked).toBe('sk-••••••••cdef');

    const pub = toPublicAiRelay({
      id: 'r1',
      name: 'OneAPI',
      baseUrl: 'https://api.example.com/v1',
      apiKeyEncrypted: encrypted,
      apiKeyMasked: masked,
      models: ['gpt-4o'],
      defaultModel: 'gpt-4o',
      enabled: true,
      isPrimary: true,
      priority: 0,
    });
    expect('apiKeyEncrypted' in pub).toBe(false);
    expect(pub.hasKey).toBe(true);
    expect(pub.apiKeyMasked).toBe('sk-••••••••cdef');
  });

  it('用户密码 scrypt 哈希与校验', () => {
    const hash = hashUserPassword('my-secret-pass');
    expect(hash).toMatch(/^scrypt:/);
    expect(verifyUserPassword('my-secret-pass', hash)).toBe(true);
    expect(verifyUserPassword('wrong-pass', hash)).toBe(false);
  });

  it('设备会话记录与单独踢下线权限校验', () => {
    recordSession({
      id: 'sess-1',
      userId: 'user-a',
      username: 'alice',
      displayName: 'Alice',
      role: 'member',
      teenMode: false,
      userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)',
      ip: '127.0.0.1',
      expiresAt: Date.now() + 60_000,
    });
    expect(isSessionRevokedInStore('sess-1')).toBe(false);
    // 非本人不可撤销
    expect(revokeSessionById('sess-1', 'user-b')).toBe(false);
    expect(isSessionRevokedInStore('sess-1')).toBe(false);
    // 本人可撤销
    expect(revokeSessionById('sess-1', 'user-a')).toBe(true);
    expect(isSessionRevokedInStore('sess-1')).toBe(true);
  });

  it('普通成员每日 AI 限额与管理员不限额', () => {
    updateServerStore((draft) => {
      draft.aiPolicy.memberDailyLimit = 2;
    });
    expect(checkMemberAiQuota('u1', 'member')).toEqual({ allowed: true, used: 0, limit: 2 });
    recordAiUsage('u1', 100);
    recordAiUsage('u1', 120);
    expect(checkMemberAiQuota('u1', 'member')).toEqual({ allowed: false, used: 2, limit: 2 });
    expect(checkMemberAiQuota('u1', 'admin').allowed).toBe(true);
  });

  it('脱敏导出绝不包含弹幕源密钥密文与敏感请求头', () => {
    const store = readServerStore();
    const plainSecret = '{{SECRET_danmaku_mask}}';
    const encrypted = encryptApiKey(plainSecret, store);
    const headerSecret = 'Bearer {{SECRET_danmaku_header}}';

    updateServerStore((draft) => {
      draft.danmakuConfig.providers = [
        {
          id: 'dm-test',
          name: '测试弹幕源',
          type: 'dandan-compat',
          url: 'https://danmaku.example.com',
          appId: 'danmaku-app-id',
          appSecretEncrypted: encrypted,
          appSecretMasked: maskApiKey(plainSecret),
          headers: { Authorization: headerSecret, 'X-Custom-Token': '{{SECRET_danmaku_custom}}' },
          priority: 1,
          enabled: true,
          lastOk: true,
          lastCount: 42,
        },
      ];
    });

    const exported = exportSanitizedConfig();
    const json = JSON.stringify(exported);
    expect(json).not.toContain('appSecretEncrypted');
    expect(json).not.toContain(encrypted);
    expect(json).not.toContain(plainSecret);
    expect(json).not.toContain('Authorization');
    expect(json).not.toContain('Bearer');
    expect(json).not.toContain('appSecretMasked');

    const provider = exported.danmakuConfig.providers[0] as Record<string, unknown>;
    expect(provider.hasAppSecret).toBe(true);
    expect(provider.lastCount).toBe(42);
    expect(provider.appId).toBe('danmaku-app-id');
  });

  it('旧静态 fallback key 加密的密文仍可平滑解密', () => {
    const legacyKey = crypto.createHash('sha256').update('libretv-local-store-key::aes-key-v1').digest();
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', legacyKey, iv);
    const payload = Buffer.concat([cipher.update('legacy-secret', 'utf8'), cipher.final()]);
    const encoded = `v1:${iv.toString('hex')}:${cipher.getAuthTag().toString('hex')}:${payload.toString('hex')}`;
    expect(decryptApiKey(encoded)).toBe('legacy-secret');
  });

  it('求片待办入库与一键脱敏导出剥离敏感凭证', () => {
    const store = readServerStore();
    updateServerStore((draft) => {
      draft.aiRelays.push({
        id: 'r1',
        name: 'TestRelay',
        baseUrl: 'https://relay.example.com/v1',
        apiKeyEncrypted: encryptApiKey('sk-super-secret-9999', store),
        apiKeyMasked: 'sk-••••••••9999',
        models: ['gpt-4o'],
        defaultModel: 'gpt-4o',
        enabled: true,
        isPrimary: true,
        priority: 0,
      });
      draft.proxyConfig.upstreamProxy = 'http://user:pass@127.0.0.1:7890';
    });

    const fb = addFeedbackItem({
      type: 'request',
      title: '沙丘 2',
      detail: '求 4K HDR 源',
      submittedBy: 'Alice',
    });
    expect(fb.status).toBe('pending');

    const exported = exportSanitizedConfig();
    const json = JSON.stringify(exported);
    expect(json).not.toContain('sk-super-secret-9999');
    expect(json).not.toContain('user:pass');
    expect(exported.aiRelays[0].apiKeyMasked).toBe('***REDACTED***');
    expect(exported.proxyConfig.upstreamProxy).toBe('***REDACTED***');
  });
});

describe('siteConfig / registrationConfig 公开脱敏', () => {
  it('公开注册配置不包含 passwordHash', async () => {
    const { getPublicRegistrationConfig, readServerStore, updateServerStore, getPublicSiteConfig } = await import(
      './server-store'
    );
    // 默认配置可读且字段完整
    const site = getPublicSiteConfig();
    expect(site.siteName).toBeTruthy();
    expect(site.disableContextMenu).toBe(true);

    updateServerStore((draft) => {
      draft.registrationConfig.pendingRegistrations.push({
        id: 'p1',
        username: 'newbie',
        displayName: '新人',
        passwordHash: 'scrypt:secret:hash',
        ip: '127.0.0.1',
        createdAt: Date.now(),
      });
    });
    const pub = getPublicRegistrationConfig();
    expect(pub.pendingRegistrations).toHaveLength(1);
    expect('passwordHash' in pub.pendingRegistrations[0]).toBe(false);
    expect(readServerStore().registrationConfig.pendingRegistrations[0].passwordHash).toBeTruthy();
  });
});

describe('dandan-compat 地址环境变量回落（全网弹幕开箱即用）', () => {
  const storePath = () => path.join(tempRoot, 'libretv-store.json');

  function seedProviders(providers: Array<{ id: string; url: string }>) {
    const base = readServerStore().danmakuConfig.providers;
    updateServerStore((draft) => {
      draft.danmakuConfig.providers = [
        base.find((p) => p.id === 'zxz-danmuku-public')!,
        { ...base.find((p) => p.id === 'dandan-compat')!, url: providers[0].url },
        ...providers.slice(1).map((p, i) => ({
          ...base.find((p) => p.id === 'dandan-compat')!,
          id: p.id,
          name: `自定义 ${i + 1}`,
          url: p.url,
          priority: 30 + i * 10,
        })),
      ];
    });
  }

  it('未配置环境变量时不注入任何地址', () => {
    delete process.env.DANMAKU_INTERNAL_URL;
    delete process.env.DEFAULT_DANMAKU_API_URL;
    expect(getFallbackDanmakuApiUrl()).toBe('');
    seedProviders([{ id: 'dandan-compat', url: '' }]);
    const providers = getEffectiveDanmakuProviders();
    expect(providers.find((p) => p.id === 'dandan-compat')?.url).toBe('');
  });

  it('url 为空的 dandan-compat 源回落到 DANMAKU_INTERNAL_URL', () => {
    delete process.env.DEFAULT_DANMAKU_API_URL;
    process.env.DANMAKU_INTERNAL_URL = 'http://danmu-api:9321';
    seedProviders([{ id: 'dandan-compat', url: '' }]);
    const providers = getEffectiveDanmakuProviders();
    expect(providers.find((p) => p.id === 'dandan-compat')?.url).toBe('http://danmu-api:9321');
  });

  it('DEFAULT_DANMAKU_API_URL 优先级高于 DANMAKU_INTERNAL_URL', () => {
    process.env.DANMAKU_INTERNAL_URL = 'http://danmu-api:9321';
    process.env.DEFAULT_DANMAKU_API_URL = 'https://danmu.example.com';
    expect(getFallbackDanmakuApiUrl()).toBe('https://danmu.example.com');
    seedProviders([{ id: 'dandan-compat', url: '' }]);
    expect(getEffectiveDanmakuProviders().find((p) => p.id === 'dandan-compat')?.url).toBe(
      'https://danmu.example.com'
    );
    delete process.env.DEFAULT_DANMAKU_API_URL;
  });

  it('已显式填写地址的源不被回落覆盖', () => {
    process.env.DANMAKU_INTERNAL_URL = 'http://danmu-api:9321';
    seedProviders([{ id: 'dandan-compat', url: 'https://my-own.example.com' }]);
    expect(getEffectiveDanmakuProviders().find((p) => p.id === 'dandan-compat')?.url).toBe(
      'https://my-own.example.com'
    );
  });

  it('回落地址属于运行环境事实，不写回持久化文件', () => {
    process.env.DANMAKU_INTERNAL_URL = 'http://danmu-api:9321';
    seedProviders([{ id: 'dandan-compat', url: '' }]);
    // 强制落盘一次，确保存储文件确实存在（内容与默认值相同时 updateServerStore 会跳过写盘）
    updateServerStore((draft) => {
      draft.siteConfig.footerText = 'dm-fallback-test';
    });
    getEffectiveDanmakuProviders();
    expect(fs.readFileSync(storePath(), 'utf8')).not.toContain('http://danmu-api:9321');
    // 再从磁盘冷读一次，存储里的原始值仍然是空
    resetServerStoreCache();
    expect(readServerStore().danmakuConfig.providers.find((p) => p.id === 'dandan-compat')?.url).toBe('');
  });

  it('非 http(s) 的回落值被忽略', () => {
    process.env.DANMAKU_INTERNAL_URL = 'file:///etc/passwd';
    delete process.env.DEFAULT_DANMAKU_API_URL;
    expect(getFallbackDanmakuApiUrl()).toBe('');
    delete process.env.DANMAKU_INTERNAL_URL;
  });
});

describe('updateServerStore 落盘优化', () => {
  const storePath = () => path.join(tempRoot, 'libretv-store.json');

  it('updater 未修改任何数据时不重写 store 文件', () => {
    updateServerStore((draft) => {
      draft.siteConfig.siteName = '已修改';
    });
    const before = fs.readFileSync(storePath(), 'utf8');

    // 纯读取型 updater：不应触发写盘（mtime 与内容都保持原样）
    updateServerStore((draft) => draft.siteConfig.siteName);
    const after = fs.readFileSync(storePath(), 'utf8');
    expect(after).toBe(before);
  });

  it('structuredClone 深拷贝：修改 draft 不会污染内存缓存中的原对象', () => {
    const before = readServerStore();
    updateServerStore((draft) => {
      draft.siteConfig.siteName = '新名字';
      draft.siteConfig.footerText = '页脚';
    });
    // 旧实现用 JSON 深拷贝语义一致；这里确保返回值与新缓存都指向修改后的值
    expect(readServerStore().siteConfig.siteName).toBe('新名字');
    // 原对象是快照引用，不应被原地改写（缓存已替换为新对象）
    expect(before.siteConfig.siteName).toBe('LibreTV');
  });
});
