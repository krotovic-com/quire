import { useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { ManagedUser, Permission, ServiceConfig, ServiceField, UserGroup } from '@quire/shared';
import { ADMIN_GROUP_ID, PERMISSIONS } from '@quire/shared';
import { api } from '../lib/api';
import { useMe } from '../lib/hooks';
import { Icon } from '../components/Icon';
import { Avatar, ErrorText, Toggle, useToast } from '../components/ui';
import { timeAgo, useI18n, useT, type T } from '../lib/i18n';
import type { MessageKey } from '@quire/shared';

/** The Admin group is created by Quire, so its name is shown in the app language. */
const groupName = (t: T, g: Pick<UserGroup, 'id' | 'name'>) => (g.id === ADMIN_GROUP_ID ? t('group.admin') : g.name);

function SectionHead({ title, intro, action }: { title: string; intro: string; action?: React.ReactNode }) {
  return (
    <div className="row wrap" style={{ justifyContent: 'space-between' }}>
      <div>
        <h2 className="display" style={{ fontSize: 28 }}>{title}</h2>
        <p className="muted small" style={{ margin: '4px 0 0' }}>{intro}</p>
      </div>
      {action}
    </div>
  );
}

function GroupPicker({ groups, value, onChange }: { groups: UserGroup[]; value: string[]; onChange: (v: string[]) => void }) {
  const t = useT();
  return (
    <div className="field">{t('users.groups')}
      <div className="row wrap" style={{ gap: 8 }}>
        {groups.map((g) => {
          const on = value.includes(g.id);
          return (
            <button key={g.id} type="button" className="chip pick" aria-pressed={on} onClick={() => onChange(on ? value.filter((x) => x !== g.id) : [...value, g.id])}>
              {groupName(t, g)}
            </button>
          );
        })}
      </div>
    </div>
  );
}

// ---------------- Users ----------------

function NewUserForm({ groups, onDone }: { groups: UserGroup[]; onDone: () => void }) {
  const t = useT();
  const qc = useQueryClient();
  const toast = useToast();
  const [f, setF] = useState({ username: '', displayName: '', email: '', password: '', groupIds: [] as string[] });
  const create = useMutation({
    mutationFn: () => api.createUser({ ...f, email: f.email || null }),
    onSuccess: (u) => { void qc.invalidateQueries({ queryKey: ['admin', 'users'] }); void qc.invalidateQueries({ queryKey: ['admin', 'groups'] }); toast(t('users.created', { name: u.displayName })); onDone(); },
  });
  const submit = (e: FormEvent) => { e.preventDefault(); create.mutate(); };
  return (
    <form className="card stack" style={{ gap: 12 }} onSubmit={submit}>
      <strong>{t('users.new')}</strong>
      <div className="row wrap" style={{ alignItems: 'end' }}>
        <label className="field grow">{t('users.username')}<input className="input" required autoComplete="off" value={f.username} onChange={(e) => setF({ ...f, username: e.target.value })} /></label>
        <label className="field grow">{t('users.displayName')}<input className="input" value={f.displayName} onChange={(e) => setF({ ...f, displayName: e.target.value })} /></label>
      </div>
      <div className="row wrap" style={{ alignItems: 'end' }}>
        <label className="field grow">{t('users.email')}<input className="input" type="email" autoComplete="off" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} /></label>
        <label className="field grow">{t('users.password')}<input className="input" type="password" autoComplete="new-password" required minLength={8} value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} /></label>
      </div>
      <GroupPicker groups={groups} value={f.groupIds} onChange={(groupIds) => setF({ ...f, groupIds })} />
      <ErrorText error={create.error} />
      <div className="row" style={{ gap: 8 }}>
        <button className="btn primary" disabled={!f.username || f.password.length < 8 || create.isPending}>{t('users.create')}</button>
        <button type="button" className="btn ghost" onClick={onDone}>{t('common.cancel')}</button>
      </div>
    </form>
  );
}

