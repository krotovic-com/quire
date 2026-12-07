import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { CleanupCheck, CleanupFieldChange, CleanupState, CleanupSuggestion, MessageKey, MetadataField } from '@quire/shared';
import { CLEANUP_CHECKS, can } from '@quire/shared';
import { api, coverUrl } from '../lib/api';
import { useLibraries, useLocalStorage, useMe } from '../lib/hooks';
import { Icon } from '../components/Icon';
import { ErrorText, SourceBadge, Toggle, useToast } from '../components/ui';
import { displayLanguage, timeAgo, useI18n, type T } from '../lib/i18n';

/** Books looked up per run; matches the server's LOOKUP_BATCH. */
const LOOKUP_BATCH = 25;

type NameSuggestion = Extract<CleanupSuggestion, { kind: 'authors' | 'series' }>;
type BookSuggestion = Extract<CleanupSuggestion, { kind: 'book' }>;

function showValue(t: T, lang: string, field: MetadataField, v: unknown): string {
  if (v === null || v === undefined || v === '' || (Array.isArray(v) && !v.length)) return t('cleanup.empty');
  if (field === 'language') return displayLanguage(String(v), lang);
  return Array.isArray(v) ? v.join(', ') : String(v);
}

function NameCard({ s, libraryId, onState }: { s: NameSuggestion; libraryId: string; onState: (st: CleanupState, changed?: number) => void }) {
  const { t, errorText } = useI18n();
  const [canonical, setCanonical] = useState(s.canonical);
  const [picked, setPicked] = useState(() => new Set(s.variants.map((v) => v.name)));
  const apply = useMutation({
    mutationFn: () => api.applyCleanup(libraryId, s.id, { canonical, variants: [...picked] }),
    onSuccess: (r) => onState(r.state, r.changed),
  });
  const dismiss = useMutation({ mutationFn: () => api.dismissCleanup(libraryId, s.id), onSuccess: (st) => onState(st) });
  const busy = apply.isPending || dismiss.isPending;
  return (
    <div className="card stack cleanup-card" style={{ gap: 12 }}>
      <label className="field">
        <span className="row" style={{ justifyContent: 'space-between' }}>{t('cleanup.mergeInto')}{s.byAi && <span className="src src-ai">{t('cleanup.byAi')}</span>}</span>
        <input className="input" value={canonical} onChange={(e) => setCanonical(e.target.value)} maxLength={200} />
      </label>
      <ul className="cleanup-variants">
        {s.variants.map((v) => (
          <li key={v.name}>
            <label className="row" style={{ gap: 10 }}>
              <input type="checkbox" checked={picked.has(v.name)} onChange={(e) => {
                const next = new Set(picked);
                if (e.target.checked) next.add(v.name); else next.delete(v.name);
                setPicked(next);
              }} />
              <span className="grow">{v.name === canonical ? <strong>{v.name}</strong> : v.name}</span>
              <span className="xs muted">{t('cleanup.variantBooks', { count: v.books })}{v.locked ? ` · ${t('cleanup.variantLocked', { count: v.locked })}` : ''}</span>
            </label>
          </li>
        ))}
      </ul>
      {(apply.error || dismiss.error) && <div className="error" role="alert">{errorText(apply.error ?? dismiss.error)}</div>}
      <div className="row" style={{ justifyContent: 'flex-end' }}>
        <button className="btn sm ghost" onClick={() => dismiss.mutate()} disabled={busy}>{t('cleanup.dismiss')}</button>
        <button className="btn sm primary" onClick={() => apply.mutate()} disabled={busy || !canonical.trim() || !picked.size}><Icon name="check" size={14} /> {t('cleanup.apply')}</button>
      </div>
    </div>
  );
}

function ChangeRow({ c, on, onToggle }: { c: CleanupFieldChange; on: boolean; onToggle: (v: boolean) => void }) {
  const { t, lang } = useI18n();
  const long = c.field === 'description';
  return (
    <label className="cleanup-change">
      <span className="c"><input type="checkbox" checked={on} onChange={(e) => onToggle(e.target.checked)} /></span>
      <span className="k">{t(`field.${c.field}` as MessageKey)}</span>
      <span className={`v${long ? ' long' : ''}`}>
        {c.from !== null && c.from !== undefined && <span className="from">{showValue(t, lang, c.field, c.from)}</span>}
        <span className="to">{showValue(t, lang, c.field, c.to)}</span>
      </span>
      <span className="s row" style={{ gap: 6, justifyContent: 'flex-end' }}>
        <span className={`reason reason-${c.reason}`}>{t(`cleanup.reason.${c.reason}`)}</span>
        <SourceBadge source={c.source} />
      </span>
    </label>
  );
}

