import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import type { Preset, ProviderId, TranslationEngine, UserSettings } from '@quire/shared';
import { DEFAULT_PRESETS, LANGUAGES, PROVIDERS, THEME_COLORS, can, fontStack, isBundledUiLanguage } from '@quire/shared';
import type { PresetSettings } from '@quire/shared';
import { api } from '../lib/api';
import { forgetMe, useInfo, useLibraries, useMe, usePresets, useSettings } from '../lib/hooks';
import { pushProgress } from '../lib/progress';
import { Icon } from '../components/Icon';
import { Avatar, ErrorText, Toggle, useToast } from '../components/ui';
import { DevicesSection, OfflineDictionaries, StorageSection } from './SettingsSections';
import { GroupsSection, ServicesSection, UsersSection } from './AdminSections';
import { displayLanguage, nativeLanguage, useI18n, useT, type T } from '../lib/i18n';

const SECTIONS = [
  ['profile', 'settings.profile'], ['presets', 'settings.presets'], ['sources', 'settings.sources'], ['lookup', 'settings.lookup'], ['libraries', 'settings.libraries'],
  ['storage', 'settings.storage'], ['devices', 'settings.devices'],
] as const;

/** Sections for administrators, each shown to people whose groups allow it. */
const ADMIN_SECTIONS = [
  ['users', 'settings.users', 'users.manage'], ['groups', 'settings.groups', 'users.manage'], ['services', 'settings.services', 'settings.manage'],
] as const;

/** Languages offered for the app itself: the ones Quire ships first, then the rest (translated by AI). */
const UI_LANGUAGE_CHOICES = ['en', 'cs', ...Object.keys(LANGUAGES).filter((c) => c !== 'en' && c !== 'cs' && c !== 'la')];

function describePreset(t: T, s: PresetSettings): string {
  const width = s.measure <= 580 ? t('preset.narrow') : s.measure >= 700 ? t('preset.wide') : t('preset.medium');
  return `${s.font === 'System' ? t('format.systemFont') : s.font} ${s.fontSize} · ${s.lineHeight} · ${width}${s.align === 'justify' ? ` · ${t('preset.justified')}` : ''}`;
}

function UiLanguageOptions({ ai }: { ai: boolean }) {
  const { t, lang } = useI18n();
  return (
    <>
      {UI_LANGUAGE_CHOICES.map((c) => {
        const bundled = isBundledUiLanguage(c);
        return (
          <option key={c} value={c} disabled={!bundled && !ai}>
            {nativeLanguage(c)}{c !== lang ? ` (${displayLanguage(c, lang)})` : ''}{bundled ? '' : ` · ${ai ? t('language.aiTranslated') : t('language.needsAi')}`}
          </option>
        );
      })}
    </>
  );
}

/** The person's own app language, and for admins the default for everyone. */
function LanguageSettings({ settings, canManage, onSave }: { settings: UserSettings; canManage: boolean; onSave: (patch: Partial<UserSettings>) => void }) {
  const { t, lang, translating } = useI18n();
  const info = useInfo();
  const qc = useQueryClient();
  const ai = !!info.data?.aiUiTranslation;
  const serverDefault = info.data?.defaultLanguage ?? 'en';
  const admin = useMutation({
    mutationFn: (defaultLanguage: string) => api.saveAdminSettings({ defaultLanguage }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['info'] }),
  });
  return (
    <div className="stack" style={{ gap: 12 }}>
      <label className="field">{t('language.app')}
        <select className="input" style={{ maxWidth: 360 }} value={settings.uiLanguage ?? ''} onChange={(e) => onSave({ uiLanguage: e.target.value || null })}>
          <option value="">{t('language.serverDefault', { language: nativeLanguage(serverDefault) })}</option>
          <UiLanguageOptions ai={ai} />
        </select>
        <span className="xs">{ai ? t('language.appHint') : t('language.appHintNoAi')}</span>
      </label>
      {translating && <div className="note">{t('language.translating', { language: displayLanguage(lang, lang) })}</div>}
      {canManage && (
        <label className="field">{t('language.default')}
          <select className="input" style={{ maxWidth: 360 }} value={serverDefault} disabled={admin.isPending} onChange={(e) => admin.mutate(e.target.value)}>
            <UiLanguageOptions ai={ai} />
          </select>
          <span className="xs">{t('language.defaultHint')}</span>
          <ErrorText error={admin.error} />
        </label>
      )}
    </div>
  );
}

