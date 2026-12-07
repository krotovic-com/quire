import { useEffect, useMemo, useRef, useState } from 'react';
import type { Highlight, HighlightColor } from '@quire/shared';
import { HIGHLIGHT_COLORS } from '@quire/shared';
import { highlightsExportUrl } from '../lib/api';
import { Icon } from '../components/Icon';
import type { SearchHit } from './EpubView';
import { useT } from '../lib/i18n';

const COLORS = Object.keys(HIGHLIGHT_COLORS) as HighlightColor[];

/** A small floating card placed above (or below) a rectangle in the reader. */
function Floating({ anchor, mobile, width = 300, children, label }: { anchor: DOMRect; mobile: boolean; width?: number; children: React.ReactNode; label: string }) {
  const style: React.CSSProperties = mobile
    ? { position: 'fixed', left: 12, right: 12, bottom: 'calc(72px + env(safe-area-inset-bottom, 0px))' }
    : {
        position: 'fixed', width,
        left: Math.max(12, Math.min(window.innerWidth - width - 12, anchor.left + anchor.width / 2 - width / 2)),
        ...(anchor.top > 200 ? { bottom: window.innerHeight - anchor.top + 10 } : { top: anchor.bottom + 10 }),
      };
  return (
    <div role="dialog" aria-label={label} style={{ ...style, zIndex: 61, background: '#FFFFFF', color: '#15161A', borderRadius: 14, boxShadow: '0 16px 48px rgba(0,0,0,.32)', padding: 10, display: 'flex', flexDirection: 'column', gap: 8, fontFamily: 'var(--font-ui)' }}>
      {children}
    </div>
  );
}

function Swatches({ value, onPick }: { value?: HighlightColor; onPick: (c: HighlightColor) => void }) {
  const t = useT();
  return (
    <div className="row" style={{ gap: 6 }}>
      {COLORS.map((c) => (
        <button key={c} className="swatch-btn" aria-label={t('highlight.withColor', { color: t(`color.${c}`) })} aria-pressed={value === c}
          style={{ background: HIGHLIGHT_COLORS[c].swatch }} onClick={() => onPick(c)} />
      ))}
    </div>
  );
}

/** Shown when the reader selects text: pick a colour to highlight, add a note, look it up or copy it. */
export function SelectionMenu({ anchor, mobile, text, canLookUp, onHighlight, onNote, onLookUp, onCopy }: {
  anchor: DOMRect; mobile: boolean; text: string; canLookUp: boolean;
  onHighlight(c: HighlightColor): void; onNote(): void; onLookUp(): void; onCopy(): void;
}) {
  const t = useT();
  return (
    <Floating anchor={anchor} mobile={mobile} label={t('selection.label')} width={340}>
      <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
        <Swatches onPick={onHighlight} />
        <span style={{ width: 1, alignSelf: 'stretch', background: '#E3E2DD' }} />
        <button className="btn sm ghost" onClick={onNote}><Icon name="edit" size={14} /> {t('selection.note')}</button>
        {canLookUp && <button className="btn sm ghost" onClick={onLookUp}><Icon name="search" size={14} /> {t('selection.lookUp')}</button>}
        <button className="btn sm ghost" onClick={onCopy} aria-label={t('selection.copyLabel', { text: text.slice(0, 40) })}>{t('common.copy')}</button>
      </div>
    </Floating>
  );
}

