import { isRevealed, type MatchView, type SlotView } from '../api';
import Avatar from './Avatar';

/** Everyone by score, with the points of the turn just revealed, if any. */
export default function Standings({ match, slots }: { match: MatchView; slots: SlotView[] }) {
  return (
    <ol className="standings">
      {match.standings.map((s) => {
        const slot = slots.find((x) => x.username === s.username);
        const delta = isRevealed(match) ? match.deltas?.[s.seat] ?? 0 : 0;
        return (
          <li key={s.username} className={`standing rank-${s.rank}${slot?.you ? ' me' : ''}`}>
            <span className="rank">{s.rank}</span>
            <Avatar username={s.username} avatar={slot?.avatar} bot={slot?.bot} size={30} />
            <span className="member-name">{s.username}</span>
            {delta > 0 && <span className="delta">+{delta}</span>}
            <span className="score">{s.score}</span>
          </li>
        );
      })}
    </ol>
  );
}
