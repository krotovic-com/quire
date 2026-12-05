import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import type { Book } from '@quire/shared';
import { languageName } from '@quire/shared';
import { api, type BookQuery } from '../lib/api';
import { useIsMobile, useLibraries, useLocalStorage, useMe } from '../lib/hooks';
import { Cover } from '../components/Cover';
import { Icon } from '../components/Icon';
import { Avatar, Dialog } from '../components/ui';
import { LibrarySettings, ShareContent } from '../components/SharePanel';
import { NewLibraryDialog } from '../components/Shell';

function subline(b: Book): string {
  const p = b.progress?.percent ?? 0;
  if (p >= 0.99) return 'Finished';
  if (p > 0) return `Reading · ${Math.round(p * 100)}%`;
  if (b.kind === 'comic') return `Comic${b.metadata.seriesIndex ? ` · #${b.metadata.seriesIndex}` : b.metadata.publishedYear ? ` · ${b.metadata.publishedYear}` : ''}`;
  return b.metadata.authors?.[0] ?? 'Unread';
}

export function BookTile({ book }: { book: Book }) {
  return (
    <Link to={`/book/${book.id}`} className="tile">
      <Cover book={book} />
      <div className="bar" aria-hidden="true"><div style={{ width: `${Math.round((book.progress?.percent ?? 0) * 100)}%` }} /></div>
      <div className="title">{book.metadata.title ?? book.fileName}</div>
      <div className="sub">{subline(book)}</div>
    </Link>
  );
}

