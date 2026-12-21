import { useState } from 'react';
import type { MatchView } from '../../api';
import CardViewer, { type ViewerItem } from '../../components/CardViewer';
import CardCaption from '../../components/CardCaption';
import { outcomeText } from './labels';

interface Props {
  match: MatchView;
  onClose: () => void;
}

export default function HistorySheet({ match, onClose }: Props) {
  const [open, setOpen] = useState<number | null>(null);
  const [viewing, setViewing] = useState<{ turn: number; index: number } | null>(null);
  const name = (i?: number) => (i === undefined ? '' : match.seats[i]?.username ?? '');
  // Place numbers follow where each player sits now, so the record always
  // matches the table in front of you.
  const place = (i?: number) => (i === undefined || i < 0 ? '' : `${match.seatSlots?.[i] ?? i + 1}`);
  const turns = [...match.history].reverse();

  const viewerItems = (turn: number): ViewerItem[] =>
    (match.history.find((h) => h.index === turn)?.table ?? []).map((t) => ({
      card: t.card,
      caption: (
        <>
          <strong>{t.isStory ? '★ ' : ''}{place(t.owner)} 号</strong>
          {t.voters && t.voters.length > 0 && <span> ← {t.voters.map((v) => `${place(v)} 号`).join('、')}</span>}
        </>
      ),
    }));

  return (
    <div className="overlay sheet-overlay" onClick={onClose}>
      <section className="sheet" role="dialog" aria-modal="true" onClick={(e) => e.stopPropagation()}>
        <header className="sheet-head">
          <h2 className="panel-title">记录</h2>
          <button className="icon-btn" aria-label="关闭" onClick={onClose}>×</button>
        </header>
        {turns.length === 0 && <p className="muted center-text">暂无记录</p>}
        <ol className="history-list">
          {turns.map((h) => {
            const story = h.table.find((t) => t.isStory);
            const gains = h.deltas.map((d, i) => ({ d, i })).filter((x) => x.d > 0);
            return (
              <li key={h.index} className="history-item">
                <button className="history-row" onClick={() => setOpen(open === h.index ? null : h.index)}>
                  {story ? <img className="mini-card" src={story.card.thumb} alt="" /> : <span className="mini-card empty" />}
                  <span className="history-main">
                    <span className="history-meta">
                      {h.index + 1} · {place(h.storyteller)} 号 {name(h.storyteller)}
                      {outcomeText[h.outcome] && <span className={`outcome outcome-${h.outcome}`}>{outcomeText[h.outcome]}</span>}
                    </span>
                    <span className="history-clue">{h.clue ? `「${h.clue}」` : '—'}</span>
                    {gains.length > 0 && (
                      <span className="history-gains">
                        {gains.map(({ d, i }) => `${place(i)} 号 +${d}`).join('　')}
                      </span>
                    )}
                  </span>
                </button>
                {open === h.index && h.table.length > 0 && (
                  <div className="history-table">
                    {h.table.map((t, i) => (
                      <button key={t.card.id} className={`card-tile ${t.isStory ? 'story' : ''}`} onClick={() => setViewing({ turn: h.index, index: i })}>
                        <img src={t.card.thumb} alt="" loading="lazy" />
                        {t.isStory && <span className="card-mark story">★</span>}
                        <CardCaption owner={place(t.owner)} voters={(t.voters ?? []).map((v) => place(v))} />
                      </button>
                    ))}
                  </div>
                )}
              </li>
            );
          })}
        </ol>
      </section>
      {viewing && (
        <CardViewer
          items={viewerItems(viewing.turn)}
          index={viewing.index}
          onIndex={(index) => setViewing({ ...viewing, index })}
          onClose={() => setViewing(null)}
        />
      )}
    </div>
  );
}
