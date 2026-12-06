/** 一起看放映室的跨端 DTO，零 Node/DOM 依赖。 */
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
