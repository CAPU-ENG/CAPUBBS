import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { api, roomInTheWay, type GameId, type Me } from '../api';
import { navigate, roomPath } from '../router';

/** Create or join a room, or go back to the one the account is already in. */
export default function RoomEntry({ game, me }: { game: GameId; me: Me }) {
  const [joining, setJoining] = useState(false);
  const current = roomInTheWay(me, game);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const create = async () => {
    setBusy(true);
    setError('');
    try {
      const room = await api.createRoom(game);
      navigate(roomPath(game, room.code));
    } catch (err) {
      setError(err instanceof Error ? err.message : '创建失败');
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="lobby-panel">
      {current ? (
        <button className="btn primary wide" onClick={() => navigate(roomPath(current.game, current.code))}>
          返回房间 {current.code}
        </button>
      ) : (
        <div className="button-row">
          <button className="btn primary" disabled={busy} onClick={() => void create()}>创建房间</button>
          <button className="btn" onClick={() => setJoining(true)}>加入房间</button>
        </div>
      )}
      {error && <p className="error-text">{error}</p>}
      {joining && <JoinDialog game={game} onClose={() => setJoining(false)} />}
    </section>
  );
}

const CODE_LENGTH = 4;
const DIGITS = ['1', '2', '3', '4', '5', '6', '7', '8', '9'];

/** Four digits on a keypad of its own; the last one enters the room. */
function JoinDialog({ game, onClose }: { game: GameId; onClose: () => void }) {
  const [code, setCode] = useState('');
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const press = (digit: string) => setCode((c) => (c + digit).slice(0, CODE_LENGTH));
  const erase = () => setCode((c) => c.slice(0, -1));

  useEffect(() => {
    if (code.length === CODE_LENGTH) navigate(roomPath(game, code));
  }, [code, game]);

  // Takes focus off the button that opened the dialog, so real keyboards type here.
  useEffect(() => dialogRef.current?.focus(), []);

  const onKeyDown = (event: KeyboardEvent) => {
    if (/^\d$/.test(event.key)) press(event.key);
    else if (event.key === 'Backspace') erase();
    else if (event.key === 'Escape') onClose();
  };

  return (
    <div className="overlay" role="presentation" onClick={onClose}>
      <div
        className="dialog join-dialog"
        role="dialog"
        aria-modal="true"
        aria-label="加入房间"
        tabIndex={-1}
        ref={dialogRef}
        onClick={(e) => e.stopPropagation()}
        onKeyDown={onKeyDown}
      >
        <p className="dialog-message">输入房间码</p>
        <div className="code-cells" role="status" aria-label={`房间码 ${code}`}>
          {Array.from({ length: CODE_LENGTH }, (_, i) => (
            <span key={i} className={`code-cell${i === code.length ? ' next' : ''}`}>{code[i]}</span>
          ))}
        </div>
        {/* Focus stays on the dialog, so clicks and a real keyboard can be mixed. */}
        <div className="keypad" onMouseDown={(e) => e.preventDefault()}>
          {DIGITS.map((digit) => (
            <button key={digit} type="button" className="key" onClick={() => press(digit)}>{digit}</button>
          ))}
          <button type="button" className="key text" onClick={onClose}>取消</button>
          <button type="button" className="key" onClick={() => press('0')}>0</button>
          <button type="button" className="key text" disabled={!code} onClick={erase}>删除</button>
        </div>
      </div>
    </div>
  );
}
