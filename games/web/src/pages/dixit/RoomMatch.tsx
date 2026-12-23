import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { isRevealed, type Card, type MatchView, type RoomView, type SlotView, type TableView } from '../../api';
import CardPeek from '../../components/CardPeek';
import SeatSpot from '../../components/SeatSpot';
import TableLayout, { useTableFit } from '../../components/TableCards';
import CardCaption from '../../components/CardCaption';
import { usePeek } from '../../usePeek';
import { useNow } from '../../useRoom';
import type { RunAction } from '../DixitRoomPage';
import { outcomeText } from './labels';

interface Props {
  view: RoomView;
  match: MatchView;
  run: RunAction;
  busy: boolean;
  clockOffset: number;
  onPick: (slot: SlotView) => void;
}

const phaseText: Record<string, string> = { story: '说书', submit: '仿写', vote: '提名', reveal: '揭晓', encore: '加戏' };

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
  const tableRef = useRef<HTMLDivElement | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const cardsRef = useRef<HTMLDivElement | null>(null);
  const clueRef = useRef<HTMLParagraphElement | null>(null);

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

  const revealed = isRevealed(match);
  const playing = isPlayer && !match.paused && !match.seats[seat].left;
  const needCards = match.phase === 'story' ? 1 : match.cardsPerListener;
  const canStage =
    playing &&
    ((match.phase === 'story' && isStoryteller) ||
      (match.phase === 'submit' && !isStoryteller && match.mySubmission.length === 0));
  const canAnswer = playing && match.phase === 'encore' && !isStoryteller && !match.seats[seat].encoreVoted;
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
    if (!tablePeek.peekId || !revealed) return undefined;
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
    const lastEncore = match.history[match.history.length - 1]?.encore;
    const encoreResult = lastEncore ? (lastEncore === 'approved' ? '加戏通过，' : '加戏未通过，') : '';
    if (!isPlayer) return '观战中';
    switch (match.phase) {
      case 'story':
        return isStoryteller ? '' : `${encoreResult}等待 ${storyteller.username} 说书`;
      case 'submit':
        return isStoryteller || match.mySubmission.length > 0 ? '等待其他玩家仿写' : '';
      case 'vote':
        return isStoryteller || match.myVotes.length > 0 ? '等待其他玩家提名' : '';
      case 'encore':
        return canAnswer ? `${storyteller.username} 想加戏，是否同意？` : '等待其他玩家表决';
      default:
        return '';
    }
  }, [match, isPlayer, isStoryteller, storyteller, canAnswer]);

  // Face-down cards appear in the middle as players commit, then flip over.
  const playedCount = match.seats.reduce(
    (n, s, i) => n + (i === match.storyteller ? (match.clue ? 1 : 0) : s.submitted ? match.cardsPerListener : 0),
    0,
  );
  const showTable = match.phase === 'vote' || revealed;
  // Before the reveal the table shows face-down cards plus your own cards
  // waiting to be confirmed, all at the same size.
  type Slot = { kind: 'back'; key: number } | { kind: 'pending'; card: Card };
  const early: Slot[] = [
    ...Array.from({ length: playedCount }, (_, key) => ({ kind: 'back' as const, key })),
    ...stagedCards.map((card) => ({ kind: 'pending' as const, card })),
  ];
  const fit = useTableFit(cardsRef, showTable ? match.table.length : early.length);

  const tellerSlot = view.slots.find((slot) => slot.seat === match.storyteller)?.slot ?? -1;
  const compact = useCompactBoard(scrollRef);
  const left = view.slots.slice(0, 5);
  const right = view.slots.slice(5, 10);

  return (
    <>
      <section className={`phase-banner tone-${match.paused ? 'paused' : match.phase}`}>
        <span className="phase-side">第 {match.round}/{match.totalRounds} 轮</span>
        <span className="phase-center">
          <Hourglass running={!match.paused && secondsLeft > 0} />
          <span className="phase-name">{match.paused ? '已暂停' : phaseText[match.phase] ?? ''}</span>
          {secondsLeft > 0 && (
            <span className={`phase-time${secondsLeft <= 10 && !match.paused ? ' urgent' : ''}`}>{secondsLeft} 秒</span>
          )}
        </span>
        <span className="phase-side end">第 {match.turnIndex + 1}/{match.totalTurns} 回合</span>
      </section>

      <div className={`board-scroll${compact ? ' compact' : ''}`} ref={scrollRef}>
      <section className="board">
        <div className="seat-column">
          {left.map((slot) => (
            <SeatSpot key={slot.slot} slot={slot} match={match} canSit={false} onSit={() => undefined} onPick={onPick} />
          ))}
        </div>

        {/* The whole middle is the table: no surface, no drop slot. */}
        <div className={`table-area${drag?.over ? ' drop' : ''}`} ref={tableRef}>
          <div className={`clue-plate${match.clue ? '' : ' empty'}`}>
            <p className="clue-words" ref={clueRef} style={peekCard && match.clue ? { visibility: 'hidden' } : undefined}>{match.clue ? `「${match.clue}」` : '正在构思描述'}</p>
            {revealed && match.outcome && outcomeText[match.outcome] && (
              <span className={`outcome outcome-${match.outcome}`}>{outcomeText[match.outcome]}</span>
            )}
          </div>

          <div className="table-cards" ref={cardsRef}>
            {showTable ? (
              <TableLayout
                items={match.table}
                fit={fit}
                render={(card: TableView) => {
                  const selected = votes.includes(card.card.id);
                  const voted = match.myVotes.includes(card.card.id);
                  return (
                    <button
                      key={card.card.id}
                      className={`card-tile table-card${selected ? ' selected' : ''}${card.mine ? ' mine' : ''}${card.isStory && revealed ? ' story' : ''}${voted ? ' voted' : ''}`}
                      {...tablePeek.bind(card.card.id)}
                    >
                      <img src={card.card.thumb} alt="" loading="lazy" draggable={false} />
                      {revealed && card.isStory && <span className="card-mark story" title="主角卡">★</span>}
                      {card.mine && !card.isStory && <span className="card-mark mine" title="我的牌">●</span>}
                      {revealed && <CardCaption owner={place(card.owner)} voters={(card.voters ?? []).map((v) => place(v))} />}
                    </button>
                  );
                }}
              />
            ) : (
              <TableLayout
                items={early}
                fit={fit}
                render={(item: Slot) =>
                  item.kind === 'back' ? (
                    <span className="card-tile table-card card-back" key={`b${item.key}`} />
                  ) : (
                    <button className="card-tile table-card pending-card" key={item.card.id} {...stagePeek.bind(item.card.id)}>
                      <img src={item.card.thumb} alt="" draggable={false} />
                      <span className="card-mark mine">●</span>
                    </button>
                  )
                }
              />
            )}
          </div>

          {waiting && <p className={`status-line${match.paused ? ' paused' : ''}`}>{waiting}</p>}
          {canStage && stagedCards.length === 0 && <p className="status-line hint">把手牌拖到中间，可以长按查看大图</p>}
          {canVote && <p className="status-line hint">猜出说书人的卡牌，可长按查看大图</p>}
          {isStoryteller && match.phase === 'story' && !match.paused && (
            <p className="story-cue" key={match.turnIndex} role="status" aria-label="现在开始说书">
              <span>现在</span>
              <span>开始</span>
              <span>说书</span>
            </p>
          )}
        </div>

        <div className="seat-column">
          {right.map((slot) => (
            <SeatSpot key={slot.slot} slot={slot} match={match} canSit={false} onSit={() => undefined} onPick={onPick} />
          ))}
        </div>
      </section>
      </div>
      {/* On a short screen every player must stay visible: seats squeeze
          together and the storyteller marker, which needs room, is left out.
          It comes after the board because it measures the board as it mounts. */}
      {!compact && <TellerDrop host={scrollRef} slot={tellerSlot} tick={phaseKey} />}
      {(canStage || canVote) && secondsLeft > 0 && secondsLeft <= 10 && <div className="hurry-frame" aria-hidden="true" />}

      {/* Always present at a fixed height, so the board above never resizes. */}
      <div className="match-action">
        {canStage && (
          <button
            className="btn primary"
            disabled={busy || staged.length !== needCards}
            onClick={() => (match.phase === 'story' ? setClueOpen(true) : void commit())}
          >
            {match.phase === 'story' ? '确定这张' : '确认仿写'}
            {needCards > 1 && <span className="sel-count">{staged.length}/{needCards}</span>}
          </button>
        )}
        {canVote && (
          <button className="btn primary" disabled={busy || votes.length < 1} onClick={() => void commit()}>
            确认提名
            {match.maxVotes > 1 && <span className="sel-count">{votes.length}/{match.maxVotes}</span>}
          </button>
        )}
        {match.phase === 'reveal' && !match.paused && isStoryteller && view.settings.encore && !iAmReady && (
          <button className="btn" disabled={busy} onClick={() => void run('encore')}>加戏</button>
        )}
        {canAnswer && (
          <>
            <button className="btn" disabled={busy} onClick={() => void run('encorevote', { agree: false })}>不同意</button>
            <button className="btn primary" disabled={busy} onClick={() => void run('encorevote', { agree: true })}>同意</button>
          </>
        )}
        {match.phase === 'reveal' && !match.paused && isPlayer && (
          <button className="btn primary" disabled={busy || iAmReady} onClick={() => void run('next')}>
            {iAmReady ? '等待其他玩家' : match.lastTurn ? '查看结果' : '下一回合'}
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
              '--angle': `${offset * Math.min(5, 30 / hand.length)}deg`,
              '--lift': `${Math.abs(offset) ** 1.6 * 1.4}px`,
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
          <form
            className="dialog clue-dialog"
            role="dialog"
            aria-modal="true"
            aria-label="写描述"
            onClick={(e) => e.stopPropagation()}
            onSubmit={(e) => {
              e.preventDefault();
              if (!busy && clue.trim()) void commit();
            }}
          >
            <img className="dialog-card" src={stagedCards[0].src} alt="" draggable={false} />
            <input
              className="input clue-input"
              value={clue}
              maxLength={60}
              autoFocus
              enterKeyHint="done"
              placeholder="用一句话描述这张牌"
              onChange={(e) => setClue(e.target.value)}
            />
            <div className="dialog-actions">
              <button
                type="button"
                className="btn"
                onClick={() => {
                  setStaged([]);
                  setClueOpen(false);
                }}
              >
                换一张
              </button>
              <button type="submit" className="btn primary" disabled={busy || clue.trim().length === 0}>
                确认
              </button>
            </div>
          </form>
        </div>
      )}

      {peekCard && (
        <CardPeek
          card={peekCard}
          caption={peekCaption}
          overHand={Boolean(handPeek.peekId)}
          // Keep the clue in view, in its usual place, while studying a card.
          clue={match.clue && clueRef.current ? { text: match.clue, rect: clueRef.current.getBoundingClientRect() } : undefined}
        />
      )}
    </>
  );
}

