import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react';
import ePub, { type Book as EpubBook, type Contents, type Rendition, type NavItem, type Location } from 'epubjs';
import type { Highlight, PresetSettings } from '@quire/shared';
import { HIGHLIGHT_COLORS, THEME_COLORS } from '@quire/shared';
import { readerCss } from './readerCss';
import { wordAtPoint, type WordHit } from './textAt';
import { FontReadyView } from './fontReadyView';
import { TURN_MS, classifyGesture, dragOffset, pageSlider, reducedMotion, swipeDirection, zoomedIn } from './swipe';

export interface EpubHandle {
  next(): void;
  prev(): void;
  goTo(target: string): void;
  goToPercent(p: number): void;
  clearSelection(): void;
  /** Search the whole book. Calls onProgress with the fraction of chapters done. */
  search(query: string, signal: { cancelled: boolean }, onProgress?: (done: number) => void): Promise<SearchHit[]>;
  /** Jump to a search hit and mark it until the next one. */
  showHit(cfi: string | null): void;
  percentOf(cfi: string): number | null;
}

export interface SearchHit { cfi: string; excerpt: string; href: string }
export interface TextSelection { cfi: string; text: string; rect: DOMRect }

export interface Relocation { cfi: string; percent: number | null; href: string; atEnd: boolean; remainingLocations: number | null }

interface Props {
  data: ArrayBuffer;
  bookId: string;
  language?: string;
  settings: PresetSettings;
  initialCfi: string | null;
  onReady(toc: NavItem[]): void;
  onRelocate(r: Relocation): void;
  highlights: Highlight[];
  onLookup(hit: WordHit & { cfi: string | null; sentenceCfi: string | null }, rect: DOMRect): void;
  onSelect(sel: TextSelection | null): void;
  onHighlightTap(h: Highlight, rect: DOMRect): void;
  onTapCenter(): void;
  onError(msg: string): void;
}

