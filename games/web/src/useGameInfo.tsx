import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { api, type GameInfo } from './api';
import { matchRoute } from './router';

interface GameInfoValue {
  info: GameInfo | null;
  asset: (name: string) => string;
  assetUrl: (path: string) => string;
}

const GameInfoContext = createContext<GameInfoValue>({
  info: null,
  asset: () => '',
  assetUrl: (path) => path,
});

export function GameInfoProvider({ children }: { children: ReactNode }) {
  const [info, setInfo] = useState<GameInfo | null>(null);

  useEffect(() => {
    let cancelled = false;
    api
      .gameInfo()
      .then((value) => {
        if (cancelled) return;
        setInfo(value);
        // Fetch the banner while the sign-in check is still under way.
        const { name } = matchRoute(window.location.pathname);
        if ((name === 'home' || name === 'dixit') && value.assets?.banner) new Image().src = value.assets.banner;
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, []);

  const value = useMemo<GameInfoValue>(() => {
    const base = info?.assetBase ?? '';
    // Only forum-hosted files need the base; the game serves its own assets.
    const assetUrl = (path: string) => (base && path.startsWith('/bbsimg/') ? base + path : path);
    return {
      info,
      asset: (name) => info?.assets?.[name] ?? '',
      assetUrl,
    };
  }, [info]);

  return <GameInfoContext.Provider value={value}>{children}</GameInfoContext.Provider>;
}

export function useGameInfo() {
  return useContext(GameInfoContext);
}
