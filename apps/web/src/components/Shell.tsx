import { useState } from 'react';
import { NavLink, Outlet, useNavigate } from 'react-router-dom';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Icon, Logo } from './Icon';
import { Dialog, ErrorText } from './ui';
import { api } from '../lib/api';
import { useLibraries } from '../lib/hooks';

export function NewLibraryDialog({ onClose }: { onClose: () => void }) {
  const [name, setName] = useState('');
  const qc = useQueryClient();
  const nav = useNavigate();
  const m = useMutation({
    mutationFn: () => api.createLibrary(name),
    onSuccess: (lib) => { void qc.invalidateQueries({ queryKey: ['libraries'] }); onClose(); nav(`/library/${lib.id}`); },
  });
  return (
    <Dialog title="New library" onClose={onClose}>
      <form className="stack" onSubmit={(e) => { e.preventDefault(); m.mutate(); }}>
        <label className="field">Name<input className="input" value={name} onChange={(e) => setName(e.target.value)} placeholder="Family shelf" required maxLength={80} /></label>
        <p className="note" style={{ margin: 0 }}>You'll be its owner. Share it with others from the library page.</p>
        <ErrorText error={m.error} />
        <button className="btn primary" disabled={!name.trim() || m.isPending}>Create library</button>
      </form>
    </Dialog>
  );
}

export function Shell() {
  const libs = useLibraries();
  const [creating, setCreating] = useState(false);
  return (
    <div className="shell">
      <nav className="sidebar" aria-label="Libraries">
        <NavLink to="/" className="brand" aria-label="Quire home"><Logo /><span>Quire</span></NavLink>
        <div className="nav">
          <NavLink to="/" end><Icon name="library" /> All books</NavLink>
          <NavLink to="/reading"><Icon name="reading" /> Continue reading</NavLink>
          <NavLink to="/upload"><Icon name="upload" /> Upload</NavLink>
          <NavLink to="/words"><Icon name="highlight" /> Highlights & words</NavLink>
        </div>
        <div className="nav">
          <div className="row" style={{ justifyContent: 'space-between', padding: '0 12px 6px' }}>
            <span className="eyebrow">Libraries</span>
            <button className="icon-btn sm" aria-label="New library" onClick={() => setCreating(true)}><Icon name="plus" size={14} /></button>
          </div>
          {libs.data?.map((l) => (
            <NavLink key={l.id} to={`/library/${l.id}`}>
              <span className="swatch" style={{ background: l.color }} />
              <span className="grow ellipsis">{l.name}</span>
              <span className="xs muted">{l.memberCount > 1 ? 'Shared' : l.bookCount}</span>
            </NavLink>
          ))}
        </div>
        <div className="nav" style={{ marginTop: 'auto' }}>
          <NavLink to="/settings"><Icon name="settings" /> Settings</NavLink>
        </div>
      </nav>
      <main className="main" id="main">
        <Outlet />
      </main>
      <nav className="tabbar" aria-label="Main">
        <NavLink to="/" end><Icon name="library" size={22} />Library</NavLink>
        <NavLink to="/reading"><Icon name="reading" size={22} />Reading</NavLink>
        <NavLink to="/upload"><Icon name="upload" size={22} />Upload</NavLink>
        <NavLink to="/settings"><Icon name="settings" size={22} />Settings</NavLink>
      </nav>
      {creating && <NewLibraryDialog onClose={() => setCreating(false)} />}
    </div>
  );
}