function EditUser({ user, groups, isSelf, onDone }: { user: ManagedUser; groups: UserGroup[]; isSelf: boolean; onDone: () => void }) {
  const t = useT();
  const qc = useQueryClient();
  const toast = useToast();
  const [f, setF] = useState({ displayName: user.displayName, email: user.email ?? '', groupIds: user.groupIds, password: '' });
  const refresh = () => {
    void qc.invalidateQueries({ queryKey: ['admin'] });
    if (isSelf) void qc.invalidateQueries({ queryKey: ['me'] });
  };
  const save = useMutation({
    mutationFn: () => api.updateUser(user.id, { displayName: f.displayName, email: f.email || null, groupIds: f.groupIds, ...(f.password ? { password: f.password } : {}) }),
    onSuccess: () => { refresh(); toast(t('users.saved')); onDone(); },
  });
  const del = useMutation({ mutationFn: () => api.deleteUser(user.id), onSuccess: () => { refresh(); toast(t('users.deleted', { name: user.displayName })); } });
  return (
    <form className="card stack" style={{ gap: 12, marginTop: 8 }} onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
      <div className="row wrap" style={{ alignItems: 'end' }}>
        <label className="field grow">{t('users.displayName')}<input className="input" required value={f.displayName} onChange={(e) => setF({ ...f, displayName: e.target.value })} /></label>
        <label className="field grow">{t('users.email')}<input className="input" type="email" autoComplete="off" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} /></label>
      </div>
      <GroupPicker groups={groups} value={f.groupIds} onChange={(groupIds) => setF({ ...f, groupIds })} />
      {isSelf && !f.groupIds.includes(ADMIN_GROUP_ID) && user.groupIds.includes(ADMIN_GROUP_ID) && <div className="note">{t('users.leavingAdmin')}</div>}
      {!isSelf && (
        <label className="field">{t('users.resetPassword')}
          <input className="input" type="password" autoComplete="new-password" minLength={8} style={{ maxWidth: 320 }} value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} />
          <span className="xs">{t('users.resetPasswordHint')}</span>
        </label>
      )}
      <ErrorText error={save.error ?? del.error} />
      <div className="row wrap" style={{ gap: 8 }}>
        <button className="btn primary" disabled={save.isPending || (!!f.password && f.password.length < 8)}>{t('common.save')}</button>
        <button type="button" className="btn ghost" onClick={onDone}>{t('common.cancel')}</button>
        <span className="grow" />
        {!isSelf && (
          <button type="button" className="btn ghost danger" disabled={del.isPending} onClick={() => confirm(t('users.deleteConfirm', { name: user.displayName })) && del.mutate()}>
            <Icon name="trash" size={16} /> {t('users.delete')}
          </button>
        )}
      </div>
    </form>
  );
}

export function UsersSection() {
  const { t, lang } = useI18n();
  const me = useMe();
  const users = useQuery({ queryKey: ['admin', 'users'], queryFn: api.adminUsers });
  const groups = useQuery({ queryKey: ['admin', 'groups'], queryFn: api.groups });
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);
  const gs = groups.data ?? [];
  return (
    <section id="users" className="stack">
      <SectionHead title={t('settings.users')} intro={t('users.intro')}
        action={!adding && <button className="btn" onClick={() => setAdding(true)}><Icon name="plus" size={16} /> {t('users.add')}</button>} />
      {adding && <NewUserForm groups={gs} onDone={() => setAdding(false)} />}
      <div>
        {users.data?.map((u) => (
          <div key={u.id}>
            <div className="source-row">
              <Avatar id={u.id} name={u.displayName} />
              <div className="grow" style={{ minWidth: 0 }}>
                <div style={{ fontWeight: 600 }}>{u.displayName}{u.id === me.data?.id && <span className="badge" style={{ marginLeft: 8 }}>{t('users.you')}</span>}</div>
                <div className="small muted">@{u.username}{u.email ? ` · ${u.email}` : ''} · {u.lastSeenAt ? t('users.lastActive', { ago: timeAgo(t, lang, u.lastSeenAt) }) : t('users.neverSignedIn')}</div>
                {u.groupIds.length > 0 && (
                  <div className="row wrap" style={{ gap: 4, marginTop: 4 }}>
                    {u.groupIds.map((id) => { const g = gs.find((x) => x.id === id); return g ? <span key={id} className={`src ${g.builtin ? 'src-googlebooks' : 'src-file'}`}>{groupName(t, g)}</span> : null; })}
                  </div>
                )}
              </div>
              <button className="btn sm ghost" aria-expanded={editing === u.id} onClick={() => setEditing(editing === u.id ? null : u.id)}>
                <Icon name="edit" size={16} /> {t('common.edit')}
              </button>
            </div>
            {editing === u.id && <EditUser key={u.id} user={u} groups={gs} isSelf={u.id === me.data?.id} onDone={() => setEditing(null)} />}
          </div>
        ))}
      </div>
      <ErrorText error={users.error ?? groups.error} />
    </section>
  );
}

