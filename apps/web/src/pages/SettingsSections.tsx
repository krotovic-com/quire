import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { DictPack } from '@quire/shared';
import { LANGUAGES } from '@quire/shared';
import { api } from '../lib/api';
import { formatBytes } from '../lib/hooks';
import { clearOffline, deviceUsage, offlineList, offlineSupported, removeOffline, type OfflineEntry } from '../lib/offline';
import { Icon } from '../components/Icon';
import { ErrorText, useToast } from '../components/ui';
import { displayLanguage, timeAgo, useI18n, type T } from '../lib/i18n';
import { describeDevice, deviceLabel } from '../lib/device';
import { deviceId } from '../lib/progress';

export { describeDevice };

const statusText = (t: T, p: DictPack) =>
  p.status === 'ready' ? t('dict.entries', { count: p.entries }) : p.status === 'installing' ? p.message || t('dict.installingDots') : t('dict.failed', { detail: p.message });

export function OfflineDictionaries({ suggested }: { suggested: string[] }) {
  const { t, lang: uiLang } = useI18n();
  const qc = useQueryClient();
  const toast = useToast();
  const q = useQuery({
    queryKey: ['dictionaries'],
    queryFn: api.dictionaries,
    refetchInterval: (query) => (query.state.data?.packs.some((p) => p.status === 'installing') ? 1500 : false),
  });
  const [lang, setLang] = useState('');
  const file = useRef<HTMLInputElement>(null);
  const onDone = (packs: DictPack[]) => qc.setQueryData(['dictionaries'], { ...q.data!, packs });
  const download = useMutation({ mutationFn: (l: string) => api.downloadDictionary(l), onSuccess: (p) => { onDone(p); setLang(''); } });
  const upload = useMutation({ mutationFn: ({ l, f }: { l: string; f: File }) => api.uploadDictionary(l, f), onSuccess: (p) => { onDone(p); setLang(''); } });
  const remove = useMutation({ mutationFn: (l: string) => api.removeDictionary(l), onSuccess: (p) => { onDone(p); toast(t('dict.removed')); } });

  const info = q.data;
  if (!info) return null;
  const installed = new Set(info.packs.map((p) => p.language));
  const options = [...new Set([...suggested, ...Object.keys(LANGUAGES)])].filter((c) => LANGUAGES[c] && !installed.has(c));

  return (
    <div className="field">{t('dict.title')}
      <span className="xs">{t('dict.intro')}</span>
      {info.packs.length > 0 && (
        <div>
          {info.packs.map((p) => (
            <div key={p.language} className="source-row">
              <div className="grow">
                <div style={{ fontWeight: 600 }}>{displayLanguage(p.language, uiLang)}</div>
                <div className={`small ${p.status === 'failed' ? 'error-text' : 'muted'}`}>{statusText(t, p)}</div>
              </div>
              {p.status === 'installing' && <span className="xs muted">{t('dict.installing')}</span>}
              {p.status === 'ready' && <span className="src src-file">{t('dict.ready')}</span>}
              {info.canManage && (
                <button className="btn sm ghost danger" onClick={() => confirm(t('dict.removeConfirm', { language: displayLanguage(p.language, uiLang) })) && remove.mutate(p.language)}>
                  {p.status === 'installing' ? t('common.cancel') : t('common.remove')}
                </button>
              )}
            </div>
          ))}
        </div>
      )}
      {info.canManage ? (
        <div className="row wrap" style={{ gap: 8 }}>
          <select className="input" style={{ maxWidth: 240 }} aria-label={t('dict.language')} value={lang} onChange={(e) => setLang(e.target.value)}>
            <option value="">{t('dict.choose')}</option>
            {options.map((c) => <option key={c} value={c}>{displayLanguage(c, uiLang)}</option>)}
          </select>
          <button className="btn" disabled={!lang || !info.downloadTemplate || download.isPending} onClick={() => download.mutate(lang)}
            title={info.downloadTemplate ? undefined : t('dict.downloadsOff')}><Icon name="download" size={16} /> {t('dict.download')}</button>
          <button className="btn" disabled={!lang || upload.isPending} onClick={() => file.current?.click()}><Icon name="upload" size={16} /> {t('dict.uploadFile')}</button>
          <input ref={file} type="file" accept=".jsonl,.json,.gz,application/gzip" hidden onChange={(e) => {
            const f = e.target.files?.[0];
            if (f && lang) upload.mutate({ l: lang, f });
            e.target.value = '';
          }} />
        </div>
      ) : info.packs.length === 0 ? <span className="small muted">{t('dict.none')}</span> : null}
      {info.canManage && (
        <span className="xs">{t('dict.downloadNote')}</span>
      )}
      <ErrorText error={download.error ?? upload.error ?? remove.error} />
    </div>
  );
}

