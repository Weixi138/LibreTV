import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * 防回退保障：全项目源码严禁出现 Emoji 表情字符。
 * 所有图形符号必须使用 src/components/icon.tsx 的线性 SVG 图标。
 */

const SRC_DIR = path.resolve(__dirname, '..');
// 用 new RegExp 构造，避免测试文件自身包含表情字符被自扫描命中
const EMOJI_RE = new RegExp('\\p{Extended_Pictographic}|\\uFE0F', 'u');

function collectSourceFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (['.legacy', 'node_modules', '.next', 'dist', 'docs'].includes(entry.name)) continue;
      out.push(...collectSourceFiles(full));
    } else if (/\.(ts|tsx)$/.test(entry.name)) {
      out.push(full);
    }
  }
  return out;
}

describe('no emoji in src', () => {
  it('源码中不存在任何 Emoji 表情字符', () => {
    const offenders: string[] = [];
    for (const file of collectSourceFiles(SRC_DIR)) {
      const lines = fs.readFileSync(file, 'utf8').split(/\r?\n/);
      lines.forEach((line, index) => {
        if (EMOJI_RE.test(line)) {
          offenders.push(`${path.relative(SRC_DIR, file)}:${index + 1}: ${line.trim()}`);
        }
      });
    }
    expect(offenders, `发现 Emoji：\n${offenders.join('\n')}`).toEqual([]);
  });
});
