import crypto from 'node:crypto';

/**
 * 轻量「一起看」同步放映室（服务端内存实现）。
 *
 * - 房间只存在于当前 Node 进程内，单实例部署足够；重启即清空，符合「轻量」定位。
 * - 房主用 create 返回的 hostKey 才能写播放状态，成员只能聊天/加入。
 * - 每次状态变更 seq+1 并广播；房间 6 小时无活动自动回收。
 * - 所有对外输入都在 normalize 阶段夹紧长度与数值，避免内存被脏数据撑爆。
 */

export interface PartyState {
  title: string;
  sourceKey: string;
  vodId: string;
  index: number;
  position: number;
  playing: boolean;
  updatedAt: number;
  seq: number;
}

export interface PartyStateInput {
  title?: string;
  sourceKey: string;
  vodId?: string;
  index?: number;
  position?: number;
  playing?: boolean;
}

export interface PartyMember {
  id: string;
  name: string;
  joinedAt: number;
  lastSeen: number;
}

export interface PartyMessage {
  id: string;
  memberId: string;
  name: string;
  text: string;
  at: number;
}

export interface PartyRoomSnapshot {
  id: string;
  hostName: string;
  createdAt: number;
  expiresAt: number;
  state: PartyState;
  members: Array<Pick<PartyMember, 'id' | 'name'>>;
  messages: PartyMessage[];
}

export type PartyEvent =
  | { type: 'snapshot'; room: PartyRoomSnapshot }
  | { type: 'state'; state: PartyState; by: string }
  | { type: 'chat'; message: PartyMessage }
  | { type: 'presence'; members: Array<Pick<PartyMember, 'id' | 'name'>> };

export type PartySubscriber = (event: PartyEvent) => void;

export const PARTY_ROOM_TTL_MS = 6 * 60 * 60 * 1000;
export const PARTY_MAX_MESSAGES = 50;
const MAX_TITLE = 200;
const MAX_ID = 200;
const MAX_MESSAGE = 200;
const MAX_MEMBERS = 50;

const clampInt = (value: unknown, fallback: number, min: number, max: number): number => {
  const n = typeof value === 'number' ? value : parseInt(String(value ?? ''), 10);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.floor(n)));
};

const textOf = (value: unknown, max: number): string =>
  typeof value === 'string' ? value.trim().slice(0, max) : '';

/** 校验并夹紧客户端提交的播放状态；sourceKey 为空视为无效 */
export function normalizePartyState(input: PartyStateInput, now = Date.now()): PartyState {
  const sourceKey = textOf(input.sourceKey, MAX_ID);
  if (!sourceKey) throw new Error('缺少片源信息');
  return {
    title: textOf(input.title, MAX_TITLE) || '一起看',
    sourceKey,
    vodId: textOf(input.vodId, MAX_ID),
    index: clampInt(input.index, 0, 0, 99999),
    position: clampInt(input.position, 0, 0, 7 * 24 * 60 * 60),
    playing: Boolean(input.playing),
    updatedAt: now,
    seq: 0,
  };
}

function randomId(length: number): string {
  return crypto.randomBytes(Math.ceil(length * 0.75)).toString('base64url').slice(0, length);
}

export class PartyRoom {
  readonly id: string;
  readonly hostKey: string;
  readonly hostName: string;
  readonly createdAt: number;
  expiresAt: number;
  state: PartyState;
  readonly members = new Map<string, PartyMember>();
  readonly messages: PartyMessage[] = [];
  private subscribers = new Set<PartySubscriber>();
  private seq = 0;

  constructor(input: { id?: string; hostName: string; state: PartyStateInput; now?: number }) {
    const now = input.now ?? Date.now();
    this.id = input.id || randomId(10);
    this.hostKey = randomId(24);
    this.hostName = textOf(input.hostName, 60) || '房主';
    this.createdAt = now;
    this.expiresAt = now + PARTY_ROOM_TTL_MS;
    this.state = { ...normalizePartyState(input.state, now), seq: 0 };
  }

  get isExpired(): boolean {
    return Date.now() > this.expiresAt;
  }

  touch(): void {
    this.expiresAt = Date.now() + PARTY_ROOM_TTL_MS;
  }

  snapshot(): PartyRoomSnapshot {
    return {
      id: this.id,
      hostName: this.hostName,
      createdAt: this.createdAt,
      expiresAt: this.expiresAt,
      state: { ...this.state },
      members: [...this.members.values()].map((m) => ({ id: m.id, name: m.name })),
      messages: this.messages.slice(-PARTY_MAX_MESSAGES),
    };
  }

