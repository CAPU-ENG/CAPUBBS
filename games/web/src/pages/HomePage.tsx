import angelBanner from '../assets/angel-banner.webp';
import { navigate, roomPath } from '../router';
import TopBar from '../components/TopBar';
import { useSession } from '../session';
import { useGameInfo } from '../useGameInfo';

const games = [
  { id: 'dixit', name: '只言片语', path: '/games/dixit', players: '3–10 人', logo: 'logo', art: '' },
  { id: 'angel', name: '国王与天使', path: '/games/angel', players: '3–20 人', logo: '', art: angelBanner },
];

export default function HomePage() {
  const { asset } = useGameInfo();
  const { me } = useSession();

  return (
    <main className="page">
      <TopBar title="Games" />
      {me?.room && (
        <button className="resume-bar" onClick={() => navigate(roomPath(me.room!.game, me.room!.code))}>
          <span>房间 {me.room.code}</span>
          <span className="resume-action">返回</span>
        </button>
      )}
      <section className="banner-list">
        {games.map((game) => {
          const art = game.art || asset('banner');
          const logo = asset(game.logo);
          return (
            <button className="banner" key={game.id} onClick={() => navigate(game.path)}>
              {art && <img className="banner-art" src={art} alt="" draggable={false} />}
              <span className="banner-text">
                {logo ? <img className="banner-logo" src={logo} alt={game.name} /> : <span className="banner-name">{game.name}</span>}
                <span className="banner-meta">{game.logo ? `${game.name} · ${game.players}` : game.players}</span>
              </span>
            </button>
          );
        })}
      </section>
    </main>
  );
}
