import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import type { MetadataSource } from '@quire/shared';
import { Icon } from './Icon';
import { avatarColor, initials } from '../lib/hooks';
import { useI18n, useT } from '../lib/i18n';

export function Dialog({ title, onClose, children, sheet = true, labelledBy }: { title: ReactNode; onClose: () => void; children: ReactNode; sheet?: boolean; labelledBy?: string }) {
  const t = useT();
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    document.addEventListener('keydown', onKey);
    ref.current?.querySelector<HTMLElement>('input, button:not([data-close]), select, textarea')?.focus();
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <div className={`backdrop${sheet ? ' sheet' : ''}`} onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="dialog" role="dialog" aria-modal="true" aria-labelledby={labelledBy ?? 'dialog-title'} ref={ref}>
        <div className="sheet-head">
          <h2 id={labelledBy ?? 'dialog-title'}>{title}</h2>
          <button className="icon-btn sm" style={{ background: 'var(--paper)', border: 0 }} aria-label={t('common.close')} data-close onClick={onClose}><Icon name="close" size={16} /></button>
        </div>
        {children}
      </div>
    </div>
  );
}

export function SourceBadge({ source }: { source: MetadataSource | undefined }) {
  const t = useT();
  if (!source) return null;
  return <span className={`src src-${source}`}>{t(`source.${source}`)}</span>;
}

export function Avatar({ id, name, size = '' }: { id: string; name: string; size?: '' | 'sm' | 'md' }) {
  return <span className={`avatar ${size}`} style={{ background: avatarColor(id) }} title={name}>{initials(name)}</span>;
}

export function Toggle({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label: string }) {
  return <button type="button" role="switch" aria-checked={checked} aria-label={label} className="toggle" onClick={() => onChange(!checked)} />;
}

const ToastCtx = createContext<(msg: string) => void>(() => {});
export const useToast = () => useContext(ToastCtx);
export function ToastProvider({ children }: { children: ReactNode }) {
  const [msg, setMsg] = useState<string | null>(null);
  const timer = useRef<number>(0);
  const show = useCallback((m: string) => {
    setMsg(m);
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setMsg(null), 3200);
  }, []);
  return (
    <ToastCtx.Provider value={show}>
      {children}
      {msg && <div className="toast" role="status">{msg}</div>}
    </ToastCtx.Provider>
  );
}

export function ErrorText({ error }: { error: unknown }) {
  const { errorText } = useI18n();
  if (!error) return null;
  return <div className="error" role="alert">{errorText(error)}</div>;
}
