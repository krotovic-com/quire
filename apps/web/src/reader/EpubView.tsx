import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react';
import ePub, { type Book as EpubBook, type Contents, type Rendition, type NavItem, type Location } from 'epubjs';
import type { PresetSettings } from '@quire/shared';
import { THEME_COLORS } from '@quire/shared';
import { readerCss } from './readerCss';
import { wordAtPoint, type WordHit } from './textAt';

export interface EpubHandle {
  next(): void;
  prev(): void;
  goTo(target: string): void;
  goToPercent(p: number): void;
  clearSelection(): void;
}

export interface Relocation { cfi: string; percent: number | null; href: string; atEnd: boolean; remainingLocations: number | null }

interface Props {
  data: ArrayBuffer;
  bookId: string;
  language?: string;
  settings: PresetSettings;
  initialCfi: string | null;
  onReady(toc: NavItem[]): void;
  onRelocate(r: Relocation): void;
  onLookup(hit: WordHit, rect: DOMRect): void;
  onTapCenter(): void;
  onError(msg: string): void;
}

const LONG_PRESS_MS = 480;
const LOC_CHARS = 1600;

export const EpubView = forwardRef<EpubHandle, Props>(function EpubView(props, ref) {
  const host = useRef<HTMLDivElement>(null);
  const bookRef = useRef<EpubBook | null>(null);
  const rendRef = useRef<Rendition | null>(null);
  const propsRef = useRef(props);
  propsRef.current = props;
  const [locationsReady, setLocationsReady] = useState(false);
  const displayed = useRef(false);

  useImperativeHandle(ref, () => ({
    next: () => void rendRef.current?.next(),
    prev: () => void rendRef.current?.prev(),
    goTo: (t) => void rendRef.current?.display(t),
    goToPercent: (p) => {
      const b = bookRef.current;
      if (b && locationsReady) void rendRef.current?.display(b.locations.cfiFromPercentage(p));
    },
    clearSelection: () => {
      const contents = rendRef.current?.getContents() as unknown as Contents[] | undefined;
      contents?.forEach((c) => c.window.getSelection()?.removeAllRanges());
    },
  }), [locationsReady]);

  // Open the book once.
  useEffect(() => {
    if (!host.current) return;
    const book = ePub(props.data);
    bookRef.current = book;
    const rendition = book.renderTo(host.current, { width: '100%', height: '100%', flow: 'paginated', spread: 'none', allowScriptedContent: false } as never);
    rendRef.current = rendition;

    rendition.hooks.content.register((contents: Contents) => {
      const doc = contents.document;
      const link = doc.createElement('link');
      link.rel = 'stylesheet';
      link.href = `${location.origin}/fonts/reader-fonts.css`;
      doc.head.appendChild(link);
      const style = doc.createElement('style');
      style.id = 'quire-style';
      style.textContent = readerCss(propsRef.current.settings);
      doc.head.appendChild(style);
      attachGestures(contents);
    });

    const attachGestures = (contents: Contents) => {
      const doc = contents.document;
      const win = contents.window;
      let timer = 0;
      let start: { x: number; y: number; t: number } | null = null;
      let longPressed = false;
      const frame = () => win.frameElement?.getBoundingClientRect() ?? new DOMRect();
      const lookupAt = (x: number, y: number) => {
        const hit = wordAtPoint(doc, x, y, propsRef.current.language);
        if (!hit) return false;
        const sel = win.getSelection();
        sel?.removeAllRanges();
        sel?.addRange(hit.range);
        const r = hit.range.getBoundingClientRect();
        const f = frame();
        propsRef.current.onLookup(hit, new DOMRect(r.left + f.left, r.top + f.top, r.width, r.height));
        return true;
      };
      doc.addEventListener('pointerdown', (e) => {
        if (e.button !== 0) return;
        longPressed = false;
        start = { x: e.clientX, y: e.clientY, t: Date.now() };
        window.clearTimeout(timer);
        timer = window.setTimeout(() => {
          if (start && lookupAt(start.x, start.y)) longPressed = true;
        }, LONG_PRESS_MS);
      });
      doc.addEventListener('pointermove', (e) => {
        if (start && Math.hypot(e.clientX - start.x, e.clientY - start.y) > 10) window.clearTimeout(timer);
      });
      doc.addEventListener('pointercancel', () => { window.clearTimeout(timer); start = null; });
      doc.addEventListener('pointerup', (e) => {
        window.clearTimeout(timer);
        const s = start;
        start = null;
        if (!s || longPressed) return;
        const dx = e.clientX - s.x;
        const dy = e.clientY - s.y;
        if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy) * 1.5) {
          if (dx < 0) void rendition.next(); else void rendition.prev();
          return;
        }
        if (Math.hypot(dx, dy) > 10 || Date.now() - s.t > LONG_PRESS_MS) return;
        if ((e.target as Element | null)?.closest?.('a[href]')) return;
        if (!win.getSelection()?.isCollapsed) return;
        // Tap zones measured against the visible frame, not the scrolled column.
        const f = frame();
        const h = host.current!.getBoundingClientRect();
        const rel = (e.clientX + f.left - h.left) / h.width;
        if (rel < 0.28) void rendition.prev();
        else if (rel > 0.72) void rendition.next();
        else propsRef.current.onTapCenter();
      });
      doc.addEventListener('contextmenu', (e) => { if (longPressed) e.preventDefault(); });
      doc.addEventListener('dblclick', (e) => { lookupAt(e.clientX, e.clientY); });
      doc.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
        else keyNav(e);
      });
    };

    const keyNav = (e: KeyboardEvent) => {
      if (e.key === 'ArrowRight' || e.key === 'PageDown' || (e.key === ' ' && !e.shiftKey)) { e.preventDefault(); void rendition.next(); }
      if (e.key === 'ArrowLeft' || e.key === 'PageUp' || (e.key === ' ' && e.shiftKey)) { e.preventDefault(); void rendition.prev(); }
    };
    const onWinKey = (e: KeyboardEvent) => {
      if (e.target instanceof Element && e.target.closest('input, textarea, select, [role="dialog"]')) return;
      keyNav(e);
    };
    window.addEventListener('keydown', onWinKey);

    rendition.on('relocated', (loc: Location) => {
      const b = bookRef.current!;
      const hasLocs = b.locations.length() > 0;
      const percent = hasLocs ? b.locations.percentageFromCfi(loc.start.cfi) : null;
      propsRef.current.onRelocate({
        cfi: loc.start.cfi,
        percent,
        href: loc.start.href,
        atEnd: !!loc.atEnd,
        remainingLocations: hasLocs ? b.locations.length() - (loc.start.location ?? 0) : null,
      });
    });

    let cancelled = false;
    book.ready.then(async () => {
      if (cancelled) return;
      propsRef.current.onReady(book.navigation.toc);
      await rendition.display(props.initialCfi ?? undefined).catch(() => rendition.display());
      displayed.current = true;
      if (host.current) last = `${host.current.clientWidth}x${host.current.clientHeight}`;
      const key = `quire.locations.${props.bookId}.${LOC_CHARS}`;
      const saved = localStorage.getItem(key);
      if (saved) book.locations.load(saved);
      else {
        await book.locations.generate(LOC_CHARS);
        try { localStorage.setItem(key, book.locations.save()); } catch { /* quota */ }
      }
      if (cancelled) return;
      setLocationsReady(true);
      const cur = rendition.currentLocation() as unknown as Location | undefined;
      if (cur?.start) rendition.emit('relocated', cur);
    }).catch((e: Error) => propsRef.current.onError(`This EPUB could not be opened: ${e.message}`));

    // Panels opening beside the text change our size without a window resize; tell epub.js (debounced, only on real changes).
    let last = '';
    let rt = 0;
    const ro = new ResizeObserver(() => {
      window.clearTimeout(rt);
      rt = window.setTimeout(() => {
        const el = host.current;
        if (!el || !rendRef.current || !displayed.current) return;
        const size = `${el.clientWidth}x${el.clientHeight}`;
        if (!last) { last = size; return; }
        if (size === last) return;
        last = size;
        rendRef.current.resize(el.clientWidth, el.clientHeight);
      }, 150);
    });
    ro.observe(host.current);

    return () => {
      cancelled = true;
      displayed.current = false;
      ro.disconnect();
      window.clearTimeout(rt);
      window.removeEventListener('keydown', onWinKey);
      rendition.destroy();
      book.destroy();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.data]);

  // Re-style live when the preset changes.
  useEffect(() => {
    if (!displayed.current) return;
    const contents = rendRef.current?.getContents() as unknown as Contents[] | undefined;
    contents?.forEach((c) => {
      const el = c.document.getElementById('quire-style');
      if (el) el.textContent = readerCss(props.settings);
    });
    const loc = rendRef.current?.currentLocation() as unknown as Location | undefined;
    if (loc?.start) void rendRef.current?.display(loc.start.cfi);
  }, [props.settings]);

  const t = THEME_COLORS[props.settings.theme];
  return (
    <div style={{ flex: 1, minHeight: 0, minWidth: 0, display: 'flex', justifyContent: 'center', background: t.page, overflow: 'hidden' }}>
      <div ref={host} style={{ width: `min(${props.settings.measure}px, 100% - 32px)`, height: '100%', overflow: 'hidden' }} />
    </div>
  );
});
