import { createContext, useContext, useState, type ReactNode } from 'react';
import { api, type Me } from './api';
import { navigate } from './router';
import ConfirmDialog from './components/ConfirmDialog';

interface SessionValue {
  me: Me | null;
  /** Asks to sign out; on confirm the app falls back to the login page. */
  signOut: () => void;
}

const SessionContext = createContext<SessionValue>({ me: null, signOut: () => undefined });

interface Props {
  me: Me | null;
  onSignedOut: () => void;
  children: ReactNode;
}

export function SessionProvider({ me, onSignedOut, children }: Props) {
  const [asking, setAsking] = useState(false);

  const confirmed = async () => {
    setAsking(false);
    try {
      await api.logout();
    } finally {
      navigate('/games/');
      onSignedOut();
    }
  };

  return (
    <SessionContext.Provider value={{ me, signOut: () => setAsking(true) }}>
      {children}
      {asking && (
        <ConfirmDialog
          message="确定退出登录？"
          confirmLabel="退出"
          danger
          onConfirm={() => void confirmed()}
          onCancel={() => setAsking(false)}
        />
      )}
    </SessionContext.Provider>
  );
}

export function useSession() {
  return useContext(SessionContext);
}
