import type { Book, BookFormat, BookGroup, GroupBy, MetadataValues, BookKind, BookMetadata, MetadataField, MetadataSource } from '@quire/shared';
import type { DB } from '../db/index.js';
import { badRequest, forbidden, notFound } from '../lib/errors.js';
import { nowIso } from '../lib/ids.js';
import { requireRole } from './libraries.js';

export interface BookRow {
  id: string; kind: BookKind; format: BookFormat; file_name: string; file_size: number; file_hash: string; storage_path: string;
  has_cover: number; cover_version: number; metadata: string; sources: string; needs_review: string; cover_candidates: string;
  page_count: number | null; added_by: string; created_at: string;
}

export const titleSort = (t: string | undefined) => (t ?? '').replace(/^(the|a|an)\s+/i, '').toLowerCase();

/** Libraries containing the book that the user belongs to, with the user's role. */
export function bookAccess(db: DB, userId: string, bookId: string) {
  return db.prepare(`SELECT l.id, l.name, m.role FROM library_books lb JOIN libraries l ON l.id = lb.library_id
    JOIN library_members m ON m.library_id = l.id AND m.user_id = ? WHERE lb.book_id = ? ORDER BY l.created_at`).all(userId, bookId) as { id: string; name: string; role: string }[];
}

export function requireBook(db: DB, userId: string, bookId: string, edit = false): { row: BookRow; access: ReturnType<typeof bookAccess> } {
  const row = db.prepare('SELECT * FROM books WHERE id = ?').get(bookId) as BookRow | undefined;
  const access = row ? bookAccess(db, userId, bookId) : [];
  if (!row || !access.length) throw notFound('Book not found');
  if (edit && !access.some((a) => a.role !== 'reader')) throw forbidden('You can only read this book. Ask an owner for edit access.');
  return { row, access };
}

export function toBook(db: DB, userId: string, row: BookRow, access = bookAccess(db, userId, row.id)): Book {
  const progress = db.prepare('SELECT percent, location, updated_at AS updatedAt FROM reading_progress WHERE user_id = ? AND book_id = ?').get(userId, row.id) as Book['progress'] | undefined;
  const override = db.prepare('SELECT preset_id FROM book_preset_overrides WHERE user_id = ? AND book_id = ?').get(userId, row.id) as { preset_id: string } | undefined;
  const adder = db.prepare('SELECT display_name FROM users WHERE id = ?').get(row.added_by) as { display_name: string } | undefined;
  return {
    id: row.id,
    kind: row.kind,
    format: row.format,
    fileName: row.file_name,
    fileSize: row.file_size,
    hasCover: !!row.has_cover,
    coverVersion: row.cover_version,
    metadata: JSON.parse(row.metadata) as BookMetadata,
    sources: JSON.parse(row.sources),
    needsReview: JSON.parse(row.needs_review),
    coverCandidates: JSON.parse(row.cover_candidates),
    pageCount: row.page_count,
    addedBy: row.added_by,
    addedByName: adder?.display_name ?? 'Someone',
    createdAt: row.created_at,
    libraries: access.map((a) => ({ id: a.id, name: a.name })),
    progress: progress ?? null,
    presetId: override?.preset_id ?? null,
    canEdit: access.some((a) => a.role !== 'reader'),
  };
}

export interface ListQuery {
  libraryId?: string; q?: string; kind?: BookKind; status?: 'unread' | 'reading' | 'finished'; language?: string;
  sort?: 'added' | 'title' | 'author' | 'recent'; limit?: number; offset?: number;
  /** Only books by this author (exact name). */
  author?: string;
  /** Only books in this series (exact name); sorted by number in series. */
  series?: string;
  /** Only books with no author / no series. */
  without?: 'author' | 'series';
}

