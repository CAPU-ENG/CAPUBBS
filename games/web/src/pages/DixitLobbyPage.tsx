import { useState, type FormEvent } from 'react';
import { api, type Me } from '../api';
import { navigate, roomPath } from '../router';
import TopBar from '../components/TopBar';
import { DIXIT_RULES } from '../rules';
import { useGameInfo } from '../useGameInfo';

export default function DixitLobbyPage({ me }: { me: Me }) {
  const { asset, info } = useGameInfo();
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const create = async () => {
    setBusy(true);
    setError('');
    try {
      const room = await api.createRoom();
      navigate(roomPath(room.code));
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

  const banner = asset('banner');
  const logo = asset('logo');

  return (
    <main className="page">
      <TopBar title="纸言片语" me={me} back="/games/" />

      <section className="banner">
        {banner && <img className="banner-art" src={banner} alt="" draggable={false} />}
        <div className="banner-text">
          {logo ? <img className="banner-logo" src={logo} alt="Dixit" /> : <span className="banner-name">纸言片语</span>}
          <span className="banner-meta">{info ? `${info.minPlayers}–${info.maxPlayers} 人` : ''}</span>
        </div>
      </section>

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

      <section className="panel">
        <h2 className="panel-title">游戏规则</h2>
        {DIXIT_RULES.map((section) => (
          <section className="rule-block" key={section.title}>
            <h3 className="rule-title">{section.title}</h3>
            <ul className="rule-list">
              {section.items.map((item) => (
                <li key={item}>{item}</li>
              ))}
            </ul>
          </section>
        ))}
      </section>
    </main>
  );
}
