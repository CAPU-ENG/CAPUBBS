import type { MatchView, SlotView } from '../api';
import Avatar from './Avatar';

interface Props {
  slot: SlotView;
  match: MatchView | null;
  canSit: boolean;
  onSit: (slot: number) => void;
}

export default function SeatSpot({ slot, match, canSit, onSit }: Props) {
  if (!slot.username) {
    return canSit ? (
      <button className="seat-spot empty sittable" onClick={() => onSit(slot.slot)} aria-label={`坐到 ${slot.slot + 1} 号位`}>
        <span className="seat-plus" aria-hidden="true">+</span>
      </button>
    ) : (
      <div className="seat-spot empty" aria-hidden="true" />
    );
  }

  const seat = slot.seat >= 0 && match ? match.seats[slot.seat] : null;
  const storyteller = match !== null && slot.seat === match.storyteller;
  const acted = seat && match ? (match.phase === 'submit' ? seat.submitted : match.phase === 'vote' ? seat.voted : false) : false;
  const delta = match?.phase === 'reveal' ? match.deltas?.[slot.seat] ?? 0 : 0;
  const away = seat?.left || (!slot.online && !slot.bot);

  return (
    <div className={`seat-spot taken${storyteller ? ' storyteller' : ''}${away ? ' away' : ''}${slot.you ? ' you' : ''}`}>
      <span className="seat-avatar">
        <Avatar username={slot.username} avatar={slot.avatar} bot={slot.bot} size={46} />
        {storyteller && <span className="seat-badge teller" title="说书人">说</span>}
        {acted && !storyteller && <span className="seat-badge done" aria-hidden="true">✓</span>}
        {seat && <span className="seat-points">{seat.score}</span>}
        {delta > 0 && <span className="seat-delta">+{delta}</span>}
      </span>
      <span className="seat-id">{slot.username}</span>
      {slot.host && <span className="seat-host">房主</span>}
      {away && <span className="seat-away">{seat?.left ? '已退出' : '离线'}</span>}
    </div>
  );
}
