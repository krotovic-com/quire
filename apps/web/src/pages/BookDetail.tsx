import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { Book, BookMetadata, MetadataField } from '@quire/shared';
import { LANGUAGES, languageName } from '@quire/shared';
import { api, highlightsExportUrl, fileUrl } from '../lib/api';
import { formatBytes, useLibraries, usePresets } from '../lib/hooks';
import { isOffline, offlineSupported, removeOffline, saveOffline } from '../lib/offline';
import { HIGHLIGHT_COLORS } from '@quire/shared';
import { Cover } from '../components/Cover';
import { Icon } from '../components/Icon';
import { Dialog, ErrorText, SourceBadge, useToast } from '../components/ui';

const FIELDS: { key: MetadataField; label: string; list?: boolean; long?: boolean }[] = [
  { key: 'title', label: 'Title' },
  { key: 'subtitle', label: 'Subtitle' },
  { key: 'authors', label: 'Authors', list: true },
  { key: 'series', label: 'Series' },
  { key: 'seriesIndex', label: 'Number in series' },
  { key: 'isbn', label: 'ISBN' },
  { key: 'publisher', label: 'Publisher' },
  { key: 'publishedYear', label: 'Year' },
  { key: 'language', label: 'Language' },
  { key: 'subjects', label: 'Subjects', list: true },
  { key: 'pageCount', label: 'Pages' },
  { key: 'description', label: 'Description', long: true },
];

const show = (md: BookMetadata, k: MetadataField): string => {
  const v = md[k];
  if (v === undefined || v === null) return '—';
  if (k === 'language') return `${languageName(String(v))} (${v}) · used for dictionary and translation`;
  return Array.isArray(v) ? v.join(', ') : String(v);
};

function EditDialog({ book, onClose }: { book: Book; onClose: () => void }) {
  const qc = useQueryClient();
  const [draft, setDraft] = useState<Record<string, string>>(() =>
    Object.fromEntries(FIELDS.map((f) => [f.key, f.list ? ((book.metadata[f.key] as string[] | undefined) ?? []).join(', ') : String(book.metadata[f.key] ?? '')])));
  const save = useMutation({
    mutationFn: () => {
      const patch: Record<string, unknown> = {};
      for (const f of FIELDS) {
        const orig = f.list ? ((book.metadata[f.key] as string[] | undefined) ?? []).join(', ') : String(book.metadata[f.key] ?? '');
        const v = draft[f.key]!.trim();
        if (v === orig) continue;
        patch[f.key] = v === '' ? null : f.list ? v.split(',').map((x) => x.trim()).filter(Boolean) : f.key === 'pageCount' ? Number(v) : v;
      }
      return api.editBook(book.id, patch);
    },
    onSuccess: (b) => { qc.setQueryData(['book', b.id], b); void qc.invalidateQueries({ queryKey: ['books'] }); onClose(); },
  });
  return (
    <Dialog title="Edit details" onClose={onClose}>
      <form className="stack" onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
        {FIELDS.map((f) => (
          <label key={f.key} className="field">{f.label}{f.list ? ' (comma separated)' : ''}
            {f.key === 'language' ? (
              <select className="input" value={draft.language} onChange={(e) => setDraft({ ...draft, language: e.target.value })}>
                <option value="">Unknown</option>
                {Object.entries(LANGUAGES).map(([c, l]) => <option key={c} value={c}>{l.name} ({c})</option>)}
              </select>
            ) : f.long ? (
              <textarea className="input" value={draft[f.key]} onChange={(e) => setDraft({ ...draft, [f.key]: e.target.value })} />
            ) : (
              <input className="input" value={draft[f.key]} inputMode={f.key === 'pageCount' ? 'numeric' : undefined} onChange={(e) => setDraft({ ...draft, [f.key]: e.target.value })} />
            )}
          </label>
        ))}
        <ErrorText error={save.error} />
        <button className="btn primary" disabled={save.isPending}>Save</button>
      </form>
    </Dialog>
  );
}

