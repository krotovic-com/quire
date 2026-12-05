import { useMemo } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { HighlightWithBook } from '@quire/shared';
import { HIGHLIGHT_COLORS, compareCfi, languageName } from '@quire/shared';
import { api, highlightsExportUrl } from '../lib/api';
import { Icon } from '../components/Icon';

function Highlights() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['highlights'], queryFn: api.allHighlights });
  const del = useMutation({ mutationFn: api.deleteHighlight, onSuccess: () => qc.invalidateQueries({ queryKey: ['highlights'] }) });
  const books = useMemo(() => {
    const m = new Map<string, { title: string; authors: string[]; items: HighlightWithBook[] }>();
    for (const h of q.data ?? []) {
      const e = m.get(h.bookId) ?? { title: h.bookTitle ?? 'Untitled', authors: h.bookAuthors, items: [] };
      e.items.push(h);
      m.set(h.bookId, e);
    }
    for (const e of m.values()) e.items.sort((a, b) => compareCfi(a.cfi, b.cfi));
    return [...m.entries()];
  }, [q.data]);
  if (q.data?.length === 0) return <div className="empty"><Icon name="highlight" size={32} />No highlights yet. Select text in the reader to highlight it and add a note.</div>;
  return (
    <div className="stack" style={{ gap: 20 }}>
      {books.map(([bookId, b]) => (
        <div key={bookId} className="card stack" style={{ padding: 20, gap: 10 }}>
          <div className="row wrap">
            <div className="grow">
              <Link to={`/book/${bookId}`} style={{ fontWeight: 600, color: 'var(--ink)' }}>{b.title}</Link>
              {b.authors.length > 0 && <div className="xs muted">{b.authors.join(', ')}</div>}
            </div>
            <span className="xs muted">{b.items.length} {b.items.length === 1 ? 'highlight' : 'highlights'}</span>
            <a className="btn sm ghost" href={highlightsExportUrl(bookId)} download><Icon name="download" size={14} /> Markdown</a>
          </div>
          {b.items.map((h) => (
            <div key={h.id} className="row" style={{ alignItems: 'flex-start' }}>
              <Link to={`/read/${bookId}?cfi=${encodeURIComponent(h.cfi)}`} className="hl-item grow" style={{ borderLeftColor: HIGHLIGHT_COLORS[h.color].swatch, textDecoration: 'none' }}>
                <span className="hl-text">{h.text}</span>
                {h.note && <span className="hl-note">{h.note}</span>}
                <span className="xs muted">{[h.chapter, h.percent != null ? `${Math.round(h.percent * 100)}%` : null].filter(Boolean).join(' · ')}</span>
              </Link>
              <button className="icon-btn sm plain" aria-label="Delete highlight" onClick={() => confirm('Delete this highlight?') && del.mutate(h.id)}><Icon name="trash" size={16} /></button>
            </div>
          ))}
        </div>
      ))}
    </div>
  );
}

function Words() {
  const qc = useQueryClient();
  const words = useQuery({ queryKey: ['words'], queryFn: api.words });
  const del = useMutation({ mutationFn: api.deleteWord, onSuccess: () => qc.invalidateQueries({ queryKey: ['words'] }) });
  if (words.data?.length === 0) return <div className="empty"><Icon name="list" size={32} />No saved words yet. Long-press a word in the reader and choose “Save to word list”.</div>;
  return (
    <div className="card" style={{ padding: '4px 20px' }}>
      {words.data?.map((w) => (
        <div key={w.id} className="queue-row">
          <div className="grow">
            <div><strong>{w.word}</strong> <span className="xs muted">{languageName(w.language)}</span></div>
            {w.translation && <div className="small">{w.translation}</div>}
            {w.sentence && <div className="xs muted" style={{ fontStyle: 'italic' }}>“{w.sentence}”</div>}
          </div>
          <button className="icon-btn sm plain" aria-label={`Delete ${w.word}`} onClick={() => del.mutate(w.id)}><Icon name="trash" size={16} /></button>
        </div>
      ))}
    </div>
  );
}

export function WordsPage() {
  const [params, setParams] = useSearchParams();
  const tab = params.get('tab') === 'words' ? 'words' : 'highlights';
  return (
    <>
      <h1 className="display">Highlights & words</h1>
      <p className="muted" style={{ margin: 0 }}>Everything you marked while reading. Private to you, even in shared libraries.</p>
      <div className="tabs" role="tablist">
        <button role="tab" aria-selected={tab === 'highlights'} onClick={() => setParams({})}>Highlights</button>
        <button role="tab" aria-selected={tab === 'words'} onClick={() => setParams({ tab: 'words' })}>Word list</button>
      </div>
      {tab === 'highlights' ? <Highlights /> : <Words />}
    </>
  );
}
