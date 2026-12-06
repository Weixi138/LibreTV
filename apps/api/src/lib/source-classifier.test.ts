import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { classifySources, heuristicClassify, type SourceSample } from './source-classifier';
import { resetServerStoreCache, updateServerStore } from './server-store';

const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'libretv-classifier-test-'));

function sample(overrides: Partial<SourceSample> = {}): SourceSample {
  return {
    key: 'anime-1',
    name: '动漫之家',
    url: 'https://anime.example.com/api.php',
    originalCategory: 'general',
    categories: ['动漫', '番剧', '剧场版', '国漫'],
    titles: ['咒术回战', '间谍过家家', '进击的巨人', '鬼灭之刃'],
    ...overrides,
  };
}

beforeEach(() => {
  process.env.LIBRETV_DATA_DIR = tempRoot;
  process.env.PASSWORD = 'classifier-test-password';
  resetServerStoreCache();
  const file = path.join(tempRoot, 'libretv-store.json');
  if (fs.existsSync(file)) fs.unlinkSync(file);
});

afterAll(() => {
  delete process.env.LIBRETV_DATA_DIR;
  delete process.env.PASSWORD;
  resetServerStoreCache();
  fs.rmSync(tempRoot, { recursive: true, force: true });
});

describe('heuristicClassify', () => {
  it('动漫词频占优时识别为动漫源', () => {
    const result = heuristicClassify(sample());
    expect(result.category).toBe('anime');
    expect(result.source).toBe('heuristic');
    expect(result.confidence).toBeGreaterThan(50);
  });

  it('短剧、综艺纪录片与影视词频分别识别', () => {
    expect(heuristicClassify(sample({ categories: ['短剧', '微短剧'], titles: ['闪婚老公', '重生短剧'] })).category).toBe('short');
    expect(heuristicClassify(sample({ categories: ['大陆综艺', '纪录片'], titles: ['自然探索', '访谈'] })).category).toBe('variety_doc');
    expect(heuristicClassify(sample({ categories: ['电影', '国产剧'], titles: ['动作片合集'] })).category).toBe('movie_tv');
  });

  it('私有库特征优先识别，其余归为综合源', () => {
    expect(heuristicClassify(sample({ name: '家庭 Alist 影视库' })).category).toBe('private');
    expect(heuristicClassify(sample({ categories: [], titles: [] })).category).toBe('general');
  });
});

describe('classifySources', () => {
  it('并发拉取分类表与样本，AI 不可用时自动降级并支持一键写入', async () => {
    updateServerStore((draft) => {
      draft.sourcesConfigured = true;
      draft.sources = [
        {
          key: 'anime-1',
          name: '动漫之家',
          url: 'https://anime.example.com/api.php',
          category: 'general',
          tags: [],
          weight: 50,
          healthScore: 100,
          enabled: true,
        },
      ];
    });

    const fetchJson = async (url: string) => {
      if (url.includes('ac=list')) {
        return { class: [{ type_name: '动漫' }, { type_name: '番剧' }] };
      }
      return { list: [{ vod_name: '进击的巨人' }, { vod_name: '间谍过家家' }] };
    };

    const preview = await classifySources(undefined, {
      fetchJson,
      useAi: false,
    });
    expect(preview).toHaveLength(1);
    expect(preview[0].category).toBe('anime');
    expect(preview[0].source).toBe('heuristic');
    expect(preview[0].originalCategory).toBe('general');

    await classifySources(undefined, { fetchJson, useAi: false, apply: true });
    const saved = updateServerStore((draft) => draft.sources[0]).result;
    expect(saved.category).toBe('anime');
    expect(saved.aiClassified).toBe(true);
    expect(saved.aiConfidence).toBeGreaterThan(0);
  });

  it('AI 输出合法时优先采用 AI 结果', async () => {
    updateServerStore((draft) => {
      draft.sourcesConfigured = true;
      draft.sources = [
        {
          key: 'anime-1',
          name: '动漫之家',
          url: 'https://anime.example.com/api.php',
          category: 'general',
          tags: [],
          weight: 50,
          healthScore: 100,
          enabled: true,
        },
      ];
    });
    const suggestions = await classifySources(['anime-1'], {
      fetchJson: async () => ({ class: [], list: [] }),
      aiClassify: async () => ({
        category: 'variety_doc',
        confidence: 88,
        tags: ['综艺'],
        summary: '样本以综艺为主',
        source: 'ai',
      }),
    });
    expect(suggestions[0].category).toBe('variety_doc');
    expect(suggestions[0].source).toBe('ai');
  });
});
