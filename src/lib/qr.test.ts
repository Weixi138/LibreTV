import { describe, expect, it } from 'vitest';
import { renderQrSvg } from './qr';

/**
 * 二维码渲染冒烟测试：不引入解码库，只验证版本选择、SVG 结构与
 * 关键功能性模块（定位图案 / 静区 / 尺寸）存在。解码正确性由实际扫码验证。
 */

const countModules = (svg: string) => (svg.match(/M\d+,\d+h1v1h-1z/g) || []).length;

describe('renderQrSvg', () => {
  it('短文本输出带静区的完整 SVG', () => {
    const svg = renderQrSvg('hello');
    expect(svg).toContain('<svg');
    expect(svg).toContain('viewBox');
    expect(svg).toContain('<path');
    expect(svg).toContain('shape-rendering="crispEdges"');
  });

  it('长度增长时选择更大版本（模块数增加）', () => {
    const small = renderQrSvg('a');
    const large = renderQrSvg('x'.repeat(120));
    expect(countModules(large!)).toBeGreaterThan(countModules(small!));
  });

  it('超出容量返回 null（调用方降级为复制链接）', () => {
    expect(renderQrSvg('x'.repeat(500))).toBeNull();
  });

  it('空文本返回 null', () => {
    expect(renderQrSvg('')).toBeNull();
  });

  it('自定义前景/背景色生效，viewBox 包含静区', () => {
    const svg = renderQrSvg('https://tv.example.com/watch?source=s&id=1', {
      margin: 2,
      dark: '#000000',
      light: '#F8F9FB',
    });
    expect(svg).toContain('fill="#000000"');
    expect(svg).toContain('fill="#F8F9FB"');
    // 版本 3（29×29）+ 2 倍静区 = 33
    expect(svg).toContain('viewBox="0 0 33 33"');
  });

  it('中文内容按 UTF-8 字节计长仍可编码', () => {
    const svg = renderQrSvg('接力观看：示例剧 第3集');
    expect(svg).not.toBeNull();
    expect(svg).toContain('<path');
  });
});
