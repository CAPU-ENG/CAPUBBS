import { useCallback, useEffect, useState } from 'react';
import { api, type Me, type RoomView, type SlotView } from '../api';
import { navigate, roomPath } from '../router';
import { useRoom } from '../useRoom';
import { copyText } from '../copy';
import { DIXIT_RULES } from '../rules';
import { useFullscreen } from '../fullscreen';
import TopBar from '../components/TopBar';
import ConfirmDialog from '../components/ConfirmDialog';
import RoomFallback from '../components/RoomFallback';
import RulesButton from '../components/RulesButton';
import RulesSheet from '../components/RulesSheet';
import RankingSheet from '../components/RankingSheet';
import RoomLobby from './dixit/RoomLobby';
import RoomMatch from './dixit/RoomMatch';
import RoomFinished from './dixit/RoomFinished';
import HistorySheet from './dixit/HistorySheet';

export type RunAction = (action: string, body?: Record<string, unknown>) => Promise<boolean>;

export interface Confirm {
  message: string;
  label: string;
  danger?: boolean;
  action: () => void;
}

interface Props {
  code: string;
  me: Me;
  onLeft: () => void;
}

export default function DixitRoomPage({ code, me, onLeft }: Props) {
  const { view, error, gone, connected, clockOffset } = useRoom<RoomView>('dixit', code, onLeft);
  useFullscreen();
  const [toast, setToast] = useState('');
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState<Confirm | null>(null);
  const [rulesOpen, setRulesOpen] = useState(false);
  const [rankingOpen, setRankingOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [target, setTarget] = useState('');
  const [historyOpen, setHistoryOpen] = useState(false);
  const [scoresOpen, setScoresOpen] = useState(false);

  useEffect(() => {
    if (!toast) return;
    const id = window.setTimeout(() => setToast(''), 2600);
    return () => window.clearTimeout(id);
  }, [toast]);

  const status = view?.status;
  useEffect(() => {
    // What was open belongs to the stage that just ended; left alone it would
    // come up again in the next match.
    setScoresOpen(false);
    setHistoryOpen(false);
    setRankingOpen(false);
    setMenuOpen(false);
    setTarget('');
    setConfirm(null);
  }, [status]);
  const targetGone = target !== '' && view !== null && !view.members.some((m) => m.username === target);
  useEffect(() => {
    if (targetGone) setTarget('');
  }, [targetGone]);

  useEffect(() => {
    if (!gone) return;
    onLeft();
    // Leaving or a dissolved room needs no stop in between: back to the game page.
    if (gone === 'dissolved' || gone === 'left') navigate('/games/dixit', true);
  }, [gone, onLeft]);

  const run: RunAction = useCallback(
    async (action, body) => {
      setBusy(true);
      try {
        await api.action('dixit', code, action, body);
        return true;
      } catch (err) {
        setToast(err instanceof Error ? err.message : '操作失败');
        return false;
      } finally {
        setBusy(false);
      }
    },
    [code],
  );

  const copyInvite = async () => {
    const url = `${window.location.origin}${roomPath('dixit', code)}`;
    setToast((await copyText(url)) ? '邀请链接已复制' : url);
  };

  if (gone === 'dissolved' || gone === 'left') return null;
  if (gone || error || !view) {
    return <RoomFallback game="dixit" title="只言片语" code={code} me={me} gone={gone} error={error} />;
  }

  const isHost = view.host === view.you.username;
  const leave = () =>
    setConfirm({
      message: '确定退出房间？',
      label: '退出',
      danger: true,
      action: () => void run('leave'),
    });
  const dissolve = () =>
    setConfirm({
      message: view.status === 'playing' ? '游戏进行中，确定解散房间？' : '确定解散房间？',
      label: '解散',
      danger: true,
      action: () => void run('dissolve'),
    });

  const transfer = (to: string) =>
    setConfirm({ message: `将房主转让给 ${to}？`, label: '转让', action: () => void run('transfer', { to }) });
  const kick = (to: string) => {
    const others = view.match?.seats.filter((s) => !s.left && s.username !== to).length ?? 0;
    const pauses = view.status === 'playing' && !view.match?.paused && others < view.minPlayers;
    setConfirm({
      message: pauses
        ? `踢出 ${to} 后人数不足，游戏将暂停，且对方本局不能再进入。确定踢出？`
        : view.status === 'playing'
          ? `确定将 ${to} 踢出房间？对方本局不能再进入。`
          : `确定将 ${to} 踢出房间？`,
      label: '踢出',
      danger: true,
      action: () => void run('kick', { to }),
    });
  };

  // Your own avatar opens the room menu; as host, the avatar of another player
  // still in the room opens theirs. Anything else does nothing.
  const pickSeat = (slot: SlotView) => {
    if (!slot.username) return;
    if (slot.you) {
      setMenuOpen(true);
      return;
    }
    if (isHost && !slot.bot && view.members.some((m) => m.username === slot.username)) setTarget(slot.username);
  };
  // The menu goes away by itself if that player leaves or the host changes.
  const targetHere = isHost && view.members.some((m) => m.username === target);
  const seated = view.you.slot >= 0;
  // In a match the bar takes the colour of the current phase.
  const tone = view.status === 'playing' && view.match ? `tone tone-${view.match.paused ? 'paused' : view.match.phase}` : undefined;

  return (
    <main className={`page room-page status-${view.status}${tone ? ` ${tone}` : ''}${scoresOpen ? ' scores-open' : ''}`}>
      <TopBar
        title={scoresOpen ? '分数排行' : '只言片语'}
        back={scoresOpen ? () => setScoresOpen(false) : '/games/dixit'}
        live={connected}
        hideUser
        className={tone}
        right={
          <span className="topbar-actions">
            {view.status === 'playing' && view.match && (
              <button className="icon-btn" aria-label="记录" onClick={() => setHistoryOpen(true)}>
                <svg viewBox="0 0 24 24" width="21" height="21" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M3.5 12a8.5 8.5 0 1 0 2.6-6.1" />
                  <path d="M3.5 4.5v4h4" />
                  <path d="M12 7.5V12l3 2" />
                </svg>
              </button>
            )}
            {view.status === 'playing' && view.match && (
              <button className="icon-btn" aria-label="比分" onClick={() => setRankingOpen(true)}>
                <svg viewBox="0 0 24 24" width="21" height="21" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M4 20V11M12 20V5M20 20v-6" />
                </svg>
              </button>
            )}
            <RulesButton onClick={() => setRulesOpen(true)} />
          </span>
        }
      />

      {view.status === 'lobby' && (
        <RoomLobby
          view={view}
          run={run}
          busy={busy}
          onInvite={() => void copyInvite()}
          onPick={pickSeat}
          onLeave={leave}
          onDissolve={dissolve}
        />
      )}
      {view.status === 'playing' && view.match && (
        <RoomMatch view={view} match={view.match} run={run} busy={busy} clockOffset={clockOffset} onPick={pickSeat} />
      )}
      {view.status === 'finished' && view.match && (
        <RoomFinished
          view={view}
          match={view.match}
          run={run}
          busy={busy}
          scoresOpen={scoresOpen}
          onScores={() => {
            setScoresOpen(true);
            window.scrollTo(0, 0);
          }}
        />
      )}

      {/* The lobby has its own exit buttons and seated players use their avatar
          menu; the results screen and match spectators need a way out too. */}
      {((view.status === 'finished' && !scoresOpen) || (view.status === 'playing' && !seated)) && (
        <footer className="room-footer">
          <button className="btn" onClick={leave}>退出房间</button>
          {isHost && <button className="btn danger-outline" onClick={dissolve}>解散房间</button>}
        </footer>
      )}

      {confirm && (
        <ConfirmDialog
          message={confirm.message}
          confirmLabel={confirm.label}
          danger={confirm.danger}
          onCancel={() => setConfirm(null)}
          onConfirm={() => {
            confirm.action();
            setConfirm(null);
          }}
        />
      )}
      {menuOpen && (
        <div className="overlay sheet-overlay" onClick={() => setMenuOpen(false)}>
          <section className="sheet action-sheet" role="dialog" aria-modal="true" aria-label="房间" onClick={(e) => e.stopPropagation()}>
            <button
              className="sheet-action"
              onClick={() => {
                setMenuOpen(false);
                leave();
              }}
            >
              退出房间
            </button>
            {isHost && (
              <button
                className="sheet-action danger"
                onClick={() => {
                  setMenuOpen(false);
                  dissolve();
                }}
              >
                解散房间
              </button>
            )}
            <button className="sheet-action cancel" onClick={() => setMenuOpen(false)}>取消</button>
          </section>
        </div>
      )}
      {targetHere && (
        <div className="overlay sheet-overlay" onClick={() => setTarget('')}>
          <section className="sheet action-sheet" role="dialog" aria-modal="true" aria-label={target} onClick={(e) => e.stopPropagation()}>
            <p className="sheet-name">{target}</p>
            <button
              className="sheet-action danger"
              onClick={() => {
                setTarget('');
                kick(target);
              }}
            >
              踢出房间
            </button>
            <button
              className="sheet-action"
              onClick={() => {
                setTarget('');
                transfer(target);
              }}
            >
              转让房主
            </button>
            <button className="sheet-action cancel" onClick={() => setTarget('')}>取消</button>
          </section>
        </div>
      )}
      {historyOpen && view.match && <HistorySheet match={view.match} onClose={() => setHistoryOpen(false)} />}
      {rulesOpen && <RulesSheet sections={DIXIT_RULES} onClose={() => setRulesOpen(false)} />}
      {rankingOpen && view.match && (
        <RankingSheet match={view.match} slots={view.slots} onClose={() => setRankingOpen(false)} />
      )}
      {toast && <div className="toast" role="status">{toast}</div>}
    </main>
  );
}