// Height one seat column needs at full size: five seats of
// 46 (avatar) + 3 + 8 (gap under the marker) + 16 (ID) + 3 + 14 (note),
// four 10px gaps, 10 + 4 column padding and 8 + 8 board padding.
const FULL_BOARD_HEIGHT = 5 * 90 + 4 * 10 + 14 + 16;

function useCompactBoard(ref: React.RefObject<HTMLDivElement | null>) {
  const [compact, setCompact] = useState(false);
  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return;
    const check = () => setCompact(element.clientHeight < FULL_BOARD_HEIGHT);
    check();
    const observer = new ResizeObserver(check);
    observer.observe(element);
    return () => observer.disconnect();
  }, [ref]);
  return compact;
}

type Side = 'left' | 'right';
interface DropShape {
  /** Distance from the screen edge to the avatar centre. */
  cx: number;
  /** Vertical centre of the avatar. */
  cy: number;
  /** 0 = fully drawn back into the edge, 1 = fully out. */
  a: number;
}
interface Tween {
  from: DropShape;
  to: DropShape;
  start: number;
  delay: number;
  duration: number;
}

const HEAD_RADIUS = 30;
const SLIDE_MS = 520;
const RETRACT_MS = 300;
const GROW_MS = 380;

const ease = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2);

function tweenAt(tween: Tween, now: number): { shape: DropShape; done: boolean } {
  const t = tween.duration <= 0 ? 1 : Math.min(1, Math.max(0, (now - tween.start - tween.delay) / tween.duration));
  const k = ease(t);
  const mix = (x: number, y: number) => x + (y - x) * k;
  return {
    shape: { cx: mix(tween.from.cx, tween.to.cx), cy: mix(tween.from.cy, tween.to.cy), a: mix(tween.from.a, tween.to.a) },
    done: t >= 1,
  };
}