function PresetCard({ p, settings, onSave }: { p: Preset; settings: UserSettings; onSave: (patch: Partial<UserSettings>) => void }) {
  const t = useT();
  const qc = useQueryClient();
  const tc = THEME_COLORS[p.settings.theme];
  const isDefault = settings.defaultPresetId === p.id;
  const isComics = settings.comicsPresetId === p.id;
  const del = useMutation({ mutationFn: () => api.deletePreset(p.id), onSuccess: () => { void qc.invalidateQueries({ queryKey: ['presets'] }); void qc.invalidateQueries({ queryKey: ['settings'] }); } });
  const rename = useMutation({ mutationFn: (name: string) => api.updatePreset(p.id, { name }), onSuccess: () => qc.invalidateQueries({ queryKey: ['presets'] }) });
  return (
    <div className="preset-card" aria-pressed={isDefault}>
      <div className="sample" style={{ background: tc.page, color: tc.ink, fontFamily: fontStack(p.settings.font), textAlign: p.settings.align }}>{t('preset.sample')}</div>
      <div className="meta">
        <div className="row"><strong className="grow">{p.name}</strong>{isDefault && <span className="src src-googlebooks">{t('preset.default')}</span>}{isComics && <span className="badge">{t('preset.comics')}</span>}</div>
        <span className="xs muted">{describePreset(t, p.settings)}</span>
        <div className="row wrap" style={{ gap: 4, marginTop: 4 }}>
          {!isDefault && <button className="btn sm ghost" onClick={() => onSave({ defaultPresetId: p.id })}>{t('preset.makeDefault')}</button>}
          {!isComics && <button className="btn sm ghost" onClick={() => onSave({ comicsPresetId: p.id })}>{t('preset.useForComics')}</button>}
          <button className="btn sm ghost" onClick={() => { const n = prompt(t('preset.namePrompt'), p.name); if (n?.trim()) rename.mutate(n.trim()); }}>{t('common.rename')}</button>
          <button className="btn sm ghost danger" onClick={() => confirm(t('preset.deleteConfirm', { name: p.name })) && del.mutate()}>{t('common.delete')}</button>
        </div>
      </div>
    </div>
  );
}

