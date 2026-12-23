import type { MatchView, SlotView } from '../api';
import Standings from './Standings';

interface Props {
  match: MatchView;
  slots: SlotView[];
  onClose: () => void;
}

export default function RankingSheet({ match, slots, onClose }: Props) {
  return (
    <div className="overlay sheet-overlay" onClick={onClose}>
      <section className="sheet" role="dialog" aria-modal="true" aria-label="比分" onClick={(e) => e.stopPropagation()}>
        <header className="sheet-head">
          <h2 className="panel-title">比分</h2>
          <button className="icon-btn" aria-label="关闭" onClick={onClose}>×</button>
        </header>
        <Standings match={match} slots={slots} />
      </section>
    </div>
  );
}