/** WHERE clauses shared by the book list and the grouped view. */
function bookFilters(db: DB, userId: string, query: ListQuery) {
  const where: string[] = [];
  const args: unknown[] = [userId];
  if (query.libraryId) {
    requireRole(db, userId, query.libraryId, 'reader');
    where.push('b.id IN (SELECT book_id FROM library_books WHERE library_id = ?)');
    args.push(query.libraryId);
  } else {
    where.push('b.id IN (SELECT lb.book_id FROM library_books lb JOIN library_members m ON m.library_id = lb.library_id AND m.user_id = ?)');
    args.push(userId);
  }
  const scopeWhere = [...where];
  const scopeArgs = [...args];
  if (query.kind) { where.push('b.kind = ?'); args.push(query.kind); }
  if (query.language) { where.push('b.language = ?'); args.push(query.language); }
  if (query.status === 'unread') where.push('(p.percent IS NULL OR p.percent = 0)');
  if (query.status === 'reading') where.push('(p.percent > 0 AND p.percent < 0.99)');
  if (query.status === 'finished') where.push('p.percent >= 0.99');
  if (query.q?.trim()) {
    where.push(`(b.metadata LIKE ? OR b.file_name LIKE ?)`);
    const like = `%${query.q.trim().replace(/[%_]/g, '')}%`;
    args.push(like, like);
  }
  if (query.author !== undefined) { where.push("EXISTS (SELECT 1 FROM json_each(b.metadata, '$.authors') WHERE value = ?)"); args.push(query.author); }
  if (query.series !== undefined) { where.push("json_extract(b.metadata, '$.series') = ?"); args.push(query.series); }
  if (query.without === 'author') where.push("COALESCE(json_array_length(b.metadata, '$.authors'), 0) = 0");
  if (query.without === 'series') where.push("COALESCE(json_extract(b.metadata, '$.series'), '') = ''");
  const from = `FROM books b LEFT JOIN reading_progress p ON p.book_id = b.id AND p.user_id = ? WHERE ${where.join(' AND ')}`;
  const scopeFrom = `FROM books b LEFT JOIN reading_progress p ON p.book_id = b.id AND p.user_id = ? WHERE ${scopeWhere.join(' AND ')}`;
  return { from, args, scopeFrom, scopeArgs };
}

export function listBooks(db: DB, userId: string, query: ListQuery): { items: Book[]; total: number; languages: string[] } {
  const { from, args, scopeFrom, scopeArgs } = bookFilters(db, userId, query);
  const bySeries = "CAST(json_extract(b.metadata, '$.seriesIndex') AS REAL) IS NULL, CAST(json_extract(b.metadata, '$.seriesIndex') AS REAL) ASC";
  const order = query.series !== undefined ? `${bySeries}, b.title_sort ASC` : {
    added: 'b.created_at DESC',
    title: 'b.title_sort ASC',
    author: "json_extract(b.metadata, '$.authors[0]') ASC, b.title_sort ASC",
    recent: 'p.updated_at IS NULL, p.updated_at DESC, b.created_at DESC',
  }[query.sort ?? 'added'];
  const total = (db.prepare(`SELECT COUNT(*) AS n ${from}`).get(...args) as { n: number }).n;
  const rows = db.prepare(`SELECT b.* ${from} ORDER BY ${order} LIMIT ? OFFSET ?`).all(...args, Math.min(query.limit ?? 200, 500), query.offset ?? 0) as BookRow[];
  const languages = (db.prepare(`SELECT DISTINCT b.language ${scopeFrom} AND b.language IS NOT NULL ORDER BY b.language`)
    .all(...scopeArgs) as { language: string }[]).map((r) => r.language);
  return { items: rows.map((r) => toBook(db, userId, r)), total, languages };
}

/**
 * Books matching the filters, grouped by author or series. A book with two authors is in both
 * authors' groups. `name: null` is the group of books without an author / series.
 * Each group carries up to three books (most recently added first) for its cover stack.
 */
export function listGroups(db: DB, userId: string, by: GroupBy, query: ListQuery): { groups: BookGroup[]; total: number } {
  const { from, args } = bookFilters(db, userId, query);
  const rows = db.prepare(`SELECT b.*, p.percent AS read_percent ${from} ORDER BY b.created_at DESC`).all(...args) as (BookRow & { read_percent: number | null })[];
  const groups = new Map<string | null, { rows: typeof rows; finished: number }>();
  for (const r of rows) {
    const md = JSON.parse(r.metadata) as BookMetadata;
    const names = by === 'author' ? [...new Set((md.authors ?? []).map((a) => a.trim()).filter(Boolean))] : md.series?.trim() ? [md.series] : [];
    for (const name of names.length ? names : [null]) {
      const g = groups.get(name) ?? { rows: [], finished: 0 };
      g.rows.push(r);
      if ((r.read_percent ?? 0) >= 0.99) g.finished++;
      groups.set(name, g);
    }
  }
  return {
    total: rows.length,
    groups: [...groups].map(([name, g]) => ({ name, count: g.rows.length, finished: g.finished, books: g.rows.slice(0, 3).map((r) => toBook(db, userId, r)) })),
  };
}

