import { describe, expect, it } from 'vitest';
import {
  cuesToVtt,
  detectAndDecodeSubtitle,
  findActiveCues,
  getCueDisplayLines,
  parseSubtitle,
} from './subtitle';

describe('subtitle encoding detection & parsing', () => {
  it('decodes UTF-8 BOM and plain UTF-8 cleanly', () => {
    const utf8Bytes = new TextEncoder().encode('1\n00:00:01,000 --> 00:00:03,000\n往前看，别回头\n');
    const bomBytes = new Uint8Array([0xef, 0xbb, 0xbf, ...utf8Bytes]);
    const res = detectAndDecodeSubtitle(bomBytes);
    expect(res.encoding).toBe('utf-8');
    expect(res.text).toContain('往前看，别回头');
  });

  it('detects GB18030 Chinese bytes without mojibake', () => {
    // "你好世界" in GBK/GB18030: C4 E3 BA C3 CA C0 BD E7
    const gbBytes = new Uint8Array([0xc4, 0xe3, 0xba, 0xc3, 0xca, 0xc0, 0xbd, 0xe7]);
    const res = detectAndDecodeSubtitle(gbBytes);
    expect(res.encoding).toBe('gb18030');
    expect(res.text).toBe('你好世界');
  });

  it('detects Shift-JIS Japanese kana bytes', () => {
    // "こんにちは" in Shift-JIS: 82 B1 82 F1 82 C9 82 BF 82 CD
    const sjisBytes = new Uint8Array([0x82, 0xb1, 0x82, 0xf1, 0x82, 0xc9, 0x82, 0xbf, 0x82, 0xcd]);
    const res = detectAndDecodeSubtitle(sjisBytes);
    expect(res.encoding).toBe('shift-jis');
    expect(res.text).toBe('こんにちは');
  });

  it('parses SRT, VTT, and ASS formats into sorted cues', () => {
    const srt = `1\n00:00:02,500 --> 00:00:05,000\n<b>你好</b>\nHello\n\n2\n00:00:01,000 --> 00:00:02,000\n开场`;
    const srtCues = parseSubtitle(srt);
    expect(srtCues).toHaveLength(2);
    expect(srtCues[0].text).toBe('开场');
    expect(srtCues[1].text).toBe('你好\nHello');

    const vtt = `WEBVTT\n\n00:10.500 --> 00:12.000\nVTT Line`;
    const vttCues = parseSubtitle(vtt);
    expect(vttCues).toHaveLength(1);
    expect(vttCues[0]).toMatchObject({ start: 10.5, end: 12, text: 'VTT Line' });

    const ass = `[Script Info]\nTitle: Demo\n[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\nDialogue: 0,0:00:05.00,0:00:08.50,Default,,0,0,0,,{\\pos(100,200)}第一行\\NSecond Line`;
    const assCues = parseSubtitle(ass);
    expect(assCues).toHaveLength(1);
    expect(assCues[0]).toMatchObject({ start: 5, end: 8.5, text: '第一行\nSecond Line' });
  });

  it('converts cues to WebVTT with ±0.5s offset and language mode filtering', () => {
    const cues = [
      { start: 10, end: 12, text: 'Look forward', translated: '往前看' },
    ];
    expect(getCueDisplayLines(cues[0], 'bilingual')).toEqual(['往前看', 'Look forward']);
    expect(getCueDisplayLines(cues[0], 'zh')).toEqual(['往前看']);
    expect(getCueDisplayLines(cues[0], 'en')).toEqual(['Look forward']);

    const vtt = cuesToVtt(cues, -0.5, 'bilingual');
    expect(vtt).toContain('WEBVTT');
    expect(vtt).toContain('00:00:09.500 --> 00:00:11.500');
    expect(vtt).toContain('往前看\nLook forward');

    expect(findActiveCues(cues, 9.6, -0.5)).toHaveLength(1);
    expect(findActiveCues(cues, 9.0, -0.5)).toHaveLength(0);
  });
});
