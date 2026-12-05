import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { buildRelayEndpoint, fetchRelayModels, normalizeRelayBaseUrl, proxyAiChat } from './ai-relay';
import { resetServerStoreCache, updateServerStore } from './server-store';

const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'libretv-ai-test-'));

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
  resetServerStoreCache();
  fs.rmSync(tempRoot, { recursive: true, force: true });
});

describe('ai-relay', () => {
  it('正确拼接 OpenAI 兼容端点 URL', () => {
    expect(normalizeRelayBaseUrl('https://api.example.com/v1/ ')).toBe('https://api.example.com/v1');
    expect(buildRelayEndpoint('https://api.example.com/v1/', '/models')).toBe('https://api.example.com/v1/models');
    expect(buildRelayEndpoint('https://api.example.com/v1', '/chat/completions')).toBe(
      'https://api.example.com/v1/chat/completions'
    );
  });

  it('SSRF 防护拦截内网/回环中转站地址', async () => {
    const res1 = await fetchRelayModels('http://127.0.0.1:8080/v1', 'sk-test');
    expect(res1.ok).toBe(false);
    expect(res1.error).toContain('公网');

    const res2 = await proxyAiChat({
      userId: 'admin',
      role: 'admin',
      messages: [{ role: 'user', content: 'hi' }],
      customRelay: {
        baseUrl: 'http://169.254.169.254/v1',
        apiKey: 'sk-test',
      },
    });
    expect(res2.ok).toBe(false);
    if (!res2.ok) {
      expect(res2.status).toBe(400);
    }
  });

  it('禁止成员自带 Key 时返回 403', async () => {
    updateServerStore((draft) => {
      draft.aiPolicy.allowMemberOwnKey = false;
    });
    const res = await proxyAiChat({
      userId: 'member-1',
      role: 'member',
      messages: [{ role: 'user', content: 'hi' }],
      customRelay: {
        baseUrl: 'https://api.openai.com/v1',
        apiKey: 'sk-test',
      },
    });
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.status).toBe(403);
    }
  });
});
