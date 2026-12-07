/** Shared rules for turning pages with a horizontal swipe on touch screens. */

/** How far (px) a finger must travel before we decide what the gesture is. */
export const SWIPE_SLOP = 10;
export const TURN_MS = 180;

/** Once the finger has moved past the slop: a horizontal swipe, or something else (scroll, selection) we leave alone. */
export function classifyGesture(dx: number, dy: number): 'swipe' | 'other' | null {
  if (Math.hypot(dx, dy) < SWIPE_SLOP) return null;
  return Math.abs(dx) > Math.abs(dy) * 1.2 ? 'swipe' : 'other';
}

/** Should a released swipe turn the page? Far enough, or a quick flick. Returns -1 (back), 1 (forward) or 0. */
export function swipeDirection(dx: number, ms: number, width: number): -1 | 0 | 1 {
  const dist = Math.abs(dx);
  const flick = dist > 30 && dist / Math.max(ms, 1) > 0.35;
  if (dist < Math.min(80, width * 0.2) && !flick) return 0;
  return dx < 0 ? 1 : -1;
}

/** Where the page sits under the finger: 1:1, with resistance when there is no page that way. */
export function dragOffset(dx: number, canGo: boolean): number {
  return canGo ? dx : dx / 4;
}

export const reducedMotion = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
/** Pinch-zoomed in: the finger pans the zoomed page, so do not turn. */
export const zoomedIn = () => (window.visualViewport?.scale ?? 1) > 1.01;

/**
 * Slides an element sideways to follow a swipe, then out and back in around the page turn.
 * `turn` changes the page and resolves once the new page is there (false: nothing to turn to).
 * Side 1: the old page leaves to the left (forward in left-to-right books); -1: to the right.
 */
export function pageSlider(el: () => HTMLElement | null | undefined) {
  const set = (x: number, ms = 0) => {
    const e = el();
    if (!e) return;
    e.style.transition = ms ? `transform ${ms}ms cubic-bezier(.2,.7,.3,1)` : 'none';
    e.style.transform = x ? `translate3d(${x}px,0,0)` : '';
  };
  const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
  return {
    drag: (x: number) => set(x),
    /** Animate to an offset and resolve when there. */
    slideTo: async (x: number) => {
      const animate = !reducedMotion();
      set(x, animate ? TURN_MS : 0);
      if (animate) await wait(TURN_MS);
    },
    reset: () => set(0, reducedMotion() ? 0 : TURN_MS),
    async turn(side: -1 | 1, width: number, turn: () => Promise<boolean>) {
      const animate = !reducedMotion();
      if (animate) { set(-side * width, TURN_MS); await wait(TURN_MS); }
      let moved = false;
      try { moved = await turn(); } catch { moved = false; }
      if (!animate) { set(0); return; }
      if (!moved) { set(0, TURN_MS); return; }
      set(side * width);
      void el()?.offsetWidth; // commit the start position before animating in
      set(0, TURN_MS);
    },
  };
}
