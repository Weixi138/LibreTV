import { describe, expect, it } from 'vitest';
import {
  buildMultiSlots,
  findBackupChannels,
  normalizeChannelName,
  type BackupChannel,
} from './live-fallback';

const ch = (patch: Partial<BackupChannel>): BackupChannel => ({
  id: patch.id || patch.url || 'id',
  name: patch.name || '频道',
  url: patch.url || 'https://a/1.m3u8',
  ...patch,
});

describe('频道名归一化', () => {
  it('去掉高清/线路等噪声与分隔符', () => {
    expect(normalizeChannelName('CCTV-1 高清')).toBe('cctv1');
    expect(normalizeChannelName('CCTV1')).toBe('cctv1');
    expect(normalizeChannelName('湖南卫视·备用 HD')).toBe('湖南卫视');
    expect(normalizeChannelName('')).toBe('');
  });
});

describe('同名备源匹配', () => {
  const channels = [
    ch({ url: 'u1', name: 'CCTV-1 高清', tvgId: 'cctv1' }),
    ch({ url: 'u2', name: 'CCTV1', tvgId: 'cctv1' }),
    ch({ url: 'u3', name: 'CCTV-2 高清', tvgId: 'cctv2' }),
    ch({ url: 'u4', name: 'CCTV-1 备用', rawName: 'CCTV-1' }),
  ];

  it('排除当前地址与已尝试地址，优先精确同名', () => {
    const current = ch({ url: 'u1', name: 'CCTV-1 高清', tvgId: 'cctv1' });
    const backups = findBackupChannels(current, channels, ['u1']);
    // u2 / u4 归一化后都与当前同名，按原列表顺序返回
    expect(backups.map((b) => b.url)).toEqual(['u2', 'u4']);
  });

  it('tvg-id 相同也可作为备源（跨订阅）', () => {
    const current = ch({ url: 'x', name: '未知命名', tvgId: 'cctv2' });
    expect(findBackupChannels(current, channels, ['x'])[0]?.url).toBe('u3');
  });

  it('没有命中返回空数组', () => {
    expect(findBackupChannels(ch({ url: 'x', name: '无关频道' }), channels, ['x'])).toEqual([]);
  });

  it('当前频道缺失时返回空数组', () => {
    expect(findBackupChannels(undefined, channels)).toEqual([]);
  });
});

describe('多屏槽位分配', () => {
  const channels = [
    ch({ url: 'u1', name: 'A' }),
    ch({ url: 'u2', name: 'B' }),
    ch({ url: 'u3', name: 'C' }),
    ch({ url: 'u4', name: 'D' }),
  ];
  const current = ch({ url: 'u2', name: 'B' });

  it('第 0 槽固定当前频道，其余补不同地址', () => {
    expect(buildMultiSlots(current, channels, 4).map((s) => s?.url)).toEqual(['u2', 'u1', 'u3', 'u4']);
  });

  it('2 分屏只取两个不同地址', () => {
    expect(buildMultiSlots(current, channels, 2).map((s) => s?.url)).toEqual(['u2', 'u1']);
  });

  it('频道不足时留空槽', () => {
    const slots = buildMultiSlots(current, [current], 4);
    expect(slots).toHaveLength(4);
    expect(slots.slice(1).every((s) => s === undefined)).toBe(true);
  });

  it('当前频道缺失也能分配', () => {
    // 第 0 槽永远保留当前（缺失即空），其余槽才补频道
    expect(buildMultiSlots(undefined, channels, 2).map((s) => s?.url)).toEqual([undefined, 'u1']);
  });
});