function BookCard({ s, libraryId, onState }: { s: BookSuggestion; libraryId: string; onState: (st: CleanupState, changed?: number) => void }) {
  const { t, errorText } = useI18n();
  const [fields, setFields] = useState(() => new Set(s.changes.map((c) => c.field)));
  const [cover, setCover] = useState(!!s.cover);
  const apply = useMutation({
    mutationFn: () => api.applyCleanup(libraryId, s.id, { fields: [...fields], cover }),
    onSuccess: (r) => onState(r.state, r.changed),
  });
  const dismiss = useMutation({ mutationFn: () => api.dismissCleanup(libraryId, s.id), onSuccess: (st) => onState(st) });
  const busy = apply.isPending || dismiss.isPending;
  return (
    <div className="card stack cleanup-card" style={{ gap: 12 }}>
      <Link to={`/book/${s.book.id}`} className="row" style={{ gap: 12, color: 'var(--ink)' }}>
        <div className="cleanup-thumb">{s.book.hasCover ? <img src={coverUrl(s.book, true)} alt="" loading="lazy" /> : <Icon name="book" />}</div>
        <div className="grow" style={{ minWidth: 0 }}>
          <div style={{ fontWeight: 600 }} className="ellipsis">{s.book.title}</div>
          <div className="small muted ellipsis">{s.book.authors.join(', ')}</div>
        </div>
      </Link>
      <div className="cleanup-changes">
        {s.changes.map((c) => (
          <ChangeRow key={c.field} c={c} on={fields.has(c.field)} onToggle={(v) => {
            const next = new Set(fields);
            if (v) next.add(c.field); else next.delete(c.field);
            setFields(next);
          }} />
        ))}
        {s.cover && (
          <label className="cleanup-change">
            <span className="c"><input type="checkbox" checked={cover} onChange={(e) => setCover(e.target.checked)} /></span>
            <span className="k">{t('cleanup.cover')}</span>
            <span className="v"><img src={s.cover} alt={t('cleanup.useCover')} className="cleanup-cover" loading="lazy" referrerPolicy="no-referrer" /></span>
            <span className="s"><span className="reason reason-missing">{t('cleanup.reason.missing')}</span></span>
          </label>
        )}
      </div>
      {(apply.error || dismiss.error) && <div className="error" role="alert">{errorText(apply.error ?? dismiss.error)}</div>}
      <div className="row" style={{ justifyContent: 'flex-end' }}>
        <button className="btn sm ghost" onClick={() => dismiss.mutate()} disabled={busy}>{t('cleanup.dismiss')}</button>
        <button className="btn sm primary" onClick={() => apply.mutate()} disabled={busy || (!fields.size && !cover)}><Icon name="check" size={14} /> {t('cleanup.apply')}</button>
      </div>
    </div>
  );
}

