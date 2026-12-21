import type { ReactNode } from 'react';
import { navigate } from '../router';
import { useSession } from '../session';

interface Props {
  title?: ReactNode;
  back?: string;
  right?: ReactNode;
  /** Draws the bar over artwork instead of over the page background. */
  immersive?: boolean;
}

// TopBar keeps the account chip in the same place on every screen, so moving
// between them never shifts it.
export default function TopBar({ title, back, right, immersive }: Props) {
  const { me, signOut } = useSession();

  return (
    <header className={`topbar${immersive ? ' immersive' : ''}`}>
      {back ? (
        <button className="icon-btn" aria-label="返回" onClick={() => navigate(back)}>
          <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true">
            <path d="M15 5l-7 7 7 7" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </button>
      ) : (
        <span className="topbar-lead" aria-hidden="true" />
      )}
      <h1 className="topbar-title">{title}</h1>
      <div className="topbar-right">
        {right}
        {me?.username && (
          <button className="user-chip" onClick={signOut} title="退出登录">
            {me.username}
          </button>
        )}
      </div>
    </header>
  );
}
