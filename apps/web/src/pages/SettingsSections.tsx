import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { DictPack } from '@quire/shared';
import { LANGUAGES, languageName } from '@quire/shared';
import { api } from '../lib/api';
import { formatBytes } from '../lib/hooks';
import { clearOffline, deviceUsage, offlineList, offlineSupported, removeOffline, type OfflineEntry } from '../lib/offline';
import { Icon } from '../components/Icon';
import { ErrorText, useToast } from '../components/ui';

/** "Safari on iPhone", "Chrome on Windows"… from a user-agent string. */
export function describeDevice(ua: string | null): string {
  if (!ua) return 'Unknown device';
  const os = /iPhone/.test(ua) ? 'iPhone' : /iPad/.test(ua) ? 'iPad' : /Android/.test(ua) ? 'Android' : /Mac OS X|Macintosh/.test(ua) ? 'Mac' : /Windows/.test(ua) ? 'Windows' : /CrOS/.test(ua) ? 'ChromeOS' : /Linux/.test(ua) ? 'Linux' : null;
  const browser = /Edg\//.test(ua) ? 'Edge' : /Firefox\//.test(ua) ? 'Firefox' : /OPR\//.test(ua) ? 'Opera' : /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : null;
  if (browser && os) return `${browser} on ${os}`;
  return browser ?? os ?? ua.slice(0, 40);
}

export function timeAgo(iso: string | null): string {
  if (!iso) return 'never';
  const s = (Date.now() - Date.parse(iso)) / 1000;
  if (s < 90) return 'just now';
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  if (s < 86400 * 30) return `${Math.round(s / 86400)} days ago`;
  return new Date(iso).toLocaleDateString();
}

const statusText = (p: DictPack) =>
  p.status === 'ready' ? `${p.entries.toLocaleString()} entries` : p.status === 'installing' ? p.message || 'Installing…' : `Failed: ${p.message}`;

export function OfflineDictionaries({ suggested }: { suggested: string[] }) {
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
  const remove = useMutation({ mutationFn: (l: string) => api.removeDictionary(l), onSuccess: (p) => { onDone(p); toast('Dictionary removed'); } });

  const info = q.data;
  if (!info) return null;
  const installed = new Set(info.packs.map((p) => p.language));
  const options = [...new Set([...suggested, ...Object.keys(LANGUAGES)])].filter((c) => LANGUAGES[c] && !installed.has(c));

  return (
    <div className="field">Offline dictionaries
      <span className="xs">Wiktionary-based packs, stored on your Quire server per language. Look-ups in those languages then work without reaching Wiktionary, and show pronunciation.</span>
      {info.packs.length > 0 && (
        <div>
          {info.packs.map((p) => (
            <div key={p.language} className="source-row">
              <div className="grow">
                <div style={{ fontWeight: 600 }}>{languageName(p.language)}</div>
                <div className={`small ${p.status === 'failed' ? 'error-text' : 'muted'}`}>{statusText(p)}</div>
              </div>
              {p.status === 'installing' && <span className="xs muted">Installing</span>}
              {p.status === 'ready' && <span className="src src-file">Ready</span>}
              {info.canManage && (
                <button className="btn sm ghost danger" onClick={() => confirm(`Remove the ${languageName(p.language)} dictionary?`) && remove.mutate(p.language)}>
                  {p.status === 'installing' ? 'Cancel' : 'Remove'}
                </button>
              )}
            </div>
          ))}
        </div>
      )}
      {info.canManage ? (
        <div className="row wrap" style={{ gap: 8 }}>
          <select className="input" style={{ maxWidth: 240 }} aria-label="Dictionary language" value={lang} onChange={(e) => setLang(e.target.value)}>
            <option value="">Choose a language…</option>
            {options.map((c) => <option key={c} value={c}>{LANGUAGES[c]!.name}</option>)}
          </select>
          <button className="btn" disabled={!lang || !info.downloadTemplate || download.isPending} onClick={() => download.mutate(lang)}
            title={info.downloadTemplate ? undefined : 'Downloads are turned off on this server'}><Icon name="download" size={16} /> Download</button>
          <button className="btn" disabled={!lang || upload.isPending} onClick={() => file.current?.click()}><Icon name="upload" size={16} /> Upload file…</button>
          <input ref={file} type="file" accept=".jsonl,.json,.gz,application/gzip" hidden onChange={(e) => {
            const f = e.target.files?.[0];
            if (f && lang) upload.mutate({ l: lang, f });
            e.target.value = '';
          }} />
        </div>
      ) : info.packs.length === 0 ? <span className="small muted">No offline dictionaries yet. An administrator can add them here.</span> : null}
      {info.canManage && (
        <span className="xs">Download fetches the language's extract from kaikki.org (large: English is several GB, most languages 50–300 MB). Or upload a Wiktionary JSONL file (plain or .gz) for the chosen language.</span>
      )}
      <ErrorText error={download.error ?? upload.error ?? remove.error} />
    </div>
  );
}

function Meter({ value, max }: { value: number; max: number }) {
  return <div className="meter" role="presentation"><span style={{ width: `${max ? Math.min(100, (value / max) * 100) : 0}%` }} /></div>;
}

