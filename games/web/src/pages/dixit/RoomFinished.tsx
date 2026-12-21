import type { MatchView, RoomView } from '../../api';
import type { RunAction } from '../DixitRoomPage';

interface Props {
  view: RoomView;
  match: MatchView;
  run: RunAction;
  busy: boolean;
}

export default function RoomFinished({ view, match, run, busy }: Props) {
  const isHost = view.host === view.you.username;

  return (
    <>
      <section className="panel">
        <h2 className="panel-title">排名</h2>
        <ol className="standings">
          {match.standings.map((s) => (
            <li key={s.username} className={`standing rank-${s.rank} ${s.username === view.you.username ? 'me' : ''}`}>
              <span className="rank">{s.rank}</span>
              <span className="member-name">{s.username}</span>
              <span className="score">{s.score}</span>
            </li>
          ))}
        </ol>
      </section>
      {isHost && (
        <div className="sticky-action">
          <button className="btn primary wide" disabled={busy} onClick={() => void run('reset')}>再来一局</button>
        </div>
      )}
    </>
  );
}
