import type { ReactNode } from 'react';
import type { Me } from '../api';
import { navigate } from '../router';

interface Props {
  title: string;
  me?: Me;
  back?: string;
  right?: ReactNode;
}

export default function TopBar({ title, me, back, right }: Props) {
  return (
    <header className="topbar">
      {back ? (
        <button className="icon-btn" aria-label="返回" onClick={() => navigate(back)}>
          <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true">
            <path d="M15 5l-7 7 7 7" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </button>
      ) : null}
      <h1 className="topbar-title">{title}</h1>
      <div className="topbar-right">{right ?? (me?.username ? <span className="user-chip">{me.username}</span> : null)}</div>
    </header>
  );
}