/** Edit one highlight: colour, note, delete. */
export function HighlightEditor({ highlight, anchor, mobile, autoFocus, onChange, onDelete, onClose }: {
  highlight: Highlight; anchor: DOMRect; mobile: boolean; autoFocus?: boolean;
  onChange(patch: { color?: HighlightColor; note?: string | null }): void; onDelete(): void; onClose(): void;
}) {
  const t = useT();
  const [note, setNote] = useState(highlight.note ?? '');
  const [editing, setEditing] = useState(!!autoFocus || !!highlight.note);
  const ref = useRef<HTMLTextAreaElement>(null);
  useEffect(() => { setNote(highlight.note ?? ''); }, [highlight.id, highlight.note]);
  useEffect(() => { if (autoFocus) ref.current?.focus(); }, [autoFocus]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  const dirty = (highlight.note ?? '') !== note.trim();
  return (
    <>
      <div style={{ position: 'fixed', inset: 0, zIndex: 60 }} onClick={() => { if (dirty) onChange({ note: note.trim() || null }); onClose(); }} aria-hidden="true" />
      <Floating anchor={anchor} mobile={mobile} label={t('highlight.label')} width={340}>
        <div className="row" style={{ gap: 8 }}>
          <Swatches value={highlight.color} onPick={(c) => onChange({ color: c })} />
          <span className="grow" />
          {!editing && <button className="btn sm ghost" onClick={() => { setEditing(true); setTimeout(() => ref.current?.focus(), 0); }}><Icon name="edit" size={14} /> {t('selection.note')}</button>}
          <button className="icon-btn sm plain" aria-label={t('highlight.delete')} onClick={onDelete}><Icon name="trash" size={16} /></button>
        </div>
        {editing && (
          <>
            <textarea ref={ref} className="input" rows={3} placeholder={t('highlight.notePlaceholder')} value={note} onChange={(e) => setNote(e.target.value)}
              style={{ resize: 'vertical', minHeight: 72, fontSize: 14 }}
              onKeyDown={(e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { onChange({ note: note.trim() || null }); onClose(); } }} />
            <div className="row" style={{ justifyContent: 'flex-end', gap: 6 }}>
              <button className="btn sm" onClick={onClose}>{t('common.cancel')}</button>
              <button className="btn sm primary" disabled={!dirty} onClick={() => { onChange({ note: note.trim() || null }); onClose(); }}>{t('highlight.saveNote')}</button>
            </div>
          </>
        )}
      </Floating>
    </>
  );
}

/** All highlights in this book, in reading order. */
export function HighlightsPanel({ bookId, highlights, onGo }: { bookId: string; highlights: Highlight[]; onGo(h: Highlight): void }) {
  const t = useT();
  const [filter, setFilter] = useState<'all' | 'notes'>('all');
  const shown = filter === 'notes' ? highlights.filter((h) => h.note) : highlights;
  if (!highlights.length) {
    return <div className="small muted">{t('highlight.emptyBook')}</div>;
  }
  let chapter: string | null | undefined;
  return (
    <div className="stack" style={{ gap: 10 }}>
      <div className="row" style={{ gap: 6 }}>
        <button className="chip pick" aria-pressed={filter === 'all'} onClick={() => setFilter('all')}>{t('highlight.filterAll', { count: highlights.length })}</button>
        <button className="chip pick" aria-pressed={filter === 'notes'} onClick={() => setFilter('notes')}>{t('highlight.filterNotes', { count: highlights.filter((h) => h.note).length })}</button>
        <span className="grow" />
        <a className="btn sm ghost" href={highlightsExportUrl(bookId)} download><Icon name="download" size={14} /> {t('highlight.export')}</a>
      </div>
      {shown.map((h) => {
        const head = h.chapter !== chapter ? (chapter = h.chapter) : undefined;
        return (
          <div key={h.id} className="stack" style={{ gap: 4 }}>
            {head && <div className="xs muted" style={{ textTransform: 'uppercase', letterSpacing: '.06em', marginTop: 6 }}>{head}</div>}
            <button className="hl-item" onClick={() => onGo(h)} style={{ borderLeftColor: HIGHLIGHT_COLORS[h.color].swatch }}>
              <span className="hl-text">{h.text}</span>
              {h.note && <span className="hl-note">{h.note}</span>}
              {h.percent != null && <span className="xs muted">{Math.round(h.percent * 100)}%</span>}
            </button>
          </div>
        );
      })}
    </div>
  );
}

function Excerpt({ text, query }: { text: string; query: string }) {
  const i = text.toLowerCase().indexOf(query.toLowerCase());
  if (i < 0 || !query) return <>{text}</>;
  return <>{i > 0 && '…'}{text.slice(0, i).replace(/^\S*\s/, '')}<mark>{text.slice(i, i + query.length)}</mark>{text.slice(i + query.length)}{/[.!?…"”]$/.test(text) ? '' : '…'}</>;
}

/** Search inside the book; results grouped by chapter. */
export function SearchPanel({ run, chapterOf, onGo, initial = '' }: {
  run(q: string, signal: { cancelled: boolean }, onProgress: (d: number) => void): Promise<SearchHit[]>;
  chapterOf(href: string): string | null;
  onGo(hit: SearchHit, index: number, all: SearchHit[]): void;
  initial?: string;
}) {
  const t = useT();
  const [q, setQ] = useState(initial);
  const [state, setState] = useState<{ query: string; hits: SearchHit[]; progress: number; done: boolean } | null>(null);
  const signal = useRef({ cancelled: false });
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => { input.current?.focus(); return () => { signal.current.cancelled = true; }; }, []);

  const go = async (query: string) => {
    signal.current.cancelled = true;
    const s = { cancelled: false };
    signal.current = s;
    if (query.trim().length < 2) { setState(null); return; }
    setState({ query, hits: [], progress: 0, done: false });
    const hits = await run(query, s, (d) => !s.cancelled && setState((p) => (p ? { ...p, progress: d } : p)));
    if (!s.cancelled) setState({ query, hits, progress: 1, done: true });
  };

  const groups = useMemo(() => {
    const out: { chapter: string | null; items: { hit: SearchHit; i: number }[] }[] = [];
    state?.hits.forEach((hit, i) => {
      const chapter = chapterOf(hit.href);
      const last = out[out.length - 1];
      if (last && last.chapter === chapter) last.items.push({ hit, i });
      else out.push({ chapter, items: [{ hit, i }] });
    });
    return out;
  }, [state?.hits, chapterOf]);

  return (
    <div className="stack" style={{ gap: 10 }}>
      <form onSubmit={(e) => { e.preventDefault(); void go(q); }} className="search" role="search">
        <Icon name="search" />
        <input ref={input} type="search" placeholder={t('search.placeholder')} aria-label={t('search.placeholder')} value={q} onChange={(e) => setQ(e.target.value)} />
      </form>
      {state && !state.done && <div className="xs muted">{t('search.progress', { percent: Math.round(state.progress * 100) })}</div>}
      {state?.done && <div className="xs muted">{state.hits.length === 0 ? t('search.none', { query: state.query }) : state.hits.length >= 500 ? t('search.many') : t('search.count', { count: state.hits.length })}</div>}
      {groups.map((g, gi) => (
        <div key={gi} className="stack" style={{ gap: 2 }}>
          {g.chapter && <div className="xs muted" style={{ textTransform: 'uppercase', letterSpacing: '.06em', marginTop: 4 }}>{g.chapter}</div>}
          {g.items.map(({ hit, i }) => (
            <button key={i} className="hl-item search-hit" onClick={() => onGo(hit, i, state!.hits)}>
              <span className="small"><Excerpt text={hit.excerpt} query={state!.query} /></span>
            </button>
          ))}
        </div>
      ))}
    </div>
  );
}
