import { useState, type FormEvent } from 'react';
import { api, type GameId, type Me } from '../api';
import { navigate, roomPath } from '../router';

/** Create or join a room, or go back to the one the account is already in. */
export default function RoomEntry({ game, me }: { game: GameId; me: Me }) {
  const [joining, setJoining] = useState(false);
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
      {me.room ? (
        <button className="btn primary wide" onClick={() => navigate(roomPath(me.room!.game, me.room!.code))}>
          返回房间 {me.room.code}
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

function JoinDialog({ game, onClose }: { game: GameId; onClose: () => void }) {
  const [code, setCode] = useState('');
  const [error, setError] = useState('');

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!/^\d{4}$/.test(code)) {
      setError('房间码为 4 位数字');
      return;
    }
    navigate(roomPath(game, code));
  };

  return (
    <div className="overlay" role="presentation" onClick={onClose}>
      <form className="dialog" role="dialog" aria-modal="true" aria-label="加入房间" onClick={(e) => e.stopPropagation()} onSubmit={submit}>
        <p className="dialog-message">输入房间码</p>
        <input
          className="input code-input"
          value={code}
          maxLength={4}
          autoFocus
          inputMode="numeric"
          autoComplete="off"
          spellCheck={false}
          onChange={(e) => {
            setCode(e.target.value.replace(/\D/g, ''));
            setError('');
          }}
        />
        {error && <p className="error-text">{error}</p>}
        <div className="dialog-actions">
          <button className="btn" type="button" onClick={onClose}>取消</button>
          <button className="btn primary" type="submit" disabled={code.length !== 4}>加入</button>
        </div>
      </form>
    </div>
  );
}
