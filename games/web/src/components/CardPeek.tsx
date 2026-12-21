import type { ReactNode } from 'react';
import type { Card } from '../api';

interface Props {
  card: Card;
  caption?: ReactNode;
}

// CardPeek is the enlarged card shown while a finger is held down. It never
// takes pointer events itself, so sliding keeps updating which card shows.
export default function CardPeek({ card, caption }: Props) {
  return (
    <div className="peek" aria-hidden="true">
      <img className="peek-img" src={card.src} alt="" draggable={false} />
      {caption && <div className="peek-caption">{caption}</div>}
    </div>
  );
}
