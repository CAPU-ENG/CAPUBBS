import { useCallback, useEffect, useRef, useState } from 'react';
import { api, ApiError, roomSocketUrl, type RoomView } from './api';

export type GoneReason = 'dissolved' | 'left' | 'idle' | 'hostIdle' | 'empty' | 'missing';

interface RoomState {
  view: RoomView | null;
  error: string;
  gone: GoneReason | null;
  connected: boolean;
  clockOffset: number;
}

export function useRoom(code: string) {
  const [state, setState] = useState<RoomState>({ view: null, error: '', gone: null, connected: false, clockOffset: 0 });
  const goneRef = useRef(false);

  const accept = useCallback((view: RoomView) => {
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
    let disposed = false;

    const load = async (): Promise<boolean> => {
      try {
        accept(await api.room(code));
        return true;
      } catch (err) {
        if (!(err instanceof ApiError)) throw err;
        if (err.status === 404) {
          markGone('missing');
          return false;
        }
        if (err.status !== 403) throw err;
      }
      // Not a member yet: invite links join directly.
      await api.action(code, 'join');
      accept(await api.room(code));
      return true;
    };

    const connect = () => {
      if (disposed || goneRef.current) return;
      socket = new WebSocket(roomSocketUrl(code));
      socket.onopen = () => {
        retry = 0;
        setState((s) => ({ ...s, connected: true }));
      };
      socket.onmessage = (event) => {
        try {
          const msg = JSON.parse(event.data as string);
          if (msg.type === 'state') accept(msg.room as RoomView);
          else if (msg.type === 'gone') markGone(msg.reason as GoneReason);
        } catch {
          /* ignore malformed frames */
        }
      };
      socket.onclose = () => {
        setState((s) => ({ ...s, connected: false }));
        if (disposed || goneRef.current) return;
        const delay = Math.min(10000, 1000 * 2 ** retry);
        retry += 1;
        retryTimer = window.setTimeout(async () => {
          try {
            accept(await api.room(code));
          } catch (err) {
            if (err instanceof ApiError && (err.status === 404 || err.status === 403)) {
              markGone(err.status === 404 ? 'missing' : 'left');
              return;
            }
          }
          connect();
        }, delay);
      };
    };

    goneRef.current = false;
    load()
      .then((ok) => ok && connect())
      .catch((err) => setState((s) => ({ ...s, error: err instanceof Error ? err.message : '加载失败' })));

    const onVisible = () => {
      if (document.visibilityState === 'visible' && socket?.readyState === WebSocket.CLOSED && !goneRef.current) {
        window.clearTimeout(retryTimer);
        retry = 0;
        connect();
      }
    };
    document.addEventListener('visibilitychange', onVisible);

    return () => {
      disposed = true;
      window.clearTimeout(retryTimer);
      document.removeEventListener('visibilitychange', onVisible);
      socket?.close();
    };
  }, [code, accept, markGone]);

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
