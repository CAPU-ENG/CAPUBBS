import { md5LegacyStringHex } from './md5';

export type Role = 'player' | 'spectator';
export type RoomStatus = 'lobby' | 'playing' | 'finished';
export type Phase = 'story' | 'submit' | 'vote' | 'reveal' | 'finished';

export interface Me {
  username: string | null;
  room: { code: string; game: string } | null;
  canLogin: boolean;
}

export interface Settings {
  handSize: number;
  rounds: number;
  twoCards: boolean;
  doubleVote: boolean;
  storySeconds: number;
  submitSeconds: number;
  voteSeconds: number;
  revealSeconds: number;
}

export interface Card {
  id: string;
  src: string;
  thumb: string;
}

export interface SeatView {
  username: string;
  bot?: boolean;
  ready?: boolean;
  score: number;
  left: boolean;
  online: boolean;
  submitted: boolean;
  voted: boolean;
}

export interface TableView {
  card: Card;
  mine: boolean;
  owner?: number;
  voters?: number[];
  isStory?: boolean;
}

export interface TurnView {
  index: number;
  round: number;
  storyteller: number;
  clue: string;
  outcome: 'none' | 'all' | 'partial' | 'skipped';
  deltas: number[];
  table: TableView[];
}

export interface Standing {
  seat: number;
  username: string;
  score: number;
  rank: number;
}

export interface MatchView {
  turnIndex: number;
  totalTurns: number;
  round: number;
  totalRounds: number;
  phase: Phase;
  paused: boolean;
  deadline: number;
  remaining: number;
  storyteller: number;
  clue: string;
  cardsPerListener: number;
  maxVotes: number;
  seats: SeatView[];
  /** Match seat -> the place number shown at the table, 1-based. */
  seatSlots: number[];
  hand: Card[];
  storyCard?: Card;
  mySubmission: Card[];
  myVotes: string[];
  table: TableView[];
  outcome?: TurnView['outcome'];
  deltas?: number[];
  history: TurnView[];
  standings: Standing[];
}

export interface SlotView {
  slot: number;
  username?: string;
  avatar?: string;
  bot?: boolean;
  online?: boolean;
  host?: boolean;
  you?: boolean;
  seat: number;
}

export interface GameInfo {
  assets: Record<string, string>;
  assetBase: string;
  forumBase: string;
  minPlayers: number;
  maxPlayers: number;
}

export interface RoomView {
  code: string;
  game: string;
  host: string;
  status: RoomStatus;
  you: { username: string; role: Role; seat: number; slot: number };
  slots: SlotView[];
  members: { username: string; role: Role; online: boolean; bot?: boolean; avatar?: string }[];
  settings: Settings;
  deckSize: number;
  allowBots: boolean;
  minPlayers: number;
  maxPlayers: number;
  match: MatchView | null;
  serverNow: number;
}

export class ApiError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

/** On a lossy mobile link a request can hang for minutes; give up and let the caller retry. */
const REQUEST_LIMIT = 15_000;

async function request<T>(method: 'GET' | 'POST', path: string, body?: unknown): Promise<T> {
  let response: Response;
  let data: { error?: unknown } | null;
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), REQUEST_LIMIT);
  try {
    response = await fetch(`/games/api${path}`, {
      method,
      credentials: 'same-origin',
      headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: controller.signal,
    });
    data = await response.json().catch((err) => {
      if (controller.signal.aborted) throw err;
      return null;
    });
  } catch {
    throw new ApiError('网络连接失败', 0);
  } finally {
    window.clearTimeout(timer);
  }
  if (!response.ok) {
    throw new ApiError((data && typeof data.error === 'string' && data.error) || '请求失败', response.status);
  }
  return data as T;
}

export const api = {
  me: () => request<Me>('GET', '/me'),
  gameInfo: () => request<GameInfo>('GET', '/dixit/info'),
  login: (username: string, password: string) =>
    request<{ username: string }>('POST', '/login', { username, password: md5LegacyStringHex(password) }),
  logout: () => request<{ ok: true }>('POST', '/logout', {}),
  createRoom: () => request<{ code: string }>('POST', '/dixit/rooms'),
  room: (code: string) => request<RoomView>('GET', `/dixit/rooms/${code}`),
  action: (code: string, action: string, body: Record<string, unknown> = {}) =>
    request<{ ok: true }>('POST', `/dixit/rooms/${code}/${action}`, body),
};

export function roomSocketUrl(code: string) {
  const scheme = window.location.protocol === 'https:' ? 'wss' : 'ws';
  return `${scheme}://${window.location.host}/games/ws/dixit/${code}`;
}