  join(name: string): PartyMember {
    if (this.members.size >= MAX_MEMBERS) throw new Error('房间人数已满');
    const now = Date.now();
    const member: PartyMember = {
      id: randomId(12),
      name: textOf(name, 40) || `观众${this.members.size + 1}`,
      joinedAt: now,
      lastSeen: now,
    };
    this.members.set(member.id, member);
    this.touch();
    this.broadcast({ type: 'presence', members: [...this.members.values()].map((m) => ({ id: m.id, name: m.name })) });
    return member;
  }

  leave(memberId: string): void {
    if (!this.members.delete(memberId)) return;
    this.broadcast({ type: 'presence', members: [...this.members.values()].map((m) => ({ id: m.id, name: m.name })) });
  }

  subscribe(subscriber: PartySubscriber): () => void {
    this.subscribers.add(subscriber);
    this.touch();
    return () => {
      this.subscribers.delete(subscriber);
    };
  }

  /** 房主更新播放状态；hostKey 不匹配返回 null */
  updateState(hostKey: string, input: PartyStateInput): PartyState | null {
    if (hostKey !== this.hostKey) return null;
    const next = normalizePartyState(input, Date.now());
    this.seq += 1;
    this.state = { ...next, seq: this.seq };
    this.touch();
    this.broadcast({ type: 'state', state: { ...this.state }, by: this.hostName });
    return this.state;
  }

  /** 成员发消息；文本去空白并截断，空消息忽略 */
  addMessage(memberId: string, name: string, text: string): PartyMessage | null {
    const clean = textOf(text, MAX_MESSAGE);
    if (!clean) return null;
    const member = this.members.get(memberId);
    if (member) member.lastSeen = Date.now();
    const message: PartyMessage = {
      id: randomId(12),
      memberId,
      name: textOf(name, 40) || member?.name || '观众',
      text: clean,
      at: Date.now(),
    };
    this.messages.push(message);
    if (this.messages.length > PARTY_MAX_MESSAGES) {
      this.messages.splice(0, this.messages.length - PARTY_MAX_MESSAGES);
    }
    this.touch();
    this.broadcast({ type: 'chat', message });
    return message;
  }

  private broadcast(event: PartyEvent): void {
    for (const subscriber of [...this.subscribers]) {
      try {
        subscriber(event);
      } catch {
        this.subscribers.delete(subscriber);
      }
    }
  }
}

export class PartyRateLimiter {
  private buckets = new Map<string, { count: number; resetAt: number }>();
  private now: () => number;

  constructor(now: () => number = Date.now) {
    this.now = now;
  }

  allow(key: string, limit: number, windowMs: number): boolean {
    const now = this.now();
    const bucket = this.buckets.get(key);
    if (!bucket || now >= bucket.resetAt) {
      this.buckets.set(key, { count: 1, resetAt: now + windowMs });
      return true;
    }
    if (bucket.count >= limit) return false;
    bucket.count += 1;
    return true;
  }

  reset(): void {
    this.buckets.clear();
  }
}

export class PartyStore {
  private rooms = new Map<string, PartyRoom>();
  private cleanupTimer: ReturnType<typeof setInterval> | null = null;

  create(input: { hostName: string; state: PartyStateInput }): { room: PartyRoom; hostKey: string } {
    const room = new PartyRoom(input);
    this.rooms.set(room.id, room);
    return { room, hostKey: room.hostKey };
  }

  get(roomId: string): PartyRoom | undefined {
    const room = this.rooms.get(roomId);
    if (!room) return undefined;
    if (Date.now() > room.expiresAt) {
      this.rooms.delete(roomId);
      return undefined;
    }
    return room;
  }

  /** 清理过期房间；返回清理数量，便于测试与运维观测 */
  purgeExpired(now = Date.now()): number {
    let removed = 0;
    for (const [id, room] of this.rooms) {
      if (now > room.expiresAt) {
        this.rooms.delete(id);
        removed += 1;
      }
    }
    return removed;
  }

  startCleanup(intervalMs = 5 * 60 * 1000): void {
    if (this.cleanupTimer) return;
    this.cleanupTimer = setInterval(() => this.purgeExpired(), intervalMs);
    if (typeof this.cleanupTimer.unref === 'function') this.cleanupTimer.unref();
  }

  stopCleanup(): void {
    if (!this.cleanupTimer) return;
    clearInterval(this.cleanupTimer);
    this.cleanupTimer = null;
  }

  get size(): number {
    return this.rooms.size;
  }
}

const globalForParty = globalThis as unknown as { __libretvPartyStore?: PartyStore };
export const partyStore: PartyStore = globalForParty.__libretvPartyStore ?? new PartyStore();
partyStore.startCleanup();
if (process.env.NODE_ENV !== 'production') globalForParty.__libretvPartyStore = partyStore;
