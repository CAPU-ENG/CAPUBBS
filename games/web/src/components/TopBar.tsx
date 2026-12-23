import type { ReactNode } from 'react';
import { navigate } from '../router';
import { useSession } from '../session';

interface Props {
  title?: ReactNode;
  /** A path to go to, or what to do instead. */
  back?: string | (() => void);
  right?: ReactNode;
  /** Draws the bar over artwork instead of over the page background. */
  immersive?: boolean;
  /** Connection state shown as a breathing dot left of the account name. */
  live?: boolean;
  className?: string;
  /** Hides the account name; the connection dot then follows the title. */
  hideUser?: boolean;
}

// TopBar keeps the account chip in the same place on every screen, so moving
// between them never shifts it.
export default function TopBar({ title, back, right, immersive, live, className, hideUser }: Props) {
  const { me, signOut } = useSession();

  return (
    <header className={`topbar${immersive ? ' immersive' : ''}${back ? '' : ' no-back'}${className ? ` ${className}` : ''}`}>
      {back && (
        <button className="icon-btn" aria-label="返回" onClick={() => (typeof back === 'string' ? navigate(back) : back())}>
          <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true">
            <path d="M15 5l-7 7 7 7" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </button>
      )}
      <h1 className="topbar-title">
        {title}
        {hideUser && live !== undefined && (
          <span className={`conn-dot${live ? ' on' : ''}`} title={live ? '已连接' : '连接中'} aria-hidden="true" />
        )}
      </h1>
      <div className="topbar-right">
        {right}
        {me?.username && !hideUser && (
          <button className="user-chip" onClick={signOut} title="退出登录">
            {live !== undefined && (
              <span className={`conn-dot${live ? ' on' : ''}`} title={live ? '已连接' : '连接中'} aria-hidden="true" />
            )}
            <span className="user-name">{me.username}</span>
          </button>
        )}
      </div>
    </header>
  );
}
