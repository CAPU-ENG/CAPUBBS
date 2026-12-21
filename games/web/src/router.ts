import { useEffect, useState } from 'react';

const CHANGE = 'games:navigate';

export function navigate(path: string, replace = false) {
  if (replace) window.history.replaceState(null, '', path);
  else window.history.pushState(null, '', path);
  window.dispatchEvent(new Event(CHANGE));
  window.scrollTo(0, 0);
}

export function usePath() {
  const [path, setPath] = useState(window.location.pathname);
  useEffect(() => {
    const update = () => setPath(window.location.pathname);
    window.addEventListener('popstate', update);
    window.addEventListener(CHANGE, update);
    return () => {
      window.removeEventListener('popstate', update);
      window.removeEventListener(CHANGE, update);
    };
  }, []);
  return path;
}

export type Route =
  | { name: 'home' }
  | { name: 'dixit' }
  | { name: 'dixitRoom'; code: string }
  | { name: 'notFound' };

export function matchRoute(path: string): Route {
  const clean = path.replace(/\/+$/, '');
  if (clean === '/games' || clean === '') return { name: 'home' };
  if (clean === '/games/dixit') return { name: 'dixit' };
  const room = /^\/games\/dixit\/room\/([0-9a-fA-F]{8})$/.exec(clean);
  if (room) return { name: 'dixitRoom', code: room[1].toUpperCase() };
  return { name: 'notFound' };
}

export function roomPath(code: string) {
  return `/games/dixit/room/${code}`;
}
