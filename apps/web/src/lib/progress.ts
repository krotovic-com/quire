import type { ProgressItem, ProgressSyncResponse, ReadingPosition } from '@quire/shared';

/**
 * Offline-first reading progress.
 *
 * Every position is written to this device first (localStorage: synchronous, so it survives the tab closing
 * right after a page turn), stamped with the time and this device's id, and marked unsynced. Unsynced positions
 * are pushed to the server in batches when online, retried on reconnect, and sent with a keepalive request when
 * the page is hidden. The server keeps one position per device and only accepts a newer one, so resending is safe.
 */

const DEVICE_KEY = 'quire.deviceId';
const PREFIX = 'quire.progress.';
const PUSH_DELAY = 1500;

export interface LocalProgress { percent: number; location: string | null; updatedAt: string; synced: boolean }

let userId: string | null = null;
let timer: ReturnType<typeof setTimeout> | undefined;
let inFlight: Promise<void> | null = null;
let again = false;
const listeners = new Set<(bookIds: string[]) => void>();

function storage(): Storage | null {
  try { return typeof localStorage === 'undefined' ? null : localStorage; } catch { return null; }
}

function randomId(): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) return crypto.randomUUID();
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
}

/** This browser's id. Shared by everyone who signs in here; the server keeps devices per user. */
export function deviceId(): string {
  const s = storage();
  let id = s?.getItem(DEVICE_KEY) ?? null;
  if (!id || !/^[A-Za-z0-9_-]{1,64}$/.test(id)) {
    id = randomId();
    try { s?.setItem(DEVICE_KEY, id); } catch { /* private mode */ }
  }
  return id;
}

/** Positions are kept per signed-in user, so a shared browser never pushes one person's progress as another's. */
export function setProgressUser(id: string | null) {
  userId = id;
}

const key = (bookId: string) => `${PREFIX}${userId ?? '_'}.${bookId}`;

export function localProgress(bookId: string): LocalProgress | null {
  try {
    const raw = storage()?.getItem(key(bookId));
    return raw ? (JSON.parse(raw) as LocalProgress) : null;
  } catch { return null; }
}

function write(bookId: string, p: LocalProgress) {
  try { storage()?.setItem(key(bookId), JSON.stringify(p)); } catch { /* quota: the push below still carries it */ }
}

/** Unsynced positions of the current user, oldest first. */
export function pendingProgress(): ProgressItem[] {
  const s = storage();
  if (!s || !userId) return [];
  const prefix = `${PREFIX}${userId}.`;
  const out: ProgressItem[] = [];
  for (let i = 0; i < s.length; i++) {
    const k = s.key(i);
    if (!k?.startsWith(prefix)) continue;
    const p = localProgress(k.slice(prefix.length));
    if (p && !p.synced) out.push({ bookId: k.slice(prefix.length), percent: p.percent, location: p.location, updatedAt: p.updatedAt });
  }
  return out.sort((a, b) => a.updatedAt.localeCompare(b.updatedAt));
}

/** Save where you are in a book. Stored here at once, pushed to the server shortly after. */
export function recordProgress(bookId: string, percent: number, location: string | null, at = new Date()) {
  const p = Math.max(0, Math.min(1, percent));
  write(bookId, { percent: p, location, updatedAt: at.toISOString(), synced: false });
  clearTimeout(timer);
  timer = setTimeout(() => void pushProgress(), PUSH_DELAY);
}

