import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { EpubCFI, type NavItem } from 'epubjs';
import type { Highlight, HighlightColor, Preset, PresetSettings } from '@quire/shared';
import { DEFAULT_PRESETS, THEME_COLORS, languageName } from '@quire/shared';
import { api, fileUrl } from '../lib/api';
import { useIsMobile, usePresets, useSettings } from '../lib/hooks';
import { Icon } from '../components/Icon';
import { Dialog, useToast } from '../components/ui';
import { EpubView, type EpubHandle, type Relocation, type SearchHit, type TextSelection } from './EpubView';
import { HighlightEditor, HighlightsPanel, SearchPanel, SelectionMenu } from './Annotations';
import { ComicView, type ComicHandle } from './ComicView';
import { Formatting } from './Formatting';
import { Lookup } from './Lookup';
import type { WordHit } from './textAt';

const same = (a: PresetSettings, b: PresetSettings) => JSON.stringify(a) === JSON.stringify(b);

function flatToc(items: NavItem[], depth = 0): { label: string; href: string; depth: number }[] {
  return items.flatMap((i) => [{ label: i.label.trim(), href: i.href, depth }, ...flatToc(i.subitems ?? [], depth + 1)]);
}

async function loadBookFile(id: string): Promise<ArrayBuffer> {
  const res = await fetch(fileUrl(id), { credentials: 'same-origin' });
  if (!res.ok) throw new Error(`Could not download the book (${res.status})`);
  return res.arrayBuffer();
}

