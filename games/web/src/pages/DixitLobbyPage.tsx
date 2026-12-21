import { useState, type FormEvent } from 'react';
import { api, type Me } from '../api';
import { navigate, roomPath } from '../router';
import TopBar from '../components/TopBar';
import { DIXIT_RULES, DIXIT_SUMMARY } from '../rules';
import { useGameInfo } from '../useGameInfo';

export default function DixitLobbyPage({ me }: { me: Me }) {
  const { asset, info } = useGameInfo();
  const [joining, setJoining] = useState(false);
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

  const banner = asset('banner');
  const logo = asset('logo');

  return (
    <main className="page lobby-page">
      {/* The banner grows into the bar itself, so the account chip never moves. */}
      <section className="banner immersive">
        {banner && <img className="banner-art" src={banner} alt="" draggable={false} />}
        <TopBar back="/games/" immersive />
        <div className="banner-text">
          {logo ? <img className="banner-logo" src={logo} alt="纸言片语" /> : <span className="banner-name">纸言片语</span>}
          <span className="banner-meta">{info ? `${info.minPlayers}–${info.maxPlayers} 人` : ''}</span>
        </div>
      </section>

      <section className="lobby-panel">
        <p className="lobby-summary">{DIXIT_SUMMARY}</p>
        {me.room ? (
          <button className="btn primary wide" onClick={() => navigate(roomPath(me.room!.code))}>
            返回房间 {me.room.code}
          </button>
        ) : (
          <div className="button-row">
            <button className="btn primary" disabled={busy} onClick={() => void create()}>创建房间</button>
            <button className="btn" onClick={() => setJoining(true)}>加入房间</button>
          </div>
        )}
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

      {joining && <JoinDialog onClose={() => setJoining(false)} />}
    </main>
  );
}

function JoinDialog({ onClose }: { onClose: () => void }) {
  const [code, setCode] = useState('');
  const [error, setError] = useState('');

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const clean = code.trim().toUpperCase();
    if (!/^[0-9A-F]{8}$/.test(clean)) {
      setError('房间码为 8 位字符');
      return;
    }
    navigate(roomPath(clean));
  };

  return (
    <div className="overlay" role="presentation" onClick={onClose}>
      <form className="dialog" role="dialog" aria-modal="true" aria-label="加入房间" onClick={(e) => e.stopPropagation()} onSubmit={submit}>
        <p className="dialog-message">输入房间码</p>
        <input
          className="input code-input"
          value={code}
          maxLength={8}
          autoFocus
          inputMode="text"
          autoCapitalize="characters"
          autoComplete="off"
          spellCheck={false}
          onChange={(e) => {
            setCode(e.target.value.replace(/[^0-9a-fA-F]/g, '').toUpperCase());
            setError('');
          }}
        />
        {error && <p className="error-text">{error}</p>}
        <div className="dialog-actions">
          <button className="btn" type="button" onClick={onClose}>取消</button>
          <button className="btn primary" type="submit" disabled={code.length !== 8}>加入</button>
        </div>
      </form>
    </div>
  );
}