// ---------------- Groups ----------------

function PermissionToggles({ value, onChange, locked }: { value: Permission[]; onChange: (v: Permission[]) => void; locked: boolean }) {
  const t = useT();
  return (
    <div className="stack" style={{ gap: 8 }}>
      {PERMISSIONS.map((p) => {
        const on = locked || value.includes(p);
        return (
          <div key={p} className="row" style={{ alignItems: 'flex-start' }}>
            <div className="grow"><div style={{ fontWeight: 600 }}>{t(`permission.${p}.name`)}</div><div className="small muted">{t(`permission.${p}.desc`)}</div></div>
            <Toggle checked={on} label={t(`permission.${p}.name`)} onChange={(v) => !locked && onChange(v ? [...value, p] : value.filter((x) => x !== p))} />
          </div>
        );
      })}
    </div>
  );
}

function GroupForm({ group, onDone }: { group: UserGroup | null; onDone: () => void }) {
  const t = useT();
  const qc = useQueryClient();
  const toast = useToast();
  const [f, setF] = useState({ name: group?.name ?? '', description: group?.description ?? '', permissions: group?.permissions ?? ([] as Permission[]) });
  const builtin = !!group?.builtin;
  const refresh = () => { void qc.invalidateQueries({ queryKey: ['admin'] }); void qc.invalidateQueries({ queryKey: ['me'] }); };
  const save = useMutation({
    mutationFn: () => group
      ? api.updateGroup(group.id, builtin ? { description: f.description } : f)
      : api.createGroup(f),
    onSuccess: (g) => { refresh(); toast(t('groups.saved', { name: groupName(t, g) })); onDone(); },
  });
  const del = useMutation({ mutationFn: () => api.deleteGroup(group!.id), onSuccess: () => { refresh(); onDone(); } });
  return (
    <form className="card stack" style={{ gap: 12, marginTop: group ? 8 : 0 }} onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
      {!group && <strong>{t('groups.new')}</strong>}
      <div className="row wrap" style={{ alignItems: 'end' }}>
        {!builtin && <label className="field grow">{t('common.name')}<input className="input" required maxLength={60} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></label>}
        <label className="field grow">{t('groups.description')}<input className="input" maxLength={300} value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} /></label>
      </div>
      {builtin && <div className="note">{t('groups.adminNote')}</div>}
      <PermissionToggles value={f.permissions} locked={builtin} onChange={(permissions) => setF({ ...f, permissions })} />
      <ErrorText error={save.error ?? del.error} />
      <div className="row wrap" style={{ gap: 8 }}>
        <button className="btn primary" disabled={(!builtin && !f.name.trim()) || save.isPending}>{group ? t('common.save') : t('groups.create')}</button>
        <button type="button" className="btn ghost" onClick={onDone}>{t('common.cancel')}</button>
        <span className="grow" />
        {group && !builtin && (
          <button type="button" className="btn ghost danger" disabled={del.isPending} onClick={() => confirm(t('groups.deleteConfirm', { name: group.name })) && del.mutate()}>
            <Icon name="trash" size={16} /> {t('groups.delete')}
          </button>
        )}
      </div>
    </form>
  );
}

export function GroupsSection() {
  const t = useT();
  const groups = useQuery({ queryKey: ['admin', 'groups'], queryFn: api.groups });
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);
  return (
    <section id="groups" className="stack">
      <SectionHead title={t('settings.groups')} intro={t('groups.intro')}
        action={!adding && <button className="btn" onClick={() => setAdding(true)}><Icon name="plus" size={16} /> {t('groups.new')}</button>} />
      {adding && <GroupForm group={null} onDone={() => setAdding(false)} />}
      <div>
        {groups.data?.map((g) => (
          <div key={g.id}>
            <div className="source-row">
              <div className="grow" style={{ minWidth: 0 }}>
                <div style={{ fontWeight: 600 }}>{groupName(t, g)}</div>
                <div className="small muted">
                  {g.description ? `${g.description} · ` : ''}{t('groups.members', { count: g.memberCount })} · {g.builtin ? t('groups.allPermissions') : g.permissions.length ? g.permissions.map((p) => t(`permission.${p}.name`)).join(', ') : t('groups.noPermissions')}
                </div>
              </div>
              <button className="btn sm ghost" aria-expanded={editing === g.id} onClick={() => setEditing(editing === g.id ? null : g.id)}>
                <Icon name="edit" size={16} /> {t('common.edit')}
              </button>
            </div>
            {editing === g.id && <GroupForm key={g.id} group={g} onDone={() => setEditing(null)} />}
          </div>
        ))}
      </div>
      <ErrorText error={groups.error} />
    </section>
  );
}