export function CleanupPage() {
  const { t, lang } = useI18n();
  const { libraryId = '' } = useParams();
  const libs = useLibraries();
  const me = useMe();
  const qc = useQueryClient();
  const toast = useToast();
  const library = libs.data?.find((l) => l.id === libraryId);
  const allowed = can(me.data, 'library.cleanup') && !!library && library.role !== 'reader';
  const [checks, setChecks] = useLocalStorage<CleanupCheck[]>('quire.cleanup.checks', [...CLEANUP_CHECKS]);
  const [useAi, setUseAi] = useLocalStorage('quire.cleanup.ai', true);

  const state = useQuery({
    queryKey: ['cleanup', libraryId],
    queryFn: () => api.cleanup(libraryId),
    enabled: allowed,
    refetchInterval: (q) => (q.state.data?.run?.status === 'running' ? 1500 : false),
  });
  const onState = (st: CleanupState, changed?: number) => {
    qc.setQueryData(['cleanup', libraryId], st);
    if (changed !== undefined) {
      toast(t('cleanup.applied', { count: changed }));
      void qc.invalidateQueries({ queryKey: ['books'] });
      void qc.invalidateQueries({ queryKey: ['book'] });
    }
  };
  const scan = useMutation({ mutationFn: () => api.startCleanup(libraryId, checks, useAi), onSuccess: (st) => onState(st) });
  const applyAll = useMutation({ mutationFn: () => api.applyAllCleanup(libraryId), onSuccess: (r) => onState(r.state, r.changed) });

  if (libs.data && !library) return <div className="empty">{t('library.missing')} <Link to="/">{t('library.backToAll')}</Link></div>;
  if (!library || !me.data) return null;
  if (!allowed) return <ErrorText error={t('serverError.cleanupForbidden')} />;

  const st = state.data;
  const run = st?.run;
  const runningNow = run?.status === 'running';
  const suggestions = st?.suggestions ?? [];
  const groups = (['authors', 'series', 'book'] as const).map((kind) => ({ kind, items: suggestions.filter((s) => s.kind === kind) })).filter((g) => g.items.length);
  const total = run ? run.booksChecked + run.booksLeft : 0;

  return (
    <>
      <nav className="row small muted" aria-label={t('common.breadcrumb')}>
        <Link to="/">Quire</Link><span>/</span>
        <Link to={`/library/${library.id}`}>{library.name}</Link><span>/</span>
        <span>{t('cleanup.breadcrumb')}</span>
      </nav>
      <div className="stack" style={{ gap: 8, maxWidth: 820 }}>
        <h1 className="display">{t('cleanup.title', { library: library.name })}</h1>
        <p className="muted" style={{ margin: 0 }}>{t('cleanup.intro')}</p>
      </div>

      <div className="card stack" style={{ gap: 14, maxWidth: 820 }}>
        {CLEANUP_CHECKS.map((c) => (
          <label key={c} className="row" style={{ alignItems: 'flex-start', gap: 12 }}>
            <input type="checkbox" style={{ marginTop: 4 }} checked={checks.includes(c)} disabled={runningNow}
              onChange={(e) => setChecks(e.target.checked ? CLEANUP_CHECKS.filter((x) => x === c || checks.includes(x)) : checks.filter((x) => x !== c))} />
            <span className="grow">
              <span style={{ fontWeight: 600 }}>{t(`cleanup.check.${c}`)}</span>
              <span className="small muted" style={{ display: 'block' }}>{t(`cleanup.check.${c}Desc`, { count: LOOKUP_BATCH })}</span>
            </span>
          </label>
        ))}
        {st?.aiAvailable ? (
          <div className="row" style={{ gap: 12 }}>
            <span className="grow small">{t('cleanup.useAi')}</span>
            <Toggle checked={useAi} label={t('cleanup.useAi')} onChange={setUseAi} />
          </div>
        ) : st && <p className="note" style={{ margin: 0 }}>{t('cleanup.noAi')}</p>}
        <div className="row wrap" style={{ gap: 12 }}>
          <button className="btn primary" onClick={() => scan.mutate()} disabled={runningNow || scan.isPending || !checks.length}>
            <Icon name="sparkle" size={16} /> {run ? t('cleanup.scanAgain') : t('cleanup.scan')}
          </button>
          {run && !runningNow && <span className="small muted">{t('cleanup.lastRun', { when: timeAgo(t, lang, run.finishedAt ?? run.startedAt) })}</span>}
        </div>
        <ErrorText error={scan.error ?? state.error} />
      </div>

      {run && (
        <div className="stack" style={{ gap: 6, maxWidth: 820 }} aria-live="polite">
          {runningNow ? (
            <div className="row small"><span className="spinner" aria-hidden="true" />{run.booksChecked || run.booksLeft ? t('cleanup.runningBooks', { done: run.booksChecked, total }) : t('cleanup.running')}</div>
          ) : run.status === 'failed' ? (
            <div className="error" role="alert">{run.message ? t(run.message.key as MessageKey, run.message.vars) : t('serverError.generic')}</div>
          ) : (
            <div className="small">
              {suggestions.length ? t('cleanup.done', { count: suggestions.length }) : t('cleanup.nothing')}
              {run.usedAi ? ` ${t('cleanup.usedAi')}` : ''}
              {run.booksLeft > 0 ? ` ${t('cleanup.booksLeft', { count: run.booksLeft })}` : ''}
            </div>
          )}
        </div>
      )}

      {!runningNow && suggestions.length > 0 && (
        <div className="row wrap" style={{ gap: 12, maxWidth: 820 }}>
          <button className="btn" onClick={() => confirm(t('cleanup.applyAllConfirm')) && applyAll.mutate()} disabled={applyAll.isPending}>
            <Icon name="check" size={16} /> {t('cleanup.applyAll', { count: suggestions.length })}
          </button>
          <span className="xs muted grow">{t('cleanup.dismissHint')}</span>
          <ErrorText error={applyAll.error} />
        </div>
      )}

      {groups.map((g) => (
        <section key={g.kind} className="stack" style={{ gap: 12, maxWidth: 820 }}>
          <h2 className="eyebrow" style={{ margin: 0 }}>{t(`cleanup.section.${g.kind}`)} · {g.items.length}</h2>
          {g.items.map((s) => s.kind === 'book'
            ? <BookCard key={s.id} s={s} libraryId={libraryId} onState={onState} />
            : <NameCard key={s.id} s={s} libraryId={libraryId} onState={onState} />)}
        </section>
      ))}
    </>
  );
}
