import { useMemo, useState } from 'react';
import type { MatchView, RoomView } from '../../api';
import Avatar from '../../components/Avatar';
import Standings from '../../components/Standings';
import { matchHonours, scoreCurves, type Honour } from '../../matchStats';
import type { RunAction } from '../DixitRoomPage';
import Gallery from './Gallery';
import ScoreChart, { type ChartPlayer } from './ScoreChart';

interface Props {
  view: RoomView;
  match: MatchView;
  run: RunAction;
  busy: boolean;
  scoresOpen: boolean;
  onScores: () => void;
}

export default function RoomFinished({ view, match, run, busy, scoresOpen, onScores }: Props) {
  const players: ChartPlayer[] = match.seats.map(({ username }) => {
    const slot = view.slots.find((s) => s.username === username);
    return { username, avatar: slot?.avatar, bot: slot?.bot };
  });

  return (
    <>
      {/* Stays mounted, so coming back from the scores finds the same turn. */}
      <div className="showcase" hidden={scoresOpen}>
        <Gallery history={match.history} players={players} hidden={scoresOpen} />
        <div className="button-row">
          <button className="btn" onClick={onScores}>查看分数排行</button>
          {view.host === view.you.username && (
            <button className="btn primary" disabled={busy} onClick={() => void run('reset')}>再来一局</button>
          )}
        </div>
      </div>
      {scoresOpen && <Scores view={view} match={match} players={players} />}
    </>
  );
}

function Scores({ view, match, players }: { view: RoomView; match: MatchView; players: ChartPlayer[] }) {
  // Your own line first; someone who only watched starts with the winner's.
  const [selected, setSelected] = useState(view.you.seat >= 0 ? view.you.seat : match.standings[0]?.seat ?? 0);
  const curves = useMemo(() => scoreCurves(match.history, match.seats.length), [match.history, match.seats.length]);
  const honours = useMemo(() => matchHonours(match.history, match.seats.length), [match.history, match.seats.length]);

  return (
    <>
      <section className="panel">
        <h2 className="panel-title">排名</h2>
        <Standings match={match} slots={view.slots} />
      </section>
      <section className="panel">
        <h2 className="panel-title">分数曲线</h2>
        <ScoreChart players={players} curves={curves} selected={selected} onSelect={setSelected} />
      </section>
      {honours.map((honour) => (
        <HonourPanel key={honour.id} honour={honour} players={players} />
      ))}
    </>
  );
}

function HonourPanel({ honour, players }: { honour: Honour; players: ChartPlayer[] }) {
  const order = honour.values.map((value, seat) => ({ value, ...players[seat] })).sort((a, b) => b.value - a.value);
  const [top] = order;
  const tied = order.filter((p) => p.value === top.value).length;

  return (
    <section className="panel honour">
      <p className="honour-top">
        <Avatar username={top.username} avatar={top.avatar} bot={top.bot} size={40} />
        <span>
          <strong>{top.username}</strong>
          {tied > 1 && ` 等 ${tied} 人`} {honour.text(top.value)}
        </span>
      </p>
      <ol className="honour-all">
        {order.map((p) => (
          <li key={p.username} title={p.username}>
            <Avatar username={p.username} avatar={p.avatar} bot={p.bot} size={30} />
            <span>{p.value}</span>
          </li>
        ))}
      </ol>
    </section>
  );
}