export function BookPage() {
  const { id = '' } = useParams();
  const qc = useQueryClient();
  const toast = useToast();
  const nav = useNavigate();
  const libs = useLibraries();
  const presets = usePresets();
  const book = useQuery({ queryKey: ['book', id], queryFn: () => api.book(id) });
  const [editing, setEditing] = useState(false);
  const [adding, setAdding] = useState(false);
  const [offline, setOffline] = useState(() => isOffline(id));
  const [saving, setSaving] = useState<number | null>(null);
  const highlights = useQuery({ queryKey: ['highlights', id], queryFn: () => api.highlights(id), enabled: book.data?.format === 'epub' });
  const toggleOffline = async () => {
    const bk = book.data!;
    try {
      if (offline) { await removeOffline(bk.id); setOffline(false); toast('Removed from this device'); return; }
      setSaving(0);
      const count = bk.kind === 'comic' ? (await api.pageCount(bk.id)).count : null;
      await saveOffline(bk, count, setSaving);
      setOffline(true);
      toast('Saved on this device for reading offline');
    } catch (e) {
      toast((e as Error).message);
    } finally {
      setSaving(null);
    }
  };
  const onBook = (b: Book) => { qc.setQueryData(['book', b.id], b); void qc.invalidateQueries({ queryKey: ['books'] }); };
  const refresh = useMutation({ mutationFn: () => api.refreshBook(id), onSuccess: (b) => { onBook(b); toast('Details refreshed'); } });
  const accept = useMutation({ mutationFn: () => api.acceptReview(id), onSuccess: onBook });
  const pick = useMutation({ mutationFn: (url: string) => api.pickCover(id, url), onSuccess: onBook });
  const uploadCover = useMutation({ mutationFn: (f: File) => api.uploadCover(id, f), onSuccess: onBook });
  const preset = useMutation({ mutationFn: (p: string | null) => api.setBookPreset(id, p), onSuccess: onBook });
  const add = useMutation({ mutationFn: (libraryId: string) => api.addToLibrary(id, libraryId), onSuccess: (b) => { onBook(b); setAdding(false); void qc.invalidateQueries({ queryKey: ['libraries'] }); } });
  const remove = useMutation({
    mutationFn: (libraryId: string) => api.removeFromLibrary(id, libraryId),
    onSuccess: (r) => { void qc.invalidateQueries(); if (r.deleted) nav('/'); },
  });

  if (book.isLoading) return null;
  if (!book.data) return <ErrorText error={book.error ?? 'Book not found'} />;
  const b = book.data;
  const md = b.metadata;
  const pct = b.progress?.percent ?? 0;
  const lib0 = b.libraries[0];
  const sourcesUsed = [...new Set(Object.values(b.sources))].filter((s) => s !== 'user');
  const writableNotIn = libs.data?.filter((l) => l.role !== 'reader' && !b.libraries.some((x) => x.id === l.id)) ?? [];

  return (
    <>
      <nav className="row small muted" aria-label="Breadcrumb">
        <Link to="/">Quire</Link><span>/</span>
        {lib0 && <><Link to={`/library/${lib0.id}`}>{lib0.name}</Link><span>/</span></>}
        <span className="ellipsis">{md.title}</span>
      </nav>
      <div className="row wrap" style={{ alignItems: 'flex-start', gap: 32 }}>
        <div className="stack" style={{ width: 'min(280px, 100%)', flex: 'none' }}>
          <Cover book={b} thumb={false} />
          {b.canEdit && (
            <div className="stack" style={{ gap: 6 }}>
              <span className="xs muted">Other covers found</span>
              <div className="row wrap" style={{ gap: 6 }}>
                {b.coverCandidates.slice(0, 5).map((u) => (
                  <button key={u} onClick={() => pick.mutate(u)} disabled={pick.isPending} aria-label="Use this cover" style={{ width: 44, aspectRatio: '2/3', padding: 0, border: '1px solid var(--rule)', borderRadius: 4, overflow: 'hidden', background: 'var(--rule)' }}>
                    <img src={u} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover' }} loading="lazy" referrerPolicy="no-referrer" />
                  </button>
                ))}
                <label className="icon-btn" style={{ width: 44, height: 66 }} aria-label="Upload a cover">
                  <Icon name="plus" />
                  <input type="file" accept="image/*" hidden onChange={(e) => e.target.files?.[0] && uploadCover.mutate(e.target.files[0])} />
                </label>
              </div>
              <ErrorText error={pick.error ?? uploadCover.error} />
            </div>
          )}
          <div className="row wrap" style={{ gap: 6 }}>{sourcesUsed.map((s) => <SourceBadge key={s} source={s} />)}</div>
        </div>

        <div className="stack grow" style={{ minWidth: 280, gap: 16 }}>
          <div>
            <h1 className="display">{md.title ?? b.fileName}</h1>
            {md.subtitle && <div style={{ fontSize: 18 }}>{md.subtitle}</div>}
            <div className="muted" style={{ marginTop: 6 }}>
              {[md.authors?.join(', '), md.publishedYear, md.pageCount ? `${md.pageCount} pages` : b.pageCount ? `${b.pageCount} pages` : null, md.series ? `${md.series}${md.seriesIndex ? ` #${md.seriesIndex}` : ''}` : null].filter(Boolean).join(' · ')}
            </div>
          </div>
          <div className="row wrap">
            <Link className="btn primary" to={`/read/${b.id}`}>{pct > 0 && pct < 0.99 ? `Continue reading · ${Math.round(pct * 100)}%` : pct >= 0.99 ? 'Read again' : 'Start reading'}</Link>
            <a className="btn" href={fileUrl(b.id, true)}><Icon name="download" size={16} /> Download {b.format.toUpperCase()}</a>
            {offlineSupported() && (
              <button className="btn" onClick={() => void toggleOffline()} disabled={saving !== null} aria-pressed={offline}>
                <Icon name={offline ? 'check' : 'bookmark'} size={16} /> {saving !== null ? `Saving… ${Math.round(saving * 100)}%` : offline ? 'Saved offline' : 'Keep offline'}
              </button>
            )}
            {b.canEdit && <button className="btn" onClick={() => refresh.mutate()} disabled={refresh.isPending}><Icon name="refresh" size={16} /> {refresh.isPending ? 'Looking up…' : 'Refetch metadata'}</button>}
            {b.canEdit && <button className="btn" onClick={() => setEditing(true)}><Icon name="edit" size={16} /> Edit</button>}
            {writableNotIn.length > 0 && <button className="btn" onClick={() => setAdding(true)}>Add to library…</button>}
          </div>
          <ErrorText error={refresh.error ?? accept.error ?? remove.error} />
          {md.description && <p style={{ margin: 0, lineHeight: 1.6, maxWidth: 720, whiteSpace: 'pre-line' }}>{md.description}</p>}

          {b.needsReview.length > 0 && (
            <div className="row wrap" style={{ background: 'var(--warn-soft)', color: 'var(--warn)', padding: '12px 14px', borderRadius: 12 }}>
              <span className="grow small">{b.needsReview.length} {b.needsReview.length === 1 ? 'field' : 'fields'} came from AI and {b.needsReview.length === 1 ? 'is' : 'are'} waiting for review. Accept them or edit to correct.</span>
              {b.canEdit && <button className="btn sm" onClick={() => accept.mutate()}>Accept AI fields</button>}
              {b.canEdit && <button className="btn sm" onClick={() => setEditing(true)}>Edit</button>}
            </div>
          )}

          <div className="fields">
            {FIELDS.filter((f) => f.key !== 'description' && f.key !== 'title' && (md[f.key] !== undefined || ['series', 'isbn', 'language', 'publisher'].includes(f.key))).map((f) => (
              <div key={f.key} style={{ display: 'contents' }}>
                <div className="k">{f.label}</div>
                <div className="v">{show(md, f.key)}</div>
                <div className="s">{md[f.key] !== undefined && <SourceBadge source={b.needsReview.includes(f.key) ? 'ai' : b.sources[f.key]} />}</div>
              </div>
            ))}
          </div>

          {!!highlights.data?.length && (
            <div className="stack" style={{ gap: 8 }}>
              <div className="row">
                <span className="eyebrow grow">Your highlights · {highlights.data.length}</span>
                <Link className="btn sm ghost" to="/words">All highlights</Link>
                <a className="btn sm ghost" href={highlightsExportUrl(b.id)} download><Icon name="download" size={14} /> Markdown</a>
              </div>
              {highlights.data.slice(0, 4).map((h) => (
                <Link key={h.id} to={`/read/${b.id}?cfi=${encodeURIComponent(h.cfi)}`} className="hl-item" style={{ borderLeftColor: HIGHLIGHT_COLORS[h.color].swatch, textDecoration: 'none', maxWidth: 720 }}>
                  <span className="hl-text">{h.text}</span>
                  {h.note && <span className="hl-note">{h.note}</span>}
                </Link>
              ))}
            </div>
          )}

          <div className="row wrap" style={{ gap: 24, alignItems: 'flex-start' }}>
            <div className="stack" style={{ gap: 6 }}>
              <span className="eyebrow">In libraries</span>
              {b.libraries.map((l) => (
                <div key={l.id} className="row small">
                  <Link to={`/library/${l.id}`}>{l.name}</Link>
                  {libs.data?.find((x) => x.id === l.id && x.role !== 'reader') && (
                    <button className="btn ghost sm danger" onClick={() => confirm(b.libraries.length === 1 ? 'This is the only library with this book. Remove deletes the book. Continue?' : `Remove from ${l.name}?`) && remove.mutate(l.id)}>Remove</button>
                  )}
                </div>
              ))}
            </div>
            <div className="stack" style={{ gap: 6 }}>
              <span className="eyebrow">File</span>
              <span className="small">{b.format.toUpperCase()} · {formatBytes(b.fileSize)} · added by {b.addedByName}</span>
            </div>
            <label className="field">
              <span className="eyebrow">Your preset here</span>
              <select className="input" value={b.presetId ?? ''} onChange={(e) => preset.mutate(e.target.value || null)}>
                <option value="">Default for {b.kind === 'comic' ? 'comics' : 'books'}</option>
                {presets.data?.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
              </select>
            </label>
          </div>
        </div>
      </div>
      {editing && <EditDialog book={b} onClose={() => setEditing(false)} />}
      {adding && (
        <Dialog title="Add to library" onClose={() => setAdding(false)}>
          <div className="nav">
            {writableNotIn.map((l) => (
              <button key={l.id} className="navlink" onClick={() => add.mutate(l.id)}><span className="swatch" style={{ background: l.color }} />{l.name}</button>
            ))}
          </div>
          <ErrorText error={add.error} />
        </Dialog>
      )}
    </>
  );
}
