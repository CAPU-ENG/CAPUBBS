import { useCallback, useEffect, useState } from 'react';
import { api, type Me } from './api';
import { matchRoute, navigate, usePath } from './router';
import { GameInfoProvider } from './useGameInfo';
import HomePage from './pages/HomePage';
import LoginPage from './pages/LoginPage';
import DixitLobbyPage from './pages/DixitLobbyPage';
import DixitRoomPage from './pages/DixitRoomPage';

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
    document.title = route.name === 'home' ? '游戏' : '纸言片语';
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

  switch (route.name) {
    case 'home':
      return <HomePage me={me} onSignedOut={refreshMe} />;
    case 'dixit':
      return <DixitLobbyPage me={me} />;
    case 'dixitRoom':
      return <DixitRoomPage key={route.code} code={route.code} me={me} onLeft={refreshMe} />;
    default:
      return (
        <main className="page center">
          <p className="muted">页面不存在</p>
          <button className="btn" onClick={() => navigate('/games/')}>返回</button>
        </main>
      );
  }
}
