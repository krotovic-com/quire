import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import type { Book, BookGroup, GroupBy } from '@quire/shared';
import { can } from '@quire/shared';
import { api, type BookQuery } from '../lib/api';
import { useIsMobile, useLibraries, useLocalStorage, useMe } from '../lib/hooks';
import { Cover } from '../components/Cover';
import { Icon } from '../components/Icon';
import { Avatar, Dialog } from '../components/ui';
import { LibrarySettings, ShareContent } from '../components/SharePanel';
import { NewLibraryDialog } from '../components/Shell';
import { displayLanguage, useI18n, useT, type T } from '../lib/i18n';

function subline(t: T, b: Book): string {
  const p = b.progress?.percent ?? 0;
  if (p >= 0.99) return t('status.finished');
  if (p > 0) return t('book.readingPercent', { percent: Math.round(p * 100) });
  if (b.kind === 'comic') return `${t('book.comic')}${b.metadata.seriesIndex ? ` · #${b.metadata.seriesIndex}` : b.metadata.publishedYear ? ` · ${b.metadata.publishedYear}` : ''}`;
  return b.metadata.authors?.[0] ?? t('status.unread');
}

export function BookTile({ book, inSeries = false }: { book: Book; inSeries?: boolean }) {
  const t = useT();
  const sub = inSeries && book.metadata.seriesIndex && !((book.progress?.percent ?? 0) > 0) ? `#${book.metadata.seriesIndex}${book.kind === 'book' && book.metadata.authors?.[0] ? ` · ${book.metadata.authors[0]}` : ''}` : subline(t, book);
  return (
    <Link to={`/book/${book.id}`} className="tile">
      <Cover book={book} />
      <div className="bar" aria-hidden="true"><div style={{ width: `${Math.round((book.progress?.percent ?? 0) * 100)}%` }} /></div>
      <div className="title">{book.metadata.title ?? book.fileName}</div>
      <div className="sub">{sub}</div>
    </Link>
  );
}

/** Authors sort by surname ("Terry Pratchett" under P), series by name; books without one go last. */
function sortGroups(groups: BookGroup[], by: GroupBy, lang: string): BookGroup[] {
  const coll = new Intl.Collator(lang, { sensitivity: 'base', numeric: true });
  const key = (n: string) => (by === 'author' ? `${n.trim().split(/\s+/).at(-1)} ${n}` : n.replace(/^(the|a|an)\s+/i, ''));
  return [...groups].sort((a, b) => (a.name === null ? 1 : b.name === null ? -1 : coll.compare(key(a.name), key(b.name))));
}

/** Link to the books of one author or series, in the current library. */
export function groupHref(libraryId: string | undefined, by: GroupBy, name: string | null): string {
  const p = new URLSearchParams(name === null ? { without: by } : { [by]: name });
  return `${libraryId ? `/library/${libraryId}` : '/'}?${p}`;
}

function GroupTile({ group, by, libraryId }: { group: BookGroup; by: GroupBy; libraryId?: string }) {
  const t = useT();
  const name = group.name ?? t(by === 'author' ? 'group.noAuthor' : 'group.noSeries');
  return (
    <Link to={groupHref(libraryId, by, group.name)} className="tile group-tile">
      <div className="stack-covers">
        {group.books.map((b) => <Cover key={b.id} book={b} />)}
      </div>
      <div className="title">{name}</div>
      <div className="sub">{group.finished > 0 ? t('group.finishedOf', { finished: group.finished, count: group.count }) : t('library.titles', { count: group.count })}</div>
    </Link>
  );
}

