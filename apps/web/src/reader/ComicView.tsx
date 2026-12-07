import { forwardRef, useEffect, useImperativeHandle, useLayoutEffect, useRef } from 'react';
import type React from 'react';
import type { PresetSettings } from '@quire/shared';
import { THEME_COLORS } from '@quire/shared';
import { pageUrl } from '../lib/api';
import { useT } from '../lib/i18n';
import { classifyGesture, dragOffset, pageSlider, swipeDirection, zoomedIn } from './swipe';

export interface ComicHandle { next(): void; prev(): void; goTo(page: number): void }

interface Props {
  bookId: string;
  count: number;
  page: number;
  settings: PresetSettings;
  onPage(n: number): void;
  onTapCenter(): void;
}

export const ComicView = forwardRef<ComicHandle, Props>(function ComicView({ bookId, count, page, settings, onPage, onTapCenter }, ref) {
  const tr = useT();
  const scroller = useRef<HTMLDivElement>(null);
  // The current page sits between its neighbours on a track; a swipe slides the track, so the next page comes in under the finger.
  const track = useRef<HTMLDivElement>(null);
  const touch = useRef<{ x: number; y: number; t: number; mode: 'swipe' | 'other' | null } | null>(null);
  // Swipes, then the click that follows a touch, must not also count as a tap.
  const swiped = useRef(0);
  const slider = useRef(pageSlider(() => track.current)).current;
  const go = (n: number) => onPage(Math.max(0, Math.min(count - 1, n)));
  const canGo = (dir: -1 | 1) => (dir > 0 ? page < count - 1 : page > 0);
  // After a swipe the neighbour that slid in becomes the current page: put the track back without animating.
  useLayoutEffect(() => {
    const el = track.current;
    if (el) { el.style.transition = 'none'; el.style.transform = ''; }
  }, [page]);
  useImperativeHandle(ref, () => ({ next: () => go(page + 1), prev: () => go(page - 1), goTo: go }));

  useEffect(() => {
    scroller.current?.scrollTo({ top: 0 });
    // Preload the next pages.
    for (const n of [page + 1, page + 2]) if (n < count) { const i = new Image(); i.src = pageUrl(bookId, n); }
  }, [page, bookId, count]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof Element && e.target.closest('input, textarea, select, [role="dialog"]')) return;
      if (e.key === 'ArrowRight' || e.key === 'PageDown' || e.key === ' ') { e.preventDefault(); go(page + 1); }
      if (e.key === 'ArrowLeft' || e.key === 'PageUp') { e.preventDefault(); go(page - 1); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const t = THEME_COLORS[settings.theme];
  const fitPage = settings.comicFit === 'page';
  const align = fitPage ? 'center' : 'flex-start';
  const slot = (n: number): React.CSSProperties => ({
    position: n === page ? 'relative' : 'absolute', top: 0, left: `${(n - page) * 100}%`, width: '100%', height: fitPage ? '100%' : undefined,
    display: 'flex', justifyContent: 'center', alignItems: align,
  });
  return (
    <div ref={scroller} style={{ flex: 1, minHeight: 0, overflowX: 'hidden', overflowY: fitPage ? 'hidden' : 'auto', background: t.page, display: 'flex', justifyContent: 'center', alignItems: align, touchAction: fitPage ? 'pinch-zoom' : 'pan-y pinch-zoom' }}
      onClick={(e) => {
        if (Date.now() - swiped.current < 500) return;
        const r = e.currentTarget.getBoundingClientRect();
        const rel = (e.clientX - r.left) / r.width;
        if (rel < 0.28) go(page - 1); else if (rel > 0.72) go(page + 1); else onTapCenter();
      }}
      onTouchStart={(e) => {
        const p = e.touches[0];
        touch.current = e.touches.length === 1 && p && !zoomedIn() ? { x: p.clientX, y: p.clientY, t: Date.now(), mode: null } : null;
      }}
      onTouchMove={(e) => {
        const s = touch.current; const p = e.touches[0];
        if (!s || !p || e.touches.length > 1) { if (s?.mode === 'swipe') slider.reset(); touch.current = null; return; }
        const dx = p.clientX - s.x;
        s.mode ??= classifyGesture(dx, p.clientY - s.y);
        if (s.mode === 'swipe') slider.drag(dragOffset(dx, canGo(dx < 0 ? 1 : -1)));
      }}
      onTouchCancel={() => { if (touch.current?.mode === 'swipe') slider.reset(); touch.current = null; }}
      onTouchEnd={(e) => {
        const s = touch.current; const p = e.changedTouches[0];
        touch.current = null;
        if (!s || !p || s.mode !== 'swipe') return;
        swiped.current = Date.now();
        e.preventDefault();
        const width = e.currentTarget.clientWidth;
        const dir = swipeDirection(p.clientX - s.x, Date.now() - s.t, width);
        if (!dir || !canGo(dir)) { slider.reset(); return; }
        const target = page + dir;
        void slider.slideTo(-dir * width).then(() => go(target));
      }}>
      <div ref={track} style={{ position: 'relative', width: '100%', height: fitPage ? '100%' : undefined, willChange: 'transform' }}>
        {[page - 1, page, page + 1].filter((n) => n >= 0 && n < count).map((n) => (
          <div key={n} style={slot(n)} aria-hidden={n !== page || undefined}>
            <img src={pageUrl(bookId, n)} alt={n === page ? tr('reader.pageOf', { page: page + 1, total: count }) : ''} draggable={false}
              style={fitPage ? { maxWidth: '100%', maxHeight: '100%', objectFit: 'contain' } : { width: `min(100%, ${Math.max(settings.measure, 900)}px)`, height: 'auto' }} />
          </div>
        ))}
      </div>
    </div>
  );
});
