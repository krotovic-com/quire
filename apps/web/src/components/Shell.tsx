import { useState } from 'react';
import { NavLink, Outlet, useNavigate } from 'react-router-dom';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Icon, Logo } from './Icon';
import { Dialog, ErrorText } from './ui';
import { api } from '../lib/api';
import { useLibraries } from '../lib/hooks';
import { useT } from '../lib/i18n';

export function NewLibraryDialog({ onClose }: { onClose: () => void }) {
  const t = useT();
  const [name, setName] = useState('');
  const qc = useQueryClient();
  const nav = useNavigate();
  const m = useMutation({
    mutationFn: () => api.createLibrary(name),
    onSuccess: (lib) => { void qc.invalidateQueries({ queryKey: ['libraries'] }); onClose(); nav(`/library/${lib.id}`); },
  });
  return (
    <Dialog title={t('library.new')} onClose={onClose}>
      <form className="stack" onSubmit={(e) => { e.preventDefault(); m.mutate(); }}>
        <label className="field">{t('common.name')}<input className="input" value={name} onChange={(e) => setName(e.target.value)} placeholder={t('library.namePlaceholder')} required maxLength={80} /></label>
        <p className="note" style={{ margin: 0 }}>{t('library.newHint')}</p>
        <ErrorText error={m.error} />
        <button className="btn primary" disabled={!name.trim() || m.isPending}>{t('library.create')}</button>
      </form>
    </Dialog>
  );
}

export function Shell() {
  const t = useT();
  const libs = useLibraries();
  const [creating, setCreating] = useState(false);
  return (
    <div className="shell">
      <nav className="sidebar" aria-label={t('nav.libraries')}>
        <NavLink to="/" className="brand" aria-label={t('nav.home')}><Logo /><span>Quire</span></NavLink>
        <div className="nav">
          <NavLink to="/" end><Icon name="library" /> {t('nav.allBooks')}</NavLink>
          <NavLink to="/reading"><Icon name="reading" /> {t('nav.continueReading')}</NavLink>
          <NavLink to="/upload"><Icon name="upload" /> {t('nav.upload')}</NavLink>
          <NavLink to="/words"><Icon name="highlight" /> {t('nav.highlightsWords')}</NavLink>
        </div>
        <div className="nav">
          <div className="row" style={{ justifyContent: 'space-between', padding: '0 12px 6px' }}>
            <span className="eyebrow">{t('nav.libraries')}</span>
            <button className="icon-btn sm" aria-label={t('library.new')} onClick={() => setCreating(true)}><Icon name="plus" size={14} /></button>
          </div>
          {libs.data?.map((l) => (
            <NavLink key={l.id} to={`/library/${l.id}`}>
              <span className="swatch" style={{ background: l.color }} />
              <span className="grow ellipsis">{l.name}</span>
              <span className="xs muted">{l.memberCount > 1 ? t('library.shared') : l.bookCount}</span>
            </NavLink>
          ))}
        </div>
        <div className="nav" style={{ marginTop: 'auto' }}>
          <NavLink to="/settings"><Icon name="settings" /> {t('nav.settings')}</NavLink>
        </div>
      </nav>
      <main className="main" id="main">
        <Outlet />
      </main>
      <nav className="tabbar" aria-label={t('nav.main')}>
        <NavLink to="/" end><Icon name="library" size={22} />{t('nav.tabLibrary')}</NavLink>
        <NavLink to="/reading"><Icon name="reading" size={22} />{t('nav.tabReading')}</NavLink>
        <NavLink to="/upload"><Icon name="upload" size={22} />{t('nav.upload')}</NavLink>
        <NavLink to="/settings"><Icon name="settings" size={22} />{t('nav.settings')}</NavLink>
      </nav>
      {creating && <NewLibraryDialog onClose={() => setCreating(false)} />}
    </div>
  );
}
