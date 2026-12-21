import { useEffect, useMemo, useState } from 'react';
import type { Card, MatchView, RoomView, TableView } from '../../api';
import CardViewer, { type ViewerItem } from '../../components/CardViewer';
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

type Viewing = { group: 'hand' | 'table'; index: number } | null;

export default function RoomMatch({ view, match, run, busy, clockOffset }: Props) {
  const seat = view.you.seat;
  const isPlayer = seat >= 0 && view.you.role === 'player';
  const isStoryteller = isPlayer && seat === match.storyteller;
  const isHost = view.host === view.you.username;
  const storyteller = match.seats[match.storyteller];
  const phaseKey = `${match.turnIndex}:${match.phase}`;

  const [selected, setSelected] = useState<string[]>([]);
  const [clue, setClue] = useState('');
  const [viewing, setViewing] = useState<Viewing>(null);
  const [historyOpen, setHistoryOpen] = useState(false);

  useEffect(() => {
    setSelected([]);
    setViewing(null);
    if (match.phase === 'story') setClue('');
  }, [phaseKey, match.phase]);

  const now = useNow(clockOffset, !match.paused && match.deadline > 0);
  const secondsLeft = match.paused
    ? Math.ceil(match.remaining / 1000)
    : match.deadline > 0
      ? Math.max(0, Math.ceil((match.deadline - now) / 1000))
      : 0;

  // What the viewer may select right now, and from where.
  const mode = (() => {
    if (!isPlayer || match.paused || match.seats[seat].left) return null;
    if (match.phase === 'story' && isStoryteller) return { group: 'hand' as const, max: 1, min: 1 };
    if (match.phase === 'submit' && !isStoryteller && match.mySubmission.length === 0)
      return { group: 'hand' as const, max: match.cardsPerListener, min: match.cardsPerListener };
    if (match.phase === 'vote' && !isStoryteller && match.myVotes.length === 0)
      return { group: 'table' as const, max: match.maxVotes, min: 1 };
    return null;
  })();

  const toggle = (card: Card, group: 'hand' | 'table') => {
    if (!mode || mode.group !== group) return;
    if (group === 'table' && match.table.find((t) => t.card.id === card.id)?.mine) return;
    setSelected((cur) => {
      if (cur.includes(card.id)) return cur.filter((id) => id !== card.id);
      if (mode.max === 1) return [card.id];
      if (cur.length >= mode.max) return [...cur.slice(1), card.id];
      return [...cur, card.id];
    });
  };

  const name = (i: number | undefined) => (i === undefined || i < 0 ? '' : match.seats[i]?.username ?? '');

  const tableCaption = (t: TableView) => {
    if (match.phase !== 'reveal') return t.mine ? '我的牌' : undefined;
    return (
      <>
        <strong>{t.isStory ? '主角卡 · ' : ''}{name(t.owner)}</strong>
        {t.voters && t.voters.length > 0 && <span> ← {t.voters.map(name).join('、')}</span>}
      </>
    );
  };

  const handItems: ViewerItem[] = match.hand.map((card) => ({
    card,
    selectable: mode?.group === 'hand',
    selected: selected.includes(card.id),
  }));
  const tableItems: ViewerItem[] = match.table.map((t) => ({
    card: t.card,
    caption: tableCaption(t),
    selectable: mode?.group === 'table' && !t.mine,
    selected: selected.includes(t.card.id),
  }));

  const submit = async () => {
    if (!mode) return;
    let ok = false;
    if (match.phase === 'story') ok = await run('story', { card: selected[0], clue });
    else if (match.phase === 'submit') ok = await run('submit', { cards: selected });
    else if (match.phase === 'vote') ok = await run('vote', { cards: selected });
    if (ok) setSelected([]);
  };

  const status = useMemo(() => {
    if (match.paused) return '人数不足，已暂停';
    if (!isPlayer) return '';
    switch (match.phase) {
      case 'story':
        return isStoryteller ? '' : `等待 ${storyteller.username} 说书`;
      case 'submit':
        if (isStoryteller || match.mySubmission.length > 0) return '等待其他玩家出牌';
        return '';
      case 'vote':
        if (isStoryteller || match.myVotes.length > 0) return '等待投票';
        return '';
      default:
        return '';
    }
  }, [match, isPlayer, isStoryteller, storyteller]);

  const canSubmit =
    mode !== null &&
    selected.length >= mode.min &&
    selected.length <= mode.max &&
    (match.phase !== 'story' || clue.trim().length > 0) &&
    !busy;

  const actionLabel = match.phase === 'vote' ? '投票' : '出牌';
  const showTable = match.phase === 'vote' || match.phase === 'reveal';

  return (
    <>
      <section className="match-head">
        <div className="match-progress">
          <span>第 {match.round}/{match.totalRounds} 轮</span>
          <span className="dot-sep">·</span>
          <span>{Math.min(match.turnIndex + 1, match.totalTurns)}/{match.totalTurns}</span>
        </div>
        <span className={`phase-pill phase-${match.phase} ${match.paused ? 'paused' : ''}`}>
          {phaseText[match.phase] ?? ''}
          {secondsLeft > 0 && <span className={`timer ${secondsLeft <= 10 && !match.paused ? 'urgent' : ''}`}>{secondsLeft}s</span>}
        </span>
        <button className="link-btn" onClick={() => setHistoryOpen(true)}>记录</button>
      </section>

      <ul className="seat-strip">
        {match.seats.map((s, i) => {
          const acted = match.phase === 'submit' ? s.submitted : match.phase === 'vote' ? s.voted : false;
          const delta = match.phase === 'reveal' ? match.deltas?.[i] ?? 0 : 0;
          return (
            <li key={s.username} className={`seat ${i === match.storyteller ? 'teller' : ''} ${s.left ? 'left' : ''} ${!s.online && !s.left ? 'offline' : ''} ${i === seat ? 'me' : ''}`}>
              <span className="seat-name">{s.username}</span>
              <span className="seat-score">
                {s.score}
                {delta > 0 && <span className="delta">+{delta}</span>}
              </span>
              <span className="seat-mark">
                {i === match.storyteller ? '说书' : s.left ? '离开' : acted ? '✓' : ''}
              </span>
            </li>
          );
        })}
      </ul>

      <section className="clue-box">
        <span className="clue-teller">{storyteller.username}</span>
        {match.clue ? <p className="clue-text">「{match.clue}」</p> : <p className="clue-text muted">…</p>}
        {match.phase === 'reveal' && match.outcome && outcomeText[match.outcome] && (
          <span className={`outcome outcome-${match.outcome}`}>{outcomeText[match.outcome]}</span>
        )}
      </section>

      {status && <p className={`status-line ${match.paused ? 'paused' : ''}`}>{status}</p>}

      {isStoryteller && match.storyCard && match.phase !== 'reveal' && (
        <section className="played-row">
          <span className="played-label">我的主角卡</span>
          <img className="mini-card" src={match.storyCard.thumb} alt="" />
        </section>
      )}
      {match.phase === 'submit' && match.mySubmission.length > 0 && (
        <section className="played-row">
          <span className="played-label">已出</span>
          {match.mySubmission.map((c) => <img key={c.id} className="mini-card" src={c.thumb} alt="" />)}
        </section>
      )}

      {showTable && (
        <section className="table-grid" data-count={match.table.length}>
          {match.table.map((t, i) => {
            const isSel = selected.includes(t.card.id);
            const voted = match.myVotes.includes(t.card.id);
            return (
              <button
                key={t.card.id}
                className={`card-tile ${isSel ? 'selected' : ''} ${t.mine ? 'mine' : ''} ${t.isStory ? 'story' : ''} ${voted ? 'voted' : ''}`}
                onClick={() => setViewing({ group: 'table', index: i })}
              >
                <img src={t.card.thumb} alt="" loading="lazy" draggable={false} />
                {match.phase === 'reveal' ? (
                  <span className="card-caption">
                    <span className="owner">{t.isStory ? '★ ' : ''}{name(t.owner)}</span>
                    {t.voters && t.voters.length > 0 && <span className="votes">{t.voters.length} 票</span>}
                  </span>
                ) : t.mine ? (
                  <span className="card-caption"><span className="owner">我的</span></span>
                ) : voted ? (
                  <span className="card-caption"><span className="owner">已投</span></span>
                ) : null}
              </button>
            );
          })}
        </section>
      )}

      {match.phase === 'story' && isStoryteller && !match.paused && (
        <section className="clue-input-row">
          <textarea
            className="input clue-input"
            value={clue}
            maxLength={60}
            rows={2}
            placeholder="描述"
            onChange={(e) => setClue(e.target.value)}
          />
        </section>
      )}

      {mode && (
        <div className="sticky-action">
          <button className="btn primary wide" disabled={!canSubmit} onClick={() => void submit()}>
            {actionLabel}
            {mode.max > 1 && <span className="sel-count">{selected.length}/{mode.max}</span>}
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

      {isPlayer && match.hand.length > 0 && (
        <section className={`hand ${mode?.group === 'hand' ? 'active' : ''}`}>
          <div className="hand-row">
            {match.hand.map((card, i) => (
              <button
                key={card.id}
                className={`card-tile hand-card ${selected.includes(card.id) ? 'selected' : ''}`}
                onClick={() => setViewing({ group: 'hand', index: i })}
              >
                <img src={card.thumb} alt="" loading="lazy" draggable={false} />
              </button>
            ))}
          </div>
        </section>
      )}

      {viewing && (
        <CardViewer
          items={viewing.group === 'hand' ? handItems : tableItems}
          index={viewing.index}
          onIndex={(index) => setViewing({ ...viewing, index })}
          onToggle={(card) => toggle(card, viewing.group)}
          onClose={() => setViewing(null)}
        />
      )}
      {historyOpen && <HistorySheet match={match} onClose={() => setHistoryOpen(false)} />}
    </>
  );
}