function Meter({ value, max }: { value: number; max: number }) {
  return <div className="meter" role="presentation"><span style={{ width: `${max ? Math.min(100, (value / max) * 100) : 0}%` }} /></div>;
}

export function StorageSection() {
  const { t, lang } = useI18n();
  const fb = (n: number) => formatBytes(n, lang);
  const toast = useToast();
  const q = useQuery({ queryKey: ['storage'], queryFn: api.storage });
  const [device, setDevice] = useState<Awaited<ReturnType<typeof deviceUsage>>>(null);
  const [saved, setSaved] = useState<OfflineEntry[]>(() => offlineList());
  const refresh = () => { setSaved(offlineList()); void deviceUsage().then(setDevice); };
  useEffect(refresh, []);
  const s = q.data;
  const maxLib = Math.max(1, ...(s?.libraries.map((l) => l.bytes) ?? [1]));

  return (
    <section id="storage" className="stack">
      <div>
        <h2 className="display" style={{ fontSize: 28 }}>{t('settings.storage')}</h2>
        <p className="muted small" style={{ margin: '4px 0 0' }}>{t('storage.intro')}</p>
      </div>
      {s && (
        <div className="stack" style={{ gap: 10 }}>
          <span className="eyebrow">{t('storage.onServer')}</span>
          {s.libraries.map((l) => (
            <div key={l.id} className="stack" style={{ gap: 4 }}>
              <div className="row small"><span className="swatch" style={{ background: l.color }} /><span className="grow">{l.name}</span><span className="muted">{t('storage.files', { count: l.books })} · {fb(l.bytes)}</span></div>
              <Meter value={l.bytes} max={maxLib} />
            </div>
          ))}
          <div className="small muted">{t('storage.youUploaded', { count: s.addedByYou.books, size: fb(s.addedByYou.bytes) })}</div>
          {s.server && (
            <div className="small muted">
              {t('storage.wholeServer', { files: t('storage.files', { count: s.server.books }), size: fb(s.server.bytes) })}
              {s.server.diskFree != null && s.server.diskTotal ? ` · ${t('storage.diskFree', { free: fb(s.server.diskFree), total: fb(s.server.diskTotal) })}` : ''}
              {s.server.dictionaryEntries ? ` · ${t('storage.dictEntries', { count: s.server.dictionaryEntries })}` : ''}
            </div>
          )}
        </div>
      )}
      <div className="stack" style={{ gap: 10 }}>
        <span className="eyebrow">{t('storage.onDevice')}</span>
        {!offlineSupported() ? <span className="small muted">{t('storage.browserCannot')}</span> : (
          <>
            {device && (
              <div className="stack" style={{ gap: 4 }}>
                <div className="row small"><span className="grow">{t('storage.usedHere')}</span><span className="muted">{device.quota ? t('storage.usedOf', { used: fb(device.usage), total: fb(device.quota) }) : fb(device.usage)}</span></div>
                <Meter value={device.usage} max={device.quota} />
                {!device.persisted && <span className="xs muted">{t('storage.notPersisted')}</span>}
              </div>
            )}
            {saved.length === 0 && <span className="small muted">{t('storage.noneOffline')}</span>}
            {saved.map((e) => (
              <div key={e.id} className="source-row">
                <Link to={`/book/${e.id}`} className="grow" style={{ color: 'var(--ink)' }}>{e.title}</Link>
                <span className="small muted">{e.format.toUpperCase()} · {fb(e.bytes)}</span>
                <button className="btn sm ghost" onClick={() => void removeOffline(e.id).then(refresh)}>{t('common.remove')}</button>
              </div>
            ))}
            {saved.length > 0 && (
              <div><button className="btn" onClick={() => confirm(t('storage.clearConfirm')) && void clearOffline().then(() => { refresh(); toast(t('storage.cleared')); })}><Icon name="trash" size={16} /> {t('storage.clearAll')}</button></div>
            )}
          </>
        )}
      </div>
    </section>
  );
}

