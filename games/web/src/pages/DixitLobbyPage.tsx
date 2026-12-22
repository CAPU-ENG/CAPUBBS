import { useEffect, useRef, useState } from 'react';
import type { Me } from '../api';
import RoomEntry from '../components/RoomEntry';
import { RuleSections } from '../components/RulesSheet';
import TopBar from '../components/TopBar';
import { DIXIT_RULES } from '../rules';
import { useGameInfo } from '../useGameInfo';

export default function DixitLobbyPage({ me }: { me: Me }) {
  const { asset } = useGameInfo();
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
      <TopBar title="只言片语" back="/games/" immersive />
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

      <RoomEntry game="dixit" me={me} />

      <section className="panel">
        <h2 className="panel-title">游戏规则</h2>
        <RuleSections sections={DIXIT_RULES} />
      </section>
    </main>
  );
}
