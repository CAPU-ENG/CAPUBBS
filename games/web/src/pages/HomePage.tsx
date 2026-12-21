import { useState } from 'react';
import { api, type Me } from '../api';
import { navigate, roomPath } from '../router';
import ConfirmDialog from '../components/ConfirmDialog';
import TopBar from '../components/TopBar';

const games = [{ id: 'dixit', name: '纸言片语', path: '/games/dixit', players: '3–10 人' }];

export default function HomePage({ me, onSignedOut }: { me: Me; onSignedOut: () => void }) {
  const [confirming, setConfirming] = useState(false);

  const signOut = async () => {
    setConfirming(false);
    try {
      await api.logout();
    } finally {
      onSignedOut();
    }
  };

  return (
    <main className="page">
      <TopBar title="游戏" me={me} onUserClick={() => setConfirming(true)} />
      {me.room && (
        <button className="resume-bar" onClick={() => navigate(roomPath(me.room!.code))}>
          <span>房间 {me.room.code}</span>
          <span className="resume-action">返回</span>
        </button>
      )}
      <section className="game-grid">
        {games.map((game) => (
          <button key={game.id} className="game-tile" onClick={() => navigate(game.path)}>
            <span className={`game-cover game-cover-${game.id}`} aria-hidden="true">
              <span className="cover-card c1" />
              <span className="cover-card c2" />
              <span className="cover-card c3" />
            </span>
            <span className="game-name">{game.name}</span>
            <span className="game-meta">{game.players}</span>
          </button>
        ))}
      </section>
      {confirming && (
        <ConfirmDialog
          message="确定退出登录？"
          confirmLabel="退出"
          danger
          onConfirm={() => void signOut()}
          onCancel={() => setConfirming(false)}
        />
      )}
    </main>
  );
}