/** Distinct values used in the books a user can see, most used first, for autocomplete in the editor. */
export function metadataValues(db: DB, userId: string, libraryId?: string): MetadataValues {
  const { from, args } = bookFilters(db, userId, { libraryId });
  const counts = { authors: new Map<string, number>(), series: new Map<string, number>(), publisher: new Map<string, number>(), subjects: new Map<string, number>() };
  const bump = (m: Map<string, number>, v: unknown) => {
    if (typeof v !== 'string' || !v.trim()) return;
    m.set(v.trim(), (m.get(v.trim()) ?? 0) + 1);
  };
  for (const r of db.prepare(`SELECT b.metadata ${from}`).all(...args) as { metadata: string }[]) {
    const md = JSON.parse(r.metadata) as BookMetadata;
    new Set(md.authors ?? []).forEach((a) => bump(counts.authors, a));
    new Set(md.subjects ?? []).forEach((s) => bump(counts.subjects, s));
    bump(counts.series, md.series);
    bump(counts.publisher, md.publisher);
  }
  const sorted = (m: Map<string, number>) => [...m].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([v]) => v);
  return { authors: sorted(counts.authors), series: sorted(counts.series), publisher: sorted(counts.publisher), subjects: sorted(counts.subjects) };
}

const EDITABLE: MetadataField[] = ['title', 'subtitle', 'authors', 'series', 'seriesIndex', 'isbn', 'publisher', 'publishedYear', 'language', 'description', 'subjects', 'pageCount'];

export function writeMetadata(db: DB, bookId: string, metadata: BookMetadata, sources: Partial<Record<MetadataField, MetadataSource>>, needsReview: MetadataField[]) {
  db.prepare('UPDATE books SET metadata = ?, sources = ?, needs_review = ?, title_sort = ?, language = ?, isbn = ? WHERE id = ?')
    .run(JSON.stringify(metadata), JSON.stringify(sources), JSON.stringify(needsReview), titleSort(metadata.title), metadata.language ?? null, metadata.isbn ?? null, bookId);
}

/** Edits by a person: fields become "Edited" and leave the review list. */
export function editMetadata(db: DB, userId: string, bookId: string, patch: Partial<BookMetadata>): Book {
  const { row } = requireBook(db, userId, bookId, true);
  const md = JSON.parse(row.metadata) as BookMetadata;
  const sources = JSON.parse(row.sources) as Partial<Record<MetadataField, MetadataSource>>;
  let review = JSON.parse(row.needs_review) as MetadataField[];
  for (const [k, v] of Object.entries(patch) as [MetadataField, unknown][]) {
    if (!EDITABLE.includes(k)) throw badRequest(`Unknown field ${k}`);
    if (v === null || v === '' || (Array.isArray(v) && !v.length)) delete md[k];
    else (md as Record<string, unknown>)[k] = v;
    sources[k] = 'user';
    review = review.filter((f) => f !== k);
  }
  if (!md.title) throw badRequest('A book needs a title.');
  writeMetadata(db, bookId, md, sources, review);
  return getBook(db, userId, bookId);
}

export function acceptReview(db: DB, userId: string, bookId: string): Book {
  const { row } = requireBook(db, userId, bookId, true);
  db.prepare("UPDATE books SET needs_review = '[]' WHERE id = ?").run(row.id);
  return getBook(db, userId, bookId);
}

export function getBook(db: DB, userId: string, bookId: string): Book {
  const { row, access } = requireBook(db, userId, bookId);
  return toBook(db, userId, row, access);
}

export function setProgress(db: DB, userId: string, bookId: string, percent: number, location: string | null) {
  requireBook(db, userId, bookId);
  const p = Math.max(0, Math.min(1, percent));
  db.prepare(`INSERT INTO reading_progress (user_id, book_id, percent, location, updated_at) VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(user_id, book_id) DO UPDATE SET percent = excluded.percent, location = excluded.location, updated_at = excluded.updated_at`)
    .run(userId, bookId, p, location, nowIso());
}

export function addToLibrary(db: DB, userId: string, bookId: string, libraryId: string) {
  requireBook(db, userId, bookId);
  requireRole(db, userId, libraryId, 'editor');
  db.prepare('INSERT OR IGNORE INTO library_books (library_id, book_id, added_by) VALUES (?, ?, ?)').run(libraryId, bookId, userId);
}

/** Removes from a library; returns true when the book is now in no library and was deleted. */
export function removeFromLibrary(db: DB, userId: string, bookId: string, libraryId: string): boolean {
  requireBook(db, userId, bookId);
  requireRole(db, userId, libraryId, 'editor');
  db.prepare('DELETE FROM library_books WHERE library_id = ? AND book_id = ?').run(libraryId, bookId);
  const left = db.prepare('SELECT 1 FROM library_books WHERE book_id = ?').get(bookId);
  if (!left) db.prepare('DELETE FROM books WHERE id = ?').run(bookId);
  return !left;
}
