import { useEffect, useMemo, useState } from 'react';
import { api, wishesFileUrl, type AngelView, type Me } from '../api';
import { copyText } from '../copy';
import { navigate, roomPath } from '../router';
import { ANGEL_RULES } from '../rules';
import { useGameInfo } from '../useGameInfo';
import { useNow, useRoom } from '../useRoom';
import { downloadCanvas, drawWish, loadFace, SAVE_BY_HOLDING } from '../wishImage';
import Avatar from '../components/Avatar';
import ConfirmDialog from '../components/ConfirmDialog';
import RoomFallback from '../components/RoomFallback';
import RulesButton from '../components/RulesButton';
import RulesSheet from '../components/RulesSheet';
import TopBar from '../components/TopBar';

type Run = (action: string, body?: Record<string, unknown>) => Promise<boolean>;

interface Confirm {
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

export default function AngelRoomPage({ code, me, onLeft }: Props) {
  const { view, error, gone, connected, clockOffset } = useRoom<AngelView>('angel', code, onLeft);
  const [toast, setToast] = useState('');
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState<Confirm | null>(null);
  const [rulesOpen, setRulesOpen] = useState(false);

  useEffect(() => {
    if (!toast) return;
    const id = window.setTimeout(() => setToast(''), 2600);
    return () => window.clearTimeout(id);
  }, [toast]);

  useEffect(() => {
    if (!gone) return;
    onLeft();
    if (gone === 'dissolved' || gone === 'left') navigate('/games/angel', true);
  }, [gone, onLeft]);

  const run: Run = async (action, body) => {
    setBusy(true);
    try {
      await api.action('angel', code, action, body);
      return true;
    } catch (err) {
      setToast(err instanceof Error ? err.message : '操作失败');
      return false;
    } finally {
      setBusy(false);
    }
  };

  const copyInvite = async () => {
    const url = `${window.location.origin}${roomPath('angel', code)}`;
    setToast((await copyText(url)) ? '邀请链接已复制' : url);
  };

  if (gone === 'dissolved' || gone === 'left') return null;
  if (gone || error || !view) {
    return <RoomFallback game="angel" title="国王与天使" code={code} me={me} gone={gone} error={error} />;
  }

  const isHost = view.host === view.you;
  const ask = (message: string, label: string, action: string, body?: Record<string, unknown>, danger = true) =>
    setConfirm({ message, label, danger, action: () => void run(action, body) });

  return (
    <main className="page">
      <TopBar
        title="国王与天使"
        back="/games/angel"
        live={connected}
        hideUser
        right={<RulesButton onClick={() => setRulesOpen(true)} />}
      />

      {view.drawn && view.king ? (
        <Received view={view} king={view.king} isHost={isHost} busy={busy} run={run} clockOffset={clockOffset} onError={setToast} />
      ) : (
        <Wishing
          view={view}
          isHost={isHost}
          busy={busy}
          run={run}
          onInvite={() => void copyInvite()}
          onRemove={(to) => ask(`将 ${to} 移出房间？`, '移出', 'remove', { to })}
          onDraw={() => ask(`共 ${view.players.length} 人，确定分配愿望？`, '分配', 'draw', undefined, false)}
        />
      )}

      <footer className="room-footer">
        <button className="btn" onClick={() => ask('确定退出房间？', '退出', 'leave')}>退出房间</button>
        {isHost && (
          <button className="btn danger-outline" onClick={() => ask('确定解散房间？', '解散', 'dissolve')}>解散房间</button>
        )}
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
      {rulesOpen && <RulesSheet sections={ANGEL_RULES} onClose={() => setRulesOpen(false)} />}
      {toast && <div className="toast" role="status">{toast}</div>}
    </main>
  );
}

interface WishingProps {
  view: AngelView;
  isHost: boolean;
  busy: boolean;
  run: Run;
  onInvite: () => void;
  onRemove: (username: string) => void;
  onDraw: () => void;
}

function Wishing({ view, isHost, busy, run, onInvite, onRemove, onDraw }: WishingProps) {
  const waiting = view.players.filter((p) => !p.ready).length;
  const enough = view.players.length >= view.minPlayers;

  return (
    <>
      <section className="panel angel-room">
        <div>
          <p className="room-code-label">房间码</p>
          <p className="room-code">{view.code}</p>
        </div>
        <button className="btn copy-link" onClick={onInvite}>复制房间链接</button>
      </section>

      <WishForm saved={view.wish} max={view.maxWish} busy={busy} run={run} />

      <PlayerList view={view} busy={busy} onRemove={isHost ? onRemove : undefined} />

      {isHost && (
        <div className="sticky-action">
          <button className="btn primary wide" disabled={!enough || waiting > 0 || busy} onClick={onDraw}>
            {!enough ? `至少 ${view.minPlayers} 人` : waiting > 0 ? `${waiting} 人未许愿` : '分配愿望'}
          </button>
        </div>
      )}
    </>
  );
}

interface PlayerListProps {
  view: AngelView;
  busy: boolean;
  /** Given while the viewer may take players out. */
  onRemove?: (username: string) => void;
}

/** Everyone in the room: who has made a wish, and after the draw who has opened theirs. */
function PlayerList({ view, busy, onRemove }: PlayerListProps) {
  return (
    <section className="panel">
      <h2 className="panel-title">玩家 <span className="count">{view.players.length}/{view.maxPlayers}</span></h2>
      <ul className="member-list">
        {view.players.map((p) => {
          const done = view.drawn ? p.confirmed : p.ready;
          return (
            <li key={p.username} className={`member${p.online ? '' : ' offline'}`}>
              <Avatar username={p.username} avatar={p.avatar} size={30} />
              <span className="member-name">{p.username}</span>
              {p.username === view.host && <span className="tag">房主</span>}
              <span className={`tag${done ? ' brand' : ''}`}>{`${done ? '已' : '未'}${view.drawn ? '查看' : '许愿'}`}</span>
              {onRemove && p.username !== view.you && (
                <button className="link-btn" disabled={busy} onClick={() => onRemove(p.username)}>移出</button>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function WishForm({ saved, max, busy, run }: { saved: string; max: number; busy: boolean; run: Run }) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState('');
  const writing = editing || !saved;

  const submit = async () => {
    if (await run('wish', { wish: draft })) setEditing(false);
  };

  return (
    <section className="panel">
      <h2 className="panel-title">我的愿望</h2>
      {writing ? (
        <div className="wish-form">
          <textarea
            className="input"
            aria-label="我的愿望"
            rows={4}
            maxLength={max}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
          />
          <div className="button-row">
            {editing && <button className="btn" disabled={busy} onClick={() => setEditing(false)}>取消</button>}
            <button className="btn primary" disabled={busy || !draft.trim()} onClick={() => void submit()}>
              {saved ? '保存' : '许愿'}
            </button>
          </div>
        </div>
      ) : (
        <div className="wish-form">
          <p className="wish-text">{saved}</p>
          <button
            className="btn"
            onClick={() => {
              setDraft(saved);
              setEditing(true);
            }}
          >
            修改
          </button>
        </div>
      )}
    </section>
  );
}

interface ReceivedProps {
  view: AngelView;
  king: NonNullable<AngelView['king']>;
  isHost: boolean;
  busy: boolean;
  run: Run;
  clockOffset: number;
  onError: (message: string) => void;
}

function Received({ view, king, isHost, busy, run, clockOffset, onError }: ReceivedProps) {
  const now = useNow(clockOffset, view.expiresAt > 0);
  const { assetUrl } = useGameInfo();
  const [opening, setOpening] = useState(false);
  const [shown, setShown] = useState<{ canvas: HTMLCanvasElement; url: string } | null>(null);
  const left = Math.max(0, Math.ceil((view.expiresAt - now) / 1000));
  // Asked for right away, so that opening the wish rarely has to wait for it.
  const faceUrl = king.avatar ? assetUrl(king.avatar) : '';
  const face = useMemo(() => loadFace(faceUrl), [faceUrl]);
  const failed = (err: unknown) => onError(err instanceof Error ? err.message : '图片生成失败');

  // Opening the wish is what counts as having received it, so it stays shut
  // until the server has taken note.
  const open = async () => {
    setOpening(true);
    try {
      const canvas = drawWish(king.username, king.wish, await face);
      // A data URL, because in-app browsers cannot save blob images.
      const url = canvas.toDataURL('image/png');
      if (view.confirmed || (await run('confirm'))) setShown({ canvas, url });
    } catch (err) {
      failed(err);
    } finally {
      setOpening(false);
    }
  };

  return (
    <>
      <p className="status-line">
        {view.expiresAt > 0
          ? `${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')} 后解散`
          : `还有 ${view.unconfirmed} 人未查看愿望`}
      </p>
      <button className="btn primary wide" disabled={busy || opening} onClick={() => void open()}>查看国王愿望</button>
      {isHost && <a className="btn wide" href={wishesFileUrl(view.code)} download>下载愿望汇总表</a>}

      <PlayerList view={view} busy={busy} />

      {shown && (
        <div className="overlay" onClick={() => setShown(null)}>
          <div className="wish-image" role="dialog" aria-modal="true" aria-label="国王愿望" onClick={(e) => e.stopPropagation()}>
            <div className="wish-scroll">
              <img className="saveable" src={shown.url} alt={`${king.username}：${king.wish}`} />
            </div>
            {SAVE_BY_HOLDING && <p>长按图片保存</p>}
            <div className="button-row">
              <button className="btn" onClick={() => setShown(null)}>返回</button>
              {!SAVE_BY_HOLDING && (
                <button
                  className="btn primary"
                  onClick={() => void downloadCanvas(shown.canvas, `国王与天使-${view.code}.png`).catch(failed)}
                >
                  下载图片
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </>
  );
}
