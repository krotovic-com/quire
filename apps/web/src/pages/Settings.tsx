import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import type { Preset, ProviderId, TranslationEngine, UserSettings } from '@quire/shared';
import { DEFAULT_PRESETS, LANGUAGES, PROVIDERS, THEME_COLORS, describePreset, fontStack, languageName } from '@quire/shared';
import { api } from '../lib/api';
import { useInfo, useLibraries, useMe, usePresets, useSettings } from '../lib/hooks';
import { Icon } from '../components/Icon';
import { Avatar, ErrorText, Toggle, useToast } from '../components/ui';
import { DevicesSection, OfflineDictionaries, StorageSection } from './SettingsSections';

const SECTIONS = [
  ['profile', 'Profile'], ['presets', 'Reading presets'], ['sources', 'Metadata sources'], ['lookup', 'Dictionary & translation'], ['libraries', 'Libraries & sharing'],
  ['storage', 'Storage & files'], ['devices', 'Devices & sync'],
] as const;

function PresetCard({ p, settings, onSave }: { p: Preset; settings: UserSettings; onSave: (patch: Partial<UserSettings>) => void }) {
  const qc = useQueryClient();
  const t = THEME_COLORS[p.settings.theme];
  const isDefault = settings.defaultPresetId === p.id;
  const isComics = settings.comicsPresetId === p.id;
  const del = useMutation({ mutationFn: () => api.deletePreset(p.id), onSuccess: () => { void qc.invalidateQueries({ queryKey: ['presets'] }); void qc.invalidateQueries({ queryKey: ['settings'] }); } });
  const rename = useMutation({ mutationFn: (name: string) => api.updatePreset(p.id, { name }), onSuccess: () => qc.invalidateQueries({ queryKey: ['presets'] }) });
  return (
    <div className="preset-card" aria-pressed={isDefault}>
      <div className="sample" style={{ background: t.page, color: t.ink, fontFamily: fontStack(p.settings.font), textAlign: p.settings.align }}>Call me Ishmael. Some years ago, never mind how long…</div>
      <div className="meta">
        <div className="row"><strong className="grow">{p.name}</strong>{isDefault && <span className="src src-googlebooks">Default</span>}{isComics && <span className="badge">Comics</span>}</div>
        <span className="xs muted">{describePreset(p.settings)}</span>
        <div className="row wrap" style={{ gap: 4, marginTop: 4 }}>
          {!isDefault && <button className="btn sm ghost" onClick={() => onSave({ defaultPresetId: p.id })}>Make default</button>}
          {!isComics && <button className="btn sm ghost" onClick={() => onSave({ comicsPresetId: p.id })}>Use for comics</button>}
          <button className="btn sm ghost" onClick={() => { const n = prompt('Preset name', p.name); if (n?.trim()) rename.mutate(n.trim()); }}>Rename</button>
          <button className="btn sm ghost danger" onClick={() => confirm(`Delete preset “${p.name}”?`) && del.mutate()}>Delete</button>
        </div>
      </div>
    </div>
  );
}

