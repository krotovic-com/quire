import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { Library, LibraryRole } from '@quire/shared';
import { LANGUAGES } from '@quire/shared';
import { api } from '../lib/api';
import { useMe } from '../lib/hooks';
import { Avatar, ErrorText, useToast } from './ui';
import { Icon } from './Icon';
import { displayLanguage, useI18n, useT } from '../lib/i18n';

/** Members, roles and invites for one library. Used as a side panel on desktop and a bottom sheet on mobile. */
export function ShareContent({ library }: { library: Library }) {
  const t = useT();
  const me = useMe();
  const qc = useQueryClient();
  const toast = useToast();
  const nav = useNavigate();
  const isOwner = library.role === 'owner';
  const members = useQuery({ queryKey: ['members', library.id], queryFn: () => api.members(library.id) });
  const [login, setLogin] = useState('');
  const [role, setRole] = useState<LibraryRole>('reader');
  const [linkRole, setLinkRole] = useState<'reader' | 'editor'>('reader');
  const refresh = () => { void qc.invalidateQueries({ queryKey: ['members', library.id] }); void qc.invalidateQueries({ queryKey: ['libraries'] }); };

  const add = useMutation({ mutationFn: () => api.addMember(library.id, login, role), onSuccess: () => { setLogin(''); refresh(); } });
  const setMemberRole = useMutation({ mutationFn: (v: { userId: string; role: LibraryRole }) => api.setRole(library.id, v.userId, v.role), onSuccess: refresh });
  const remove = useMutation({
    mutationFn: (userId: string) => api.removeMember(library.id, userId),
    onSuccess: (_d, userId) => {
      refresh();
      if (userId === me.data?.id) nav('/');
    },
  });
  const link = useMutation({
    mutationFn: () => api.createInvite(library.id, linkRole),
    onSuccess: async (inv) => {
      const url = `${location.origin}/invite/${inv.token}`;
      try {
        if (navigator.share && matchMedia('(max-width: 760px)').matches) await navigator.share({ title: t('share.nativeShareTitle', { library: library.name }), url });
        else { await navigator.clipboard.writeText(url); toast(t('share.linkCopied')); }
      } catch {
        window.prompt(t('share.copyPrompt'), url);
      }
    },
  });

  return (
    <div className="stack" style={{ gap: 16 }}>
      {isOwner && (
        <form className="row" style={{ alignItems: 'end' }} onSubmit={(e) => { e.preventDefault(); add.mutate(); }}>
          <label className="field grow">{t('share.inviteBy')}
            <input className="input" value={login} onChange={(e) => setLogin(e.target.value)} placeholder="name@example.com" />
          </label>
          <select className="input" style={{ width: 'auto' }} aria-label={t('share.role')} value={role} onChange={(e) => setRole(e.target.value as LibraryRole)}>
            <option value="reader">{t('role.reader')}</option>
            <option value="editor">{t('role.editor')}</option>
            <option value="owner">{t('role.owner')}</option>
          </select>
          <button className="btn primary" disabled={!login.trim() || add.isPending}>{t('share.invite')}</button>
        </form>
      )}
      <ErrorText error={add.error ?? setMemberRole.error ?? remove.error} />
      {members.data?.map((m) => (
        <div className="row" key={m.userId}>
          <Avatar id={m.userId} name={m.displayName} size="md" />
          <div className="grow" style={{ display: 'flex', flexDirection: 'column' }}>
            <span style={{ fontSize: 14, fontWeight: 600 }}>{m.userId === me.data?.id ? t('share.you') : m.displayName}</span>
            <span className="xs muted">@{m.username}</span>
          </div>
          {isOwner && m.userId !== me.data?.id ? (
            <select className="input" style={{ width: 'auto', height: 36, fontSize: 13 }} aria-label={t('share.roleFor', { name: m.displayName })} value={m.role}
              onChange={(e) => e.target.value === 'remove' ? remove.mutate(m.userId) : setMemberRole.mutate({ userId: m.userId, role: e.target.value as LibraryRole })}>
              <option value="owner">{t('role.owner')}</option>
              <option value="editor">{t('role.editor')}</option>
              <option value="reader">{t('role.reader')}</option>
              <option value="remove">{t('common.remove')}</option>
            </select>
          ) : (
            <span style={{ fontSize: 13, padding: '6px 10px', border: '1px solid var(--rule)', borderRadius: 8 }}>{t(`role.${m.role}`)}</span>
          )}
        </div>
      ))}
      <div className="note">{t('share.rolesNote')}</div>
      {isOwner && (
        <div className="row">
          <select className="input" style={{ width: 'auto' }} aria-label={t('share.linkRole')} value={linkRole} onChange={(e) => setLinkRole(e.target.value as 'reader' | 'editor')}>
            <option value="reader">{t('role.reader')}</option>
            <option value="editor">{t('role.editor')}</option>
          </select>
          <button className="btn grow" onClick={() => link.mutate()} disabled={link.isPending}><Icon name="link" size={16} /> {t('share.copyLink')}</button>
        </div>
      )}
      {me.data && !isOwner && (
        <button className="btn danger" onClick={() => confirm(t('share.leaveConfirm', { library: library.name })) && remove.mutate(me.data!.id)}>{t('share.leave')}</button>
      )}
    </div>
  );
}

export function LibrarySettings({ library, onDone }: { library: Library; onDone: () => void }) {
  const { t, lang } = useI18n();
  const qc = useQueryClient();
  const nav = useNavigate();
  const [name, setName] = useState(library.name);
  const save = useMutation({ mutationFn: () => api.updateLibrary(library.id, { name }), onSuccess: () => { void qc.invalidateQueries({ queryKey: ['libraries'] }); onDone(); } });
  const setLanguage = useMutation({
    mutationFn: (language: string | null) => api.updateLibrary(library.id, { language }),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['libraries'] }); },
  });
  const language = setLanguage.isPending ? setLanguage.variables : library.language;
  const del = useMutation({ mutationFn: () => api.deleteLibrary(library.id), onSuccess: () => { void qc.invalidateQueries(); nav('/'); } });
  return (
    <div className="stack">
      <form className="row" style={{ alignItems: 'end' }} onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
        <label className="field grow">{t('library.name')}<input className="input" value={name} onChange={(e) => setName(e.target.value)} /></label>
        <button className="btn" disabled={!name.trim() || save.isPending}>{t('common.rename')}</button>
      </form>
      <label className="field">{t('library.metadataLanguage')}
        <select className="input" value={language ?? ''} disabled={setLanguage.isPending} onChange={(e) => setLanguage.mutate(e.target.value || null)}>
          <option value="">{t('library.metadataLanguageUnset')}</option>
          {Object.entries(LANGUAGES).map(([c, l]) => <option key={c} value={c}>{l.native} ({displayLanguage(c, lang)})</option>)}
        </select>
      </label>
      <div className="note">{t('library.metadataLanguageNote')}</div>
      <button className="btn danger" onClick={() => confirm(t('library.deleteConfirm', { library: library.name })) && del.mutate()}>
        <Icon name="trash" size={16} /> {t('library.delete')}
      </button>
      <ErrorText error={save.error ?? setLanguage.error ?? del.error} />
    </div>
  );
}