export function SettingsPage() {
  const { t, lang } = useI18n();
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
  const changePw = useMutation({ mutationFn: () => api.changePassword(pw.current, pw.next), onSuccess: () => { setPw({ current: '', next: '' }); toast(t('settings.passwordChanged')); } });
  // Send reading progress saved on this device before the session ends.
  const logout = useMutation({ mutationFn: async () => { await pushProgress(); return api.logout(); }, onSuccess: () => { forgetMe(); qc.clear(); location.href = '/login'; } });
  const newPreset = useMutation({
    mutationFn: () => api.createPreset(t('preset.defaultName', { n: (presets.data?.length ?? 0) + 1 }), presets.data?.find((p) => p.id === settings.data?.defaultPresetId)?.settings ?? DEFAULT_PRESETS[0]!.settings),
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
  const adminSections = ADMIN_SECTIONS.filter(([, , p]) => can(me.data, p));
  const toggleSource = (id: ProviderId, on: boolean) => save.mutate({ disabledSources: on ? s.disabledSources.filter((x) => x !== id) : [...s.disabledSources, id] });

  return (
    <>
      <nav className="row small muted" aria-label={t('common.breadcrumb')}><Link to="/">Quire</Link><span>/</span><span>{t('nav.settings')}</span></nav>
      <div className="settings">
        <nav className="nav hide-mobile" aria-label={t('settings.sections')}>
          {SECTIONS.map(([id, label]) => <a key={id} href={`#${id}`}>{t(label)}</a>)}
          {adminSections.length > 0 && <span className="eyebrow" style={{ padding: '16px 12px 4px' }}>{t('settings.administration')}</span>}
          {adminSections.map(([id, label]) => <a key={id} href={`#${id}`}>{t(label)}</a>)}
        </nav>
        <div className="content">
          <section id="profile" className="stack">
            <h2 className="display" style={{ fontSize: 28 }}>{t('settings.profile')}</h2>
            <div className="row">
              <Avatar id={me.data.id} name={me.data.displayName} />
              <div className="grow"><div style={{ fontWeight: 600 }}>{me.data.displayName}</div><div className="small muted">@{me.data.username}{me.data.email ? ` · ${me.data.email}` : ''}{me.data.isAdmin ? ` · ${t('settings.admin')}` : ''}</div></div>
              <button className="btn" onClick={() => logout.mutate()}><Icon name="logout" size={16} /> {t('settings.signOut')}</button>
            </div>
            <form className="row wrap" style={{ alignItems: 'end' }} onSubmit={(e) => { e.preventDefault(); changePw.mutate(); }}>
              <label className="field grow">{t('settings.currentPassword')}<input className="input" type="password" autoComplete="current-password" value={pw.current} onChange={(e) => setPw({ ...pw, current: e.target.value })} /></label>
              <label className="field grow">{t('settings.newPassword')}<input className="input" type="password" autoComplete="new-password" minLength={8} value={pw.next} onChange={(e) => setPw({ ...pw, next: e.target.value })} /></label>
              <button className="btn" disabled={!pw.current || pw.next.length < 8 || changePw.isPending}>{t('settings.changePassword')}</button>
            </form>
            <ErrorText error={changePw.error} />
            <LanguageSettings settings={s} canManage={can(me.data, 'settings.manage')} onSave={(patch) => save.mutate(patch)} />
          </section>

          <section id="presets" className="stack">
            <div className="row wrap" style={{ justifyContent: 'space-between' }}>
              <div>
                <h2 className="display" style={{ fontSize: 28 }}>{t('settings.presets')}</h2>
                <p className="muted small" style={{ margin: '4px 0 0' }}>{t('settings.presetsIntro')}</p>
              </div>
              <button className="btn" onClick={() => newPreset.mutate()}><Icon name="plus" size={16} /> {t('preset.new')}</button>
            </div>
            <div className="preset-cards">{presets.data?.map((p) => <PresetCard key={p.id} p={p} settings={s} onSave={(patch) => save.mutate(patch)} />)}</div>
          </section>

          <section id="sources" className="stack">
            <div>
              <h2 className="display" style={{ fontSize: 28 }}>{t('settings.sources')}</h2>
              <p className="muted small" style={{ margin: '4px 0 0' }}>{t('settings.sourcesIntro')}</p>
            </div>
            <div>
              {s.sourceOrder.map((id, i) => {
                const p = PROVIDERS.find((x) => x.id === id)!;
                const pname = t(`provider.${p.id}.name`);
                const available = providers?.[id] ?? true;
                const on = !s.disabledSources.includes(id);
                return (
                  <div key={id} className="source-row">
                    <div className="stack" style={{ gap: 0 }}>
                      <button className="icon-btn sm plain" aria-label={t('settings.moveUp', { name: pname })} disabled={i === 0} onClick={() => move(i, -1)}><Icon name="up" size={16} /></button>
                      <button className="icon-btn sm plain" aria-label={t('settings.moveDown', { name: pname })} disabled={i === s.sourceOrder.length - 1} onClick={() => move(i, 1)}><Icon name="down" size={16} /></button>
                    </div>
                    <div className="grow"><div style={{ fontWeight: 600 }}>{pname}</div><div className="small muted">{t(`provider.${p.id}.desc`)}</div></div>
                    <span className="xs muted hide-mobile">{available ? (id === 'ai' ? 'Claude' : id === 'file' ? t('settings.builtIn') : t('settings.connected')) : t('settings.notConfigured')}</span>
                    <Toggle checked={on && available} label={t('settings.enabled', { name: pname })} onChange={(v) => available && toggleSource(id, v)} />
                  </div>
                );
              })}
            </div>
            <div className="row"><span className="grow">{t('settings.aiReview')}</span><Toggle checked={s.aiReviewRequired} label={t('settings.aiReviewLabel')} onChange={(v) => save.mutate({ aiReviewRequired: v })} /></div>
          </section>

          <section id="lookup" className="stack">
            <div>
              <h2 className="display" style={{ fontSize: 28 }}>{t('settings.lookup')}</h2>
              <p className="muted small" style={{ margin: '4px 0 0' }}>{t('settings.lookupIntro')}</p>
            </div>
            <label className="field">{t('settings.translateInto')}
              <select className="input" style={{ maxWidth: 320 }} value={s.translateInto} onChange={(e) => save.mutate({ translateInto: e.target.value })}>
                {Object.entries(LANGUAGES).map(([c, l]) => <option key={c} value={c}>{l.native} ({displayLanguage(c, lang)})</option>)}
              </select>
            </label>
            <div className="field">{t('settings.longPress')}
              <div className="row wrap" style={{ gap: 8 }}>
                {([['auto', 'settings.modeAuto'], ['dictionary', 'settings.modeDictionary'], ['translation', 'settings.modeTranslation']] as const).map(([v, label]) => (
                  <button key={v} className="chip pick" aria-pressed={s.lookupMode === v} onClick={() => save.mutate({ lookupMode: v })}>{t(label)}</button>
                ))}
              </div>
            </div>
            <div className="field">{t('settings.knownLanguages')}
              <div className="row wrap" style={{ gap: 8 }}>
                {s.knownLanguages.map((l) => (
                  <button key={l} className="chip" onClick={() => save.mutate({ knownLanguages: s.knownLanguages.filter((x) => x !== l) })} aria-label={t('settings.removeLanguage', { language: displayLanguage(l, lang) })}>
                    {LANGUAGES[l]?.native ?? l} <Icon name="close" size={12} />
                  </button>
                ))}
                <select className="chip" aria-label={t('settings.addLanguage')} value={addLang} onChange={(e) => { if (e.target.value) save.mutate({ knownLanguages: [...s.knownLanguages, e.target.value] }); setAddLang(''); }}>
                  <option value="">{t('settings.addOption')}</option>
                  {Object.entries(LANGUAGES).filter(([c]) => !s.knownLanguages.includes(c)).map(([c, l]) => <option key={c} value={c}>{l.native}</option>)}
                </select>
              </div>
            </div>
            <div className="field">{t('settings.engine')}
              <div className="row wrap" style={{ gap: 8 }}>
                {([['ai', t('settings.engineAi')], ['deepl', 'DeepL'], ['libretranslate', t('settings.engineLibre')]] as [TranslationEngine, string][]).map(([v, label]) => (
                  <button key={v} className="chip pick" aria-pressed={s.translationEngine === v} disabled={engines && !engines[v]} title={engines && !engines[v] ? t('settings.notConfigured') : undefined} onClick={() => save.mutate({ translationEngine: v })}>{label}</button>
                ))}
              </div>
              <span className="xs">{t('settings.engineNote')}</span>
            </div>
            <OfflineDictionaries suggested={[...s.knownLanguages, s.translateInto]} />
          </section>

          <section id="libraries" className="stack">
            <h2 className="display" style={{ fontSize: 28 }}>{t('settings.libraries')}</h2>
            {libs.data?.map((l) => (
              <Link key={l.id} to={`/library/${l.id}`} className="source-row" style={{ color: 'var(--ink)' }}>
                <span className="swatch" style={{ background: l.color }} />
                <span className="grow">{l.name}</span>
                <span className="small muted">{t('library.titles', { count: l.bookCount })} · {t('library.members', { count: l.memberCount })} · {t(`role.${l.role}`)}</span>
              </Link>
            ))}
          </section>
          <StorageSection />
          <DevicesSection />
          {can(me.data, 'users.manage') && <UsersSection />}
          {can(me.data, 'users.manage') && <GroupsSection />}
          {can(me.data, 'settings.manage') && <ServicesSection />}
          <ErrorText error={save.error} />
        </div>
      </div>
    </>
  );
}
