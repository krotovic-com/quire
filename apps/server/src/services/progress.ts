import { z } from 'zod';
import type { ProgressItem, ProgressSyncResponse, ReadingDevice, ReadingPosition } from '@quire/shared';
import type { DB } from '../db/index.js';
import { HttpError, notFound } from '../lib/errors.js';
import { nowIso } from '../lib/ids.js';
import { requireBook } from './books.js';

/** Device that progress from before per-device sync (and from the old PUT endpoint) is filed under. */
export const LEGACY_DEVICE = 'legacy';

export const deviceIdSchema = z.string().regex(/^[A-Za-z0-9_-]{1,64}$/);
const itemSchema = z.object({
  bookId: z.string().min(1).max(64),
  percent: z.number().min(0).max(1),
  location: z.string().max(2000).nullable(),
  updatedAt: z.iso.datetime({ offset: true }),
});
export const syncSchema = z.object({ deviceId: deviceIdSchema, items: z.array(itemSchema).max(500) });

/**
 * Store positions one device recorded, possibly much earlier while offline.
 * Each device keeps its own row; a position only replaces that device's row when it is newer,
 * so retried or out-of-order requests never move a device backwards.
 * Times in the future (a fast device clock) are clamped to now.
 */
export function syncProgress(db: DB, userId: string, deviceId: string, userAgent: string | null, items: ProgressItem[]): ProgressSyncResponse {
  const now = nowIso();
  const upsertDevice = db.prepare(`INSERT INTO reading_devices (user_id, id, user_agent, last_sync_at) VALUES (?, ?, ?, ?)
    ON CONFLICT(user_id, id) DO UPDATE SET user_agent = COALESCE(excluded.user_agent, user_agent), last_sync_at = excluded.last_sync_at`);
  const upsert = db.prepare(`INSERT INTO reading_positions (user_id, book_id, device_id, percent, location, updated_at, received_at) VALUES (?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(user_id, book_id, device_id) DO UPDATE SET percent = excluded.percent, location = excluded.location, updated_at = excluded.updated_at, received_at = excluded.received_at
    WHERE excluded.updated_at > reading_positions.updated_at`);
  return db.transaction(() => {
    upsertDevice.run(userId, deviceId, userAgent?.slice(0, 300) ?? null, now);
    const results: ProgressSyncResponse['results'] = [];
    const touched = new Set<string>();
    for (const item of items) {
      try { requireBook(db, userId, item.bookId); } catch (e) {
        if (e instanceof HttpError && e.statusCode === 404) { results.push({ bookId: item.bookId, updatedAt: item.updatedAt, status: 'gone' }); continue; }
        throw e;
      }
      const at = new Date(item.updatedAt).toISOString();
      const when = at > now ? now : at;
      const r = upsert.run(userId, item.bookId, deviceId, item.percent, item.location, when, now);
      results.push({ bookId: item.bookId, updatedAt: item.updatedAt, status: r.changes ? 'applied' : 'stale' });
      if (r.changes) touched.add(item.bookId);
    }
    for (const bookId of touched) refreshSummary(db, userId, bookId);
    return { results };
  })();
}

/** reading_progress holds the newest position across all devices, for lists, sorting and "continue reading". */
function refreshSummary(db: DB, userId: string, bookId: string) {
  const newest = db.prepare(`SELECT percent, location, updated_at FROM reading_positions WHERE user_id = ? AND book_id = ?
    ORDER BY updated_at DESC, received_at DESC LIMIT 1`).get(userId, bookId) as { percent: number; location: string | null; updated_at: string } | undefined;
  if (!newest) {
    db.prepare('DELETE FROM reading_progress WHERE user_id = ? AND book_id = ?').run(userId, bookId);
    return;
  }
  db.prepare(`INSERT INTO reading_progress (user_id, book_id, percent, location, updated_at) VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(user_id, book_id) DO UPDATE SET percent = excluded.percent, location = excluded.location, updated_at = excluded.updated_at`)
    .run(userId, bookId, newest.percent, newest.location, newest.updated_at);
}

/** Every device's position in a book, newest first. */
export function listPositions(db: DB, userId: string, bookId: string): ReadingPosition[] {
  requireBook(db, userId, bookId);
  const rows = db.prepare(`SELECT p.device_id, d.name, d.user_agent, p.percent, p.location, p.updated_at FROM reading_positions p
    JOIN reading_devices d ON d.user_id = p.user_id AND d.id = p.device_id
    WHERE p.user_id = ? AND p.book_id = ? ORDER BY p.updated_at DESC`).all(userId, bookId) as
    { device_id: string; name: string | null; user_agent: string | null; percent: number; location: string | null; updated_at: string }[];
  return rows.map((r) => ({ deviceId: r.device_id, deviceName: r.name, userAgent: r.user_agent, percent: r.percent, location: r.location, updatedAt: r.updated_at }));
}

export function listDevices(db: DB, userId: string): ReadingDevice[] {
  const rows = db.prepare(`SELECT d.id, d.name, d.user_agent, d.last_sync_at, COUNT(p.book_id) AS books FROM reading_devices d
    LEFT JOIN reading_positions p ON p.user_id = d.user_id AND p.device_id = d.id
    WHERE d.user_id = ? GROUP BY d.id ORDER BY d.last_sync_at DESC`).all(userId) as
    { id: string; name: string | null; user_agent: string | null; last_sync_at: string; books: number }[];
  return rows.map((r) => ({ id: r.id, name: r.name, userAgent: r.user_agent, lastSyncAt: r.last_sync_at, books: r.books }));
}

/** Name a device. A device that has not synced yet is registered, so it can be named before its first book. */
export function renameDevice(db: DB, userId: string, deviceId: string, name: string | null, userAgent: string | null): ReadingDevice {
  db.prepare(`INSERT INTO reading_devices (user_id, id, name, user_agent, last_sync_at) VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(user_id, id) DO UPDATE SET name = excluded.name`).run(userId, deviceId, name, userAgent?.slice(0, 300) ?? null, nowIso());
  return listDevices(db, userId).find((d) => d.id === deviceId)!;
}

/** Forget a device and its positions; each book falls back to the newest position left on other devices. */
export function deleteDevice(db: DB, userId: string, deviceId: string) {
  db.transaction(() => {
    const books = db.prepare('SELECT book_id FROM reading_positions WHERE user_id = ? AND device_id = ?').all(userId, deviceId) as { book_id: string }[];
    const r = db.prepare('DELETE FROM reading_devices WHERE user_id = ? AND id = ?').run(userId, deviceId);
    if (!r.changes) throw notFound();
    for (const b of books) refreshSummary(db, userId, b.book_id);
  })();
}
