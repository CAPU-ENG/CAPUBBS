import type { ReactNode } from 'react';
import type { Card } from '../api';

interface Props {
  card: Card;
  caption?: ReactNode;
  /** Leaves the hand visible underneath so the held card can stand out there. */
  overHand?: boolean;
}

// CardPeek is the enlarged card shown while a finger is held down. It never
// takes pointer events itself, so sliding keeps updating which card shows.
export default function CardPeek({ card, caption, overHand }: Props) {
  return (
    <div className={`peek${overHand ? ' over-hand' : ''}`} aria-hidden="true">
      <img className="peek-img" src={card.src} alt="" draggable={false} />
      {caption && <div className="peek-caption">{caption}</div>}
    </div>
  );
}
