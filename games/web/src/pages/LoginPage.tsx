import { useState, type FormEvent } from 'react';
import { api } from '../api';
import { useGameInfo } from '../useGameInfo';

const REGISTER_PATH = '/bbs/register';

export default function LoginPage({ onSignedIn }: { onSignedIn: () => void }) {
  const { info } = useGameInfo();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [visible, setVisible] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!username.trim() || !password) {
      setError('请输入论坛账号和密码');
      return;
    }
    setBusy(true);
    setError('');
    try {
      await api.login(username.trim(), password);
      setPassword('');
      onSignedIn();
    } catch (err) {
      setError(err instanceof Error ? err.message : '登录失败');
    } finally {
      setBusy(false);
    }
  };

  return (
    <main className="login-page">
      <div className="login-art" aria-hidden="true">
        <span className="login-card lc1" />
        <span className="login-card lc2" />
        <span className="login-card lc3" />
      </div>
      <form className="login-form" onSubmit={submit}>
        <label className="field">
          <span className="field-label">论坛账号</span>
          <input
            className="input"
            value={username}
            autoComplete="username"
            autoCapitalize="off"
            autoCorrect="off"
            spellCheck={false}
            enterKeyHint="next"
            onChange={(e) => setUsername(e.target.value)}
          />
        </label>
        <label className="field">
          <span className="field-label">论坛密码</span>
          <span className="field-input">
            <input
              className="input"
              type={visible ? 'text' : 'password'}
              value={password}
              autoComplete="current-password"
              enterKeyHint="go"
              onChange={(e) => setPassword(e.target.value)}
            />
            <button
              type="button"
              className="reveal-btn"
              aria-label={visible ? '隐藏密码' : '显示密码'}
              aria-pressed={visible}
              onClick={() => setVisible((v) => !v)}
            >
              <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M2 12s3.6-6.5 10-6.5S22 12 22 12s-3.6 6.5-10 6.5S2 12 2 12Z" />
                <circle cx="12" cy="12" r="2.6" />
                {!visible && <path d="M4 4l16 16" />}
              </svg>
            </button>
          </span>
        </label>
        {error && <p className="error-text">{error}</p>}
        <button className="btn primary wide" type="submit" disabled={busy}>
          {busy ? '登录中' : '登录'}
        </button>
        <p className="login-hint">
          没有账号？前往<a className="login-link" href={`${info?.assetBase ?? ''}${REGISTER_PATH}`}>注册</a>
        </p>
      </form>
    </main>
  );
}
