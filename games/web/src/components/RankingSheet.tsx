import { isRevealed, type MatchView, type SlotView } from '../api';
import Avatar from './Avatar';

interface Props {
  match: MatchView;
  slots: SlotView[];
  onClose: () => void;
}

export default function RankingSheet({ match, slots, onClose }: Props) {
  const slotOf = (username: string) => slots.find((s) => s.username === username);

  return (
    <div className="overlay sheet-overlay" onClick={onClose}>
      <section className="sheet" role="dialog" aria-modal="true" aria-label="比分" onClick={(e) => e.stopPropagation()}>
        <header className="sheet-head">
          <h2 className="panel-title">比分</h2>
          <button className="icon-btn" aria-label="关闭" onClick={onClose}>×</button>
        </header>
        <ol className="standings">
          {match.standings.map((s) => {
            const slot = slotOf(s.username);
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
      </section>
    </div>
  );
}