export function LibraryPage() {
  const { t, lang } = useI18n();
  const { libraryId } = useParams();
  const libs = useLibraries();
  const me = useMe();
  const isMobile = useIsMobile();
  const nav = useNavigate();
  const library = libs.data?.find((l) => l.id === libraryId);
  const [q, setQ] = useState('');
  const [debounced, setDebounced] = useState('');
  const [filters, setFilters] = useLocalStorage<Omit<BookQuery, 'libraryId' | 'q' | 'author' | 'series' | 'without'> & { groupBy?: GroupBy }>('quire.filters', { sort: 'added' });
  const [params] = useSearchParams();
  const without = params.get('without');
  const openGroup: { by: GroupBy; name: string | null } | null =
    params.has('author') ? { by: 'author', name: params.get('author') } : params.has('series') ? { by: 'series', name: params.get('series') }
      : without === 'author' || without === 'series' ? { by: without, name: null } : null;
  const groupBy = openGroup ? undefined : filters.groupBy;
  const [sheet, setSheet] = useState<null | 'share' | 'libs' | 'settings' | 'new'>(null);
  const [shareOpen, setShareOpen] = useState(false);

  useEffect(() => { const h = setTimeout(() => setDebounced(q), 250); return () => clearTimeout(h); }, [q]);
  useEffect(() => { setShareOpen(false); setSheet(null); }, [libraryId]);

  const { groupBy: _groupBy, ...listFilters } = filters;
  const query: BookQuery = {
    ...listFilters, libraryId, q: debounced || undefined,
    ...(openGroup ? (openGroup.name === null ? { without: openGroup.by } : { [openGroup.by]: openGroup.name }) : {}),
  };
  const books = useQuery({ queryKey: ['books', query], queryFn: () => api.books(query), placeholderData: (p) => p, enabled: !groupBy });
  const groups = useQuery({ queryKey: ['books', 'groups', groupBy, query], queryFn: () => api.bookGroups(groupBy!, query), placeholderData: (p) => p, enabled: !!groupBy });
  const sortedGroups = useMemo(() => (groups.data && groupBy ? sortGroups(groups.data.groups, groupBy, lang) : []), [groups.data, groupBy, lang]);
  const members = useQuery({ queryKey: ['members', libraryId], queryFn: () => api.members(libraryId!), enabled: !!library });
  const continueReading = useMemo(() => books.data?.items.filter((b) => (b.progress?.percent ?? 0) > 0 && (b.progress?.percent ?? 0) < 0.99)
    .sort((a, b) => (b.progress!.updatedAt).localeCompare(a.progress!.updatedAt))[0], [books.data]);

  if (libraryId && libs.data && !library) return <div className="empty">{t('library.missing')} <Link to="/">{t('library.backToAll')}</Link></div>;

  const libraryTitle = library?.name ?? t('nav.allBooks');
  const title = openGroup ? (openGroup.name ?? t(openGroup.by === 'author' ? 'group.noAuthor' : 'group.noSeries')) : libraryTitle;
  const listed = groupBy ? groups.data : books.data;
  const countText = !listed ? '…' : groupBy
    ? `${t(groupBy === 'author' ? 'group.groupsAuthors' : 'group.groupsSeries', { count: sortedGroups.filter((g) => g.name !== null).length })} · ${t('library.titles', { count: listed.total })}`
    : t('library.titles', { count: listed.total });
  const backHref = `${libraryId ? `/library/${libraryId}` : '/'}`;
  const shared = (library?.memberCount ?? 1) > 1;
  const set = (patch: Partial<typeof filters>) => setFilters({ ...filters, ...patch });
  const canUpload = !library || library.role !== 'reader';

  const openShare = () => (isMobile ? setSheet('share') : setShareOpen(!shareOpen));

  return (
    <>
      <div className="topbar">
        <label className="search grow" style={{ flexBasis: 280 }}>
          <Icon name="search" />
          <span className="sr-only">{t('common.search')}</span>
          <input type="search" placeholder={t('library.searchPlaceholder')} value={q} onChange={(e) => setQ(e.target.value)} />
        </label>
        {canUpload && <Link className="btn primary hide-mobile" to={`/upload${libraryId ? `?library=${libraryId}` : ''}`}><Icon name="upload" /> {t('nav.upload')}</Link>}
        {me.data && <Link to="/settings" className="hide-mobile" aria-label={t('nav.account')}><Avatar id={me.data.id} name={me.data.displayName} /></Link>}
      </div>

      <div className="row wrap" style={{ justifyContent: 'space-between', alignItems: 'end', gap: 16 }}>
        <div className="stack" style={{ gap: 6 }}>
          {openGroup && (
            <nav className="row small muted" aria-label={t('common.breadcrumb')}>
              <Link to={backHref}>{libraryTitle}</Link><span>/</span>
              <Link to={backHref} onClick={() => setFilters({ ...filters, groupBy: openGroup.by })}>{t(openGroup.by === 'author' ? 'group.allAuthors' : 'group.allSeries')}</Link>
            </nav>
          )}
          <button className="row" style={{ background: 'none', border: 0, padding: 0, textAlign: 'left' }} onClick={() => isMobile && setSheet('libs')} aria-haspopup={isMobile ? 'dialog' : undefined}>
            <h1 className="display">{title}</h1>
            {isMobile && <Icon name="down" />}
          </button>
          <div className="row small muted">
            {library && members.data && (
              <div className="avatars">{members.data.slice(0, 4).map((m) => <Avatar key={m.userId} id={m.userId} name={m.displayName} size="sm" />)}</div>
            )}
            <span>{library ? `${shared ? t('library.sharedWith', { count: library.memberCount - 1 }) : t('library.onlyYou')} · ` : ''}{countText}</span>
            {library && <button className="btn sm" onClick={openShare}><Icon name="share" size={15} /> {t('share.share')}</button>}
            {library && library.role !== 'reader' && can(me.data, 'library.cleanup') && <Link className="btn sm" to={`/library/${library.id}/cleanup`}><Icon name="sparkle" size={15} /> {t('cleanup.button')}</Link>}
            {library?.role === 'owner' && <button className="icon-btn sm" aria-label={t('library.settings')} onClick={() => setSheet('settings')}><Icon name="more" /></button>}
          </div>
        </div>
        <div className="row wrap chips-scroll" style={{ gap: 8 }}>
          {([['filter.all', undefined], ['filter.books', 'book'], ['filter.comics', 'comic']] as const).map(([label, kind]) => (
            <button key={label} className="chip" aria-pressed={filters.kind === kind} onClick={() => set({ kind })}>{t(label)}</button>
          ))}
          <select className="chip" aria-label={t('filter.status')} value={filters.status ?? ''} onChange={(e) => set({ status: (e.target.value || undefined) as BookQuery['status'] })}>
            <option value="">{t('filter.anyStatus')}</option><option value="unread">{t('status.unread')}</option><option value="reading">{t('status.reading')}</option><option value="finished">{t('status.finished')}</option>
          </select>
          <select className="chip" aria-label={t('filter.language')} value={filters.language ?? ''} onChange={(e) => set({ language: e.target.value || undefined })}>
            <option value="">{t('filter.anyLanguage')}</option>
            {books.data?.languages.map((l) => <option key={l} value={l}>{displayLanguage(l, lang)}</option>)}
          </select>
          {!openGroup && (
            <select className="chip" aria-label={t('group.label')} value={filters.groupBy ?? ''} onChange={(e) => set({ groupBy: (e.target.value || undefined) as GroupBy | undefined })}>
              <option value="">{t('group.none')}</option><option value="author">{t('group.author')}</option><option value="series">{t('group.series')}</option>
            </select>
          )}
          {!groupBy && openGroup?.by !== 'series' && <select className="chip" aria-label={t('filter.sort')} value={filters.sort ?? 'added'} onChange={(e) => set({ sort: e.target.value as BookQuery['sort'] })}>
            <option value="added">{t('sort.added')}</option><option value="recent">{t('sort.recent')}</option><option value="title">{t('sort.title')}</option><option value="author">{t('sort.author')}</option>
          </select>}
        </div>
      </div>

      {isMobile && continueReading && (
        <Link to={`/read/${continueReading.id}`} className="card row" style={{ padding: 12, color: 'var(--ink)' }}>
          <div style={{ width: 44 }}><Cover book={continueReading} badge={false} /></div>
          <div className="grow">
            <div className="eyebrow">{t('nav.continueReading')}</div>
            <div style={{ fontWeight: 600 }} className="ellipsis">{continueReading.metadata.title}</div>
            <div className="bar" style={{ marginTop: 6 }}><div style={{ width: `${Math.round(continueReading.progress!.percent * 100)}%` }} /></div>
          </div>
          <span className="small muted">{Math.round(continueReading.progress!.percent * 100)}%</span>
        </Link>
      )}

      <div className="layout-side">
        <div className="primary">
          {listed && listed.total === 0 ? (
            <div className="empty">
              <Icon name="book" size={32} />
              <div>{debounced || filters.kind || filters.status || filters.language ? t('library.noMatches') : t('library.empty')}</div>
              {canUpload && !debounced && <Link className="btn primary" to={`/upload${libraryId ? `?library=${libraryId}` : ''}`}><Icon name="upload" /> {t('library.uploadCta')}</Link>}
            </div>
          ) : (
            groupBy
              ? <div className="grid">{sortedGroups.map((g) => <GroupTile key={g.name ?? ''} group={g} by={groupBy} libraryId={libraryId} />)}</div>
              : <div className="grid">{books.data?.items.map((b) => <BookTile key={b.id} book={b} inSeries={openGroup?.by === 'series'} />)}</div>
          )}
        </div>
        {library && shareOpen && !isMobile && (
          <aside className="panel" aria-label={t('share.panelLabel')}>
            <div className="sheet-head"><h2 style={{ fontSize: 18 }}>{t('share.title', { library: library.name })}</h2><button className="icon-btn sm" aria-label={t('common.close')} onClick={() => setShareOpen(false)}><Icon name="close" size={16} /></button></div>
            <ShareContent library={library} />
          </aside>
        )}
      </div>

      {sheet === 'share' && library && <Dialog title={t('share.title', { library: library.name })} onClose={() => setSheet(null)}><ShareContent library={library} /></Dialog>}
      {sheet === 'settings' && library && <Dialog title={t('library.settings')} onClose={() => setSheet(null)}><LibrarySettings library={library} onDone={() => setSheet(null)} /></Dialog>}
      {sheet === 'libs' && (
        <Dialog title={t('nav.libraries')} onClose={() => setSheet(null)}>
          <div className="nav">
            <button className="navlink" onClick={() => { nav('/'); setSheet(null); }}><Icon name="library" /> {t('nav.allBooks')}</button>
            {libs.data?.map((l) => (
              <button key={l.id} className="navlink" style={{ background: l.id === libraryId ? 'var(--indigo-soft)' : undefined }} onClick={() => { nav(`/library/${l.id}`); setSheet(null); }}>
                <span className="swatch" style={{ background: l.color }} /><span className="grow">{l.name}</span><span className="xs muted">{l.memberCount > 1 ? t('library.shared') : l.bookCount}</span>
              </button>
            ))}
            <button className="navlink" onClick={() => setSheet('new')}><Icon name="plus" /> {t('library.new')}</button>
            <button className="navlink" onClick={() => { nav('/words'); setSheet(null); }}><Icon name="highlight" /> {t('nav.highlightsWords')}</button>
          </div>
        </Dialog>
      )}
      {sheet === 'new' && <NewLibraryDialog onClose={() => setSheet(null)} />}
    </>
  );
}
