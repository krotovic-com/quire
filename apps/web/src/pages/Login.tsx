import { useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { Logo } from '../components/Icon';
import { ErrorText } from '../components/ui';
import { api } from '../lib/api';
import { useInfo } from '../lib/hooks';
import { useT } from '../lib/i18n';

export function AuthCard({ invite, inviteTitle }: { invite?: string; inviteTitle?: string }) {
  const t = useT();
  const info = useInfo();
  const qc = useQueryClient();
  const [params] = useSearchParams();
  const nav = useNavigate();
  const canRegister = !!invite || !!info.data?.registrationOpen;
  const [mode, setMode] = useState<'login' | 'register'>(info.data?.needsSetup || invite ? 'register' : 'login');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [email, setEmail] = useState('');
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const setup = info.data?.needsSetup;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      if (mode === 'login') await api.login(username, password);
      else await api.register({ username, password, displayName: displayName || undefined, email: email || undefined, invite });
      await qc.invalidateQueries();
      const next = params.get('next');
      nav(next && next.startsWith('/') && !next.startsWith('//') && !invite ? next : '/', { replace: true });
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div style={{ minHeight: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16 }}>
      <form className="card stack" style={{ width: 'min(420px, 100%)', gap: 16 }} onSubmit={submit}>
        <div className="row"><Logo size={40} /><span className="display" style={{ fontSize: 28 }}>Quire</span></div>
        <div>
          <h1 style={{ fontSize: 22 }}>{inviteTitle ?? (setup ? t('auth.setupTitle') : mode === 'login' ? t('auth.signIn') : t('auth.createAccountTitle'))}</h1>
          {setup && <p className="muted small" style={{ margin: '6px 0 0' }}>{t('auth.setupHint')}</p>}
        </div>
        <label className="field">{mode === 'login' ? t('auth.usernameOrEmail') : t('auth.username')}
          <input className="input" autoComplete="username" value={username} onChange={(e) => setUsername(e.target.value)} required />
        </label>
        {mode === 'register' && (
          <>
            <label className="field">{t('auth.displayName')}
              <input className="input" autoComplete="name" value={displayName} onChange={(e) => setDisplayName(e.target.value)} />
            </label>
            <label className="field">{t('auth.email')}
              <input className="input" type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} />
            </label>
          </>
        )}
        <label className="field">{t('auth.password')}
          <input className="input" type="password" autoComplete={mode === 'login' ? 'current-password' : 'new-password'} minLength={mode === 'register' ? 8 : undefined} value={password} onChange={(e) => setPassword(e.target.value)} required />
        </label>
        <ErrorText error={error} />
        <button className="btn primary" disabled={busy}>{mode === 'login' ? t('auth.signIn') : setup ? t('auth.createAdmin') : t('auth.createAccount')}</button>
        {!setup && canRegister && (
          <button type="button" className="btn ghost sm" onClick={() => setMode(mode === 'login' ? 'register' : 'login')}>
            {mode === 'login' ? t('auth.switchToRegister') : t('auth.switchToLogin')}
          </button>
        )}
      </form>
    </div>
  );
}

export function LoginPage() {
  const info = useInfo();
  if (info.isLoading) return null;
  return <AuthCard />;
}