// ---------------- Metadata & translation services ----------------

function fieldStatus(t: T, f: ServiceField): string {
  if (f.source === 'settings') return f.hint ? t('services.savedHint', { hint: f.hint }) : t('services.saved');
  if (f.source === 'env') return f.hint ? t('services.fromEnvHint', { env: f.env, hint: f.hint }) : t('services.fromEnv', { env: f.env });
  if (f.source === 'default') return t('services.default');
  return t('services.notSet', { env: f.env });
}

function ServiceCard({ service }: { service: ServiceConfig }) {
  const t = useT();
  const qc = useQueryClient();
  const toast = useToast();
  const initial = Object.fromEntries(service.fields.map((f) => [f.name, !f.secret && f.source === 'settings' ? f.value ?? '' : '']));
  const [draft, setDraft] = useState<Record<string, string>>(initial);
  const changed = service.fields.filter((f) => draft[f.name] !== initial[f.name] && (f.secret ? draft[f.name] !== '' : true));
  const save = useMutation({
    mutationFn: (patch: Record<string, string | null>) => api.saveService(service.id, patch),
    onSuccess: (s) => {
      qc.setQueryData<ServiceConfig[]>(['admin', 'services'], (old) => old?.map((x) => (x.id === s.id ? s : x)));
      void qc.invalidateQueries({ queryKey: ['info'] });
      setDraft(Object.fromEntries(s.fields.map((f) => [f.name, !f.secret && f.source === 'settings' ? f.value ?? '' : ''])));
      toast(t('services.savedToast', { name: t(`service.${s.id}.name`) }));
    },
  });
  const name = t(`service.${service.id}.name`);
  return (
    <form className="card stack" style={{ gap: 12 }} onSubmit={(e) => { e.preventDefault(); save.mutate(Object.fromEntries(changed.map((f) => [f.name, draft[f.name] || null]))); }}>
      <div className="row" style={{ alignItems: 'flex-start' }}>
        <div className="grow"><div style={{ fontWeight: 600 }}>{name}</div><div className="small muted">{t(`service.${service.id}.desc`)}</div></div>
        <span className={`src ${service.ready ? 'src-openlibrary' : 'src-file'}`}>{service.ready ? (service.optional && !service.fields.some((f) => f.source) ? t('services.readyNoKey') : t('services.ready')) : t('services.notReady')}</span>
      </div>
      {service.fields.map((f) => (
        <label key={f.name} className="field">{t(`services.field.${f.name}` as MessageKey)}
          <div className="row" style={{ gap: 8 }}>
            <input className="input grow" type={f.secret ? 'password' : 'text'} autoComplete="off" spellCheck={false}
              placeholder={f.secret ? (f.source ? '••••••••' : '') : f.source !== 'settings' ? f.value ?? '' : ''}
              value={draft[f.name] ?? ''} onChange={(e) => setDraft({ ...draft, [f.name]: e.target.value })} />
            {f.source === 'settings' && (
              <button type="button" className="btn sm ghost" disabled={save.isPending} onClick={() => save.mutate({ [f.name]: null })}>{t('services.clear')}</button>
            )}
          </div>
          <span className="xs">{fieldStatus(t, f)}</span>
        </label>
      ))}
      <ErrorText error={save.error} />
      <div><button className="btn" disabled={!changed.length || save.isPending}>{t('services.save', { name })}</button></div>
    </form>
  );
}

export function ServicesSection() {
  const t = useT();
  const q = useQuery({ queryKey: ['admin', 'services'], queryFn: api.services });
  return (
    <section id="services" className="stack">
      <SectionHead title={t('settings.services')} intro={t('services.intro')} />
      {q.data?.map((s) => <ServiceCard key={s.id} service={s} />)}
      <ErrorText error={q.error} />
    </section>
  );
}
