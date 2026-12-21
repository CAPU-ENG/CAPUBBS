import { useEffect, useRef, useState, type FormEvent } from 'react';
import { api, type Me } from '../api';
import { navigate, roomPath } from '../router';
import TopBar from '../components/TopBar';
import { DIXIT_RULES } from '../rules';
import { useGameInfo } from '../useGameInfo';

export default function DixitLobbyPage({ me }: { me: Me }) {
  const { asset } = useGameInfo();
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
  const heroRef = useRef<HTMLElement | null>(null);
  const [scroll, setScroll] = useState({ offset: 0, solid: false, progress: 0 });

  // The bar stays put while the artwork slides up beneath it at half speed;
  // once the artwork is mostly gone the bar turns solid and its text dark.
  useEffect(() => {
    let frame = 0;
    const update = () => {
      frame = 0;
      const y = Math.max(0, window.scrollY);
      const span = Math.max(1, (heroRef.current?.offsetHeight ?? 240) - 56);
      const progress = Math.min(1, y / span);
      setScroll({ offset: y, solid: progress > 0.6, progress });
    };
    const onScroll = () => {
      if (!frame) frame = window.requestAnimationFrame(update);
    };
    update();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      window.removeEventListener('scroll', onScroll);
      if (frame) window.cancelAnimationFrame(frame);
    };
  }, []);

  return (
    <main
      className={`page lobby-page${scroll.solid ? ' bar-solid' : ''}`}
      style={{ '--bar-p': scroll.progress } as React.CSSProperties}
    >
      <TopBar title="纸言片语" back="/games/" immersive />
      <section className="hero-banner" ref={heroRef}>
        {banner && (
          <img
            className="hero-banner-art"
            src={banner}
            alt=""
            draggable={false}
            style={{ transform: `translate3d(0, ${scroll.offset * 0.5}px, 0)` }}
          />
        )}
        <span className="hero-banner-fade" aria-hidden="true" />
      </section>

      <section className="lobby-panel">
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
