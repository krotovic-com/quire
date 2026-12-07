import { useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { MessageKey, UploadJob } from '@quire/shared';
import { SERVER_ERROR_KEYS } from '@quire/shared';
import { api } from '../lib/api';
import { Cover } from '../components/Cover';
import { formatBytes, useLibraries } from '../lib/hooks';
import { Icon } from '../components/Icon';
import { ErrorText } from '../components/ui';
import { useI18n, useT, type T } from '../lib/i18n';

const BADGE: Record<string, [MessageKey, string]> = {
  openlibrary: ['source.openlibrary', 'src-openlibrary'], googlebooks: ['source.googlebooks', 'src-googlebooks'], comicvine: ['source.comicvine', 'src-comicvine'],
  metron: ['source.metron', 'src-metron'], ai: ['upload.badge.ai', 'src-ai'], file: ['source.file', 'src-file'],
};

function badgeFor(t: T, j: UploadJob): [string, string] {
  if (j.status === 'duplicate') return [t('upload.badge.duplicate'), 'src-dup'];
  if (j.status === 'failed') return [t('upload.badge.failed'), 'src-failed'];
  if (j.status === 'queued' || j.status === 'processing') return [t(j.status === 'queued' ? 'upload.badge.queued' : 'upload.badge.reading'), 'src-up'];
  const [key, cls] = BADGE[j.matchedBy ?? 'file'] ?? ['upload.badge.added', 'src-file'];
  return [t(key), cls];
}

/** The job's status line in the UI language. */
export function jobText(t: T, j: UploadJob): string {
  if (!j.messageParts) return j.message;
  return j.messageParts.map((p) => t(p.key as MessageKey, p.vars)).join(' · ');
}

function JobRow({ job, onKeep, onDismiss }: { job: UploadJob; onKeep: () => void; onDismiss: () => void }) {
  const { t, lang } = useI18n();
  const book = useQuery({ queryKey: ['book', job.bookId], queryFn: () => api.book(job.bookId!), enabled: !!job.bookId && (job.status === 'matched' || job.status === 'review') });
  const [label, cls] = badgeFor(t, job);
  const busy = job.status === 'queued' || job.status === 'processing';
  return (
    <div className="queue-row">
      <div className="mini">{book.data && <Cover book={book.data} badge={false} />}</div>
      <div className="grow" style={{ minWidth: 0 }}>
        <div style={{ fontWeight: 600 }} className="ellipsis">{book.data?.metadata.title ?? job.fileName}</div>
        <div className="xs muted ellipsis">{job.fileName} · {formatBytes(job.fileSize, lang)}{book.data?.metadata.language ? ` · ${book.data.metadata.language.toUpperCase()}` : ''}</div>
        <div className="small" style={{ color: job.status === 'failed' || job.status === 'duplicate' ? 'var(--danger)' : 'var(--slate-dark)' }}>{jobText(t, job)}</div>
        {busy && <div className="bar" style={{ marginTop: 6 }}><div style={{ width: job.status === 'queued' ? '15%' : '60%', transition: 'width .4s' }} /></div>}
      </div>
      <span className={`src ${cls} hide-mobile`}>{label}</span>
      {job.status === 'review' && job.bookId && <Link className="btn sm" to={`/book/${job.bookId}`}>{t('upload.review')}</Link>}
      {job.status === 'matched' && job.bookId && <Link className="btn sm" to={`/book/${job.bookId}`}>{(book.data?.coverCandidates.length ?? 0) > 1 ? t('upload.pickCover') : t('common.edit')}</Link>}
      {job.status === 'duplicate' && <button className="btn sm" onClick={onKeep}>{t('upload.keepBoth')}</button>}
      {!busy && <button className="icon-btn sm plain" aria-label={t('upload.dismiss')} onClick={onDismiss}><Icon name="close" size={16} /></button>}
    </div>
  );
}

export function UploadPage() {
  const t = useT();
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
      setRejected(r.jobs.filter((j): j is { fileName: string; error: string } => 'error' in j).map((j) => `${j.fileName}: ${SERVER_ERROR_KEYS[j.error] ? t(SERVER_ERROR_KEYS[j.error]!) : j.error}`));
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
    else if (files?.length) setRejected([t('upload.onlyFormats')]);
  };

  const reviewCount = jobs.data?.filter((j) => j.status === 'review').length ?? 0;

  return (
    <>
      <div className="stack" style={{ gap: 6 }}>
        <h1 className="display">{t('upload.title')}</h1>
        <p className="muted" style={{ margin: 0 }}>{t('upload.intro')}</p>
      </div>
      {writable.length === 0 && libs.data && <div className="error">{t('upload.readOnly')}</div>}
      <label className="field" style={{ maxWidth: 360 }}>{t('upload.addTo')}
        <select className="input" value={libraryId} onChange={(e) => setLibraryId(e.target.value)}>
          {writable.map((l) => <option key={l.id} value={l.id}>{l.name}{l.memberCount > 1 ? ` (${t('upload.sharedSuffix')})` : ''}</option>)}
        </select>
      </label>
      <div className={`drop${over ? ' over' : ''}`}
        onDragOver={(e) => { e.preventDefault(); setOver(true); }}
        onDragLeave={() => setOver(false)}
        onDrop={(e) => { e.preventDefault(); setOver(false); send(e.dataTransfer.files); }}>
        <Icon name="upload" size={32} />
        <div style={{ fontWeight: 600 }}>{t('upload.dragHere')}</div>
        <div className="small muted">{t('upload.limits')}</div>
        <input ref={input} type="file" multiple accept=".epub,.pdf,.cbz,.cbr" hidden onChange={(e) => { send(e.target.files); e.target.value = ''; }} />
        <button className="btn primary" disabled={!libraryId || upload.isPending} onClick={() => input.current?.click()}>{t('upload.choose')}</button>
        {progress !== null && <div style={{ width: 'min(360px, 100%)' }}><div className="bar"><div style={{ width: `${Math.round(progress * 100)}%` }} /></div><div className="xs muted" style={{ marginTop: 4 }}>{t('upload.uploading', { percent: Math.round(progress * 100) })}</div></div>}
      </div>
      <ErrorText error={upload.error} />
      {rejected.length > 0 && <div className="error">{rejected.map((r) => <div key={r}>{r}</div>)}</div>}

      {!!jobs.data?.length && (
        <div className="card" style={{ padding: '16px 20px' }}>
          <div className="row wrap" style={{ justifyContent: 'space-between' }}>
            <h2 style={{ fontSize: 18 }}>{t('upload.queue', { count: jobs.data.length })}</h2>
            <div className="row">
              {reviewCount > 0 && <span className="src src-ai">{t('upload.toReview', { count: reviewCount })}</span>}
              <button className="btn sm" onClick={() => clear.mutate()}>{t('upload.clearFinished')}</button>
            </div>
          </div>
          {jobs.data.map((j) => <JobRow key={j.id} job={j} onKeep={() => keep.mutate(j.id)} onDismiss={() => dismiss.mutate(j.id)} />)}
        </div>
      )}

      <div className="row wrap" style={{ alignItems: 'stretch', gap: 16 }}>
        {([
          ['upload.step1', 'upload.step1Desc'],
          ['upload.step2', 'upload.step2Desc'],
          ['upload.step3', 'upload.step3Desc'],
        ] as const).map(([h, d]) => (
          <div key={h} className="card grow" style={{ flexBasis: 220, padding: 16 }}><div style={{ fontWeight: 600 }}>{t(h)}</div><div className="small muted">{t(d)}</div></div>
        ))}
      </div>
    </>
  );
}
