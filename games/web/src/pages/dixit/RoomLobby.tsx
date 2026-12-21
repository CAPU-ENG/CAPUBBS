import type { RoomView, Settings } from '../../api';
import Avatar from '../../components/Avatar';
import SeatSpot from '../../components/SeatSpot';
import Stepper, { Toggle } from '../../components/Stepper';
import type { Confirm, RunAction } from '../DixitRoomPage';

interface Props {
  view: RoomView;
  run: RunAction;
  busy: boolean;
  setConfirm: (c: Confirm) => void;
  onInvite: () => void;
  onLeave: () => void;
  onDissolve: () => void;
}

export default function RoomLobby({ view, run, busy, setConfirm, onInvite, onLeave, onDissolve }: Props) {
  const isHost = view.host === view.you.username;
  const seated = view.slots.filter((s) => s.username);
  const spectators = view.members.filter((m) => m.role === 'spectator');
  const s = view.settings;
  const update = (patch: Partial<Settings>) => void run('settings', { settings: { ...s, ...patch } });
  const deckNeeded = seated.length * s.handSize;
  const canStart = seated.length >= view.minPlayers && deckNeeded <= view.deckSize;
  const canSit = view.you.role !== 'spectator' || seated.length < view.maxPlayers;

  const transfer = (to: string) =>
    setConfirm({ message: `将房主转让给 ${to}？`, label: '转让', action: () => void run('transfer', { to }) });

  return (
    <>
      <section className="board lobby-board">
        <div className="seat-column">
          {view.slots.slice(0, 5).map((slot) => (
            <SeatSpot key={slot.slot} slot={slot} match={null} canSit={canSit} onSit={(n) => void run('sit', { slot: n })} />
          ))}
        </div>
        <div className="table-area lobby-table">
          <p className="room-code-label">房间码</p>
          <button className="room-code" onClick={onInvite}>{view.code}</button>
          <p className="seat-count">{seated.length}/{view.maxPlayers} 人</p>
        </div>
        <div className="seat-column">
          {view.slots.slice(5, 10).map((slot) => (
            <SeatSpot key={slot.slot} slot={slot} match={null} canSit={canSit} onSit={(n) => void run('sit', { slot: n })} />
          ))}
        </div>
      </section>

      {isHost && (
        <div className="lobby-tools">
          {view.allowBots && (
            <button className="btn" disabled={busy || seated.length >= view.maxPlayers} onClick={() => void run('addbot')}>
              添加机器人
            </button>
          )}
          {seated.some((slot) => slot.bot) && (
            <button
              className="btn"
              disabled={busy}
              onClick={() => void run('removebot', { to: [...seated].reverse().find((slot) => slot.bot)?.username })}
            >
              移除机器人
            </button>
          )}
        </div>
      )}

      {isHost && seated.some((slot) => !slot.bot && !slot.you) && (
        <section className="panel">
          <h2 className="panel-title">房主</h2>
          <ul className="member-list">
            {seated
              .filter((slot) => !slot.bot && !slot.you)
              .map((slot) => (
                <li key={slot.username} className="member">
                  <Avatar username={slot.username!} avatar={slot.avatar} size={30} />
                  <span className="member-name">{slot.username}</span>
                  <button className="link-btn" onClick={() => transfer(slot.username!)}>转让</button>
                </li>
              ))}
          </ul>
        </section>
      )}

      {spectators.length > 0 && (
        <section className="panel">
          <h2 className="panel-title">观战 <span className="count">{spectators.length}</span></h2>
          <ul className="member-list compact">
            {spectators.map((m) => (
              <li key={m.username} className={`member${m.online ? '' : ' offline'}`}>
                <Avatar username={m.username} avatar={m.avatar} size={26} />
                <span className="member-name">{m.username}</span>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className="panel">
        <h2 className="panel-title">设置</h2>
        <Stepper label="轮次" value={s.rounds} min={1} max={5} disabled={!isHost} onChange={(v) => update({ rounds: v })} />
        <Stepper label="手牌数" value={s.handSize} min={4} max={8} disabled={!isHost} onChange={(v) => update({ handSize: v })} />
        <Toggle label="听众出两张" checked={s.twoCards} disabled={!isHost} onChange={(v) => update({ twoCards: v })} />
        <Toggle label="听众可以提名两张" checked={s.doubleVote} disabled={!isHost} onChange={(v) => update({ doubleVote: v })} />
        <Stepper label="说书时限" value={s.storySeconds} min={20} max={600} step={10} unit="秒" disabled={!isHost} onChange={(v) => update({ storySeconds: v })} />
        <Stepper label="仿写时限" value={s.submitSeconds} min={15} max={600} step={15} unit="秒" disabled={!isHost} onChange={(v) => update({ submitSeconds: v })} />
        <Stepper label="提名时限" value={s.voteSeconds} min={15} max={600} step={15} unit="秒" disabled={!isHost} onChange={(v) => update({ voteSeconds: v })} />
        <Stepper label="揭晓时长" value={s.revealSeconds} min={5} max={120} step={5} unit="秒" disabled={!isHost} onChange={(v) => update({ revealSeconds: v })} />
      </section>

      <div className="button-row leave-row">
        <button className="btn" onClick={onLeave}>退出房间</button>
        {isHost && <button className="btn danger-outline" onClick={onDissolve}>解散房间</button>}
      </div>

      {isHost && (
        <div className="sticky-action">
          {deckNeeded > view.deckSize && <p className="error-text">牌库 {view.deckSize} 张，当前需要 {deckNeeded} 张</p>}
          <button className="btn primary wide" disabled={!canStart || busy} onClick={() => void run('start')}>
            {seated.length < view.minPlayers ? `至少 ${view.minPlayers} 人开始` : '开始游戏'}
          </button>
        </div>
      )}
    </>
  );
}
