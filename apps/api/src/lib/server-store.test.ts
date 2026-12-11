import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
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

describe('C-02 store 落盘加固', () => {
  const storePath = () => path.join(tempRoot, 'libretv-store.json');

  /** 列出目录下的临时文件，用于断言「无 .tmp 残留」 */
  const tmpFiles = () =>
    fs.readdirSync(tempRoot).filter((name) => name.endsWith('.tmp'));
  /** 列出损坏备份文件 */
  const corruptBackups = () =>
    fs.readdirSync(tempRoot).filter((name) => name.includes('.corrupt.'));

  beforeEach(() => {
    // 每个用例从干净目录开始：清掉落盘文件与上一轮的备份
    for (const name of fs.readdirSync(tempRoot)) {
      fs.rmSync(path.join(tempRoot, name), { force: true, recursive: true });
    }
    resetServerStoreCache();
  });

  describe('损坏文件保护', () => {
    it('JSON 语法损坏时备份原文件、保留原始字节，并以默认配置继续服务', () => {
      const brokenText = '{ this is not valid json ::: ';
      fs.writeFileSync(storePath(), brokenText, 'utf8');
      resetServerStoreCache();

      const store = readServerStore();

      // 1) 服务没有因单文件损坏彻底 500，仍返回可用的默认配置
      expect(store.siteConfig.siteName).toBe('LibreTV');
      expect(Array.isArray(store.sources)).toBe(true);

      // 2) 原始损坏文件仍完整躺在原路径（没有被默认配置覆盖）
      expect(fs.readFileSync(storePath(), 'utf8')).toBe(brokenText);

      // 3) 生成了 .corrupt.<ts>.<8位> 备份，且内容与原始损坏字节逐字一致
      const backups = corruptBackups();
      expect(backups).toHaveLength(1);
      expect(backups[0]).toMatch(/^libretv-store\.json\.corrupt\.\d+\.[0-9a-f]{8}$/);
      expect(fs.readFileSync(path.join(tempRoot, backups[0]), 'utf8')).toBe(brokenText);
    });

    it('顶层解析成数组时同样视为损坏并备份', () => {
      const brokenText = '[1,2,3]';
      fs.writeFileSync(storePath(), brokenText, 'utf8');
      resetServerStoreCache();

      const store = readServerStore();

      expect(store.siteConfig.siteName).toBe('LibreTV');
      expect(corruptBackups()).toHaveLength(1);
      expect(fs.readFileSync(path.join(tempRoot, corruptBackups()[0]), 'utf8')).toBe(brokenText);
    });

    it('顶层解析成 null / 字符串 / 数字等非普通对象时也视为损坏', () => {
      for (const brokenText of ['null', '"a string"', '42', 'true']) {
        for (const name of fs.readdirSync(tempRoot)) {
          fs.rmSync(path.join(tempRoot, name), { force: true, recursive: true });
        }
        fs.writeFileSync(storePath(), brokenText, 'utf8');
        resetServerStoreCache();

        const store = readServerStore();
        expect(store.siteConfig.siteName).toBe('LibreTV');
        expect(corruptBackups()).toHaveLength(1);
        // 原文件未被覆写
        expect(fs.readFileSync(storePath(), 'utf8')).toBe(brokenText);
      }
    });

    it('损坏后首次写盘不会覆盖原文件（原文件已被备份保全）', () => {
      const brokenText = 'not-json-at-all';
      fs.writeFileSync(storePath(), brokenText, 'utf8');
      resetServerStoreCache();
      readServerStore();

      // 备份已拿到原始内容；此时正常更新一次，落盘文件才被合法内容替换
      updateServerStore((draft) => {
        draft.siteConfig.siteName = '恢复后';
      });

      expect(readServerStore().siteConfig.siteName).toBe('恢复后');
      const backup = corruptBackups()[0];
      expect(fs.readFileSync(path.join(tempRoot, backup), 'utf8')).toBe(brokenText);
    });

    it('文件不存在时返回默认配置且不产生任何 .corrupt 备份', () => {
      expect(fs.existsSync(storePath())).toBe(false);
      const store = readServerStore();
      expect(store.siteConfig.siteName).toBe('LibreTV');
      expect(corruptBackups()).toHaveLength(0);
    });

    it('备份失败时抛出错误，阻止后续覆盖原文件', () => {
      const brokenText = '{bad json';
      fs.writeFileSync(storePath(), brokenText, 'utf8');
      resetServerStoreCache();

      // 让 copyFileSync 失败：模拟磁盘满 / 权限异常
      const spy = vi.spyOn(fs, 'copyFileSync').mockImplementation(() => {
        throw Object.assign(new Error('ENOSPC: no space left on device'), { code: 'ENOSPC' });
      });
      const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

      try {
        expect(() => readServerStore()).toThrow(/ENOSPC/);
        // 原文件必须原封不动
        expect(fs.readFileSync(storePath(), 'utf8')).toBe(brokenText);
        // 且确实打了告警日志
        expect(errSpy).toHaveBeenCalled();
      } finally {
        spy.mockRestore();
        errSpy.mockRestore();
      }
    });
  });

  describe('并发落盘防临时文件冲突', () => {
    it('连续多次紧邻调用 updateServerStore，不残留 .tmp 且最终内容正确', () => {
      for (let i = 1; i <= 20; i++) {
        updateServerStore((draft) => {
          draft.siteConfig.siteName = `站点-${i}`;
        });
        // 每一轮落盘后都不该留下临时文件
        expect(tmpFiles()).toEqual([]);
      }
      expect(readServerStore().siteConfig.siteName).toBe('站点-20');
      // 落盘文件仍是合法 JSON
      expect(() => JSON.parse(fs.readFileSync(storePath(), 'utf8'))).not.toThrow();
    });

    it('同一毫秒内多次落盘使用互不相同的临时文件名（含 uuid）', () => {
      // writeServerStore 是纯同步的，顺序调用时上一次 rename 已经把 tmp 移走，
      // 即便tmp 同名也不会当场冲突——所以这里不能靠「跑完看有没有报错」来验证，
      // 必须直接观察每次落盘实际使用的临时路径。
      // 固定 Date.now 与 pid 后，只有 uuid 能保证路径唯一。
      const fixed = 1_700_000_000_000;
      const nowSpy = vi.spyOn(Date, 'now').mockReturnValue(fixed);
      const tmpPaths: string[] = [];
      const realWrite = fs.writeFileSync.bind(fs);
      const writeSpy = vi
        .spyOn(fs, 'writeFileSync')
        .mockImplementation(((file: fs.PathOrFileDescriptor, data: string, ...rest: unknown[]) => {
          tmpPaths.push(String(file));
          return (realWrite as (...a: unknown[]) => void)(file, data, ...rest);
        }) as unknown as typeof fs.writeFileSync);

      try {
        for (let i = 1; i <= 4; i++) {
          updateServerStore((draft) => {
            draft.siteConfig.footerText = `页脚-${i}`;
          });
        }
      } finally {
        writeSpy.mockRestore();
        nowSpy.mockRestore();
      }

      // 4 次落盘 = 4 个临时文件路径
      expect(tmpPaths).toHaveLength(4);
      // 全部是同毫秒、同 pid 的 .tmp，但路径必须互不相同
      expect(new Set(tmpPaths).size).toBe(4);
      for (const p of tmpPaths) {
        expect(p).toMatch(/libretv-store\.json\.\d+\.1700000000000\.[0-9a-f-]{36}\.tmp$/);
      }
      // 落盘结束后不残留
      expect(tmpFiles()).toEqual([]);
      expect(readServerStore().siteConfig.footerText).toBe('页脚-4');
    });

    it('writeFileSync 失败时清理临时文件并抛出，且不更新内存缓存', () => {
      updateServerStore((draft) => {
        draft.siteConfig.siteName = '写前';
      });
      const cachedBefore = readServerStore();
      expect(cachedBefore.siteConfig.siteName).toBe('写前');

      const spy = vi.spyOn(fs, 'writeFileSync').mockImplementation(() => {
        throw Object.assign(new Error('EACCES: permission denied'), { code: 'EACCES' });
      });
      try {
        expect(() =>
          updateServerStore((draft) => {
            draft.siteConfig.siteName = '写后';
          })
        ).toThrow(/EACCES/);
        // 内存缓存仍是失败前的值，未被污染
        expect(readServerStore().siteConfig.siteName).toBe('写前');
        // 不留 .tmp 垃圾
        expect(tmpFiles()).toEqual([]);
      } finally {
        spy.mockRestore();
      }
    });

    it('renameSync 失败时同样清理临时文件并抛出', () => {
      updateServerStore((draft) => {
        draft.siteConfig.siteName = '改名失败前';
      });
      const spy = vi.spyOn(fs, 'renameSync').mockImplementation(() => {
        throw Object.assign(new Error('EXDEV: cross-device link'), { code: 'EXDEV' });
      });
      try {
        expect(() =>
          updateServerStore((draft) => {
            draft.siteConfig.siteName = '改名失败后';
          })
        ).toThrow(/EXDEV/);
        expect(tmpFiles()).toEqual([]);
        expect(readServerStore().siteConfig.siteName).toBe('改名失败前');
      } finally {
        spy.mockRestore();
      }
    });
  });

  describe('isDeepStrictEqual 变更判定', () => {
    it('纯读取型 updater 不触发写盘（文件内容与 mtime 均不变）', () => {
      updateServerStore((draft) => {
        draft.siteConfig.siteName = '基准';
      });
      const beforeText = fs.readFileSync(storePath(), 'utf8');
      const beforeMtime = fs.statSync(storePath()).mtimeMs;

      // 只读不写
      updateServerStore((draft) => draft.siteConfig.siteName);

      expect(fs.readFileSync(storePath(), 'utf8')).toBe(beforeText);
      expect(fs.statSync(storePath()).mtimeMs).toBe(beforeMtime);
    });

    it('纯读取型 updater 不再产生整库 JSON 字符串（变更判定不做双次 stringify）', () => {
      updateServerStore((draft) => {
        draft.siteConfig.siteName = '抗序列化基准';
      });

      // 直接量变更判定的代价：旧实现对 cloned / current 各做一次整库
      // JSON.stringify，一次纯读取型更新就会多出 2 次全量序列化。
      // 新实现走 isDeepStrictEqual，不应有任何整库 stringify。
      const spy = vi.spyOn(JSON, 'stringify');
      try {
        updateServerStore((draft) => draft.siteConfig.siteName);
        const compareCalls = spy.mock.calls.length;
        expect(compareCalls).toBe(0);
      } finally {
        spy.mockRestore();
      }
    });

    it('有变更时也只序列化一次（仅落盘那一次），不再为比对多序列化两次', () => {
      updateServerStore((draft) => {
        draft.siteConfig.siteName = '写入基准';
      });

      const spy = vi.spyOn(JSON, 'stringify');
      try {
        updateServerStore((draft) => {
          draft.siteConfig.siteName = '真正改动';
        });
        // 恰好 1 次：writeServerStore 内部那一次落盘序列化
        expect(spy.mock.calls.length).toBe(1);
      } finally {
        spy.mockRestore();
      }
    });

    it('把字段改回原值视为无变化，不写盘', () => {
      updateServerStore((draft) => {
        draft.siteConfig.siteName = '原名';
      });
      const beforeMtime = fs.statSync(storePath()).mtimeMs;

      updateServerStore((draft) => {
        draft.siteConfig.siteName = '临时改名';
        draft.siteConfig.siteName = '原名';
      });

      expect(fs.statSync(storePath()).mtimeMs).toBe(beforeMtime);
    });

    it('嵌套字段变化能被检出并落盘', () => {
      updateServerStore((draft) => {
        draft.sourceMonitorConfig.enabled = false;
      });
      const beforeText = fs.readFileSync(storePath(), 'utf8');

      updateServerStore((draft) => {
        draft.sourceMonitorConfig.enabled = true;
      });

      expect(fs.readFileSync(storePath(), 'utf8')).not.toBe(beforeText);
      expect(readServerStore().sourceMonitorConfig.enabled).toBe(true);
    });

    it('数组顺序变化视为有变化并落盘', () => {
      updateServerStore((draft) => {
        draft.sourcesConfigured = true;
        draft.sources = [
          { key: 'a', name: 'A', url: 'https://a.example.com', category: 'general', tags: [], weight: 50, healthScore: 100, enabled: true },
          { key: 'b', name: 'B', url: 'https://b.example.com', category: 'general', tags: [], weight: 50, healthScore: 100, enabled: true },
        ];
      });
      const beforeText = fs.readFileSync(storePath(), 'utf8');

      updateServerStore((draft) => {
        draft.sources = [...draft.sources].reverse();
      });

      // 用内容变化而非 mtime 判定（mtime 精度可能不足以区分紧邻两次写）
      expect(fs.readFileSync(storePath(), 'utf8')).not.toBe(beforeText);
      expect(readServerStore().sources[0].key).toBe('b');
    });
  });
});
