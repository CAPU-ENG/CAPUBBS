import { useEffect, useState } from 'react';
import type { GameId } from './api';

const CHANGE = 'games:navigate';
const IOS_WECHAT = /MicroMessenger/i.test(navigator.userAgent) && /iPhone|iPad|iPod/i.test(navigator.userAgent);

export function navigate(path: string, replace = false) {
  // WeChat on iPhone shares and copies the address a page was first loaded
  // with, and adds a bottom toolbar once there is history: load pages for real
  // and leave no history behind.
  if (IOS_WECHAT) {
    if (path !== window.location.pathname) window.location.replace(path);
    return;
  }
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
  | { name: 'angel' }
  | { name: 'angelRoom'; code: string }
  | { name: 'notFound' };

export function matchRoute(path: string): Route {
  const clean = path.replace(/\/+$/, '');
  if (clean === '/games' || clean === '') return { name: 'home' };
  if (clean === '/games/dixit') return { name: 'dixit' };
  if (clean === '/games/angel') return { name: 'angel' };
  // Chat apps sometimes glue the words after a link onto it; read the code only.
  const room = /^\/games\/(dixit|angel)\/room\/([0-9a-z]+)/i.exec(clean);
  if (room) return { name: room[1].toLowerCase() === 'angel' ? 'angelRoom' : 'dixitRoom', code: room[2] };
  return { name: 'notFound' };
}

export function roomPath(game: GameId, code: string) {
  return `/games/${game}/room/${code}`;
}
