import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { TableView, TurnView } from '../../api';
import Avatar from '../../components/Avatar';
import CardPeek from '../../components/CardPeek';
import { usePeek } from '../../usePeek';
import type { ChartPlayer } from './ScoreChart';
import { outcomeText } from './labels';

interface Props {
  history: TurnView[];
  /** By seat. */
  players: ChartPlayer[];
  hidden: boolean;
}

/**
 * The match as a wall of paintings, one per turn: the clue, the storyteller's
 * card at its largest, and everyone else's below it. Swipe to walk along,
 * hold a card to enlarge it.
 */
export default function Gallery({ history, players, hidden }: Props) {
  // A skipped turn left nothing to hang.
  const turns = history.filter((turn) => turn.table.length > 0);
  const [index, setIndex] = useState(0);
  const wall = useRef<HTMLDivElement | null>(null);
  const peek = usePeek();

  const pitch = () => {
    const slides = wall.current?.children;
    if (!slides || slides.length < 2) return 1;
    return (slides[1] as HTMLElement).offsetLeft - (slides[0] as HTMLElement).offsetLeft || 1;
  };
  const go = (to: number) => wall.current?.scrollTo({ left: to * pitch(), behavior: 'smooth' });

  // Some browsers forget how far a wall was scrolled while it is not shown.
  const shown = useRef(index);
  shown.current = index;
  useLayoutEffect(() => {
    if (!hidden && wall.current) wall.current.scrollLeft = shown.current * pitch();
  }, [hidden]);
  // An enlarged card does not follow to another painting.
  const { clear } = peek;
  useEffect(() => clear(), [index, hidden, clear]);

  if (turns.length === 0) return <p className="muted center-block">暂无记录</p>;

  const current = turns[Math.min(index, turns.length - 1)];
  const held = current.table.find((card) => card.card.id === peek.peekId);
  const name = (seat: number) => players[seat]?.username ?? '';

  return (
    <section className="gallery" aria-label="展示柜">
      <div
        className="gallery-wall"
        ref={wall}
        onScroll={(event) => {
          const to = Math.round(event.currentTarget.scrollLeft / pitch());
          setIndex(Math.min(turns.length - 1, Math.max(0, to)));
        }}
      >
        {turns.map((turn) => (
          <Painting key={turn.index} turn={turn} players={players} bind={turn === current ? peek.bind : undefined} />
        ))}
      </div>
      <nav className="gallery-nav">
        <button className="icon-btn" aria-label="上一回合" disabled={index === 0} onClick={() => go(index - 1)}>‹</button>
        <span>第 {current.index + 1} 回合</span>
        <button className="icon-btn" aria-label="下一回合" disabled={index >= turns.length - 1} onClick={() => go(index + 1)}>›</button>
      </nav>
      {held && (
        <CardPeek
          card={held.card}
          caption={
            <>
              <strong>{held.isStory ? '★ ' : ''}{name(held.owner ?? -1)}</strong>
              {held.voters && held.voters.length > 0 && <span> ← {held.voters.map(name).join('、')}</span>}
            </>
          }
        />
      )}
    </section>
  );
}

interface PaintingProps {
  turn: TurnView;
  players: ChartPlayer[];
  /** Given to the painting in view only: a card can hang in several. */
  bind?: ReturnType<typeof usePeek>['bind'];
}

function Painting({ turn, players, bind }: PaintingProps) {
  const story = turn.table.find((card) => card.isStory);
  const decoys = turn.table.filter((card) => !card.isStory).sort((a, b) => (a.owner ?? 0) - (b.owner ?? 0));
  const rows = decoys.length > 4 ? 2 : 1;
  const cols = Math.max(1, Math.ceil(decoys.length / rows));

  const hang = (card: TableView, points: number) => {
    const owner = players[card.owner ?? -1];
    const face = card.isStory ? 22 : 16;
    return (
      <figure className={`hung${card.isStory ? ' hung-story' : ''}`} key={card.card.id}>
        <button className="card-tile" aria-label={owner?.username} {...bind?.(card.card.id)}>
          <img src={card.isStory ? card.card.src : card.card.thumb} alt="" loading="lazy" draggable={false} />
          {points > 0 && <span className="hung-points">+{points}</span>}
          {card.voters && card.voters.length > 0 && (
            <span className="hung-voters">
              {card.voters.map((v) => (
                <Avatar key={v} username={players[v]?.username ?? ''} avatar={players[v]?.avatar} bot={players[v]?.bot} size={face} />
              ))}
            </span>
          )}
        </button>
        <figcaption>
          <Avatar username={owner?.username ?? ''} avatar={owner?.avatar} bot={owner?.bot} size={16} />
          <span className="hung-name">{owner?.username}</span>
        </figcaption>
      </figure>
    );
  };

  return (
    <article className="painting">
      <header className="painting-head">
        <p className="painting-clue">「{turn.clue}」</p>
        {outcomeText[turn.outcome] && <span className={`outcome outcome-${turn.outcome}`}>{outcomeText[turn.outcome]}</span>}
      </header>
      <div className="painting-space">
        <div className="painting-cards" style={{ '--cols': cols, '--rows': rows } as React.CSSProperties}>
          {story && hang(story, turn.deltas[turn.storyteller])}
          <div className="painting-decoys">
            {/* Someone who played two cards has their points on the first. */}
            {decoys.map((card, i) => hang(card, decoys[i - 1]?.owner === card.owner ? 0 : turn.deltas[card.owner ?? -1] ?? 0))}
          </div>
        </div>
      </div>
    </article>
  );
}
