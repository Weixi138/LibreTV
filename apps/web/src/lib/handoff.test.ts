import { describe, expect, it } from 'vitest';
import {
  buildCompactHandoffUrl,
  buildHandoffUrl,
  parseHandoffUrl,
} from './handoff';

const ORIGIN = 'https://tv.example.com';

describe('跨屏接力链接编码/解码', () => {
  it('完整链接包含片源、集数、精确秒数与标题', () => {
    const url = buildHandoffUrl(ORIGIN, {
      sourceKey: 'src_a',
      vodId: '1001',
      index: 3,
      title: '示例剧',
      sourceUrl: 'https://api.example.com/vod',
      position: 125.9,
    });
    const parsed = parseHandoffUrl(url);
    expect(parsed).toMatchObject({
      sourceKey: 'src_a',
      vodId: '1001',
      index: 3,
      title: '示例剧',
      sourceUrl: 'https://api.example.com/vod',
      position: 125,
    });
  });

  it('紧凑链接不含标题与 sourceUrl，但保留续播定位', () => {
    const url = buildCompactHandoffUrl(ORIGIN, {
      sourceKey: 'src_a',
      vodId: '1001',
      index: 2,
      title: '不该出现',
      position: 42,
    });
    expect(url).not.toContain('不该出现');
    const parsed = parseHandoffUrl(url);
    expect(parsed?.index).toBe(2);
    expect(parsed?.position).toBe(42);
    expect(parsed?.title).toBeUndefined();
  });

  it('负数/非数字位置与集数被夹成 0', () => {
    const parsed = parseHandoffUrl(`${ORIGIN}/watch?source=s&index=-3&position=-9`);
    expect(parsed?.index).toBe(0);
    expect(parsed?.position).toBe(0);
  });

  it('房间号随接力链接透传', () => {
    const url = buildHandoffUrl(ORIGIN, { sourceKey: 's', room: 'abc123' });
    expect(parseHandoffUrl(url)?.room).toBe('abc123');
  });

  it('非 /watch 或无 source 的链接返回 null', () => {
    expect(parseHandoffUrl(`${ORIGIN}/live?source=s`)).toBeNull();
    expect(parseHandoffUrl(`${ORIGIN}/watch?id=1`)).toBeNull();
    expect(parseHandoffUrl('not a url', ORIGIN)).toBeNull();
  });

  it('支持相对路径并以给定 base 解析', () => {
    expect(parseHandoffUrl('/watch?source=s&index=1', ORIGIN)?.sourceKey).toBe('s');
  });
});
