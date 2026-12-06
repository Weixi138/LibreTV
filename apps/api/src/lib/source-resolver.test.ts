import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { resolveServerSources } from './source-resolver';
import { resetServerStoreCache, updateServerStore } from './server-store';

const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'libretv-source-resolver-'));

beforeEach(() => {
  process.env.LIBRETV_DATA_DIR = tempRoot;
  resetServerStoreCache();
  const file = path.join(tempRoot, 'libretv-store.json');
  if (fs.existsSync(file)) fs.unlinkSync(file);
  updateServerStore((draft) => {
    draft.sourcesConfigured = true;
    draft.sources = [
      {
        key: 'registered',
        name: '后台已注册源',
        url: 'https://cms.example.com/api.php',
        category: 'movie_tv',
        tags: [],
        weight: 80,
        healthScore: 95,
        enabled: true,
      },
      {
        key: 'fused',
        name: '已熔断源',
        url: 'https://fused.example.com/api.php',
        category: 'anime',
        tags: [],
        weight: 50,
        healthScore: 10,
        enabled: true,
        autoDisabled: true,
      },
    ];
  });
});

afterAll(() => {
  delete process.env.LIBRETV_DATA_DIR;
  resetServerStoreCache();
  fs.rmSync(tempRoot, { recursive: true, force: true });
});

describe('后台唯一播放源真相源', () => {
  it('只解析后台已注册且未熔断的源', () => {
    const result = resolveServerSources({ sourceKeys: ['registered', 'fused'] });
    expect('error' in result).toBe(false);
    if ('error' in result) return;
    expect(result.sources.map((s) => s.key)).toEqual(['registered']);
    expect(result.legacy).toBe(false);
  });

  it('分类过滤使用服务端分类字段', () => {
    const result = resolveServerSources({ categories: ['anime'] });
    expect('error' in result).toBe(true);
  });

  it('默认拒绝客户端提交的任意外部 URL', () => {
    const result = resolveServerSources({
      sourceKeys: ['unknown'],
      sources: [{ key: 'evil', name: '非法源', url: 'https://evil.example.com/api.php' }],
    });
    expect(result).toEqual({ error: expect.any(String) });
  });

  it('仅后台显式开启 legacy 后才接受客户端源', () => {
    updateServerStore((draft) => {
      draft.legacyAllowClientSources = true;
    });
    const result = resolveServerSources({
      sourceKeys: ['unknown'],
      sources: [{ key: 'legacy', name: '兼容源', url: 'https://legacy.example.com/api.php' }],
    });
    expect('error' in result).toBe(false);
    if ('error' in result) return;
    expect(result.legacy).toBe(true);
    expect(result.sources[0].key).toBe('legacy');
  });
});
