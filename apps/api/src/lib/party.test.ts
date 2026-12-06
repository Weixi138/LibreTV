import { describe, expect, it } from 'vitest';
import {
  PARTY_MAX_MESSAGES,
  PARTY_ROOM_TTL_MS,
  PartyRateLimiter,
  PartyRoom,
  PartyStore,
  normalizePartyState,
} from './party';

const STATE = { sourceKey: 'src_a', vodId: '1001', title: '示例剧', index: 2, position: 30, playing: true };

describe('播放状态校验', () => {
  it('缺失片源直接拒绝', () => {
    expect(() => normalizePartyState({ sourceKey: '' })).toThrow();
  });

  it('数值夹紧、标题截断', () => {
    const state = normalizePartyState({
      sourceKey: 's',
      title: 't'.repeat(300),
      index: -5,
      position: 10 * 24 * 60 * 60,
    });
    expect(state.title.length).toBe(200);
    expect(state.index).toBe(0);
    expect(state.position).toBe(7 * 24 * 60 * 60);
    expect(state.playing).toBe(false);
  });

  it('缺省标题为「一起看」', () => {
    expect(normalizePartyState({ sourceKey: 's' }).title).toBe('一起看');
  });
});

describe('房间同步', () => {
  it('创建后快照含初始状态与房主名', () => {
    const room = new PartyRoom({ hostName: '房主', state: STATE });
    const snapshot = room.snapshot();
    expect(snapshot.state).toMatchObject({ sourceKey: 'src_a', index: 2, position: 30, playing: true });
    expect(snapshot.hostName).toBe('房主');
    expect(room.hostKey.length).toBeGreaterThan(10);
  });

  it('只有正确 hostKey 能更新状态，且 seq 递增并广播', () => {
    const room = new PartyRoom({ hostName: '房主', state: STATE });
    const events: string[] = [];
    room.subscribe((ev) => events.push(ev.type));

    expect(room.updateState('wrong', { sourceKey: 's' })).toBeNull();
    const first = room.updateState(room.hostKey, { sourceKey: 's', position: 10 });
    expect(first?.seq).toBe(1);
    const second = room.updateState(room.hostKey, { sourceKey: 's', position: 20 });
    expect(second?.seq).toBe(2);
    expect(events.filter((t) => t === 'state')).toHaveLength(2);
  });

  it('加入成员触发 presence 广播，成员可在快照中看到', () => {
    const room = new PartyRoom({ hostName: '房主', state: STATE });
    const events: string[] = [];
    room.subscribe((ev) => events.push(ev.type));
    const member = room.join('访客');
    expect(room.snapshot().members.map((m) => m.name)).toContain('访客');
    expect(events).toContain('presence');
    expect(room.members.get(member.id)?.name).toBe('访客');
  });

  it('聊天消息截断并只保留最近 50 条', () => {
    const room = new PartyRoom({ hostName: '房主', state: STATE });
    const member = room.join('访客');
    for (let i = 0; i < PARTY_MAX_MESSAGES + 10; i++) {
      room.addMessage(member.id, '访客', `消息 ${i}`);
    }
    const snapshot = room.snapshot();
    expect(snapshot.messages.length).toBe(PARTY_MAX_MESSAGES);
    expect(snapshot.messages.at(-1)?.text).toBe(`消息 ${PARTY_MAX_MESSAGES + 9}`);
  });

  it('空消息与非成员消息的处理', () => {
    const room = new PartyRoom({ hostName: '房主', state: STATE });
    expect(room.addMessage('ghost', '路人', '   ')).toBeNull();
    // 非成员也能发（SSE 会话本身要求鉴权），但名字为空时回退
    const message = room.addMessage('ghost', '', 'hello');
    expect(message?.name).toBe('观众');
    expect(message?.text).toBe('hello');
  });

  it('超长消息截到 200 字', () => {
    const room = new PartyRoom({ hostName: '房主', state: STATE });
    const message = room.addMessage('m', 'n', 'x'.repeat(300));
    expect(message?.text.length).toBe(200);
  });
});

describe('房间过期与清理', () => {
  it('过期房间被 store 拒绝并删除', () => {
    const store = new PartyStore();
    const { room } = store.create({ hostName: '房主', state: STATE });
    const now = Date.now();
    room.expiresAt = now - 1;
    expect(store.get(room.id)).toBeUndefined();
  });

  it('purgeExpired 返回清理数量', () => {
    const store = new PartyStore();
    const a = store.create({ hostName: 'a', state: STATE }).room;
    const b = store.create({ hostName: 'b', state: STATE }).room;
    a.expiresAt = Date.now() - 1;
    expect(store.purgeExpired()).toBe(1);
    expect(store.get(b.id)).toBeDefined();
  });

  it('TTL 为 6 小时', () => {
    expect(PARTY_ROOM_TTL_MS).toBe(6 * 60 * 60 * 1000);
  });
});

describe('限流器', () => {
  it('窗口内超过上限即拒绝，窗口结束恢复', () => {
    let now = 1000;
    const limiter = new PartyRateLimiter(() => now);
    expect(limiter.allow('k', 2, 60_000)).toBe(true);
    expect(limiter.allow('k', 2, 60_000)).toBe(true);
    expect(limiter.allow('k', 2, 60_000)).toBe(false);
    now += 60_000;
    expect(limiter.allow('k', 2, 60_000)).toBe(true);
  });

  it('不同 key 互不影响，reset 清空', () => {
    const limiter = new PartyRateLimiter(() => 1000);
    expect(limiter.allow('a', 1, 1000)).toBe(true);
    expect(limiter.allow('a', 1, 1000)).toBe(false);
    expect(limiter.allow('b', 1, 1000)).toBe(true);
    limiter.reset();
    expect(limiter.allow('a', 1, 1000)).toBe(true);
  });
});