export function LibraryPage() {
  const { libraryId } = useParams();
  const libs = useLibraries();
  const me = useMe();
  const isMobile = useIsMobile();
  const nav = useNavigate();
  const library = libs.data?.find((l) => l.id === libraryId);
  const [q, setQ] = useState('');
  const [debounced, setDebounced] = useState('');
  const [filters, setFilters] = useLocalStorage<Omit<BookQuery, 'libraryId' | 'q'>>('quire.filters', { sort: 'added' });
  const [sheet, setSheet] = useState<null | 'share' | 'libs' | 'settings' | 'new'>(null);
  const [shareOpen, setShareOpen] = useState(false);

  useEffect(() => { const t = setTimeout(() => setDebounced(q), 250); return () => clearTimeout(t); }, [q]);
  useEffect(() => { setShareOpen(false); setSheet(null); }, [libraryId]);

  const query: BookQuery = { ...filters, libraryId, q: debounced || undefined };
  const books = useQuery({ queryKey: ['books', query], queryFn: () => api.books(query), placeholderData: (p) => p });
  const members = useQuery({ queryKey: ['members', libraryId], queryFn: () => api.members(libraryId!), enabled: !!library });
  const continueReading = useMemo(() => books.data?.items.filter((b) => (b.progress?.percent ?? 0) > 0 && (b.progress?.percent ?? 0) < 0.99)
    .sort((a, b) => (b.progress!.updatedAt).localeCompare(a.progress!.updatedAt))[0], [books.data]);

  if (libraryId && libs.data && !library) return <div className="empty">This library doesn't exist or you no longer have access. <Link to="/">Back to all books</Link></div>;

  const title = library?.name ?? 'All books';
  const shared = (library?.memberCount ?? 1) > 1;
  const set = (patch: Partial<typeof filters>) => setFilters({ ...filters, ...patch });
  const canUpload = !library || library.role !== 'reader';

  const openShare = () => (isMobile ? setSheet('share') : setShareOpen(!shareOpen));

  return (
    <>
      <div className="topbar">
        <label className="search grow" style={{ flexBasis: 280 }}>
          <Icon name="search" />
          <span className="sr-only">Search</span>
          <input type="search" placeholder="Search title, author, series, tag…" value={q} onChange={(e) => setQ(e.target.value)} />
        </label>
        {canUpload && <Link className="btn primary hide-mobile" to={`/upload${libraryId ? `?library=${libraryId}` : ''}`}><Icon name="upload" /> Upload</Link>}
        {me.data && <Link to="/settings" className="hide-mobile" aria-label="Your account"><Avatar id={me.data.id} name={me.data.displayName} /></Link>}
      </div>

      <div className="row wrap" style={{ justifyContent: 'space-between', alignItems: 'end', gap: 16 }}>
        <div className="stack" style={{ gap: 6 }}>
          <button className="row" style={{ background: 'none', border: 0, padding: 0, textAlign: 'left' }} onClick={() => isMobile && setSheet('libs')} aria-haspopup={isMobile ? 'dialog' : undefined}>
            <h1 className="display">{title}</h1>
            {isMobile && <Icon name="down" />}
          </button>
          <div className="row small muted">
            {library && members.data && (
              <div className="avatars">{members.data.slice(0, 4).map((m) => <Avatar key={m.userId} id={m.userId} name={m.displayName} size="sm" />)}</div>
            )}
            <span>{library ? (shared ? `Shared with ${library.memberCount - 1} ${library.memberCount === 2 ? 'person' : 'people'} · ` : 'Only you · ') : ''}{books.data?.total ?? '…'} titles</span>
            {library && <button className="btn sm" onClick={openShare}><Icon name="share" size={15} /> Share</button>}
            {library?.role === 'owner' && <button className="icon-btn sm" aria-label="Library settings" onClick={() => setSheet('settings')}><Icon name="more" /></button>}
          </div>
        </div>
        <div className="row wrap chips-scroll" style={{ gap: 8 }}>
          {([['All', undefined], ['Books', 'book'], ['Comics', 'comic']] as const).map(([label, kind]) => (
            <button key={label} className="chip" aria-pressed={filters.kind === kind} onClick={() => set({ kind })}>{label}</button>
          ))}
          <select className="chip" aria-label="Reading status" value={filters.status ?? ''} onChange={(e) => set({ status: (e.target.value || undefined) as BookQuery['status'] })}>
            <option value="">Any status</option><option value="unread">Unread</option><option value="reading">Reading</option><option value="finished">Finished</option>
          </select>
          <select className="chip" aria-label="Language" value={filters.language ?? ''} onChange={(e) => set({ language: e.target.value || undefined })}>
            <option value="">Language: Any</option>
            {books.data?.languages.map((l) => <option key={l} value={l}>{languageName(l)}</option>)}
          </select>
          <select className="chip" aria-label="Sort" value={filters.sort ?? 'added'} onChange={(e) => set({ sort: e.target.value as BookQuery['sort'] })}>
            <option value="added">Sort: Recently added</option><option value="recent">Sort: Recently read</option><option value="title">Sort: Title</option><option value="author">Sort: Author</option>
          </select>
        </div>
      </div>

      {isMobile && continueReading && (
        <Link to={`/read/${continueReading.id}`} className="card row" style={{ padding: 12, color: 'var(--ink)' }}>
          <div style={{ width: 44 }}><Cover book={continueReading} badge={false} /></div>
          <div className="grow">
            <div className="eyebrow">Continue reading</div>
            <div style={{ fontWeight: 600 }} className="ellipsis">{continueReading.metadata.title}</div>
            <div className="bar" style={{ marginTop: 6 }}><div style={{ width: `${Math.round(continueReading.progress!.percent * 100)}%` }} /></div>
          </div>
          <span className="small muted">{Math.round(continueReading.progress!.percent * 100)}%</span>
        </Link>
      )}

      <div className="layout-side">
        <div className="primary">
          {books.data && books.data.items.length === 0 ? (
            <div className="empty">
              <Icon name="book" size={32} />
              <div>{debounced || filters.kind || filters.status || filters.language ? 'Nothing matches these filters.' : 'No books here yet.'}</div>
              {canUpload && !debounced && <Link className="btn primary" to={`/upload${libraryId ? `?library=${libraryId}` : ''}`}><Icon name="upload" /> Upload books or comics</Link>}
            </div>
          ) : (
            <div className="grid">{books.data?.items.map((b) => <BookTile key={b.id} book={b} />)}</div>
          )}
        </div>
        {library && shareOpen && !isMobile && (
          <aside className="panel" aria-label="Share library">
            <div className="sheet-head"><h2 style={{ fontSize: 18 }}>Share “{library.name}”</h2><button className="icon-btn sm" aria-label="Close" onClick={() => setShareOpen(false)}><Icon name="close" size={16} /></button></div>
            <ShareContent library={library} />
          </aside>
        )}
      </div>

      {sheet === 'share' && library && <Dialog title={`Share “${library.name}”`} onClose={() => setSheet(null)}><ShareContent library={library} /></Dialog>}
      {sheet === 'settings' && library && <Dialog title="Library settings" onClose={() => setSheet(null)}><LibrarySettings library={library} onDone={() => setSheet(null)} /></Dialog>}
      {sheet === 'libs' && (
        <Dialog title="Libraries" onClose={() => setSheet(null)}>
          <div className="nav">
            <button className="navlink" onClick={() => { nav('/'); setSheet(null); }}><Icon name="library" /> All books</button>
            {libs.data?.map((l) => (
              <button key={l.id} className="navlink" style={{ background: l.id === libraryId ? 'var(--indigo-soft)' : undefined }} onClick={() => { nav(`/library/${l.id}`); setSheet(null); }}>
                <span className="swatch" style={{ background: l.color }} /><span className="grow">{l.name}</span><span className="xs muted">{l.memberCount > 1 ? 'Shared' : l.bookCount}</span>
              </button>
            ))}
            <button className="navlink" onClick={() => setSheet('new')}><Icon name="plus" /> New library</button>
            <button className="navlink" onClick={() => { nav('/words'); setSheet(null); }}><Icon name="highlight" /> Highlights & words</button>
          </div>
        </Dialog>
      )}
      {sheet === 'new' && <NewLibraryDialog onClose={() => setSheet(null)} />}
    </>
  );
}
