import type { MatchView, SlotView } from '../api';
import Avatar from './Avatar';

interface Props {
  slot: SlotView;
  match: MatchView | null;
  canSit: boolean;
  onSit: (slot: number) => void;
  /** Called when a taken seat is tapped; the page decides what that means. */
  onPick?: (slot: SlotView) => void;
}

export default function SeatSpot({ slot, match, canSit, onSit, onPick }: Props) {
  const place = slot.slot + 1;

  if (!slot.username) {
    return (
      <div className="seat-spot empty">
        {canSit ? (
          <button className="seat-circle sittable" onClick={() => onSit(slot.slot)} aria-label={`坐到 ${place} 号位`}>
            <span className="seat-plus" aria-hidden="true">+</span>
          </button>
        ) : (
          <span className="seat-circle" aria-hidden="true" />
        )}
        {/* The name line stays even when empty so seats never jump. */}
        <span className="seat-id placeholder">{place}</span>
      </div>
    );
  }

  const seat = slot.seat >= 0 && match ? match.seats[slot.seat] : null;
  const storyteller = match !== null && slot.seat === match.storyteller;
  const acted = seat && match
    ? match.phase === 'submit'
      ? seat.submitted
      : match.phase === 'vote'
        ? seat.voted
        : match.phase === 'reveal'
          ? Boolean(seat.ready)
          : false
    : false;
  const delta = match?.phase === 'reveal' ? match.deltas?.[slot.seat] ?? 0 : 0;
  const away = seat?.left || (!slot.online && !slot.bot);

  return (
    <button
      type="button"
      className={`seat-spot taken${storyteller ? ' storyteller' : ''}${away ? ' away' : ''}${slot.you ? ' you' : ''}`}
      onClick={() => onPick?.(slot)}
    >
      <span className="seat-circle">
        <Avatar username={slot.username} avatar={slot.avatar} bot={slot.bot} size={46} />
        {slot.host && <span className="seat-host" title="房主">房</span>}
        <span className="seat-place">{place}</span>
        {storyteller && <span className="seat-badge teller" title="说书人">说</span>}
        {acted && !storyteller && <span className="seat-badge done" aria-hidden="true">✓</span>}
        {seat && <span className="seat-points">{seat.score}</span>}
        {delta > 0 && <span className="seat-delta">+{delta}</span>}
      </span>
      <span className="seat-id">{slot.username}</span>
      {away && <span className="seat-away">{seat?.left ? '已退出' : '离线'}</span>}
    </button>
  );
}
