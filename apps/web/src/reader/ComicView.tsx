import { forwardRef, useEffect, useImperativeHandle, useRef } from 'react';
import type { PresetSettings } from '@quire/shared';
import { THEME_COLORS } from '@quire/shared';
import { pageUrl } from '../lib/api';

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
  const scroller = useRef<HTMLDivElement>(null);
  const touch = useRef<{ x: number; y: number } | null>(null);
  const go = (n: number) => onPage(Math.max(0, Math.min(count - 1, n)));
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
  return (
    <div ref={scroller} style={{ flex: 1, minHeight: 0, overflow: fitPage ? 'hidden' : 'auto', background: t.page, display: 'flex', justifyContent: 'center', alignItems: fitPage ? 'center' : 'flex-start', touchAction: fitPage ? 'pinch-zoom' : 'pan-y pinch-zoom' }}
      onClick={(e) => {
        const r = e.currentTarget.getBoundingClientRect();
        const rel = (e.clientX - r.left) / r.width;
        if (rel < 0.28) go(page - 1); else if (rel > 0.72) go(page + 1); else onTapCenter();
      }}
      onTouchStart={(e) => { const p = e.touches[0]!; touch.current = { x: p.clientX, y: p.clientY }; }}
      onTouchEnd={(e) => {
        const s = touch.current; const p = e.changedTouches[0]!;
        touch.current = null;
        if (!s) return;
        const dx = p.clientX - s.x; const dy = p.clientY - s.y;
        if (Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy) * 1.5) { e.preventDefault(); go(dx < 0 ? page + 1 : page - 1); }
      }}>
      <img key={page} src={pageUrl(bookId, page)} alt={`Page ${page + 1} of ${count}`} draggable={false}
        style={fitPage ? { maxWidth: '100%', maxHeight: '100%', objectFit: 'contain' } : { width: `min(100%, ${Math.max(settings.measure, 900)}px)`, height: 'auto' }} />
    </div>
  );
});
