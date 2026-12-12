'use client';

import { useEffect, useState } from 'react';
import { apiPath } from './client-api';
import type { PartyEvent, PartyMessage, PartyRoomSnapshot, PartyStateInput } from '@libretv/shared/party-dto';

/**
 * 一起看客户端：REST 创建/加入/写状态 + SSE 订阅。
 * 只有 /watch?room=… 时才建立连接，单人观影零额外请求。
 */

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(apiPath(url), { credentials: 'include', ...init });
  if (!res.ok) {
    let message = `请求失败 (${res.status})`;
    try {
      const data = (await res.json()) as { error?: string };
      if (data?.error) message = data.error;
    } catch {
      /* 忽略 */
    }
    throw new Error(message);
  }
  return (await res.json()) as T;
}

export async function createPartyRoom(input: {
  hostName: string;
  state: PartyStateInput;
}): Promise<{ roomId: string; hostKey: string; snapshot: PartyRoomSnapshot }> {
  return requestJson('/api/party', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'create', ...input }),
  });
}

export async function joinPartyRoom(
  roomId: string,
  name: string
): Promise<{ memberId: string; snapshot: PartyRoomSnapshot }> {
  return requestJson('/api/party', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'join', roomId, name }),
  });
}

export async function postPartyState(
  roomId: string,
  hostKey: string,
  state: PartyStateInput
): Promise<{ state: PartyRoomSnapshot['state'] }> {
  return requestJson(`/api/party/${encodeURIComponent(roomId)}/state`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ hostKey, state }),
  });
}

export async function postPartyChat(
  roomId: string,
  memberId: string,
  name: string,
  text: string
): Promise<{ message: PartyMessage }> {
  return requestJson(`/api/party/${encodeURIComponent(roomId)}/chat`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ memberId, name, text }),
  });
}

export interface WatchPartyConnection {
  snapshot: PartyRoomSnapshot | null;
  messages: PartyMessage[];
  members: Array<{ id: string; name: string }>;
  connected: boolean;
  error: string;
}

/** SSE 订阅房间：断线由 EventSource 自动重连，页面卸载时关闭 */
export function useWatchParty(roomId: string | null, name: string): WatchPartyConnection {
  const [snapshot, setSnapshot] = useState<PartyRoomSnapshot | null>(null);
  const [messages, setMessages] = useState<PartyMessage[]>([]);
  const [members, setMembers] = useState<Array<{ id: string; name: string }>>([]);
  const [connected, setConnected] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!roomId) {
      setSnapshot(null);
      setMessages([]);
      setMembers([]);
      setConnected(false);
      setError('');
      return;
    }
    const url = `/api/party/${encodeURIComponent(roomId)}/events?name=${encodeURIComponent(name)}`;
    // 跨域拆分部署时 EventSource 必须显式允许携带 cookie
    const source = new EventSource(apiPath(url), { withCredentials: true });
    const onOpen = () => {
      setConnected(true);
      setError('');
    };
    const onError = () => {
      setConnected(false);
      setError('连接中断，正在自动重连…');
    };
    const onEvent = (event: MessageEvent<string>) => {
      try {
        const payload = JSON.parse(event.data) as PartyEvent;
        if (payload.type === 'snapshot') {
          setSnapshot(payload.room);
          setMembers(payload.room.members);
          setMessages(payload.room.messages);
        } else if (payload.type === 'state') {
          setSnapshot((prev) => (prev ? { ...prev, state: payload.state } : prev));
        } else if (payload.type === 'chat') {
          setMessages((prev) => [...prev, payload.message].slice(-50));
        } else if (payload.type === 'presence') {
          setMembers(payload.members);
        }
      } catch {
        /* 忽略坏事件 */
      }
    };
    source.addEventListener('open', onOpen);
    source.addEventListener('error', onError);
    for (const type of ['snapshot', 'state', 'chat', 'presence'] as const) {
      source.addEventListener(type, onEvent as EventListener);
    }
    return () => {
      source.close();
    };
  }, [roomId, name]);

  return { snapshot, messages, members, connected, error };
}