export function DevicesSection() {
  const { t, lang } = useI18n();
  const qc = useQueryClient();
  const toast = useToast();
  const q = useQuery({ queryKey: ['sessions'], queryFn: api.sessions });
  const revoke = useMutation({ mutationFn: api.revokeSession, onSuccess: () => qc.invalidateQueries({ queryKey: ['sessions'] }) });
  const others = useMutation({
    mutationFn: api.revokeOtherSessions,
    onSuccess: (r) => { void qc.invalidateQueries({ queryKey: ['sessions'] }); toast(t('devices.signedOutCount', { count: r.revoked })); },
  });
  const list = q.data ?? [];
  return (
    <section id="devices" className="stack">
      <div>
        <h2 className="display" style={{ fontSize: 28 }}>{t('settings.devices')}</h2>
        <p className="muted small" style={{ margin: '4px 0 0' }}>{t('devices.intro')}</p>
      </div>
      <div>
        {list.map((s) => (
          <div key={s.id} className="source-row">
            <Icon name={/iPhone|Android/.test(s.userAgent ?? '') ? 'book' : 'library'} />
            <div className="grow">
              <div style={{ fontWeight: 600 }}>{describeDevice(t, s.userAgent)}{s.current && <span className="badge" style={{ marginLeft: 8 }}>{t('devices.this')}</span>}</div>
              <div className="small muted">{t('devices.activity', { ago: timeAgo(t, lang, s.lastSeenAt ?? s.createdAt), date: new Date(s.createdAt).toLocaleDateString(lang) })}</div>
            </div>
            {!s.current && <button className="btn sm ghost danger" onClick={() => revoke.mutate(s.id)}>{t('settings.signOut')}</button>}
          </div>
        ))}
      </div>
      {list.length > 1 && <div><button className="btn" onClick={() => others.mutate()} disabled={others.isPending}><Icon name="logout" size={16} /> {t('devices.signOutOthers')}</button></div>}
      <ErrorText error={revoke.error ?? others.error} />
      <ReadingDevices />
    </section>
  );
}

/** Devices that sync reading progress: name this one (shown when another device offers where to continue), forget old ones. */
function ReadingDevices() {
  const { t, lang } = useI18n();
  const qc = useQueryClient();
  const toast = useToast();
  const here = deviceId();
  const q = useQuery({ queryKey: ['reading-devices'], queryFn: api.readingDevices });
  const mine = q.data?.find((d) => d.id === here);
  const [name, setName] = useState<string | null>(null);
  const rename = useMutation({
    mutationFn: (n: string) => api.renameReadingDevice(here, n.trim() || null),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['reading-devices'] }); setName(null); toast(t('readingDevices.renamed')); },
  });
  const forget = useMutation({
    mutationFn: api.forgetReadingDevice,
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['reading-devices'] }); void qc.invalidateQueries({ queryKey: ['books'] }); },
  });
  const value = name ?? mine?.name ?? '';
  return (
    <div className="stack" style={{ marginTop: 12 }}>
      <div>
        <span className="eyebrow">{t('readingDevices.title')}</span>
        <p className="muted small" style={{ margin: '4px 0 0' }}>{t('readingDevices.intro')}</p>
      </div>
      <form className="row" style={{ gap: 8 }} onSubmit={(e) => { e.preventDefault(); rename.mutate(value); }}>
        <label className="grow stack" style={{ gap: 4 }}>
          <span className="small">{t('readingDevices.thisName')}</span>
          <input className="input" value={value} maxLength={60} placeholder={describeDevice(t, navigator.userAgent)} onChange={(e) => setName(e.target.value)} />
        </label>
        <button className="btn" style={{ alignSelf: 'flex-end' }} disabled={name === null || rename.isPending}>{t('common.save')}</button>
      </form>
      <div>
        {(q.data ?? []).map((d) => (
          <div key={d.id} className="source-row">
            <Icon name={/iPhone|Android/.test(d.userAgent ?? '') ? 'book' : 'library'} />
            <div className="grow">
              <div style={{ fontWeight: 600 }}>{deviceLabel(t, { deviceId: d.id, deviceName: d.name, userAgent: d.userAgent })}{d.id === here && <span className="badge" style={{ marginLeft: 8 }}>{t('devices.this')}</span>}</div>
              <div className="small muted">{t('readingDevices.activity', { count: d.books, ago: timeAgo(t, lang, d.lastSyncAt) })}</div>
            </div>
            {d.id !== here && <button className="btn sm ghost danger" disabled={forget.isPending} onClick={() => { if (confirm(t('readingDevices.forgetConfirm'))) forget.mutate(d.id); }}>{t('readingDevices.forget')}</button>}
          </div>
        ))}
      </div>
      <ErrorText error={rename.error ?? forget.error} />
    </div>
  );
}
