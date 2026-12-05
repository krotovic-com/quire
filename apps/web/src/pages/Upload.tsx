import { useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { UploadJob } from '@quire/shared';
import { api } from '../lib/api';
import { Cover } from '../components/Cover';
import { formatBytes, useLibraries } from '../lib/hooks';
import { Icon } from '../components/Icon';
import { ErrorText } from '../components/ui';

const BADGE: Record<string, [string, string]> = {
  openlibrary: ['Open Library', 'src-openlibrary'], googlebooks: ['Google Books', 'src-googlebooks'], comicvine: ['ComicVine', 'src-comicvine'],
  metron: ['Metron', 'src-metron'], ai: ['AI suggested', 'src-ai'], file: ['From file', 'src-file'],
};

function badgeFor(j: UploadJob): [string, string] {
  if (j.status === 'duplicate') return ['Duplicate', 'src-dup'];
  if (j.status === 'failed') return ['Failed', 'src-failed'];
  if (j.status === 'queued' || j.status === 'processing') return [j.status === 'queued' ? 'Queued' : 'Reading', 'src-up'];
  return BADGE[j.matchedBy ?? 'file'] ?? ['Added', 'src-file'];
}

function JobRow({ job, onKeep, onDismiss }: { job: UploadJob; onKeep: () => void; onDismiss: () => void }) {
  const book = useQuery({ queryKey: ['book', job.bookId], queryFn: () => api.book(job.bookId!), enabled: !!job.bookId && (job.status === 'matched' || job.status === 'review') });
  const [label, cls] = badgeFor(job);
  const busy = job.status === 'queued' || job.status === 'processing';
  return (
    <div className="queue-row">
      <div className="mini">{book.data && <Cover book={book.data} badge={false} />}</div>
      <div className="grow" style={{ minWidth: 0 }}>
        <div style={{ fontWeight: 600 }} className="ellipsis">{book.data?.metadata.title ?? job.fileName}</div>
        <div className="xs muted ellipsis">{job.fileName} · {formatBytes(job.fileSize)}{book.data?.metadata.language ? ` · ${book.data.metadata.language.toUpperCase()}` : ''}</div>
        <div className="small" style={{ color: job.status === 'failed' || job.status === 'duplicate' ? 'var(--danger)' : 'var(--slate-dark)' }}>{job.message}</div>
        {busy && <div className="bar" style={{ marginTop: 6 }}><div style={{ width: job.status === 'queued' ? '15%' : '60%', transition: 'width .4s' }} /></div>}
      </div>
      <span className={`src ${cls} hide-mobile`}>{label}</span>
      {job.status === 'review' && job.bookId && <Link className="btn sm" to={`/book/${job.bookId}`}>Review</Link>}
      {job.status === 'matched' && job.bookId && <Link className="btn sm" to={`/book/${job.bookId}`}>{(book.data?.coverCandidates.length ?? 0) > 1 ? 'Pick cover' : 'Edit'}</Link>}
      {job.status === 'duplicate' && <button className="btn sm" onClick={onKeep}>Keep both</button>}
      {!busy && <button className="icon-btn sm plain" aria-label="Dismiss" onClick={onDismiss}><Icon name="close" size={16} /></button>}
    </div>
  );
}

export function UploadPage() {
  const [params] = useSearchParams();
  const libs = useLibraries();
  const qc = useQueryClient();
  const writable = libs.data?.filter((l) => l.role !== 'reader') ?? [];
  const [libraryId, setLibraryId] = useState(params.get('library') ?? '');
  const [over, setOver] = useState(false);
  const [progress, setProgress] = useState<number | null>(null);
  const [rejected, setRejected] = useState<string[]>([]);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => { if (!libraryId && writable[0]) setLibraryId(writable[0].id); }, [libraryId, writable]);

  const jobs = useQuery({
    queryKey: ['uploads'],
    queryFn: api.uploads,
    refetchInterval: (q) => (q.state.data?.some((j) => j.status === 'queued' || j.status === 'processing') || progress !== null ? 1500 : false),
  });
  const pending = jobs.data?.some((j) => j.status === 'queued' || j.status === 'processing');
  useEffect(() => { if (!pending) { void qc.invalidateQueries({ queryKey: ['books'] }); void qc.invalidateQueries({ queryKey: ['libraries'] }); } }, [pending, qc]);

  const upload = useMutation({
    mutationFn: (files: File[]) => api.upload(libraryId, files, setProgress),
    onSuccess: (r) => {
      setRejected(r.jobs.filter((j): j is { fileName: string; error: string } => 'error' in j).map((j) => `${j.fileName}: ${j.error}`));
      void qc.invalidateQueries({ queryKey: ['uploads'] });
      void qc.invalidateQueries({ queryKey: ['libraries'] });
    },
    onSettled: () => setProgress(null),
  });
  const keep = useMutation({ mutationFn: api.keepUpload, onSuccess: () => qc.invalidateQueries({ queryKey: ['uploads'] }) });
  const dismiss = useMutation({ mutationFn: api.dismissUpload, onSuccess: () => qc.invalidateQueries({ queryKey: ['uploads'] }) });
  const clear = useMutation({ mutationFn: api.clearUploads, onSuccess: () => qc.invalidateQueries({ queryKey: ['uploads'] }) });

  const send = (files: FileList | File[] | null) => {
    const list = Array.from(files ?? []).filter((f) => /\.(epub|pdf|cbz|cbr)$/i.test(f.name));
    if (list.length && libraryId) upload.mutate(list);
    else if (files?.length) setRejected(['Only EPUB, PDF, CBZ and CBR files can be added.']);
  };

  const reviewCount = jobs.data?.filter((j) => j.status === 'review').length ?? 0;

  return (
    <>
      <div className="stack" style={{ gap: 6 }}>
        <h1 className="display">Add to your shelves</h1>
        <p className="muted" style={{ margin: 0 }}>Drop EPUB, PDF, CBZ or CBR files. Quire reads each file, then looks up covers and details for you.</p>
      </div>
      {writable.length === 0 && libs.data && <div className="error">You can only read the libraries you're in. Create your own library to upload.</div>}
      <label className="field" style={{ maxWidth: 360 }}>Add to library
        <select className="input" value={libraryId} onChange={(e) => setLibraryId(e.target.value)}>
          {writable.map((l) => <option key={l.id} value={l.id}>{l.name}{l.memberCount > 1 ? ' (shared)' : ''}</option>)}
        </select>
      </label>
      <div className={`drop${over ? ' over' : ''}`}
        onDragOver={(e) => { e.preventDefault(); setOver(true); }}
        onDragLeave={() => setOver(false)}
        onDrop={(e) => { e.preventDefault(); setOver(false); send(e.dataTransfer.files); }}>
        <Icon name="upload" size={32} />
        <div style={{ fontWeight: 600 }}>Drag files here</div>
        <div className="small muted">Up to 2 GB per file · duplicates are detected by ISBN and file hash</div>
        <input ref={input} type="file" multiple accept=".epub,.pdf,.cbz,.cbr" hidden onChange={(e) => { send(e.target.files); e.target.value = ''; }} />
        <button className="btn primary" disabled={!libraryId || upload.isPending} onClick={() => input.current?.click()}>Choose files</button>
        {progress !== null && <div style={{ width: 'min(360px, 100%)' }}><div className="bar"><div style={{ width: `${Math.round(progress * 100)}%` }} /></div><div className="xs muted" style={{ marginTop: 4 }}>Uploading {Math.round(progress * 100)}%</div></div>}
      </div>
      <ErrorText error={upload.error} />
      {rejected.length > 0 && <div className="error">{rejected.map((r) => <div key={r}>{r}</div>)}</div>}

      {!!jobs.data?.length && (
        <div className="card" style={{ padding: '16px 20px' }}>
          <div className="row wrap" style={{ justifyContent: 'space-between' }}>
            <h2 style={{ fontSize: 18 }}>Queue · {jobs.data.length} files</h2>
            <div className="row">
              {reviewCount > 0 && <span className="src src-ai">{reviewCount} to review</span>}
              <button className="btn sm" onClick={() => clear.mutate()}>Clear finished</button>
            </div>
          </div>
          {jobs.data.map((j) => <JobRow key={j.id} job={j} onKeep={() => keep.mutate(j.id)} onDismiss={() => dismiss.mutate(j.id)} />)}
        </div>
      )}

      <div className="row wrap" style={{ alignItems: 'stretch', gap: 16 }}>
        {[
          ['1 · Read the file', 'EPUB OPF metadata, embedded cover, ComicInfo.xml in CBZ.'],
          ['2 · Public catalogues', 'Open Library, then Google Books; ComicVine or Metron for comics.'],
          ['3 · AI fallback', 'Reads the first pages and suggests fields. Always marked for review.'],
        ].map(([t, d]) => (
          <div key={t} className="card grow" style={{ flexBasis: 220, padding: 16 }}><div style={{ fontWeight: 600 }}>{t}</div><div className="small muted">{d}</div></div>
        ))}
      </div>
    </>
  );
}