export function StorageSection() {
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
        <h2 className="display" style={{ fontSize: 28 }}>Storage & files</h2>
        <p className="muted small" style={{ margin: '4px 0 0' }}>Book files live on your Quire server. You can also keep books on this device to read without a connection.</p>
      </div>
      {s && (
        <div className="stack" style={{ gap: 10 }}>
          <span className="eyebrow">On the server</span>
          {s.libraries.map((l) => (
            <div key={l.id} className="stack" style={{ gap: 4 }}>
              <div className="row small"><span className="swatch" style={{ background: l.color }} /><span className="grow">{l.name}</span><span className="muted">{l.books} {l.books === 1 ? 'file' : 'files'} · {formatBytes(l.bytes)}</span></div>
              <Meter value={l.bytes} max={maxLib} />
            </div>
          ))}
          <div className="small muted">You uploaded {s.addedByYou.books} {s.addedByYou.books === 1 ? 'file' : 'files'} ({formatBytes(s.addedByYou.bytes)}).</div>
          {s.server && (
            <div className="small muted">
              Whole server: {s.server.books} files, {formatBytes(s.server.bytes)}
              {s.server.diskFree != null && s.server.diskTotal ? ` · ${formatBytes(s.server.diskFree)} free of ${formatBytes(s.server.diskTotal)}` : ''}
              {s.server.dictionaryEntries ? ` · ${s.server.dictionaryEntries.toLocaleString()} dictionary entries` : ''}
            </div>
          )}
        </div>
      )}
      <div className="stack" style={{ gap: 10 }}>
        <span className="eyebrow">On this device</span>
        {!offlineSupported() ? <span className="small muted">This browser can't keep books offline.</span> : (
          <>
            {device && (
              <div className="stack" style={{ gap: 4 }}>
                <div className="row small"><span className="grow">Used by Quire on this device</span><span className="muted">{formatBytes(device.usage)}{device.quota ? ` of ${formatBytes(device.quota)} available` : ''}</span></div>
                <Meter value={device.usage} max={device.quota} />
                {!device.persisted && <span className="xs muted">The browser may clear offline books when space runs low. Installing Quire as an app makes them stick.</span>}
              </div>
            )}
            {saved.length === 0 && <span className="small muted">No books kept offline. Use “Keep offline” on a book's page. Books you open are also cached automatically.</span>}
            {saved.map((e) => (
              <div key={e.id} className="source-row">
                <Link to={`/book/${e.id}`} className="grow" style={{ color: 'var(--ink)' }}>{e.title}</Link>
                <span className="small muted">{e.format.toUpperCase()} · {formatBytes(e.bytes)}</span>
                <button className="btn sm ghost" onClick={() => void removeOffline(e.id).then(refresh)}>Remove</button>
              </div>
            ))}
            {saved.length > 0 && (
              <div><button className="btn" onClick={() => confirm('Remove all offline books and cached images from this device?') && void clearOffline().then(() => { refresh(); toast('Offline books removed'); })}><Icon name="trash" size={16} /> Remove all from this device</button></div>
            )}
          </>
        )}
      </div>
    </section>
  );
}

export function DevicesSection() {
  const qc = useQueryClient();
  const toast = useToast();
  const q = useQuery({ queryKey: ['sessions'], queryFn: api.sessions });
  const revoke = useMutation({ mutationFn: api.revokeSession, onSuccess: () => qc.invalidateQueries({ queryKey: ['sessions'] }) });
  const others = useMutation({
    mutationFn: api.revokeOtherSessions,
    onSuccess: (r) => { void qc.invalidateQueries({ queryKey: ['sessions'] }); toast(`Signed out ${r.revoked} ${r.revoked === 1 ? 'device' : 'devices'}`); },
  });
  const list = q.data ?? [];
  return (
    <section id="devices" className="stack">
      <div>
        <h2 className="display" style={{ fontSize: 28 }}>Devices & sync</h2>
        <p className="muted small" style={{ margin: '4px 0 0' }}>Reading position, highlights, notes, presets and your word list sync through your account to every device you sign in on.</p>
      </div>
      <div>
        {list.map((s) => (
          <div key={s.id} className="source-row">
            <Icon name={/iPhone|Android/.test(s.userAgent ?? '') ? 'book' : 'library'} />
            <div className="grow">
              <div style={{ fontWeight: 600 }}>{describeDevice(s.userAgent)}{s.current && <span className="badge" style={{ marginLeft: 8 }}>This device</span>}</div>
              <div className="small muted">Active {timeAgo(s.lastSeenAt ?? s.createdAt)} · signed in {new Date(s.createdAt).toLocaleDateString()}</div>
            </div>
            {!s.current && <button className="btn sm ghost danger" onClick={() => revoke.mutate(s.id)}>Sign out</button>}
          </div>
        ))}
      </div>
      {list.length > 1 && <div><button className="btn" onClick={() => others.mutate()} disabled={others.isPending}><Icon name="logout" size={16} /> Sign out all other devices</button></div>}
      <ErrorText error={revoke.error ?? others.error} />
    </section>
  );
}
