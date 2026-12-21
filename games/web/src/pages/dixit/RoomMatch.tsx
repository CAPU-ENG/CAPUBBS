import { useEffect, useMemo, useRef, useState } from 'react';
import type { Card, MatchView, RoomView, SlotView, TableView } from '../../api';
import CardPeek from '../../components/CardPeek';
import SeatSpot from '../../components/SeatSpot';
import TableLayout from '../../components/TableCards';
import { usePeek } from '../../usePeek';
import { useNow } from '../../useRoom';
import type { RunAction } from '../DixitRoomPage';
import HistorySheet from './HistorySheet';
import { outcomeText } from './labels';

interface Props {
  view: RoomView;
  match: MatchView;
  run: RunAction;
  busy: boolean;
  clockOffset: number;
  onPick: (slot: SlotView) => void;
}

const phaseText: Record<string, string> = { story: '说书', submit: '仿写', vote: '提名', reveal: '揭晓' };

export default function RoomMatch({ view, match, run, busy, clockOffset, onPick }: Props) {
  const seat = view.you.seat;
  const isPlayer = seat >= 0 && view.you.role === 'player';
  const isStoryteller = isPlayer && seat === match.storyteller;
  const storyteller = match.seats[match.storyteller];
  const phaseKey = `${match.turnIndex}:${match.phase}`;

  const [staged, setStaged] = useState<string[]>([]);
  const [votes, setVotes] = useState<string[]>([]);
  const [clue, setClue] = useState('');
  const [clueOpen, setClueOpen] = useState(false);
  const [drag, setDrag] = useState<{ dx: number; dy: number; over: boolean } | null>(null);
  const overTable = useRef(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const tableRef = useRef<HTMLDivElement | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    setStaged([]);
    setVotes([]);
    setDrag(null);
    setClueOpen(false);
    if (match.phase === 'story') setClue('');
  }, [phaseKey, match.phase]);

  const now = useNow(clockOffset, !match.paused && match.deadline > 0);
  const secondsLeft = match.paused
    ? Math.ceil(match.remaining / 1000)
    : match.deadline > 0
      ? Math.max(0, Math.ceil((match.deadline - now) / 1000))
      : 0;

  const playing = isPlayer && !match.paused && !match.seats[seat].left;
  const needCards = match.phase === 'story' ? 1 : match.cardsPerListener;
  const canStage =
    playing &&
    ((match.phase === 'story' && isStoryteller) ||
      (match.phase === 'submit' && !isStoryteller && match.mySubmission.length === 0));
  const canVote = playing && match.phase === 'vote' && !isStoryteller && match.myVotes.length === 0;

  const hand = match.hand.filter((card) => !staged.includes(card.id));
  const stagedCards = staged
    .map((id) => match.hand.find((card) => card.id === id))
    .filter((card): card is Card => Boolean(card));

  // A card dropped anywhere in the middle counts as played; the middle is the table.
  const dropCard = (id: string) => {
    if (!canStage) return;
    setStaged((current) => {
      if (current.includes(id)) return current;
      if (current.length >= needCards) return [...current.slice(1), id];
      return [...current, id];
    });
  };

  // Hand gestures: long-press (or hover) to enlarge, slide to walk the hand,
  // drag up to play.
  const handPeek = usePeek({
    draggable: () => canStage,
    onDragStart: () => {
      overTable.current = false;
      setDrag({ dx: 0, dy: 0, over: false });
    },
    onDragMove: (dx, dy, event) => {
      // The table may scroll past the hand; only its visible part counts.
      const rect = tableRef.current?.getBoundingClientRect();
      const view = scrollRef.current?.getBoundingClientRect();
      overTable.current = Boolean(rect && view && event.clientY < Math.min(rect.bottom, view.bottom));
      setDrag({ dx, dy, over: overTable.current });
    },
    onDragEnd: (id) => {
      if (overTable.current) dropCard(id);
      overTable.current = false;
      setDrag(null);
    },
  });
  const tablePeek = usePeek({
    onTap: (id) => {
      if (!canVote) return;
      const card = match.table.find((t) => t.card.id === id);
      if (!card || card.mine) return;
      setVotes((current) => {
        if (current.includes(id)) return current.filter((x) => x !== id);
        if (match.maxVotes === 1) return [id];
        if (current.length >= match.maxVotes) return [...current.slice(1), id];
        return [...current, id];
      });
    },
  });
  const stagePeek = usePeek({
    onTap: (id) => setStaged((current) => current.filter((x) => x !== id)),
  });

  const peekCard =
    (handPeek.peekId && match.hand.find((c) => c.id === handPeek.peekId)) ||
    (stagePeek.peekId && match.hand.find((c) => c.id === stagePeek.peekId)) ||
    (tablePeek.peekId && match.table.find((t) => t.card.id === tablePeek.peekId)?.card) ||
    null;

  // Cards are attributed by place number, the same number shown on the seat.
  const place = (index: number | undefined) =>
    index === undefined || index < 0 ? '' : `${match.seatSlots?.[index] ?? index + 1}`;
  const peekCaption = (() => {
    if (!tablePeek.peekId || match.phase !== 'reveal') return undefined;
    const card = match.table.find((t) => t.card.id === tablePeek.peekId);
    if (!card) return undefined;
    return (
      <>
        <strong>{card.isStory ? '★ ' : ''}{place(card.owner)} 号位</strong>
        {card.voters && card.voters.length > 0 && <span> ← {card.voters.map((v) => `${place(v)} 号`).join('、')}</span>}
      </>
    );
  })();

  const commit = async () => {
    if (match.phase === 'story') {
      if (await run('story', { card: staged[0], clue })) {
        setStaged([]);
        setClueOpen(false);
      }
    } else if (match.phase === 'submit') {
      if (await run('submit', { cards: staged })) setStaged([]);
    } else if (match.phase === 'vote') {
      if (await run('vote', { cards: votes })) setVotes([]);
    }
  };

  const readyCount = match.seats.filter((s) => !s.left && s.ready).length;
  const activeCount = match.seats.filter((s) => !s.left).length;
  const iAmReady = isPlayer && Boolean(match.seats[seat]?.ready);

  const waiting = useMemo(() => {
    if (match.paused) return '人数不足，已暂停';
    if (!isPlayer) return '观战中';
    switch (match.phase) {
      case 'story':
        return isStoryteller ? '' : `等待 ${storyteller.username} 说书`;
      case 'submit':
        return isStoryteller || match.mySubmission.length > 0 ? '等待其他玩家仿写' : '';
      case 'vote':
        return isStoryteller || match.myVotes.length > 0 ? '等待其他玩家提名' : '';
      default:
        return '';
    }
  }, [match, isPlayer, isStoryteller, storyteller]);

  // Face-down cards appear in the middle as players commit, then flip over.
  const playedCount = match.seats.reduce(
    (n, s, i) => n + (i === match.storyteller ? (match.clue ? 1 : 0) : s.submitted ? match.cardsPerListener : 0),
    0,
  );
  const backs = Array.from({ length: playedCount }, (_, i) => i);
  const showTable = match.phase === 'vote' || match.phase === 'reveal';

  const left = view.slots.slice(0, 5);
  const right = view.slots.slice(5, 10);

  return (
    <>
      <section className={`phase-banner phase-${match.phase}${match.paused ? ' paused' : ''}`}>
        <Hourglass running={!match.paused && secondsLeft > 0} />
        <span className="phase-name">{match.paused ? '已暂停' : phaseText[match.phase] ?? ''}</span>
        {secondsLeft > 0 && (
          <span className={`phase-time${secondsLeft <= 10 && !match.paused ? ' urgent' : ''}`}>剩余 {secondsLeft} 秒</span>
        )}
        <span className="phase-progress">
          第 {match.round}/{match.totalRounds} 轮 · {Math.min(match.turnIndex + 1, match.totalTurns)}/{match.totalTurns}
        </span>
        <button className="link-btn" onClick={() => setHistoryOpen(true)}>记录</button>
      </section>

      <div className="board-scroll" ref={scrollRef}>
      <section className="board">
        <div className="seat-column">
          {left.map((slot) => (
            <SeatSpot key={slot.slot} slot={slot} match={match} canSit={false} onSit={() => undefined} onPick={onPick} />
          ))}
        </div>

        {/* The whole middle is the table: no surface, no drop slot. */}
        <div className={`table-area${drag?.over ? ' drop' : ''}`} ref={tableRef}>
          <div className={`clue-plate${match.clue ? '' : ' empty'}`}>
            <span className="clue-teller">{place(match.storyteller)} 号位 · {storyteller.username}</span>
            <p className="clue-words">{match.clue ? `「${match.clue}」` : '正在构思描述'}</p>
            {match.phase === 'reveal' && match.outcome && outcomeText[match.outcome] && (
              <span className={`outcome outcome-${match.outcome}`}>{outcomeText[match.outcome]}</span>
            )}
          </div>

          {showTable ? (
            <TableLayout
              items={match.table}
              render={(card: TableView) => {
                const selected = votes.includes(card.card.id);
                const voted = match.myVotes.includes(card.card.id);
                const revealed = match.phase === 'reveal';
                return (
                  <button
                    key={card.card.id}
                    className={`card-tile table-card${selected ? ' selected' : ''}${card.mine ? ' mine' : ''}${card.isStory && revealed ? ' story' : ''}${voted ? ' voted' : ''}`}
                    {...tablePeek.bind(card.card.id)}
                  >
                    <img src={card.card.thumb} alt="" loading="lazy" draggable={false} />
                    {revealed && card.isStory && <span className="card-mark story" title="主角卡">★</span>}
                    {card.mine && !card.isStory && <span className="card-mark mine" title="我的牌">●</span>}
                    {revealed && (
                      <span className="card-caption">
                        <span className="owner">{place(card.owner)}</span>
                        {card.voters && card.voters.length > 0 && (
                          <span className="votes">{card.voters.map((v) => place(v)).join(' ')}</span>
                        )}
                      </span>
                    )}
                  </button>
                );
              }}
            />
          ) : (
            <TableLayout items={backs} render={(i: number) => <span className="card-tile card-back" key={i} />} />
          )}

          {stagedCards.length > 0 && (
            <div className="pending-row">
              {stagedCards.map((card) => (
                <button className="card-tile pending-card" key={card.id} {...stagePeek.bind(card.id)}>
                  <img src={card.thumb} alt="" draggable={false} />
                  <span className="card-mark mine">●</span>
                </button>
              ))}
            </div>
          )}

          {waiting && <p className={`status-line${match.paused ? ' paused' : ''}`}>{waiting}</p>}
          {canStage && stagedCards.length === 0 && <p className="status-line hint">把手牌拖到中间</p>}
        </div>

        <div className="seat-column">
          {right.map((slot) => (
            <SeatSpot key={slot.slot} slot={slot} match={match} canSit={false} onSit={() => undefined} onPick={onPick} />
          ))}
        </div>
      </section>
      </div>

      <div className="match-action">
        {canStage && (
          <button
            className="btn primary wide"
            disabled={busy || staged.length !== needCards}
            onClick={() => (match.phase === 'story' ? setClueOpen(true) : void commit())}
          >
            {match.phase === 'story' ? '确定这张' : '确认仿写'}
            {needCards > 1 && <span className="sel-count">{staged.length}/{needCards}</span>}
          </button>
        )}
        {canVote && (
          <button className="btn primary wide" disabled={busy || votes.length < 1} onClick={() => void commit()}>
            确认提名
            {match.maxVotes > 1 && <span className="sel-count">{votes.length}/{match.maxVotes}</span>}
          </button>
        )}
        {match.phase === 'reveal' && !match.paused && isPlayer && (
          <button className="btn primary wide" disabled={busy || iAmReady} onClick={() => void run('next')}>
            {iAmReady ? '等待其他玩家' : match.turnIndex + 1 >= match.totalTurns ? '查看结果' : '下一回合'}
            <span className="sel-count">{readyCount}/{activeCount}</span>
          </button>
        )}
      </div>

      {isPlayer && hand.length > 0 && (
        <section className={`hand-fan${canStage ? ' active' : ''}${handPeek.peekId ? ' peeking' : ''}`} style={{ '--hand-count': hand.length } as React.CSSProperties}>
          {hand.map((card, index) => {
            const mid = (hand.length - 1) / 2;
            const offset = index - mid;
            const dragging = handPeek.dragId === card.id;
            const raised = handPeek.peekId === card.id;
            const style = {
              '--i': index,
              '--angle': `${offset * Math.min(7, 44 / hand.length)}deg`,
              '--lift': `${Math.abs(offset) ** 1.6 * 2}px`,
              ...(dragging && drag ? { transform: `translate(${drag.dx}px, ${drag.dy}px) scale(1.04)`, zIndex: 40 } : {}),
            } as React.CSSProperties;
            return (
              <button
                key={card.id}
                className={`card-tile fan-card${dragging ? ' dragging' : ''}${raised ? ' raised' : ''}`}
                style={style}
                {...handPeek.bind(card.id)}
              >
                <img src={card.thumb} alt="" loading="lazy" draggable={false} />
              </button>
            );
          })}
        </section>
      )}

      {clueOpen && stagedCards[0] && (
        <div className="overlay" role="presentation" onClick={() => setClueOpen(false)}>
          <div className="dialog" role="dialog" aria-modal="true" aria-label="写描述" onClick={(e) => e.stopPropagation()}>
            <img className="dialog-card" src={stagedCards[0].thumb} alt="" draggable={false} />
            <textarea
              className="input clue-input"
              value={clue}
              maxLength={60}
              rows={2}
              autoFocus
              placeholder="用一句话描述这张牌"
              onChange={(e) => setClue(e.target.value)}
            />
            <div className="dialog-actions">
              <button
                className="btn"
                onClick={() => {
                  setStaged([]);
                  setClueOpen(false);
                }}
              >
                换一张
              </button>
              <button className="btn primary" disabled={busy || clue.trim().length === 0} onClick={() => void commit()}>
                确认
              </button>
            </div>
          </div>
        </div>
      )}

      {peekCard && <CardPeek card={peekCard} caption={peekCaption} overHand={Boolean(handPeek.peekId)} />}
      {historyOpen && <HistorySheet match={match} onClose={() => setHistoryOpen(false)} />}
    </>
  );
}

// Hourglass turns over and over while the clock is running.
function Hourglass({ running }: { running: boolean }) {
  return (
    <svg className={`hourglass${running ? ' running' : ''}`} viewBox="0 0 24 24" width="20" height="20" aria-hidden="true">
      <path d="M6 3h12M6 21h12" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" />
      <path
        d="M7 3c0 4.5 3.5 6 5 9-1.5 3-5 4.5-5 9h10c0-4.5-3.5-6-5-9 1.5-3 5-4.5 5-9"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.9"
        strokeLinejoin="round"
      />
      <path d="M9.2 19.6h5.6L12 16.4z" fill="currentColor" />
    </svg>
  );
}
