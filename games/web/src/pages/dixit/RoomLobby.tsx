import type { RoomView, Settings } from '../../api';
import Stepper, { Toggle } from '../../components/Stepper';
import type { Confirm, RunAction } from '../DixitRoomPage';

interface Props {
  view: RoomView;
  run: RunAction;
  busy: boolean;
  setConfirm: (c: Confirm) => void;
}

export default function RoomLobby({ view, run, busy, setConfirm }: Props) {
  const isHost = view.host === view.you.username;
  const players = view.members.filter((m) => m.role === 'player');
  const spectators = view.members.filter((m) => m.role === 'spectator');
  const s = view.settings;
  const update = (patch: Partial<Settings>) => void run('settings', { settings: { ...s, ...patch } });
  const deckNeeded = players.length * s.handSize;
  const canStart = players.length >= view.minPlayers && players.length <= view.maxPlayers && deckNeeded <= view.deckSize;

  const transfer = (to: string) =>
    setConfirm({ message: `将房主转让给 ${to}？`, label: '转让', action: () => void run('transfer', { to }) });

  return (
    <>
      <section className="panel">
        <h2 className="panel-title">
          玩家 <span className="count">{players.length}/{view.maxPlayers}</span>
        </h2>
        <ul className="member-list">
          {players.map((m) => (
            <li key={m.username} className={`member ${m.online ? '' : 'offline'}`}>
              <span className="avatar" aria-hidden="true">{m.username.slice(0, 1)}</span>
              <span className="member-name">{m.username}</span>
              {m.username === view.host && <span className="tag brand">房主</span>}
              {m.username === view.you.username && <span className="tag">我</span>}
              {m.bot && <span className="tag">机器人</span>}
              {isHost && m.bot && (
                <button className="link-btn" onClick={() => void run('removebot', { to: m.username })}>移除</button>
              )}
              {isHost && !m.bot && m.username !== view.you.username && (
                <button className="link-btn" onClick={() => transfer(m.username)}>转让房主</button>
              )}
            </li>
          ))}
        </ul>
        {isHost && view.allowBots && (
          <button
            className="btn add-bot"
            disabled={busy || players.length >= view.maxPlayers}
            onClick={() => void run('addbot')}
          >
            添加机器人
          </button>
        )}
        {spectators.length > 0 && (
          <>
            <h3 className="sub-title">观战</h3>
            <ul className="member-list compact">
              {spectators.map((m) => (
                <li key={m.username} className={`member ${m.online ? '' : 'offline'}`}>
                  <span className="member-name">{m.username}</span>
                </li>
              ))}
            </ul>
          </>
        )}
      </section>

      <section className="panel">
        <h2 className="panel-title">设置</h2>
        <Stepper label="轮次" value={s.rounds} min={1} max={5} disabled={!isHost} onChange={(v) => update({ rounds: v })} />
        <Stepper label="手牌数" value={s.handSize} min={4} max={8} disabled={!isHost} onChange={(v) => update({ handSize: v })} />
        <Toggle label="三人局每人出两张" checked={s.threePlayerVariant} disabled={!isHost} onChange={(v) => update({ threePlayerVariant: v })} />
        <Toggle label="六人以上双票" checked={s.doubleVote} disabled={!isHost} onChange={(v) => update({ doubleVote: v })} />
        <Stepper label="说书时限" value={s.storySeconds} min={20} max={600} step={10} unit="秒" disabled={!isHost} onChange={(v) => update({ storySeconds: v })} />
        <Stepper label="出牌时限" value={s.submitSeconds} min={15} max={600} step={15} unit="秒" disabled={!isHost} onChange={(v) => update({ submitSeconds: v })} />
        <Stepper label="投票时限" value={s.voteSeconds} min={15} max={600} step={15} unit="秒" disabled={!isHost} onChange={(v) => update({ voteSeconds: v })} />
        <Stepper label="揭晓时长" value={s.revealSeconds} min={5} max={120} step={5} unit="秒" disabled={!isHost} onChange={(v) => update({ revealSeconds: v })} />
      </section>

      {isHost && (
        <div className="sticky-action">
          {deckNeeded > view.deckSize && <p className="error-text">牌库 {view.deckSize} 张，当前需要 {deckNeeded} 张</p>}
          <button className="btn primary wide" disabled={!canStart || busy} onClick={() => void run('start')}>
            {players.length < view.minPlayers ? `至少 ${view.minPlayers} 人开始` : '开始游戏'}
          </button>
        </div>
      )}
    </>
  );
}