interface SpineSection {
  href: string;
  linear?: boolean | string;
  load(request: unknown): Promise<unknown>;
  unload(): void;
  find(q: string): { cfi: string; excerpt: string }[];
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
  const searchMark = useRef<string | null>(null);
  const drawn = useRef(new Map<string, { cfi: string; key: string }>());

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
    search: async (query, signal, onProgress) => {
      const b = bookRef.current;
      const q = query.trim();
      if (!b || q.length < 2) return [];
      const items = (b.spine as unknown as { spineItems: SpineSection[] }).spineItems.filter((s) => s.linear !== false && s.linear !== 'no');
      const hits: SearchHit[] = [];
      for (let i = 0; i < items.length && hits.length < 500; i++) {
        if (signal.cancelled) return hits;
        const item = items[i]!;
        try {
          await item.load(b.load.bind(b));
          for (const m of item.find(q)) hits.push({ cfi: m.cfi, excerpt: m.excerpt.replace(/\s+/g, ' ').trim(), href: item.href });
        } catch { /* unreadable chapter */ } finally { item.unload(); }
        onProgress?.((i + 1) / items.length);
      }
      return hits;
    },
    showHit: (cfi) => {
      const r = rendRef.current;
      if (!r) return;
      if (searchMark.current) r.annotations.remove(searchMark.current, 'highlight');
      searchMark.current = cfi;
      if (!cfi) return;
      void r.display(cfi).then(() => {
        r.annotations.highlight(cfi, {}, undefined, 'quire-search', { fill: '#4338CA', 'fill-opacity': '0.28', 'mix-blend-mode': 'normal' });
      });
    },
    percentOf: (cfi) => {
      const b = bookRef.current;
      if (!b || !locationsReady) return null;
      try { return b.locations.percentageFromCfi(cfi); } catch { return null; }
    },
  }), [locationsReady]);

  // Open the book once.
  useEffect(() => {
    if (!host.current) return;
    const book = ePub(props.data);
    bookRef.current = book;
    const rendition = book.renderTo(host.current, { width: '100%', height: '100%', flow: 'paginated', spread: 'none', allowScriptedContent: false, view: FontReadyView } as never);
    rendRef.current = rendition;

    // Put our fonts and styles into each chapter before it is loaded, so epub.js lays it out (and sizes it) once,
    // with the right font size and spacing, instead of re-flowing it after it is already on screen.
    (book.spine as unknown as { hooks: { content: { register(fn: (doc: Document) => void): void } } }).hooks.content.register((doc) => {
      const head = doc.querySelector('head') ?? doc.documentElement.insertBefore(doc.createElement('head'), doc.documentElement.firstChild);
      const link = doc.createElement('link');
      link.setAttribute('rel', 'stylesheet');
      link.setAttribute('href', `${location.origin}/fonts/reader-fonts.css`);
      head.appendChild(link);
      const style = doc.createElement('style');
      style.setAttribute('id', 'quire-style');
      style.textContent = readerCss(propsRef.current.settings);
      head.appendChild(style);
    });
    rendition.hooks.content.register((contents: Contents) => attachGestures(contents));

    const slider = pageSlider(() => host.current);
    const rtl = () => (rendition.settings as unknown as { direction?: string }).direction === 'rtl';
    /** Swipe forward (1) or back (-1) in reading order; epub.js's next/prev already follow the book's direction. */
    const swipeTurn = (dir: -1 | 1) => {
      const width = host.current?.parentElement?.clientWidth ?? 0;
      const before = (rendition.location as Location | undefined)?.start?.cfi;
      void slider.turn((rtl() ? -dir : dir) as -1 | 1, width, async () => {
        await (dir > 0 ? rendition.next() : rendition.prev());
        return (rendition.location as Location | undefined)?.start?.cfi !== before;
      });
    };
    const canTurn = (dir: -1 | 1) => {
      const l = rendition.location as Location | undefined;
      return dir > 0 ? !l?.atEnd : !l?.atStart;
    };

    // Within a chapter, every page is already laid out side by side in epub.js's scroll container,
    // so a swipe scrolls it: the next page slides in under the finger like a real page.
    type Manager = { container?: HTMLElement; layout?: { delta: number }; ignore?: boolean };
    const manager = () => (rendition as unknown as { manager?: Manager }).manager;
    /** Move the container without epub.js treating it as a new reading position. */
    const scrollTo = (m: Manager, left: number) => {
      const c = m.container!;
      const max = c.scrollWidth - c.offsetWidth;
      const x = Math.round(Math.max(0, Math.min(max, left)));
      if (c.scrollLeft === x) return;
      m.ignore = true;
      c.scrollLeft = x;
    };
    /** Is the page in that direction (1 forward, -1 back) part of the chapter on screen? */
    const pageInChapter = (m: Manager | undefined, from: number, dir: -1 | 1) => {
      const c = m?.container;
      const delta = m?.layout?.delta;
      if (!c || !delta || rtl()) return false;
      return dir > 0 ? from + c.offsetWidth + delta <= c.scrollWidth + 1 : from > 0;
    };
    let scrollAnim = 0;
    const animateScroll = (m: Manager, to: number) => new Promise<void>((resolve) => {
      cancelAnimationFrame(scrollAnim);
      const c = m.container!;
      const from = c.scrollLeft;
      const ms = reducedMotion() ? 0 : Math.max(120, Math.min(TURN_MS + 60, (Math.abs(to - from) / Math.max(c.offsetWidth, 1)) * 320));
      const t0 = performance.now();
      const step = (now: number) => {
        const k = ms ? Math.min(1, (now - t0) / ms) : 1;
        scrollTo(m, from + (to - from) * (1 - Math.pow(1 - k, 3)));
        if (k < 1) scrollAnim = requestAnimationFrame(step); else resolve();
      };
      scrollAnim = requestAnimationFrame(step);
    });

    const attachGestures = (contents: Contents) => {
      const doc = contents.document;
      const win = contents.window;
      let timer = 0;
      let start: { x: number; y: number; t: number } | null = null;
      let longPressed = false;
      const frame = () => win.frameElement?.getBoundingClientRect() ?? new DOMRect();
      // The word range we selected for a look-up; any other selection is the reader's own.
      let programmatic: Range | null = null;
      const toCfi = (r: Range | null) => { if (!r) return null; try { return contents.cfiFromRange(r); } catch { return null; } };
      const lookupAt = (x: number, y: number) => {
        const hit = wordAtPoint(doc, x, y, propsRef.current.language);
        if (!hit) return false;
        const sel = win.getSelection();
        programmatic = hit.range;
        sel?.removeAllRanges();
        sel?.addRange(hit.range);
        const r = hit.range.getBoundingClientRect();
        const f = frame();
        propsRef.current.onSelect(null);
        propsRef.current.onLookup({ ...hit, cfi: toCfi(hit.range), sentenceCfi: toCfi(hit.sentenceRange) }, new DOMRect(r.left + f.left, r.top + f.top, r.width, r.height));
        return true;
      };
      /** Is (x, y) on one of the reader's highlights in this chapter? */
      const highlightAt = (x: number, y: number): { h: Highlight; rect: DOMRect } | null => {
        for (const h of propsRef.current.highlights) {
          let range: Range | null = null;
          try { range = contents.range(h.cfi); } catch { range = null; }
          if (!range) continue;
          for (const r of Array.from(range.getClientRects())) {
            if (x >= r.left && x <= r.right && y >= r.top && y <= r.bottom) {
              const b = range.getBoundingClientRect();
              const f = frame();
              return { h, rect: new DOMRect(b.left + f.left, b.top + f.top, b.width, b.height) };
            }
          }
        }
        return null;
      };
      // A text selection made by the reader (mouse drag or the phone's selection handles).
      let selTimer = 0;
      doc.addEventListener('selectionchange', () => {
        window.clearTimeout(selTimer);
        selTimer = window.setTimeout(() => {
          const sel = win.getSelection();
          if (!sel || sel.isCollapsed || !sel.rangeCount) {
            programmatic = null;
            propsRef.current.onSelect(null);
            return;
          }
          const range = sel.getRangeAt(0);
          if (programmatic && range.compareBoundaryPoints(Range.START_TO_START, programmatic) === 0 && range.compareBoundaryPoints(Range.END_TO_END, programmatic) === 0) return;
          programmatic = null;
          const text = sel.toString().replace(/\s+/g, ' ').trim();
          const cfi = toCfi(range);
          if (!text || !cfi) return;
          const b = range.getBoundingClientRect();
          const f = frame();
          propsRef.current.onSelect({ cfi, text: text.slice(0, 5000), rect: new DOMRect(b.left + f.left, b.top + f.top, b.width, b.height) });
        }, 350);
      });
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
        if (e.pointerType !== 'touch' && Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy) * 1.5) {
          if (dx < 0) void rendition.next(); else void rendition.prev();
          return;
        }
        if (Math.hypot(dx, dy) > 10 || Date.now() - s.t > LONG_PRESS_MS) return;
        if ((e.target as Element | null)?.closest?.('a[href]')) return;
        if (!win.getSelection()?.isCollapsed) return;
        const onMark = highlightAt(e.clientX, e.clientY);
        if (onMark) { propsRef.current.onHighlightTap(onMark.h, onMark.rect); return; }
        // Tap zones measured against the visible frame, not the scrolled column.
        const f = frame();
        const h = host.current!.getBoundingClientRect();
        const rel = (e.clientX + f.left - h.left) / h.width;
        if (rel < 0.28) void rendition.prev();
        else if (rel > 0.72) void rendition.next();
        else propsRef.current.onTapCenter();
      });
      // Touch: the page follows the finger, then turns (or springs back) on release.
      // screenX, not clientX: the iframe itself moves with the page, so its own coordinates would drift.
      let swipe: { x: number; y: number; t: number; mode: 'swipe' | 'other' | null; base: number } | null = null;
      const swipeDx = (from: { x: number }, t: Touch) => (rtl() ? from.x - t.screenX : t.screenX - from.x);
      doc.addEventListener('touchstart', (e) => {
        const t = e.touches[0];
        cancelAnimationFrame(scrollAnim);
        swipe = e.touches.length === 1 && t && !zoomedIn() ? { x: t.screenX, y: t.screenY, t: Date.now(), mode: null, base: manager()?.container?.scrollLeft ?? 0 } : null;
      }, { passive: true });
      doc.addEventListener('touchmove', (e) => {
        const t = e.touches[0];
        if (!swipe || !t || e.touches.length > 1) { if (swipe?.mode === 'swipe') springBack(swipe); swipe = null; return; }
        const dx = t.screenX - swipe.x;
        if (!swipe.mode) {
          swipe.mode = classifyGesture(dx, t.screenY - swipe.y);
          // Leave long-press look-ups and text selection to the browser.
          if (swipe.mode === 'swipe' && (longPressed || !win.getSelection()?.isCollapsed)) swipe.mode = 'other';
          if (swipe.mode === 'swipe') { window.clearTimeout(timer); start = null; }
        }
        if (swipe.mode !== 'swipe') return;
        e.preventDefault(); // no native scrolling or back-swipe while we move the page
        const dir = swipeDx(swipe, t) < 0 ? 1 : -1;
        const m = manager();
        if (pageInChapter(m, swipe.base, dir)) {
          slider.drag(0);
          scrollTo(m!, swipe.base - Math.max(-m!.layout!.delta, Math.min(m!.layout!.delta, dx)));
        } else {
          if (m?.container) scrollTo(m, swipe.base);
          slider.drag(dragOffset(dx, canTurn(dir)));
        }
      }, { passive: false });
      const springBack = (s: { base: number }) => {
        const m = manager();
        if (m?.container && m.container.scrollLeft !== s.base) void animateScroll(m, s.base);
        slider.reset();
      };
      const endSwipe = (e: TouchEvent) => {
        const s = swipe;
        swipe = null;
        if (s?.mode !== 'swipe') return;
        const t = e.changedTouches[0];
        if (!t || e.type === 'touchcancel') { springBack(s); return; }
        const width = host.current?.parentElement?.clientWidth ?? win.innerWidth;
        const dir = swipeDirection(swipeDx(s, t), Date.now() - s.t, width);
        const m = manager();
        const scrolled = m?.container ? m.container.scrollLeft - s.base : 0;
        if (m && scrolled) {
          // The finger was scrolling within the chapter: finish (or undo) that scroll, then let epub.js take the page turn.
          if (dir && Math.sign(scrolled) === dir) {
            // Stay on the page we slid to and just tell epub.js where we are. Restoring the old position and
            // calling next()/prev() would flash the old page for a frame, since epub.js turns on the next frame.
            void animateScroll(m, s.base + dir * m.layout!.delta).then(() => {
              (m as Manager & { scrollLeft?: number }).scrollLeft = m.container!.scrollLeft;
              void (rendition as unknown as { reportLocation(): Promise<void> }).reportLocation();
            });
          } else springBack(s);
          return;
        }
        if (dir && canTurn(dir)) swipeTurn(dir); else slider.reset();
      };
      doc.addEventListener('touchend', endSwipe);
      doc.addEventListener('touchcancel', endSwipe);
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
    }).catch((e: Error) => propsRef.current.onError(`epub-open-failed: ${e.message}`));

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
      drawn.current.clear();
      searchMark.current = null;
      displayed.current = false;
      ro.disconnect();
      window.clearTimeout(rt);
      window.removeEventListener('keydown', onWinKey);
      cancelAnimationFrame(scrollAnim);
      rendition.destroy();
      book.destroy();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.data]);

  // Draw the reader's highlights; epub.js re-applies them as chapters load.
  useEffect(() => {
    const r = rendRef.current;
    if (!r) return;
    const dark = props.settings.theme === 'dark';
    const want = new Map(props.highlights.map((h) => [h.id, { cfi: h.cfi, key: `${h.cfi}|${h.color}|${dark}` }]));
    for (const [id, d] of drawn.current) {
      if (want.get(id)?.key !== d.key) { r.annotations.remove(d.cfi, 'highlight'); drawn.current.delete(id); }
    }
    for (const h of props.highlights) {
      if (drawn.current.has(h.id)) continue;
      r.annotations.highlight(h.cfi, { id: h.id }, undefined, `quire-hl-${h.color}`, {
        fill: HIGHLIGHT_COLORS[h.color].fill, 'fill-opacity': dark ? '0.38' : '0.42', 'mix-blend-mode': dark ? 'screen' : 'multiply',
      });
      drawn.current.set(h.id, want.get(h.id)!);
    }
  }, [props.highlights, props.settings.theme, props.data]);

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
