import { roomInTheWay, type GameId, type Me } from '../api';
import { navigate, roomPath } from '../router';
import { goneText, type GoneReason } from '../useRoom';
import TopBar from './TopBar';

interface Props {
  game: GameId;
  title: string;
  code: string;
  me: Me;
  gone: GoneReason | null;
  error: string;
}

/** Stands in for a room that is closed, refused or still loading. */
export default function RoomFallback({ game, title, code, me, gone, error }: Props) {
  const lobby = `/games/${game}`;
  const current = gone ? undefined : roomInTheWay(me, game);
  const elsewhere = current?.code !== code ? current : undefined;

  return (
    <main className="page">
      <TopBar title={title} back={lobby} />
      <section className="center-block">
        {gone && <p className="muted">{goneText[gone]}</p>}
        {!gone && error && <p className="error-text">{error}</p>}
        {!gone && !error && <span className="spinner" />}
        {gone && <button className="btn primary" onClick={() => navigate(lobby, true)}>返回大厅</button>}
        {!gone && error && (elsewhere ? (
          <button className="btn primary" onClick={() => navigate(roomPath(elsewhere.game, elsewhere.code), true)}>
            前往房间 {elsewhere.code}
          </button>
        ) : (
          <button className="btn" onClick={() => navigate(lobby, true)}>返回大厅</button>
        ))}
      </section>
    </main>
  );
}
