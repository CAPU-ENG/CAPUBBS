import { useCallback, useEffect, useState } from 'react';
import { api, type Me, type SlotView } from '../api';
import { navigate, roomPath } from '../router';
import { useRoom, type GoneReason } from '../useRoom';
import { copyText } from '../copy';
import { useFullscreen } from '../fullscreen';
import TopBar from '../components/TopBar';
import ConfirmDialog from '../components/ConfirmDialog';
import RulesSheet from '../components/RulesSheet';
import RankingSheet from '../components/RankingSheet';
import RoomLobby from './dixit/RoomLobby';
import RoomMatch from './dixit/RoomMatch';
import RoomFinished from './dixit/RoomFinished';
import HistorySheet from './dixit/HistorySheet';

const goneText: Record<GoneReason, string> = {
  dissolved: '房间已解散',
  left: '你已退出房间',
  idle: '房间已关闭',
  hostIdle: '房主 10 分钟未操作，房间已解散',
  empty: '房间已关闭',
  missing: '房间不存在',
};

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
  const { view, error, gone, connected, clockOffset } = useRoom(code, onLeft);
  useFullscreen();
  const [toast, setToast] = useState('');
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState<Confirm | null>(null);
  const [rulesOpen, setRulesOpen] = useState(false);
  const [rankingOpen, setRankingOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);

  useEffect(() => {
    if (!toast) return;
    const id = window.setTimeout(() => setToast(''), 2600);
    return () => window.clearTimeout(id);
  }, [toast]);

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
        await api.action(code, action, body);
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
    const url = `${window.location.origin}${roomPath(code)}`;
    setToast((await copyText(url)) ? '邀请链接已复制' : url);
  };

  if (gone === 'dissolved' || gone === 'left') return null;
  if (gone) {
    return (
      <main className="page">
        <TopBar title="只言片语" back="/games/dixit" />
        <section className="center-block">
          <p className="muted">{goneText[gone]}</p>
          <button className="btn primary" onClick={() => navigate('/games/dixit', true)}>返回大厅</button>
        </section>
      </main>
    );
  }

  if (error || !view) {
    return (
      <main className="page">
        <TopBar title="只言片语" back="/games/dixit" />
        <section className="center-block">
          {error ? (
            <>
              <p className="error-text">{error}</p>
              {me.room && me.room.code !== code ? (
                <button className="btn primary" onClick={() => navigate(roomPath(me.room!.code), true)}>
                  前往房间 {me.room.code}
                </button>
              ) : (
                <button className="btn" onClick={() => navigate('/games/dixit', true)}>返回大厅</button>
              )}
            </>
          ) : (
            <span className="spinner" />
          )}
        </section>
      </main>
    );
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

  // Your own avatar opens the room menu; as host, another player's avatar
  // offers the host role. Anything else does nothing.
  const pickSeat = (slot: SlotView) => {
    if (!slot.username) return;
    if (slot.you) {
      setMenuOpen(true);
      return;
    }
    if (isHost && !slot.bot) {
      const to = slot.username;
      setConfirm({ message: `将房主转让给 ${to}？`, label: '转让', action: () => void run('transfer', { to }) });
    }
  };
  const seated = view.you.slot >= 0;
  // In a match the bar takes the colour of the current phase.
  const tone = view.status === 'playing' && view.match ? `tone tone-${view.match.paused ? 'paused' : view.match.phase}` : undefined;

  return (
    <main className={`page room-page status-${view.status}${tone ? ` ${tone}` : ''}`}>
      <TopBar
        title="只言片语"
        back="/games/dixit"
        live={connected}
        hideUser
        className={tone}
        right={
          <span className="topbar-actions">
            {view.match && (
              <button className="icon-btn" aria-label="记录" onClick={() => setHistoryOpen(true)}>
                <svg viewBox="0 0 24 24" width="21" height="21" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M3.5 12a8.5 8.5 0 1 0 2.6-6.1" />
                  <path d="M3.5 4.5v4h4" />
                  <path d="M12 7.5V12l3 2" />
                </svg>
              </button>
            )}
            {view.match && (
              <button className="icon-btn" aria-label="比分" onClick={() => setRankingOpen(true)}>
                <svg viewBox="0 0 24 24" width="21" height="21" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M4 20V11M12 20V5M20 20v-6" />
                </svg>
              </button>
            )}
            <button className="icon-btn" aria-label="游戏规则" onClick={() => setRulesOpen(true)}>
              <svg viewBox="0 0 24 24" width="21" height="21" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <circle cx="12" cy="12" r="9" />
                <path d="M9.6 9.3a2.5 2.5 0 1 1 3.3 2.4c-.6.2-.9.7-.9 1.3v.5" />
                <circle cx="12" cy="17" r="0.9" fill="currentColor" stroke="none" />
              </svg>
            </button>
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
      {view.status === 'finished' && view.match && <RoomFinished view={view} match={view.match} run={run} busy={busy} />}

      {/* The lobby has its own exit buttons and seated players use their avatar
          menu; the results screen and match spectators need a way out too. */}
      {(view.status === 'finished' || (view.status === 'playing' && !seated)) && (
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
      {historyOpen && view.match && <HistorySheet match={view.match} onClose={() => setHistoryOpen(false)} />}
      {rulesOpen && <RulesSheet onClose={() => setRulesOpen(false)} />}
      {rankingOpen && view.match && (
        <RankingSheet match={view.match} slots={view.slots} onClose={() => setRankingOpen(false)} />
      )}
      {toast && <div className="toast" role="status">{toast}</div>}
    </main>
  );
}
