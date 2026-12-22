import { useCallback, useEffect, useState } from 'react';
import { api, type Me } from './api';
import { matchRoute, navigate, usePath } from './router';
import { GameInfoProvider } from './useGameInfo';
import { SessionProvider } from './session';
import HomePage from './pages/HomePage';
import LoginPage from './pages/LoginPage';
import DixitLobbyPage from './pages/DixitLobbyPage';
import DixitRoomPage from './pages/DixitRoomPage';
import AngelLobbyPage from './pages/AngelLobbyPage';
import AngelRoomPage from './pages/AngelRoomPage';

export default function App() {
  return (
    <GameInfoProvider>
      <Routes />
    </GameInfoProvider>
  );
}

function Routes() {
  const path = usePath();
  const route = matchRoute(path);
  const [me, setMe] = useState<Me | null>(null);
  const [error, setError] = useState('');

  const refreshMe = useCallback(async () => {
    try {
      setMe(await api.me());
      setError('');
    } catch (err) {
      setError(err instanceof Error ? err.message : '加载失败');
    }
  }, []);

  useEffect(() => {
    void refreshMe();
  }, [refreshMe, path]);

  useEffect(() => {
    document.title = route.name === 'home' ? 'Games' : route.name.startsWith('angel') ? '国王与天使' : '只言片语';
  }, [route.name]);

  if (error && !me) {
    return (
      <main className="page center">
        <p className="muted">{error}</p>
        <button className="btn" onClick={() => void refreshMe()}>重试</button>
      </main>
    );
  }
  if (!me) return <main className="page center"><span className="spinner" /></main>;

  if (!me.username) {
    if (!me.canLogin) {
      return (
        <main className="page center">
          <p className="muted">账号服务未配置</p>
        </main>
      );
    }
    return <LoginPage onSignedIn={refreshMe} />;
  }

  return (
    <SessionProvider me={me} onSignedOut={refreshMe}>
      <Page route={route} me={me} onLeft={refreshMe} />
    </SessionProvider>
  );
}

function Page({ route, me, onLeft }: { route: ReturnType<typeof matchRoute>; me: Me; onLeft: () => void }) {
  switch (route.name) {
    case 'home':
      return <HomePage />;
    case 'dixit':
      return <DixitLobbyPage me={me} />;
    case 'dixitRoom':
      return <DixitRoomPage key={route.code} code={route.code} me={me} onLeft={onLeft} />;
    case 'angel':
      return <AngelLobbyPage me={me} />;
    case 'angelRoom':
      return <AngelRoomPage key={route.code} code={route.code} me={me} onLeft={onLeft} />;
    default:
      return (
        <main className="page center">
          <p className="muted">页面不存在</p>
          <button className="btn" onClick={() => navigate('/games/')}>返回</button>
        </main>
      );
  }
}
