import { useCallback, useEffect, useRef, useState } from 'react';
import { api, ApiError, roomSocketUrl, type GameId } from './api';

export type GoneReason = 'dissolved' | 'left' | 'idle' | 'hostIdle' | 'empty' | 'missing' | 'removed' | 'stale' | 'expired';

export const goneText: Record<GoneReason, string> = {
  dissolved: '房间已解散',
  left: '你已退出房间',
  idle: '房间已关闭',
  hostIdle: '房主 10 分钟未操作，房间已解散',
  empty: '房间已关闭',
  missing: '房间不存在',
  removed: '你已被移出房间',
  stale: '10 分钟无人操作，房间已解散',
  expired: '房间已解散',
};

/** The server speaks at least every 10 s; longer silence means the link is dead. */
const SILENCE_LIMIT = 25_000;
const OPEN_LIMIT = 10_000;
/** After this long in the background the connection is replaced on return. */
const AWAY_LIMIT = 10_000;

interface RoomState<V> {
  view: V | null;
  error: string;
  gone: GoneReason | null;
  connected: boolean;
  clockOffset: number;
}

/** onSignedOut runs when the session has ended; the page then asks to sign in and returns here. */
export function useRoom<V extends { serverNow: number }>(game: GameId, code: string, onSignedOut: () => void) {
  const [state, setState] = useState<RoomState<V>>({ view: null, error: '', gone: null, connected: false, clockOffset: 0 });
  const goneRef = useRef(false);

  const accept = useCallback((view: V) => {
    setState((s) => ({ ...s, view, error: '', clockOffset: view.serverNow - Date.now() }));
  }, []);

  const markGone = useCallback((reason: GoneReason) => {
    goneRef.current = true;
    setState((s) => ({ ...s, gone: reason, connected: false }));
  }, []);

  useEffect(() => {
    let socket: WebSocket | null = null;
    let retry = 0;
    let retryTimer = 0;
    let watchdog = 0;
    let disposed = false;
    let trying = false;
    let joined = false;

    const load = async () => {
      try {
        accept(await api.room<V>(game, code));
        joined = true;
        return;
      } catch (err) {
        // A member who lost the seat while away must not silently rejoin.
        if (!(err instanceof ApiError) || err.status !== 403 || joined) throw err;
      }
      // Not a member yet: invite links join directly.
      await api.action(game, code, 'join');
      joined = true;
      accept(await api.room<V>(game, code));
    };

    // A dead link never reports itself on some networks, so the old socket is
    // detached instead of waiting for its close event.
    const drop = () => {
      window.clearTimeout(watchdog);
      window.clearTimeout(retryTimer);
      if (socket) {
        socket.onopen = socket.onmessage = socket.onclose = null;
        socket.close();
        socket = null;
      }
    };

    const lost = () => {
      drop();
      if (disposed || goneRef.current) return;
      setState((s) => (s.connected ? { ...s, connected: false } : s));
      retryTimer = window.setTimeout(() => void start(), Math.min(8000, 500 * 2 ** retry));
      retry += 1;
    };

    const alive = () => {
      window.clearTimeout(watchdog);
      watchdog = window.setTimeout(lost, SILENCE_LIMIT);
    };

    const connect = () => {
      const ws = new WebSocket(roomSocketUrl(game, code));
      socket = ws;
      watchdog = window.setTimeout(lost, OPEN_LIMIT);
      ws.onopen = () => {
        retry = 0;
        alive();
        setState((s) => ({ ...s, connected: true }));
      };
      ws.onmessage = (event) => {
        alive();
        try {
          const msg = JSON.parse(event.data as string);
          if (msg.type === 'state') accept(msg.room as V);
          else if (msg.type === 'gone') markGone(msg.reason as GoneReason);
        } catch {
          /* ignore malformed frames */
        }
      };
      ws.onclose = lost;
    };

    const start = async () => {
      if (disposed || goneRef.current || trying) return;
      trying = true;
      window.clearTimeout(retryTimer);
      try {
        await load();
      } catch (err) {
        trying = false;
        if (disposed) return;
        const status = err instanceof ApiError ? err.status : 0;
        if (status === 401) {
          onSignedOut();
          lost();
        } else if (status === 404) markGone('missing');
        else if (status === 403 && joined) markGone('left');
        else if (status > 0 && status < 500) {
          setState((s) => ({ ...s, error: err instanceof Error ? err.message : '加载失败' }));
        } else lost();
        return;
      }
      trying = false;
      if (!disposed && !goneRef.current) connect();
    };

    // Back on screen or back online: the old connection may be dead without
    // knowing it, and a fresh one is cheap.
    const refresh = () => {
      if (disposed || goneRef.current || trying) return;
      drop();
      retry = 0;
      void start();
    };
    let hiddenAt = 0;
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') {
        hiddenAt = Date.now();
      } else if (socket?.readyState !== WebSocket.OPEN || Date.now() - hiddenAt > AWAY_LIMIT) {
        refresh();
      }
    };

    goneRef.current = false;
    void start();
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('online', refresh);

    return () => {
      disposed = true;
      drop();
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('online', refresh);
    };
  }, [game, code, accept, markGone, onSignedOut]);

  return state;
}

export function useNow(offset: number, active: boolean) {
  const [now, setNow] = useState(() => Date.now() + offset);
  useEffect(() => {
    setNow(Date.now() + offset);
    if (!active) return;
    const id = window.setInterval(() => setNow(Date.now() + offset), 250);
    return () => window.clearInterval(id);
  }, [offset, active]);
  return now;
}
