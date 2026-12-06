import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { MAX_VOD_SOURCES, parseSourceListPayload } from '../packages/shared/src/source-list';

/**
 * 防回退保障：docs/sources 下的采集源交付物必须始终能被 LibreTV 自己的订阅解析器吃下。
 *
 * 这两份文件是「设置 → 源管理 → 数据源订阅」和 DEFAULT_SOURCES 的直接输入，
 * 一旦出现非法 url、重复条目、超上限、isAdult 丢失，用户导入就会静默少源。
 */

const DOCS = path.resolve(__dirname, '..', 'docs', 'sources');
const DATE = '2026-12-06';

const listFile = path.join(DOCS, `libretv-sources-${DATE}.json`);
const defaultFile = path.join(DOCS, 'default-sources.txt');

describe('docs/sources 采集源交付物', () => {
  it('完整清单能被 parseSourceListPayload 解析，且条数与文件一致', () => {
    const raw = JSON.parse(fs.readFileSync(listFile, 'utf8'));
    const parsed = parseSourceListPayload(raw);

    expect(parsed.sources.length).toBe(raw.sources.length);
    expect(parsed.sources.length).toBeGreaterThan(0);
    expect(parsed.sources.length).toBeLessThanOrEqual(MAX_VOD_SOURCES);
    // 纯点播清单，不应混入直播源
    expect(parsed.liveSources).toEqual([]);
  });

  it('每条 url 都是 http(s) 且去掉尾部斜杠，无重复', () => {
    const raw = JSON.parse(fs.readFileSync(listFile, 'utf8'));
    const parsed = parseSourceListPayload(raw);

    for (const s of parsed.sources) {
      expect(s.url).toMatch(/^https?:\/\//);
      expect(s.url.endsWith('/')).toBe(false);
      expect(s.name.length).toBeGreaterThan(0);
    }
    expect(new Set(parsed.sources.map((s) => s.url)).size).toBe(parsed.sources.length);
  });

  it('交付物不含任何成人标记源，且剔除名单未回流', () => {
    const raw = JSON.parse(fs.readFileSync(listFile, 'utf8'));
    const parsed = parseSourceListPayload(raw);
    const adultInRaw = raw.sources.filter((s: { isAdult?: boolean }) => s.isAdult === true).length;
    const adultInParsed = parsed.sources.filter((s) => s.isAdult === true).length;

    // 成人源在流水线里被硬剔除，交付物里不该再有 isAdult 标记
    expect(adultInRaw).toBe(0);
    expect(adultInParsed).toBe(0);

    const defaults = JSON.parse(fs.readFileSync(defaultFile, 'utf8')) as { name: string; url: string }[];
    const delivered = new Set(parsed.sources.map((s) => s.url));
    for (const d of defaults) {
      expect(delivered.has(d.url.replace(/\/+$/, ''))).toBe(true);
    }

    // 剔除名单（tools/out/adult-dropped.json）里的 host 不得出现在交付物里
    const droppedFile = path.join(DOCS, 'tools', 'out', 'adult-dropped.json');
    if (fs.existsSync(droppedFile)) {
      const dropped = JSON.parse(fs.readFileSync(droppedFile, 'utf8')) as { name: string; host: string }[];
      expect(dropped.length).toBeGreaterThan(0);
      const deliveredHosts = new Set(parsed.sources.map((s) => new URL(s.url).host));
      for (const d of dropped) {
        expect(deliveredHosts.has(d.host)).toBe(false);
      }
    }
  });

  it('default-sources.txt 是单行合法 JSON，条目全部来自完整清单，且体积可放进环境变量', () => {
    const txt = fs.readFileSync(defaultFile, 'utf8').trim();
    expect(txt.includes('\n')).toBe(false);
    expect(Buffer.byteLength(txt)).toBeLessThan(4096);

    const defaults = JSON.parse(txt) as { name: string; url: string }[];
    expect(Array.isArray(defaults)).toBe(true);
    expect(defaults.length).toBeGreaterThan(0);
    expect(defaults.length).toBeLessThanOrEqual(16);

    const parsed = parseSourceListPayload(JSON.parse(fs.readFileSync(listFile, 'utf8')));
    const known = new Set(parsed.sources.map((s) => s.url));
    for (const d of defaults) {
      expect(known.has(d.url.replace(/\/+$/, ''))).toBe(true);
    }
  });

  it('清单不含 Emoji 与竖线等会破坏表格/日志的字符', () => {
    const raw = fs.readFileSync(listFile, 'utf8');
    const txt = fs.readFileSync(defaultFile, 'utf8');
    const emoji = new RegExp('\\p{Extended_Pictographic}|\\uFE0F', 'u');
    expect(emoji.test(raw)).toBe(false);
    expect(emoji.test(txt)).toBe(false);

    const parsed = parseSourceListPayload(JSON.parse(raw));
    for (const s of parsed.sources) {
      expect(s.name).not.toMatch(/[|｜]/);
      expect(s.name).not.toMatch(/\s{2,}/);
    }
  });
});
