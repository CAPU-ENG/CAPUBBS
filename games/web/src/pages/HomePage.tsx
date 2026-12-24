import angelBanner from '../assets/angel-banner.webp';
import { navigate, roomPath } from '../router';
import TopBar from '../components/TopBar';
import { useSession } from '../session';
import { useGameInfo } from '../useGameInfo';

// artY places the picture behind the title: a larger value moves it up.
const games = [
  { id: 'dixit', name: '只言片语', path: '/games/dixit', players: '3–10 人', art: '', artY: '80%' },
  { id: 'angel', name: '国王与天使', path: '/games/angel', players: '3–20 人', art: angelBanner, artY: '50%' },
];

export default function HomePage() {
  const { asset } = useGameInfo();
  const { me } = useSession();

  return (
    <main className="page">
      <TopBar title="Games" />
      {me?.rooms.map((room) => (
        <button className="resume-bar" key={room.code} onClick={() => navigate(roomPath(room.game, room.code))}>
          <span>{games.find((game) => game.id === room.game)?.name} {room.code}</span>
          <span className="resume-action">返回</span>
        </button>
      ))}
      <section className="banner-list">
        {games.map((game) => {
          const art = game.art || asset('banner');
          return (
            <button className="banner" key={game.id} onClick={() => navigate(game.path)}>
              {art && <img className="banner-art" src={art} alt="" draggable={false} style={{ objectPosition: `center ${game.artY}` }} />}
              <span className="banner-text">
                <span className="banner-name">{game.name}</span>
                <span className="banner-meta">{game.players}</span>
              </span>
            </button>
          );
        })}
      </section>
    </main>
  );
}