/** Called with the ids of books whose server progress changed after a push. */
export function onProgressSynced(fn: (bookIds: string[]) => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

const online = () => typeof navigator === 'undefined' || navigator.onLine !== false;

/** Send every unsynced position. Safe to call any time; concurrent calls share one request. */
export function pushProgress(fetchFn: typeof fetch = fetch): Promise<void> {
  clearTimeout(timer);
  if (inFlight) { again = true; return inFlight; }
  const items = pendingProgress();
  if (!items.length || !online()) return Promise.resolve();
  inFlight = (async () => {
    try {
      const res = await fetchFn('/api/progress/sync', {
        method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ deviceId: deviceId(), items }),
      });
      if (!res.ok) return; // signed out or server trouble: keep them for the next try
      const data = (await res.json()) as ProgressSyncResponse;
      const changed: string[] = [];
      for (const r of data.results) {
        const cur = localProgress(r.bookId);
        // Only mark what was sent; a newer position recorded meanwhile stays pending.
        if (!cur || cur.updatedAt !== r.updatedAt) continue;
        if (r.status === 'gone') storage()?.removeItem(key(r.bookId));
        else write(r.bookId, { ...cur, synced: true });
        if (r.status === 'applied') changed.push(r.bookId);
      }
      if (changed.length) for (const fn of listeners) fn(changed);
    } catch { /* offline: retried on reconnect */ } finally {
      inFlight = null;
      if (again) { again = false; void pushProgress(fetchFn); }
    }
  })();
  return inFlight;
}

/** Last chance when the page is hidden or closed: a keepalive request that outlives the page. Marked synced on the next push. */
export function flushProgress() {
  clearTimeout(timer);
  const items = pendingProgress();
  if (!items.length || !online()) return;
  try {
    void fetch('/api/progress/sync', {
      method: 'POST', credentials: 'same-origin', keepalive: true, headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ deviceId: deviceId(), items: items.slice(-50) }),
    }).catch(() => undefined);
  } catch { /* unsupported */ }
}

/** Wire up background sync once per page load. */
export function startProgressSync(): () => void {
  const onOnline = () => void pushProgress();
  const onHide = () => { if (document.visibilityState === 'hidden') flushProgress(); };
  window.addEventListener('online', onOnline);
  window.addEventListener('pagehide', flushProgress);
  document.addEventListener('visibilitychange', onHide);
  const retry = setInterval(() => void pushProgress(), 60_000);
  void pushProgress();
  return () => {
    window.removeEventListener('online', onOnline);
    window.removeEventListener('pagehide', flushProgress);
    document.removeEventListener('visibilitychange', onHide);
    clearInterval(retry);
  };
}

/** Positions that are effectively the same place (same location, or within a sliver of the book). */
export function samePlace(a: { percent: number; location: string | null }, b: { percent: number; location: string | null }): boolean {
  if (a.location && b.location && a.location === b.location) return true;
  return Math.abs(a.percent - b.percent) < 0.002;
}

export interface StartDecision {
  /** Where to open: this device's own latest position, else the newest anywhere. */
  start: { percent: number; location: string | null; updatedAt: string } | null;
  /** Another device that is further along in time than `start`, to offer as a choice. */
  newer: ReadingPosition | null;
}

/**
 * Decide where a book opens. This device's own position wins (local copy or the server's record of it, whichever
 * is newer); if another device has read since, it is offered instead of silently jumping there. A device that has
 * never opened the book starts at the newest position anywhere.
 */
export function decideStart(mine: LocalProgress | null, positions: ReadingPosition[] | null, device: string, fallback: StartDecision['start'] = null): StartDecision {
  const serverMine = positions?.find((p) => p.deviceId === device) ?? null;
  const own = [mine, serverMine].filter((x): x is NonNullable<typeof x> => !!x).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0] ?? null;
  const others = (positions ?? []).filter((p) => p.deviceId !== device).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  if (!own) {
    const top = others[0];
    return { start: top ? { percent: top.percent, location: top.location, updatedAt: top.updatedAt } : fallback, newer: null };
  }
  const start = { percent: own.percent, location: own.location, updatedAt: own.updatedAt };
  return { start, newer: newerElsewhere(start, others) };
}

/** The newest other-device position that is later than `current` and somewhere else in the book. */
export function newerElsewhere(current: { percent: number; location: string | null; updatedAt: string }, others: ReadingPosition[]): ReadingPosition | null {
  const top = [...others].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0];
  if (!top || top.updatedAt <= current.updatedAt || samePlace(top, current)) return null;
  return top;
}
