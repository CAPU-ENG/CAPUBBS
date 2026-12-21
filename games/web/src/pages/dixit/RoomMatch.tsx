import { useEffect, useMemo, useRef, useState } from 'react';
import type { Card, MatchView, RoomView, TableView } from '../../api';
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
}

const phaseText: Record<string, string> = { story: '说书', submit: '出牌', vote: '投票', reveal: '揭晓' };

export default function RoomMatch({ view, match, run, busy, clockOffset }: Props) {
  const seat = view.you.seat;
  const isPlayer = seat >= 0 && view.you.role === 'player';
  const isStoryteller = isPlayer && seat === match.storyteller;
  const isHost = view.host === view.you.username;
  const storyteller = match.seats[match.storyteller];
  const phaseKey = `${match.turnIndex}:${match.phase}`;

  const [staged, setStaged] = useState<string[]>([]);
  const [votes, setVotes] = useState<string[]>([]);
  const [clue, setClue] = useState('');
  const [drag, setDrag] = useState<{ dx: number; dy: number; over: boolean } | null>(null);
  const overTable = useRef(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const tableRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    setStaged([]);
    setVotes([]);
    setDrag(null);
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

  // Hand gestures: long-press to enlarge, slide to walk the hand, drag up to play.
  const handPeek = usePeek({
    draggable: () => canStage,
    onDragStart: () => {
      overTable.current = false;
      setDrag({ dx: 0, dy: 0, over: false });
    },
    onDragMove: (dx, dy, event) => {
      const rect = tableRef.current?.getBoundingClientRect();
      overTable.current = Boolean(rect && event.clientY < rect.bottom);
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

  // A card dropped above the table joins the staged pile.
  const dropCard = (id: string) => {
    if (!canStage) return;
    setStaged((current) => {
      if (current.includes(id)) return current;
      if (current.length >= needCards) return [...current.slice(1), id];
      return [...current, id];
    });
  };

  const peekCard =
    (handPeek.peekId && match.hand.find((c) => c.id === handPeek.peekId)) ||
    (stagePeek.peekId && match.hand.find((c) => c.id === stagePeek.peekId)) ||
    (tablePeek.peekId && match.table.find((t) => t.card.id === tablePeek.peekId)?.card) ||
    null;

  const name = (index: number | undefined) => (index === undefined || index < 0 ? '' : match.seats[index]?.username ?? '');
  const peekCaption = (() => {
    if (!tablePeek.peekId || match.phase !== 'reveal') return undefined;
    const card = match.table.find((t) => t.card.id === tablePeek.peekId);
    if (!card) return undefined;
    return (
      <>
        <strong>{card.isStory ? '主角卡 · ' : ''}{name(card.owner)}</strong>
        {card.voters && card.voters.length > 0 && <span> ← {card.voters.map(name).join('、')}</span>}
      </>
    );
  })();

  const commit = async () => {
    if (match.phase === 'story') {
      if (await run('story', { card: staged[0], clue })) setStaged([]);
    } else if (match.phase === 'submit') {
      if (await run('submit', { cards: staged })) setStaged([]);
    } else if (match.phase === 'vote') {
      if (await run('vote', { cards: votes })) setVotes([]);
    }
  };

  const confirmLabel = match.phase === 'vote' ? '确认投票' : '确认出牌';
  const canConfirm =
    !busy &&
    (match.phase === 'vote'
      ? canVote && votes.length >= 1
      : canStage && staged.length === needCards && (match.phase !== 'story' || clue.trim().length > 0));

  const waiting = useMemo(() => {
    if (match.paused) return '人数不足，已暂停';
    if (!isPlayer) return '观战中';
    switch (match.phase) {
      case 'story':
        return isStoryteller ? '' : `等待 ${storyteller.username} 说书`;
      case 'submit':
        return isStoryteller || match.mySubmission.length > 0 ? '等待其他玩家出牌' : '';
      case 'vote':
        return isStoryteller || match.myVotes.length > 0 ? '等待其他玩家投票' : '';
      default:
        return '';
    }
  }, [match, isPlayer, isStoryteller, storyteller]);

  // Face-down cards appear in the middle as players commit, then flip over.
  const playedCount = match.seats.reduce((n, s, i) => n + (i === match.storyteller ? (match.clue ? 1 : 0) : s.submitted ? match.cardsPerListener : 0), 0);
  const backs = Array.from({ length: playedCount }, (_, i) => i);
  const showTable = match.phase === 'vote' || match.phase === 'reveal';

  const left = view.slots.slice(0, 5);
  const right = view.slots.slice(5, 10);

  return (
    <>
      <section className="match-head">
        <div className="match-progress">
          第 {match.round}/{match.totalRounds} 轮 · {Math.min(match.turnIndex + 1, match.totalTurns)}/{match.totalTurns}
        </div>
        <span className={`phase-pill phase-${match.phase}${match.paused ? ' paused' : ''}`}>
          {phaseText[match.phase] ?? ''}
          {secondsLeft > 0 && <span className={`timer${secondsLeft <= 10 && !match.paused ? ' urgent' : ''}`}>{secondsLeft}s</span>}
        </span>
        <button className="link-btn" onClick={() => setHistoryOpen(true)}>记录</button>
      </section>

      <section className="board">
        <div className="seat-column">
          {left.map((slot) => (
            <SeatSpot key={slot.slot} slot={slot} match={match} canSit={false} onSit={() => undefined} />
          ))}
        </div>

        <div className="table-area" ref={tableRef}>
          <div className={`clue-plate${match.clue ? '' : ' empty'}`}>
            <span className="clue-teller">{storyteller.username}</span>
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
                return (
                  <button
                    key={card.card.id}
                    className={`card-tile table-card${selected ? ' selected' : ''}${card.mine ? ' mine' : ''}${card.isStory ? ' story' : ''}${voted ? ' voted' : ''}`}
                    {...tablePeek.bind(card.card.id)}
                  >
                    <img src={card.card.thumb} alt="" loading="lazy" draggable={false} />
                    {match.phase === 'reveal' ? (
                      <span className="card-caption">
                        <span className="owner">{card.isStory ? '★ ' : ''}{name(card.owner)}</span>
                        {card.voters && card.voters.length > 0 && <span className="votes">{card.voters.length}</span>}
                      </span>
                    ) : card.mine ? (
                      <span className="card-caption"><span className="owner">我的</span></span>
                    ) : null}
                  </button>
                );
              }}
            />
          ) : (
            <TableLayout items={backs} render={(i: number) => <span className="card-tile card-back" key={i} />} />
          )}

          {waiting && <p className={`status-line${match.paused ? ' paused' : ''}`}>{waiting}</p>}
        </div>

        <div className="seat-column">
          {right.map((slot) => (
            <SeatSpot key={slot.slot} slot={slot} match={match} canSit={false} onSit={() => undefined} />
          ))}
        </div>
      </section>

      {canStage && (
        <section className={`stage-tray${drag?.over ? ' active' : ''}`}>
          {stagedCards.length === 0 ? (
            <span className="stage-hint">把手牌拖到这里</span>
          ) : (
            stagedCards.map((card) => (
              <button className="card-tile staged-card" key={card.id} {...stagePeek.bind(card.id)}>
                <img src={card.thumb} alt="" draggable={false} />
              </button>
            ))
          )}
        </section>
      )}

      {match.phase === 'story' && isStoryteller && playing && (
        <textarea
          className="input clue-input"
          value={clue}
          maxLength={60}
          rows={2}
          placeholder="描述"
          onChange={(e) => setClue(e.target.value)}
        />
      )}

      {(canStage || canVote) && (
        <div className="sticky-action">
          <button className="btn primary wide" disabled={!canConfirm} onClick={() => void commit()}>
            {confirmLabel}
            {(match.phase === 'vote' ? match.maxVotes > 1 : needCards > 1) && (
              <span className="sel-count">{match.phase === 'vote' ? votes.length : staged.length}/{match.phase === 'vote' ? match.maxVotes : needCards}</span>
            )}
          </button>
        </div>
      )}
      {match.phase === 'reveal' && isHost && !match.paused && (
        <div className="sticky-action">
          <button className="btn primary wide" disabled={busy} onClick={() => void run('next')}>
            {match.turnIndex + 1 >= match.totalTurns ? '查看结果' : '下一回合'}
          </button>
        </div>
      )}

      {isPlayer && hand.length > 0 && (
        <section className={`hand-fan${canStage ? ' active' : ''}`} style={{ '--hand-count': hand.length } as React.CSSProperties}>
          {hand.map((card, index) => {
            const mid = (hand.length - 1) / 2;
            const offset = index - mid;
            const dragging = handPeek.dragId === card.id;
            const style = {
              '--i': index,
              '--angle': `${offset * Math.min(7, 44 / hand.length)}deg`,
              '--lift': `${Math.abs(offset) ** 1.6 * 2}px`,
              ...(dragging && drag ? { transform: `translate(${drag.dx}px, ${drag.dy}px) scale(1.04)`, zIndex: 40 } : {}),
            } as React.CSSProperties;
            return (
              <button
                key={card.id}
                className={`card-tile fan-card${dragging ? ' dragging' : ''}`}
                style={style}
                {...handPeek.bind(card.id)}
              >
                <img src={card.thumb} alt="" loading="lazy" draggable={false} />
              </button>
            );
          })}
        </section>
      )}

      {peekCard && <CardPeek card={peekCard} caption={peekCaption} />}
      {historyOpen && <HistorySheet match={match} onClose={() => setHistoryOpen(false)} />}
    </>
  );
}