export default function ReaderPage() {
  const { id = '' } = useParams();
  const [params] = useSearchParams();
  const jumpTo = params.get('cfi');
  const nav = useNavigate();
  const qc = useQueryClient();
  const toast = useToast();
  const mobile = useIsMobile();
  const book = useQuery({ queryKey: ['book', id], queryFn: () => api.book(id) });
  const settings = useSettings();
  const presets = usePresets();
  const b = book.data;
  const isEpub = b?.format === 'epub';
  const isComic = b?.kind === 'comic';
  const file = useQuery({ queryKey: ['file', id], queryFn: () => loadBookFile(id), enabled: !!isEpub, staleTime: Infinity, gcTime: 60_000 });
  const pages = useQuery({ queryKey: ['pages', id], queryFn: () => api.pageCount(id), enabled: !!isComic });
  const highlightsQ = useQuery({ queryKey: ['highlights', id], queryFn: () => api.highlights(id), enabled: !!isEpub });
  // Reading order, by position in the book.
  const highlights = useMemo(() => {
    const cfi = new EpubCFI();
    return [...(highlightsQ.data ?? [])].sort((a, b) => { try { return cfi.compare(a.cfi, b.cfi); } catch { return (a.percent ?? 2) - (b.percent ?? 2); } });
  }, [highlightsQ.data]);
  const setHighlights = (f: (h: Highlight[]) => Highlight[]) => qc.setQueryData<Highlight[]>(['highlights', id], (old) => f(old ?? []));

  // Which preset applies: per-book override, else comics default, else default.
  const effectiveId = b ? b.presetId ?? (isComic ? settings.data?.comicsPresetId : null) ?? settings.data?.defaultPresetId ?? null : null;
  const [activeId, setActiveId] = useState<string | null>(null);
  const [draft, setDraft] = useState<PresetSettings | null>(null);
  useEffect(() => {
    if (!presets.data || !settings.data || !b || activeId) return;
    const p = presets.data.find((x) => x.id === effectiveId) ?? presets.data[0];
    setActiveId(p?.id ?? null);
    setDraft(p?.settings ?? DEFAULT_PRESETS[0]!.settings);
  }, [presets.data, settings.data, b, effectiveId, activeId]);
  const active = presets.data?.find((p) => p.id === activeId);

  const [chrome, setChrome] = useState(true);
  const [panel, setPanel] = useState<null | 'format' | 'toc' | 'search' | 'notes'>(null);
  const [selection, setSelection] = useState<TextSelection | null>(null);
  const [editing, setEditing] = useState<{ id: string; rect: DOMRect; autoFocus?: boolean } | null>(null);
  const [searchNav, setSearchNav] = useState<{ hits: SearchHit[]; index: number } | null>(null);
  const [toc, setToc] = useState<NavItem[]>([]);
  const [loc, setLoc] = useState<Relocation | null>(null);
  const [page, setPage] = useState<number | null>(null);
  const [lookup, setLookup] = useState<{ hit: WordHit & { cfi: string | null; sentenceCfi: string | null }; rect: DOMRect } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const epub = useRef<EpubHandle>(null);
  const comic = useRef<ComicHandle>(null);

  useEffect(() => {
    if (b && page === null && isComic) setPage(Math.max(0, Number(b.progress?.location ?? 0) || 0));
  }, [b, isComic, page]);

  // Save progress (debounced) — private to you.
  const saveTimer = useRef<number>(0);
  const saveProgress = useCallback((percent: number, location: string | null) => {
    window.clearTimeout(saveTimer.current);
    saveTimer.current = window.setTimeout(() => {
      void api.setProgress(id, percent, location).then(() => qc.invalidateQueries({ queryKey: ['books'] }));
    }, 800);
  }, [id, qc]);

  const onRelocate = useCallback((r: Relocation) => {
    setLoc((prev) => { if (prev && prev.cfi !== r.cfi) { setLookup(null); setSelection(null); setEditing(null); } return r; });
    if (r.percent !== null) saveProgress(r.atEnd ? 1 : r.percent, r.cfi);
  }, [saveProgress]);

  useEffect(() => {
    if (!isComic || page === null || !pages.data) return;
    saveProgress(pages.data.count <= 1 ? 1 : page / (pages.data.count - 1), String(page));
  }, [page, isComic, pages.data, saveProgress]);

  useEffect(() => () => window.clearTimeout(saveTimer.current), []);
  useEffect(() => { if (b?.format === 'pdf' && !b.progress) void api.setProgress(id, 0.01, null); }, [b, id]);

  const updatePreset = useMutation({
    mutationFn: () => api.updatePreset(activeId!, { settings: draft! }),
    onSuccess: (p) => { void qc.invalidateQueries({ queryKey: ['presets'] }); toast(`Updated “${p.name}” for all books`); },
  });
  const savePreset = useMutation({
    mutationFn: (name: string) => api.createPreset(name, draft!),
    onSuccess: (p) => { void qc.invalidateQueries({ queryKey: ['presets'] }); setActiveId(p.id); toast(`Saved “${p.name}”`); },
  });
  const useForBook = useMutation({
    mutationFn: async () => {
      let pid = activeId!;
      if (active && !same(active.settings, draft!)) pid = (await api.updatePreset(pid, { settings: draft! })).id;
      return api.setBookPreset(id, pid);
    },
    onSuccess: (bk) => { qc.setQueryData(['book', id], bk); void qc.invalidateQueries({ queryKey: ['presets'] }); toast('This book will open with this preset'); },
  });

  const chapterOf = useCallback((href: string) => {
    const base = href.split('#')[0]!;
    return flatToc(toc).find((t) => t.href.split('#')[0] === base || base.endsWith(t.href.split('#')[0]!))?.label ?? null;
  }, [toc]);

  const addHighlight = useMutation({
    mutationFn: (h: { cfi: string; text: string; color: HighlightColor; note?: string | null }) =>
      api.addHighlight(id, { ...h, chapter: loc ? chapterOf(loc.href) : null, percent: epub.current?.percentOf(h.cfi) ?? loc?.percent ?? null }),
    onSuccess: (h) => setHighlights((all) => [...all, h].sort((a, b) => (a.percent ?? 2) - (b.percent ?? 2))),
    onError: (e: Error) => toast(e.message),
  });
  const updateHighlight = useMutation({
    mutationFn: ({ hid, patch }: { hid: string; patch: { color?: HighlightColor; note?: string | null } }) => api.updateHighlight(hid, patch),
    onMutate: ({ hid, patch }) => setHighlights((all) => all.map((h) => (h.id === hid ? { ...h, ...patch } : h))),
    onSuccess: (h) => setHighlights((all) => all.map((x) => (x.id === h.id ? h : x))),
    onError: (e: Error) => { toast(e.message); void highlightsQ.refetch(); },
  });
  const deleteHighlight = useMutation({
    mutationFn: (hid: string) => api.deleteHighlight(hid),
    onMutate: (hid) => setHighlights((all) => all.filter((h) => h.id !== hid)),
    onSuccess: () => toast('Highlight removed'),
    onError: (e: Error) => { toast(e.message); void highlightsQ.refetch(); },
  });

  const highlightSelection = async (color: HighlightColor, withNote = false) => {
    const sel = selection;
    if (!sel) return;
    setSelection(null);
    epub.current?.clearSelection();
    const h = await addHighlight.mutateAsync({ cfi: sel.cfi, text: sel.text, color });
    if (withNote) setEditing({ id: h.id, rect: sel.rect, autoFocus: true });
  };

  const chapter = useMemo(() => {
    if (!loc) return null;
    const flat = flatToc(toc);
    const base = loc.href.split('#')[0];
    return flat.find((t) => t.href.split('#')[0] === base)?.label ?? null;
  }, [loc, toc]);

  const t = THEME_COLORS[draft?.theme ?? 'dark'];
  const percent = isComic ? (pages.data && page !== null ? (pages.data.count <= 1 ? 1 : page / (pages.data.count - 1)) : 0) : loc?.percent ?? b?.progress?.percent ?? 0;
  const minutesLeft = loc?.remainingLocations != null ? Math.round((loc.remainingLocations * 1600) / 1100) : null;
  const language = b?.metadata.language ?? 'en';

  if (book.error) return <div style={{ padding: 24 }} className="error">{(book.error as Error).message}</div>;
  if (!b || !draft || !presets.data) return <div style={{ height: '100%', background: t.page }} />;

  const barStyle: React.CSSProperties = { display: 'flex', alignItems: 'center', gap: 8, padding: '8px 12px', background: t.page, color: t.ink, transition: 'opacity .2s', opacity: chrome ? 1 : 0, pointerEvents: chrome ? 'auto' : 'none' };
  const btn: React.CSSProperties = { background: 'transparent', color: t.ink, borderColor: t.rule };

  const formatting = (
    <Formatting presets={presets.data} activeId={activeId} draft={draft} dirty={!!active && !same(active.settings, draft)} comic={!!isComic}
      busy={updatePreset.isPending || savePreset.isPending || useForBook.isPending}
      onPick={(p: Preset) => { setActiveId(p.id); setDraft(p.settings); }}
      onChange={(patch) => setDraft({ ...draft, ...patch })}
      onUpdate={() => updatePreset.mutate()}
      onSaveNew={() => { const n = prompt('Name for the new preset'); if (n?.trim()) savePreset.mutate(n.trim()); }}
      onUseForBook={() => useForBook.mutate()} />
  );

  const goToHit = (hit: SearchHit, index: number, all: SearchHit[]) => {
    setSearchNav({ hits: all, index });
    epub.current?.showHit(hit.cfi);
    if (mobile) setPanel(null);
  };
  const searchPanel = (
    <SearchPanel run={(q, sig, onProgress) => epub.current?.search(q, sig, onProgress) ?? Promise.resolve([])} chapterOf={chapterOf} onGo={goToHit} />
  );
  const notesPanel = (
    <HighlightsPanel bookId={id} highlights={highlights} onGo={(h) => { epub.current?.goTo(h.cfi); if (mobile) setPanel(null); }} />
  );
  const editingHighlight = editing ? highlights.find((h) => h.id === editing.id) : undefined;

  return (
    <div style={{ height: '100dvh', display: 'flex', flexDirection: 'column', background: t.page, color: t.ink }}>
      <header style={{ ...barStyle, borderBottom: `1px solid ${t.rule}`, paddingTop: 'calc(8px + env(safe-area-inset-top, 0px))' }}>
        <button className="icon-btn" style={btn} aria-label="Back" onClick={() => (history.length > 1 ? nav(-1) : nav(`/book/${id}`))}><Icon name="back" /></button>
        <div className="grow" style={{ minWidth: 0 }}>
          <div className="ellipsis" style={{ fontWeight: 600 }}>{b.metadata.title ?? b.fileName}</div>
          <div className="xs ellipsis" style={{ color: t.muted }}>
            {isComic ? `Page ${(page ?? 0) + 1} of ${pages.data?.count ?? '…'}` : chapter ?? ''}{!isComic && ` · ${languageName(language)}`}
          </div>
        </div>
        {isEpub && <button className="btn sm" style={btn} aria-label="Contents" aria-pressed={panel === 'toc'} onClick={() => setPanel(panel === 'toc' ? null : 'toc')}><Icon name="toc" size={16} /><span className="hide-mobile">Contents</span></button>}
        {isEpub && <button className="btn sm" style={btn} aria-label="Search in book" aria-pressed={panel === 'search'} onClick={() => setPanel(panel === 'search' ? null : 'search')}><Icon name="search" size={16} /><span className="hide-mobile">Search</span></button>}
        {isEpub && <button className="btn sm" style={btn} aria-label="Highlights and notes" aria-pressed={panel === 'notes'} onClick={() => setPanel(panel === 'notes' ? null : 'notes')}><Icon name="highlight" size={16} /><span className="hide-mobile">Notes{highlights.length ? ` · ${highlights.length}` : ''}</span></button>}
        {b.format !== 'pdf' && <button className="btn sm" style={btn} aria-label="Formatting" onClick={() => setPanel(panel === 'format' ? null : 'format')}>Aa<span className="hide-mobile"> Formatting</span></button>}
      </header>

      <div style={{ flex: 1, minHeight: 0, minWidth: 0, display: 'flex', position: 'relative', overflow: 'hidden' }}>
        {error && <div className="error" style={{ margin: 24 }}>{error}</div>}
        {isEpub && file.error && <div className="error" style={{ margin: 24 }}>{(file.error as Error).message}</div>}
        {isEpub && file.data && (
          <EpubView ref={epub} data={file.data} bookId={id} language={language} settings={draft} initialCfi={jumpTo ?? b.progress?.location ?? null}
            highlights={highlights}
            onReady={setToc} onRelocate={onRelocate} onError={setError}
            onLookup={(hit, rect) => { setLookup({ hit, rect }); setSelection(null); setEditing(null); setChrome(true); }}
            onSelect={(sel) => { setSelection(sel); if (sel) { setLookup(null); setEditing(null); } }}
            onHighlightTap={(h, rect) => { setLookup(null); setSelection(null); setEditing({ id: h.id, rect }); }}
            onTapCenter={() => { setChrome((c) => !c); setLookup(null); setEditing(null); }} />
        )}
        {isComic && pages.data && page !== null && (
          <ComicView ref={comic} bookId={id} count={pages.data.count} page={page} settings={draft} onPage={setPage} onTapCenter={() => setChrome((c) => !c)} />
        )}
        {b.format === 'pdf' && <iframe title={b.metadata.title ?? 'PDF'} src={fileUrl(id)} style={{ flex: 1, border: 0, background: '#525659' }} />}

        {panel === 'format' && !mobile && (
          <aside aria-label="Formatting" style={{ width: 360, flex: 'none', overflowY: 'auto', background: '#FFFFFF', color: '#15161A', borderLeft: '1px solid #E3E2DD', padding: 20 }}>
            <div className="sheet-head" style={{ marginBottom: 12 }}><h2 style={{ fontSize: 18 }}>Formatting</h2><button className="icon-btn sm" aria-label="Close" onClick={() => setPanel(null)}><Icon name="close" size={14} /></button></div>
            {formatting}
          </aside>
        )}
        {(panel === 'search' || panel === 'notes') && !mobile && (
          <aside aria-label={panel === 'search' ? 'Search' : 'Highlights and notes'} style={{ width: 340, flex: 'none', overflowY: 'auto', background: '#FFFFFF', color: '#15161A', borderLeft: '1px solid #E3E2DD', padding: 16 }}>
            <div className="sheet-head" style={{ marginBottom: 8 }}><h2 style={{ fontSize: 18 }}>{panel === 'search' ? 'Search in book' : 'Highlights & notes'}</h2><button className="icon-btn sm" aria-label="Close" onClick={() => setPanel(null)}><Icon name="close" size={14} /></button></div>
            {panel === 'search' ? searchPanel : notesPanel}
          </aside>
        )}
        {panel === 'toc' && !mobile && (
          <aside aria-label="Contents" style={{ width: 320, flex: 'none', overflowY: 'auto', background: '#FFFFFF', color: '#15161A', borderLeft: '1px solid #E3E2DD', padding: 16 }}>
            <div className="sheet-head" style={{ marginBottom: 8 }}><h2 style={{ fontSize: 18 }}>Contents</h2><button className="icon-btn sm" aria-label="Close" onClick={() => setPanel(null)}><Icon name="close" size={14} /></button></div>
            <TocList toc={toc} onGo={(href) => { epub.current?.goTo(href); }} />
          </aside>
        )}
      </div>

      <footer style={{ ...barStyle, borderTop: `1px solid ${t.rule}`, paddingBottom: 'calc(8px + env(safe-area-inset-bottom, 0px))', fontSize: 12, color: t.muted }}>
        {isComic ? (
          <>
            <button className="icon-btn sm" style={btn} aria-label="Previous page" onClick={() => comic.current?.prev()}><Icon name="back" size={16} /></button>
            <input type="range" min={0} max={Math.max(0, (pages.data?.count ?? 1) - 1)} value={page ?? 0} onChange={(e) => setPage(Number(e.target.value))} aria-label="Page" className="grow" />
            <button className="icon-btn sm" style={btn} aria-label="Next page" onClick={() => comic.current?.next()}><Icon name="next" size={16} /></button>
          </>
        ) : isEpub ? (
          <>
            <button className="icon-btn sm" style={btn} aria-label="Previous page" onClick={() => epub.current?.prev()}><Icon name="back" size={16} /></button>
            {searchNav ? (
              <span className="grow row" style={{ justifyContent: 'center', gap: 6 }}>
                <button className="icon-btn sm" style={btn} aria-label="Previous match" disabled={searchNav.index === 0} onClick={() => goToHit(searchNav.hits[searchNav.index - 1]!, searchNav.index - 1, searchNav.hits)}><Icon name="up" size={14} /></button>
                <span style={{ whiteSpace: 'nowrap' }}>{mobile ? '' : 'Match '}{searchNav.index + 1} of {searchNav.hits.length}</span>
                <button className="icon-btn sm" style={btn} aria-label="Next match" disabled={searchNav.index >= searchNav.hits.length - 1} onClick={() => goToHit(searchNav.hits[searchNav.index + 1]!, searchNav.index + 1, searchNav.hits)}><Icon name="down" size={14} /></button>
                <button className="icon-btn sm" style={btn} aria-label="Close search" onClick={() => { setSearchNav(null); epub.current?.showHit(null); }}><Icon name="close" size={14} /></button>
              </span>
            ) : <span className="grow" style={{ textAlign: 'center' }}>{mobile ? '' : 'Long-press a word to look it up · select text to highlight'}</span>}
            <span style={{ whiteSpace: 'nowrap' }}>{Math.round((percent ?? 0) * 100)}%{!(searchNav && mobile) && minutesLeft !== null && minutesLeft > 0 ? ` · ${minutesLeft >= 60 ? `${Math.floor(minutesLeft / 60)} h ${minutesLeft % 60} min` : `${minutesLeft} min`} left` : ''}</span>
            <button className="icon-btn sm" style={btn} aria-label="Next page" onClick={() => epub.current?.next()}><Icon name="next" size={16} /></button>
          </>
        ) : (
          <span className="grow">PDF opens in your browser's viewer. <Link to={`/book/${id}`}>Book details</Link></span>
        )}
      </footer>

      {lookup && settings.data && (
        <Lookup word={lookup.hit.word} sentence={lookup.hit.sentence} language={language} bookId={id} translateInto={settings.data.translateInto}
          anchor={lookup.rect} mobile={mobile} onClose={() => { setLookup(null); epub.current?.clearSelection(); }}
          onHighlight={isEpub && (lookup.hit.sentenceCfi || lookup.hit.cfi) ? () => {
            const hit = lookup.hit;
            setLookup(null);
            epub.current?.clearSelection();
            addHighlight.mutate({ cfi: (hit.sentenceCfi ?? hit.cfi)!, text: hit.sentenceCfi && hit.sentence ? hit.sentence : hit.word, color: 'marigold' }, { onSuccess: () => toast('Highlighted') });
          } : undefined} />
      )}
      {selection && !lookup && (
        <SelectionMenu anchor={selection.rect} mobile={mobile} text={selection.text} canLookUp={selection.text.split(' ').length <= 3}
          onHighlight={(c) => void highlightSelection(c)}
          onNote={() => void highlightSelection('marigold', true)}
          onLookUp={() => {
            const sel = selection;
            setSelection(null);
            setLookup({ hit: { word: sel.text, sentence: null, range: document.createRange(), sentenceRange: null, cfi: sel.cfi, sentenceCfi: null }, rect: sel.rect });
          }}
          onCopy={() => { void navigator.clipboard?.writeText(selection.text).then(() => toast('Copied')); setSelection(null); epub.current?.clearSelection(); }} />
      )}
      {editing && editingHighlight && (
        <HighlightEditor highlight={editingHighlight} anchor={editing.rect} mobile={mobile} autoFocus={editing.autoFocus}
          onChange={(patch) => updateHighlight.mutate({ hid: editingHighlight.id, patch })}
          onDelete={() => { deleteHighlight.mutate(editingHighlight.id); setEditing(null); }}
          onClose={() => setEditing(null)} />
      )}
      {panel === 'search' && mobile && <Dialog title="Search in book" onClose={() => setPanel(null)}>{searchPanel}</Dialog>}
      {panel === 'notes' && mobile && <Dialog title="Highlights & notes" onClose={() => setPanel(null)}>{notesPanel}</Dialog>}
      {panel === 'format' && mobile && <Dialog title="Formatting" onClose={() => setPanel(null)}>{formatting}</Dialog>}
      {panel === 'toc' && mobile && <Dialog title="Contents" onClose={() => setPanel(null)}><TocList toc={toc} onGo={(href) => { epub.current?.goTo(href); setPanel(null); }} /></Dialog>}
    </div>
  );
}

function TocList({ toc, onGo }: { toc: NavItem[]; onGo: (href: string) => void }) {
  const flat = flatToc(toc);
  if (!flat.length) return <div className="small muted">This book has no table of contents.</div>;
  return (
    <div className="nav">
      {flat.map((t, i) => <button key={i} className="navlink" style={{ paddingLeft: 12 + t.depth * 16, fontSize: 14 }} onClick={() => onGo(t.href)}>{t.label}</button>)}
    </div>
  );
}
