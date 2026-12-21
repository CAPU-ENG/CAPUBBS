import { useState, type FormEvent } from 'react';
import { api, type Me } from '../api';
import { navigate, roomPath } from '../router';
import TopBar from '../components/TopBar';

export default function DixitLobbyPage({ me }: { me: Me }) {
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const create = async () => {
    setBusy(true);
    setError('');
    try {
      const { code } = await api.createRoom();
      navigate(roomPath(code));
    } catch (err) {
      setError(err instanceof Error ? err.message : '创建失败');
    } finally {
      setBusy(false);
    }
  };

  const join = (event: FormEvent) => {
    event.preventDefault();
    const clean = code.trim().toUpperCase();
    if (!/^[0-9A-F]{8}$/.test(clean)) {
      setError('房间码为 8 位字符');
      return;
    }
    navigate(roomPath(clean));
  };

  return (
    <main className="page">
      <TopBar title="纸言片语" me={me} back="/games/" />
      <section className="lobby-panel">
        {me.room ? (
          <button className="btn primary wide" onClick={() => navigate(roomPath(me.room!.code))}>
            返回房间 {me.room.code}
          </button>
        ) : (
          <button className="btn primary wide" disabled={busy} onClick={() => void create()}>
            创建房间
          </button>
        )}
        <form className="join-form" onSubmit={join}>
          <input
            className="input code-input"
            value={code}
            maxLength={8}
            inputMode="text"
            autoCapitalize="characters"
            autoComplete="off"
            spellCheck={false}
            placeholder="房间码"
            onChange={(e) => setCode(e.target.value.replace(/[^0-9a-fA-F]/g, '').toUpperCase())}
          />
          <button className="btn" type="submit" disabled={code.length !== 8}>加入</button>
        </form>
        {error && <p className="error-text">{error}</p>}
      </section>
    </main>
  );
}