export function SettingsPage() {
  const me = useMe();
  const info = useInfo();
  const settings = useSettings();
  const presets = usePresets();
  const libs = useLibraries();
  const qc = useQueryClient();
  const toast = useToast();
  const [pw, setPw] = useState({ current: '', next: '' });
  const [addLang, setAddLang] = useState('');

  const save = useMutation({
    mutationFn: (patch: Partial<UserSettings>) => api.saveSettings(patch),
    onSuccess: (s) => qc.setQueryData(['settings'], s),
  });
  const changePw = useMutation({ mutationFn: () => api.changePassword(pw.current, pw.next), onSuccess: () => { setPw({ current: '', next: '' }); toast('Password changed'); } });
  const logout = useMutation({ mutationFn: api.logout, onSuccess: () => { qc.clear(); location.href = '/login'; } });
  const newPreset = useMutation({
    mutationFn: () => api.createPreset(`Preset ${(presets.data?.length ?? 0) + 1}`, presets.data?.find((p) => p.id === settings.data?.defaultPresetId)?.settings ?? DEFAULT_PRESETS[0]!.settings),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['presets'] }),
  });

  const s = settings.data;
  if (!s || !me.data) return null;
  const providers = info.data?.providers;
  const engines = info.data?.translationEngines;
  const move = (i: number, d: -1 | 1) => {
    const order = [...s.sourceOrder];
    const j = i + d;
    if (j < 0 || j >= order.length) return;
    [order[i], order[j]] = [order[j]!, order[i]!];
    save.mutate({ sourceOrder: order });
  };
  const toggleSource = (id: ProviderId, on: boolean) => save.mutate({ disabledSources: on ? s.disabledSources.filter((x) => x !== id) : [...s.disabledSources, id] });

  return (
    <>
      <nav className="row small muted" aria-label="Breadcrumb"><Link to="/">Quire</Link><span>/</span><span>Settings</span></nav>
      <div className="settings">
        <nav className="nav hide-mobile" aria-label="Settings sections">
          {SECTIONS.map(([id, label]) => <a key={id} href={`#${id}`}>{label}</a>)}
        </nav>
        <div className="content">
          <section id="profile" className="stack">
            <h2 className="display" style={{ fontSize: 28 }}>Profile</h2>
            <div className="row">
              <Avatar id={me.data.id} name={me.data.displayName} />
              <div className="grow"><div style={{ fontWeight: 600 }}>{me.data.displayName}</div><div className="small muted">@{me.data.username}{me.data.email ? ` · ${me.data.email}` : ''}{me.data.isAdmin ? ' · Administrator' : ''}</div></div>
              <button className="btn" onClick={() => logout.mutate()}><Icon name="logout" size={16} /> Sign out</button>
            </div>
            <form className="row wrap" style={{ alignItems: 'end' }} onSubmit={(e) => { e.preventDefault(); changePw.mutate(); }}>
              <label className="field grow">Current password<input className="input" type="password" autoComplete="current-password" value={pw.current} onChange={(e) => setPw({ ...pw, current: e.target.value })} /></label>
              <label className="field grow">New password<input className="input" type="password" autoComplete="new-password" minLength={8} value={pw.next} onChange={(e) => setPw({ ...pw, next: e.target.value })} /></label>
              <button className="btn" disabled={!pw.current || pw.next.length < 8 || changePw.isPending}>Change password</button>
            </form>
            <ErrorText error={changePw.error} />
          </section>

          <section id="presets" className="stack">
            <div className="row wrap" style={{ justifyContent: 'space-between' }}>
              <div>
                <h2 className="display" style={{ fontSize: 28 }}>Reading presets</h2>
                <p className="muted small" style={{ margin: '4px 0 0' }}>Saved to your account and used for every book. Shared libraries never change them. Adjust a preset while reading with “Aa”.</p>
              </div>
              <button className="btn" onClick={() => newPreset.mutate()}><Icon name="plus" size={16} /> New preset</button>
            </div>
            <div className="preset-cards">{presets.data?.map((p) => <PresetCard key={p.id} p={p} settings={s} onSave={(patch) => save.mutate(patch)} />)}</div>
          </section>

          <section id="sources" className="stack">
            <div>
              <h2 className="display" style={{ fontSize: 28 }}>Metadata sources</h2>
              <p className="muted small" style={{ margin: '4px 0 0' }}>Tried top to bottom for each upload. Every field remembers where it came from.</p>
            </div>
            <div>
              {s.sourceOrder.map((id, i) => {
                const p = PROVIDERS.find((x) => x.id === id)!;
                const available = providers?.[id] ?? true;
                const on = !s.disabledSources.includes(id);
                return (
                  <div key={id} className="source-row">
                    <div className="stack" style={{ gap: 0 }}>
                      <button className="icon-btn sm plain" aria-label={`Move ${p.name} up`} disabled={i === 0} onClick={() => move(i, -1)}><Icon name="up" size={16} /></button>
                      <button className="icon-btn sm plain" aria-label={`Move ${p.name} down`} disabled={i === s.sourceOrder.length - 1} onClick={() => move(i, 1)}><Icon name="down" size={16} /></button>
                    </div>
                    <div className="grow"><div style={{ fontWeight: 600 }}>{p.name}</div><div className="small muted">{p.desc}</div></div>
                    <span className="xs muted hide-mobile">{available ? (id === 'ai' ? 'Claude' : id === 'file' ? 'Built in' : 'Connected') : 'Not configured on server'}</span>
                    <Toggle checked={on && available} label={`${p.name} enabled`} onChange={(v) => available && toggleSource(id, v)} />
                  </div>
                );
              })}
            </div>
            <div className="row"><span className="grow">AI fallback: always ask me to review before saving AI fields</span><Toggle checked={s.aiReviewRequired} label="Review AI fields" onChange={(v) => save.mutate({ aiReviewRequired: v })} /></div>
          </section>

          <section id="lookup" className="stack">
            <div>
              <h2 className="display" style={{ fontSize: 28 }}>Dictionary & translation</h2>
              <p className="muted small" style={{ margin: '4px 0 0' }}>Long-press any word in the reader. Quire uses the book's language to choose the dictionary.</p>
            </div>
            <label className="field">Translate into
              <select className="input" style={{ maxWidth: 320 }} value={s.translateInto} onChange={(e) => save.mutate({ translateInto: e.target.value })}>
                {Object.entries(LANGUAGES).map(([c, l]) => <option key={c} value={c}>{l.native} ({l.name})</option>)}
              </select>
            </label>
            <div className="field">Long-press opens
              <div className="row wrap" style={{ gap: 8 }}>
                {([['auto', 'Dictionary for languages I read, translation otherwise'], ['dictionary', 'Always dictionary'], ['translation', 'Always translation']] as const).map(([v, label]) => (
                  <button key={v} className="chip pick" aria-pressed={s.lookupMode === v} onClick={() => save.mutate({ lookupMode: v })}>{label}</button>
                ))}
              </div>
            </div>
            <div className="field">Languages I read without translation
              <div className="row wrap" style={{ gap: 8 }}>
                {s.knownLanguages.map((l) => (
                  <button key={l} className="chip" onClick={() => save.mutate({ knownLanguages: s.knownLanguages.filter((x) => x !== l) })} aria-label={`Remove ${languageName(l)}`}>
                    {LANGUAGES[l]?.native ?? l} <Icon name="close" size={12} />
                  </button>
                ))}
                <select className="chip" aria-label="Add language" value={addLang} onChange={(e) => { if (e.target.value) save.mutate({ knownLanguages: [...s.knownLanguages, e.target.value] }); setAddLang(''); }}>
                  <option value="">+ Add</option>
                  {Object.entries(LANGUAGES).filter(([c]) => !s.knownLanguages.includes(c)).map(([c, l]) => <option key={c} value={c}>{l.native}</option>)}
                </select>
              </div>
            </div>
            <div className="field">Translation engine
              <div className="row wrap" style={{ gap: 8 }}>
                {([['ai', 'AI, with sentence context'], ['deepl', 'DeepL'], ['libretranslate', 'LibreTranslate (self-hosted)']] as [TranslationEngine, string][]).map(([v, label]) => (
                  <button key={v} className="chip pick" aria-pressed={s.translationEngine === v} disabled={engines && !engines[v]} title={engines && !engines[v] ? 'Not configured on the server' : undefined} onClick={() => save.mutate({ translationEngine: v })}>{label}</button>
                ))}
              </div>
              <span className="xs">Dictionary definitions come from Wiktionary, with AI as a fallback for rare words. Engines that are greyed out need a key in the server configuration.</span>
            </div>
            <OfflineDictionaries suggested={[...s.knownLanguages, s.translateInto]} />
          </section>

          <section id="libraries" className="stack">
            <h2 className="display" style={{ fontSize: 28 }}>Libraries & sharing</h2>
            {libs.data?.map((l) => (
              <Link key={l.id} to={`/library/${l.id}`} className="source-row" style={{ color: 'var(--ink)' }}>
                <span className="swatch" style={{ background: l.color }} />
                <span className="grow">{l.name}</span>
                <span className="small muted">{l.bookCount} titles · {l.memberCount} {l.memberCount === 1 ? 'member' : 'members'} · {l.role === 'owner' ? 'Owner' : l.role === 'editor' ? 'Can edit' : 'Can read'}</span>
              </Link>
            ))}
          </section>
          <StorageSection />
          <DevicesSection />
          <ErrorText error={save.error} />
        </div>
      </div>
    </>
  );
}
