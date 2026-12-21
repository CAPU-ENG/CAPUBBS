import { useEffect, useState } from 'react';
import { api, type Me } from '../api';
import { navigate, roomPath } from '../router';
import ConfirmDialog from '../components/ConfirmDialog';
import TopBar from '../components/TopBar';
import { useGameInfo } from '../useGameInfo';

const games = [{ id: 'dixit', name: '纸言片语', path: '/games/dixit', players: '3–10 人', logo: 'logo', art: 'banner' }];

const ROTATE_MS = 6000;

export default function HomePage({ me, onSignedOut }: { me: Me; onSignedOut: () => void }) {
  const { asset } = useGameInfo();
  const [confirming, setConfirming] = useState(false);
  const [featured, setFeatured] = useState(0);

  // The hero cycles through the games; with a single game it simply rests.
  useEffect(() => {
    if (games.length < 2) return;
    const id = window.setInterval(() => setFeatured((n) => (n + 1) % games.length), ROTATE_MS);
    return () => window.clearInterval(id);
  }, []);

  const hero = games[featured];
  const heroLogo = asset(hero.logo);
  const heroArt = asset(hero.art);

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
      <button className="hero" onClick={() => navigate(hero.path)} key={hero.id}>
        {heroArt && <img className="hero-art" src={heroArt} alt="" draggable={false} />}
        <span className="hero-text">
          {heroLogo ? <img className="hero-logo" src={heroLogo} alt={hero.name} /> : <span className="hero-name">{hero.name}</span>}
          <span className="hero-sub">{hero.name} · {hero.players}</span>
        </span>
        {games.length > 1 && (
          <span className="hero-dots" aria-hidden="true">
            {games.map((game, index) => (
              <span key={game.id} className={`hero-dot${index === featured ? ' on' : ''}`} />
            ))}
          </span>
        )}
      </button>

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
