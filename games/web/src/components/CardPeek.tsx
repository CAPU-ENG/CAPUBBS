import type { ReactNode } from 'react';
import type { Card } from '../api';

interface Props {
  card: Card;
  caption?: ReactNode;
  /** Leaves the hand visible underneath so the held card can stand out there. */
  overHand?: boolean;
  /** The storyteller's clue, drawn exactly where it sits on the table. */
  clue?: { text: string; rect: DOMRect };
}

// CardPeek is the enlarged card shown while a finger is held down. It never
// takes pointer events itself, so sliding keeps updating which card shows.
export default function CardPeek({ card, caption, overHand, clue }: Props) {
  const style = clue ? ({ '--peek-top': `${Math.round(clue.rect.bottom + 10)}px` } as React.CSSProperties) : undefined;
  return (
    <div className={`peek${overHand ? ' over-hand' : ''}${clue ? ' with-clue' : ''}`} style={style} aria-hidden="true">
      {clue && (
        <p
          className="peek-clue"
          style={{ left: clue.rect.left, top: clue.rect.top, width: clue.rect.width, minHeight: clue.rect.height }}
        >
          {`「${clue.text}」`}
        </p>
      )}
      <img className="peek-img" src={card.src} alt="" draggable={false} />
      {caption && <div className="peek-caption">{caption}</div>}
    </div>
  );
}
