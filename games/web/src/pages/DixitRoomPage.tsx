import { useCallback, useEffect, useState } from 'react';
import { api, type Me } from '../api';
import { navigate, roomPath } from '../router';
import { useRoom, type GoneReason } from '../useRoom';
import TopBar from '../components/TopBar';
import ConfirmDialog from '../components/ConfirmDialog';
import RoomLobby from './dixit/RoomLobby';
import RoomMatch from './dixit/RoomMatch';
import RoomFinished from './dixit/RoomFinished';

const goneText: Record<GoneReason, string> = {
  dissolved: '房间已解散',
  left: '你已退出房间',
  idle: '房间已关闭',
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
  const { view, error, gone, connected, clockOffset } = useRoom(code);
  const [toast, setToast] = useState('');
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState<Confirm | null>(null);

  useEffect(() => {
    if (!toast) return;
    const id = window.setTimeout(() => setToast(''), 2600);
    return () => window.clearTimeout(id);
  }, [toast]);

  useEffect(() => {
    if (gone) onLeft();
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
    try {
      if (navigator.share && /Mobi|Android|iPhone/i.test(navigator.userAgent)) {
        await navigator.share({ title: '纸言片语', url });
        return;
      }
      await navigator.clipboard.writeText(url);
      setToast('邀请链接已复制');
    } catch {
      setToast(url);
    }
  };

  if (gone) {
    return (
      <main className="page">
        <TopBar title="纸言片语" back="/games/dixit" />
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
        <TopBar title="纸言片语" back="/games/dixit" />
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

  return (
    <main className={`page room-page status-${view.status}`}>
      <TopBar
        title="纸言片语"
        back="/games/dixit"
        right={
          <button className="code-chip" onClick={() => void copyInvite()} aria-label="分享邀请链接">
            <span className={`conn-dot ${connected ? 'on' : ''}`} aria-hidden="true" />
            {view.code}
          </button>
        }
      />

      {view.status === 'lobby' && <RoomLobby view={view} run={run} busy={busy} setConfirm={setConfirm} />}
      {view.status === 'playing' && view.match && (
        <RoomMatch view={view} match={view.match} run={run} busy={busy} clockOffset={clockOffset} />
      )}
      {view.status === 'finished' && view.match && <RoomFinished view={view} match={view.match} run={run} busy={busy} />}

      <footer className="room-footer">
        <button className="btn" onClick={leave}>退出房间</button>
        {isHost && <button className="btn danger-outline" onClick={dissolve}>解散房间</button>}
      </footer>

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
      {toast && <div className="toast" role="status">{toast}</div>}
    </main>
  );
}
