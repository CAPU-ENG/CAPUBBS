import { md5LegacyStringHex } from './md5';

export type RoomStatus = 'lobby' | 'playing' | 'finished';
export type Phase = 'story' | 'submit' | 'vote' | 'reveal' | 'encore' | 'finished';

export type GameId = 'dixit' | 'angel';

export interface Me {
  username: string | null;
  /** At most one 国王与天使 room and one of any other game. */
  rooms: { code: string; game: GameId }[];
  canLogin: boolean;
}

/** The room that keeps the account from entering another one of this game. */
export function roomInTheWay(me: Me, game: GameId) {
  return me.rooms.find((room) => (room.game === 'angel') === (game === 'angel'));
}

export interface Settings {
  handSize: number;
  rounds: number;
  twoCards: boolean;
  doubleVote: boolean;
  encore: boolean;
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
  /** Answered the encore vote; the answer itself stays private. */
  encoreVoted?: boolean;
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
  encore?: 'approved' | 'rejected';
}

export interface Standing {
  seat: number;
  username: string;
  score: number;
  rank: number;
}

export interface MatchView {
  turnIndex: number;
  /** Planned turns; encores raise turnIndex past it. */
  totalTurns: number;
  lastTurn: boolean;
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

/** The table lies open from the reveal through the encore vote that may follow. */
export function isRevealed(match: MatchView) {
  return match.phase === 'reveal' || match.phase === 'encore';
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
  you: { username: string; seat: number; slot: number };
  slots: SlotView[];
  members: { username: string; online: boolean; bot?: boolean; avatar?: string }[];
  settings: Settings;
  deckSize: number;
  allowBots: boolean;
  minPlayers: number;
  maxPlayers: number;
  match: MatchView | null;
  serverNow: number;
}

export interface AngelPlayer {
  username: string;
  avatar?: string;
  ready: boolean;
  online: boolean;
}

export interface AngelView {
  code: string;
  host: string;
  you: string;
  players: AngelPlayer[];
  minPlayers: number;
  maxPlayers: number;
  maxWish: number;
  wish: string;
  drawn: boolean;
  /** Whose wish the viewer received, after the draw. */
  king: { username: string; avatar?: string; wish: string } | null;
  /** Whether the server knows that the viewer has seen it. */
  seen: boolean;
  /** Players who have yet to see the wish they received. */
  unseen: number;
  /** 0 until everyone has. */
  expiresAt: number;
  serverNow: number;
}

export class ApiError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

/** On a lossy mobile link a request can hang for minutes; give up and let the caller retry. */
const REQUEST_LIMIT = 15_000;

/** An answer index.html already asked for, usable once. */
function takeEarly(path: string, signal: AbortSignal): Promise<Response | null> | null {
  const waiting = (window as { early?: Record<string, Promise<Response | null>> }).early;
  const early = waiting?.[path];
  if (!early) return null;
  delete waiting[path];
  return Promise.race([
    early,
    new Promise<never>((_, reject) => signal.addEventListener('abort', () => reject(new Error('timeout')))),
  ]);
}

async function request<T>(method: 'GET' | 'POST', path: string, body?: unknown): Promise<T> {
  let response: Response;
  let data: { error?: unknown } | null;
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), REQUEST_LIMIT);
  try {
    const early = method === 'GET' ? await takeEarly(path, controller.signal) : null;
    response = early ?? await fetch(`/games/api${path}`, {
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
  createRoom: (game: GameId) => request<{ code: string }>('POST', `/${game}/rooms`),
  room: <V>(game: GameId, code: string) => request<V>('GET', `/${game}/rooms/${code}`),
  action: (game: GameId, code: string, action: string, body: Record<string, unknown> = {}) =>
    request<{ ok: true }>('POST', `/${game}/rooms/${code}/${action}`, body),
};

export function wishesFileUrl(code: string) {
  return `/games/api/angel/rooms/${code}/wishes.csv`;
}

export function roomSocketUrl(game: GameId, code: string) {
  const scheme = window.location.protocol === 'https:' ? 'wss' : 'ws';
  return `${scheme}://${window.location.host}/games/ws/${game}/${code}`;
}