// dropPath draws the marker: a circle around the avatar joined to the screen
// edge by a rectangle of the same height.
function dropPath(side: Side, width: number, height: number, { cx, cy, a }: DropShape) {
  if (a < 0.002 || height <= 0) return '';
  const left = side === 'left';
  const x = (v: number) => (left ? v : width - v).toFixed(1);
  const y = (v: number) => v.toFixed(1);
  const c = cx * a;
  const r = HEAD_RADIUS * a;
  return [
    `M${x(0)},${y(cy - r)}`,
    `L${x(c)},${y(cy - r)}`,
    // Mirroring for the right edge flips the arc's direction.
    `A${r.toFixed(1)},${r.toFixed(1)} 0 0 ${left ? 1 : 0} ${x(c)},${y(cy + r)}`,
    `L${x(0)},${y(cy + r)}`,
    'Z',
  ].join(' ');
}

// TellerDrop is the phase-coloured marker behind the storyteller's avatar.
// When the storyteller changes it slides along the edge, or draws back into
// one edge and swells out of the other.
function TellerDrop({ host, slot, tick }: { host: React.RefObject<HTMLDivElement | null>; slot: number; tick: string }) {
  // The drawing spans from the top of the board (just under the phase banner)
  // to the bottom of the screen, behind the action button and the hand.
  const [box, setBox] = useState({ top: 0, width: 0, height: 0 });
  const [, setFrame] = useState(0);
  const shapes = useRef<Record<Side, DropShape>>({ left: { cx: 0, cy: 0, a: 0 }, right: { cx: 0, cy: 0, a: 0 } });
  const tweens = useRef<Partial<Record<Side, Tween>>>({});
  const active = useRef<Side | null>(null);
  const raf = useRef(0);

  useLayoutEffect(() => {
    const element = host.current;
    if (!element) return;

    const run = () => {
      const now = performance.now();
      let busy = false;
      for (const side of ['left', 'right'] as const) {
        const tween = tweens.current[side];
        if (!tween) continue;
        const { shape, done } = tweenAt(tween, now);
        shapes.current[side] = shape;
        if (done) delete tweens.current[side];
        else busy = true;
      }
      setFrame((n) => n + 1);
      raf.current = busy ? requestAnimationFrame(run) : 0;
    };
    const animate = (side: Side, to: DropShape, duration: number, delay = 0) => {
      tweens.current[side] = { from: { ...shapes.current[side] }, to, start: performance.now(), delay, duration };
      if (!raf.current) raf.current = requestAnimationFrame(run);
    };

    const measure = (resized: boolean) => {
      const page = (element.offsetParent as HTMLElement | null) ?? element;
      const pageRect = page.getBoundingClientRect();
      const top = element.offsetTop;
      const outer = { left: pageRect.left, top: pageRect.top + top, width: pageRect.width, height: pageRect.height - top };
      setBox({ top, width: outer.width, height: outer.height });
      const circle = element.querySelector<HTMLElement>(`[data-slot="${slot}"] .seat-circle`);
      const previous = active.current;
      if (!circle) {
        if (previous) animate(previous, { ...shapes.current[previous], a: 0 }, RETRACT_MS);
        active.current = null;
        return;
      }
      const rect = circle.getBoundingClientRect();
      const side: Side = slot < 5 ? 'left' : 'right';
      const centre = rect.left + rect.width / 2 - outer.left;
      const target: DropShape = {
        cx: side === 'left' ? centre : outer.width - centre,
        cy: rect.top + rect.height / 2 - outer.top,
        a: 1,
      };
      if (previous === side) {
        animate(side, target, resized ? 0 : SLIDE_MS);
      } else {
        if (previous) animate(previous, { ...shapes.current[previous], a: 0 }, RETRACT_MS);
        // Grow out of the edge at the new place; if this side is still on its
        // way back in, turn it around from where it is instead.
        if (shapes.current[side].a <= 0.002) shapes.current[side] = { ...target, a: 0 };
        animate(side, target, GROW_MS, previous ? RETRACT_MS * 0.8 : 0);
      }
      active.current = side;
    };

    measure(false);
    // ResizeObserver reports once right after observe(); treating that as a
    // resize would snap the slide to its end, so only real changes count.
    let last = `${element.clientWidth}x${element.clientHeight}`;
    const observer = new ResizeObserver(() => {
      const size = `${element.clientWidth}x${element.clientHeight}`;
      if (size === last) return;
      last = size;
      measure(true);
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [host, slot, tick]);

  useEffect(() => () => cancelAnimationFrame(raf.current), []);

  return (
    <svg className="teller-drop" width={box.width} height={box.height} style={{ top: box.top }} aria-hidden="true">
      {(['left', 'right'] as const).map((side) => {
        const d = dropPath(side, box.width, box.height, shapes.current[side]);
        return d ? <path key={side} d={d} /> : null;
      })}
    </svg>
  );
}

// Hourglass: the sand drains from the top bulb into the bottom one, then
// the glass turns over. Both bulbs are full-chamber shapes mirrored about the
// neck, so the flipped state is identical to the start and the loop is seamless.
function Hourglass({ running }: { running: boolean }) {
  const top = 'M7.4 4.6h9.2c0 3.3-2.5 5.2-4.6 7.4-2.1-2.2-4.6-4.1-4.6-7.4z';
  const bottom = 'M7.4 19.4h9.2c0-3.3-2.5-5.2-4.6-7.4-2.1 2.2-4.6 4.1-4.6 7.4z';
  return (
    <svg className={`hourglass${running ? ' running' : ''}`} viewBox="0 0 24 24" width="20" height="20" aria-hidden="true">
      <defs>
        <clipPath id="hg-top"><path d={top} /></clipPath>
        <clipPath id="hg-bottom"><path d={bottom} /></clipPath>
      </defs>
      <g clipPath="url(#hg-top)">
        <rect className="sand sand-top" x="6" y="4.6" width="12" height="7.4" fill="currentColor" />
      </g>
      <g clipPath="url(#hg-bottom)">
        <rect className="sand sand-bottom" x="6" y="12" width="12" height="7.4" fill="currentColor" />
      </g>
      <line className="sand-stream" x1="12" y1="12" x2="12" y2="19.2" stroke="currentColor" strokeWidth="0.9" />
      <path d={top} fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinejoin="round" />
      <path d={bottom} fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinejoin="round" />
      <path d="M5.8 3.4h12.4M5.8 20.6h12.4" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" />
    </svg>
  );
}
