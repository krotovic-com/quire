import type {
  BookMetadata, CleanupCheck, CleanupFieldChange, CleanupNameVariant, CleanupRun, CleanupState, CleanupSuggestion, MessagePart, MetadataField, MetadataSource,
} from '@quire/shared';
import type { AppContext } from '../context.js';
import { badRequest, notFound } from '../lib/errors.js';
import { newId, nowIso } from '../lib/ids.js';
import { detectLanguage } from '../metadata/language.js';
import { fold, groupNames, personKey, seriesKey, tidyBook, type NameCount, type NameGroup } from '../metadata/names.js';
import { lookupBook } from '../metadata/pipeline.js';
import { downloadImage, saveCover } from '../metadata/cover.js';
import { writeMetadata, type BookRow } from './books.js';
import { getSettings } from './settings.js';

type Sources = Partial<Record<MetadataField, MetadataSource>>;

/** Books whose details are looked up in one run; the rest wait for the next. Lookups hit public APIs and Claude. */
export const LOOKUP_BATCH = 25;
/** A book looked up this recently and still incomplete is not looked up again. */
const RECHECK_DAYS = 30;
/** Names sent to Claude in one request. */
const AI_NAMES_CHUNK = 800;

interface RunRow {
  library_id: string; user_id: string; status: CleanupRun['status']; checks: string; used_ai: number; books_checked: number; books_left: number;
  message_parts: string | null; started_at: string; finished_at: string | null;
}
interface SuggestionRow { id: string; library_id: string; kind: CleanupSuggestion['kind']; book_id: string | null; signature: string; payload: string; created_at: string }

type NamePayload = { canonical: string; variants: CleanupNameVariant[]; byAi: boolean };
type BookPayload = { changes: CleanupFieldChange[]; cover: string | null };

/** Library ids with a scan in progress in this process, and how to wait for it. */
const running = new Map<string, Promise<void>>();

export function aiAvailable(ctx: AppContext, userId: string): boolean {
  return !!ctx.ai && !ctx.config.offline && !getSettings(ctx.db, userId).disabledSources.includes('ai');
}

const isEmpty = (v: unknown) => v === undefined || v === null || v === '' || (Array.isArray(v) && v.length === 0);
const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

function libraryBooks(ctx: AppContext, libraryId: string): BookRow[] {
  return ctx.db.prepare('SELECT b.* FROM books b JOIN library_books lb ON lb.book_id = b.id WHERE lb.library_id = ? ORDER BY b.title_sort').all(libraryId) as BookRow[];
}

function toRun(r: RunRow): CleanupRun {
  // A run that this process isn't doing was cut short by a restart.
  const lost = r.status === 'running' && !running.has(r.library_id);
  return {
    status: lost ? 'failed' : r.status,
    checks: JSON.parse(r.checks) as CleanupCheck[],
    usedAi: !!r.used_ai,
    booksChecked: r.books_checked,
    booksLeft: r.books_left,
    message: lost ? { key: 'cleanup.msg.interrupted' } : r.message_parts ? (JSON.parse(r.message_parts) as MessagePart) : null,
    startedAt: r.started_at,
    finishedAt: r.finished_at,
  };
}

function toSuggestion(ctx: AppContext, r: SuggestionRow): CleanupSuggestion | null {
  if (r.kind === 'book') {
    const b = ctx.db.prepare('SELECT id, kind, metadata, has_cover, cover_version, file_name FROM books WHERE id = ?').get(r.book_id) as
      Pick<BookRow, 'id' | 'kind' | 'metadata' | 'has_cover' | 'cover_version' | 'file_name'> | undefined;
    if (!b) return null;
    const md = JSON.parse(b.metadata) as BookMetadata;
    const p = JSON.parse(r.payload) as BookPayload;
    return {
      id: r.id, kind: 'book', createdAt: r.created_at, changes: p.changes, cover: p.cover,
      book: { id: b.id, title: md.title ?? b.file_name, authors: md.authors ?? [], kind: b.kind, hasCover: !!b.has_cover, coverVersion: b.cover_version },
    };
  }
  const p = JSON.parse(r.payload) as NamePayload;
  return { id: r.id, kind: r.kind, createdAt: r.created_at, canonical: p.canonical, variants: p.variants, byAi: p.byAi };
}

export function cleanupState(ctx: AppContext, userId: string, libraryId: string): CleanupState {
  const run = ctx.db.prepare('SELECT * FROM cleanup_runs WHERE library_id = ?').get(libraryId) as RunRow | undefined;
  const rows = ctx.db.prepare(`SELECT * FROM cleanup_suggestions WHERE library_id = ?
    ORDER BY CASE kind WHEN 'authors' THEN 0 WHEN 'series' THEN 1 ELSE 2 END, created_at, rowid`).all(libraryId) as SuggestionRow[];
  return {
    run: run ? toRun(run) : null,
    suggestions: rows.map((r) => toSuggestion(ctx, r)).filter((s): s is CleanupSuggestion => !!s),
    aiAvailable: aiAvailable(ctx, userId),
  };
}

/** Resolves when the library's scan (if any) has finished. For tests and shutdown. */
export const cleanupIdle = (libraryId: string) => running.get(libraryId) ?? Promise.resolve();

export function startCleanup(ctx: AppContext, userId: string, libraryId: string, checks: CleanupCheck[], useAi: boolean): CleanupState {
  if (running.has(libraryId)) throw badRequest('A cleanup is already running for this library.');
  if (!checks.length) throw badRequest('Pick at least one thing to look for.');
  const db = ctx.db;
  db.transaction(() => {
    db.prepare('DELETE FROM cleanup_suggestions WHERE library_id = ?').run(libraryId);
    db.prepare(`INSERT INTO cleanup_runs (library_id, user_id, status, checks, used_ai, books_checked, books_left, message_parts, started_at, finished_at)
      VALUES (?, ?, 'running', ?, 0, 0, 0, NULL, ?, NULL)
      ON CONFLICT(library_id) DO UPDATE SET user_id = excluded.user_id, status = 'running', checks = excluded.checks, used_ai = 0, books_checked = 0, books_left = 0,
        message_parts = NULL, started_at = excluded.started_at, finished_at = NULL`).run(libraryId, userId, JSON.stringify(checks), nowIso());
  })();
  const job = scan(ctx, userId, libraryId, new Set(checks), useAi && aiAvailable(ctx, userId))
    .then(() => {
      db.prepare("UPDATE cleanup_runs SET status = 'done', finished_at = ? WHERE library_id = ?").run(nowIso(), libraryId);
    })
    .catch((e: Error) => {
      console.warn(`Library cleanup failed: ${e.message}`);
      db.prepare("UPDATE cleanup_runs SET status = 'failed', message_parts = ?, finished_at = ? WHERE library_id = ?")
        .run(JSON.stringify({ key: 'cleanup.msg.failed', vars: { detail: e.message } }), nowIso(), libraryId);
    })
    .finally(() => running.delete(libraryId));
  running.set(libraryId, job);
  return cleanupState(ctx, userId, libraryId);
}

function dismissed(ctx: AppContext, libraryId: string): Set<string> {
  return new Set((ctx.db.prepare('SELECT signature FROM cleanup_dismissed WHERE library_id = ?').all(libraryId) as { signature: string }[]).map((r) => r.signature));
}

const nameSignature = (kind: string, g: { canonical: string; variants: string[] }) => `${kind}:${[...g.variants].sort().join('|')}=>${g.canonical}`;
const changeSignature = (bookId: string, c: Pick<CleanupFieldChange, 'field' | 'to'>) => `book:${bookId}:${c.field}:${JSON.stringify(c.to)}`;
const coverSignature = (bookId: string) => `cover:${bookId}`;

function insertSuggestion(ctx: AppContext, libraryId: string, kind: CleanupSuggestion['kind'], bookId: string | null, signature: string, payload: NamePayload | BookPayload) {
  ctx.db.prepare('INSERT INTO cleanup_suggestions (id, library_id, kind, book_id, signature, payload, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run(newId(), libraryId, kind, bookId, signature, JSON.stringify(payload), nowIso());
}

async function scan(ctx: AppContext, userId: string, libraryId: string, checks: Set<CleanupCheck>, useAi: boolean) {
  const db = ctx.db;
  // Let the request that started the scan answer first.
  await new Promise((r) => setImmediate(r));
  const lang = (db.prepare('SELECT language FROM libraries WHERE id = ?').get(libraryId) as { language: string | null } | undefined)?.language ?? null;
  const skip = dismissed(ctx, libraryId);
  let usedAi = false;
  const markAi = () => { if (!usedAi) { usedAi = true; db.prepare('UPDATE cleanup_runs SET used_ai = 1 WHERE library_id = ?').run(libraryId); } };

  for (const kind of ['authors', 'series'] as const) {
    if (!checks.has(kind)) continue;
    const books = libraryBooks(ctx, libraryId);
    const counts = new Map<string, CleanupNameVariant>();
    for (const b of books) {
      const md = JSON.parse(b.metadata) as BookMetadata;
      const locked = (JSON.parse(b.sources) as Sources)[kind] === 'user';
      const names = kind === 'authors' ? [...new Set(md.authors ?? [])] : md.series ? [md.series] : [];
      for (const n of names) {
        const c = counts.get(n) ?? { name: n, books: 0, locked: 0 };
        c.books++;
        if (locked) c.locked++;
        counts.set(n, c);
      }
    }
    const list: NameCount[] = [...counts.values()].map((c) => ({ name: c.name, books: c.books }));
    let groups: (NameGroup & { byAi: boolean })[] = groupNames(kind, list).map((g) => ({ ...g, byAi: false }));
    if (useAi && ctx.ai?.groupNames && list.length > 1) {
      const fromAi = await groupWithAi(ctx, kind, list, groups, lang);
      if (fromAi) {
        markAi();
        // Claude's groups win; rule-based ones stay where they are certain (same letters) and Claude didn't touch them.
        const key = kind === 'authors' ? personKey : seriesKey;
        const taken = new Set(fromAi.flatMap((g) => g.variants));
        groups = [
          ...fromAi.map((g) => ({ ...g, byAi: true })),
          ...groups.filter((g) => !g.variants.some((v) => taken.has(v)) && new Set(g.variants.map(key)).size === 1),
        ];
      }
    }
    for (const g of groups) {
      if (skip.has(nameSignature(kind, g))) continue;
      const variants = g.variants.map((v) => counts.get(v)!);
      if (!variants.some((v) => v.name !== g.canonical && v.books > v.locked)) continue;
      variants.sort((a, b) => b.books - a.books || a.name.localeCompare(b.name));
      insertSuggestion(ctx, libraryId, kind, null, nameSignature(kind, g), { canonical: g.canonical, variants, byAi: g.byAi });
    }
  }

  if (!checks.has('metadata') && !checks.has('tidy')) return;
  const books = libraryBooks(ctx, libraryId);
  const staleBefore = new Date(Date.now() - RECHECK_DAYS * 86400_000).toISOString();
  const checkedAt = new Map((db.prepare(`SELECT c.book_id, c.checked_at FROM cleanup_checked c JOIN library_books lb ON lb.book_id = c.book_id WHERE lb.library_id = ?`)
    .all(libraryId) as { book_id: string; checked_at: string }[]).map((r) => [r.book_id, r.checked_at]));

  // Books with gaps, least recently looked up first.
  const weak = checks.has('metadata')
    ? books.filter((b) => isWeak(b, lang) && (checkedAt.get(b.id) ?? '') < staleBefore)
      .sort((a, b) => (checkedAt.get(a.id) ?? '').localeCompare(checkedAt.get(b.id) ?? ''))
    : [];
  const toLookUp = new Set(weak.slice(0, LOOKUP_BATCH).map((b) => b.id));
  db.prepare('UPDATE cleanup_runs SET books_left = ? WHERE library_id = ?').run(weak.length, libraryId);
  let checked = 0;

  for (const b of books) {
    const md = JSON.parse(b.metadata) as BookMetadata;
    const sources = JSON.parse(b.sources) as Sources;
    const changes = new Map<MetadataField, CleanupFieldChange>();
    const working: BookMetadata = { ...md };
    const workingSources: Sources = { ...sources };

    if (checks.has('tidy')) {
      for (const [f, v] of Object.entries(tidyBook(md, b.file_name)) as [MetadataField, BookMetadata[MetadataField]][]) {
        if (sources[f] === 'user') continue;
        changes.set(f, { field: f, from: md[f] ?? null, to: v ?? null, source: sources[f] ?? 'file', reason: 'tidy' });
        (working as Record<string, unknown>)[f] = v;
      }
    }

    let cover: string | null = null;
    if (toLookUp.has(b.id)) {
      try {
        const res = await lookupBook(ctx, userId, b, { metadata: working, sources: workingSources }, lang);
        if (res.usedAi) markAi();
        for (const [f, v] of Object.entries(res.metadata) as [MetadataField, BookMetadata[MetadataField]][]) {
          if (sources[f] === 'user' || isEmpty(v) || same(v, working[f])) continue;
          changes.set(f, { field: f, from: md[f] ?? null, to: v ?? null, source: res.sources[f] ?? 'file', reason: isEmpty(working[f]) ? 'missing' : 'language' });
        }
        if (!b.has_cover) cover = res.covers[0] ?? null;
      } catch (e) {
        console.warn(`Cleanup lookup failed for ${b.id}: ${(e as Error).message}`);
      }
      db.prepare('INSERT INTO cleanup_checked (book_id, checked_at) VALUES (?, ?) ON CONFLICT(book_id) DO UPDATE SET checked_at = excluded.checked_at').run(b.id, nowIso());
      checked++;
      db.prepare('UPDATE cleanup_runs SET books_checked = ?, books_left = ? WHERE library_id = ?').run(checked, weak.length - checked, libraryId);
    }

    const kept = [...changes.values()].filter((c) => !skip.has(changeSignature(b.id, c)));
    if (cover && skip.has(coverSignature(b.id))) cover = null;
    if (kept.length || cover) insertSuggestion(ctx, libraryId, 'book', b.id, `book:${b.id}`, { changes: kept, cover });
  }
}

/** Missing something worth looking up, or a description in another language than the library's. */
function isWeak(b: BookRow, lang: string | null): boolean {
  const md = JSON.parse(b.metadata) as BookMetadata;
  const sources = JSON.parse(b.sources) as Sources;
  if (!b.has_cover) return true;
  const wanted: MetadataField[] = ['title', 'authors', 'description', 'publishedYear', 'subjects', 'language'];
  if (wanted.some((f) => isEmpty(md[f]) && sources[f] !== 'user')) return true;
  if (lang && md.description && sources.description !== 'user' && sources.description !== 'ai') {
    const detected = detectLanguage(md.description);
    if (detected && detected !== lang) return true;
  }
  return false;
}

async function groupWithAi(ctx: AppContext, kind: 'authors' | 'series', names: NameCount[], found: NameGroup[], language: string | null): Promise<NameGroup[] | null> {
  const key = kind === 'authors' ? personKey : seriesKey;
  // Sorted by surname-ish key so that look-alike names land in the same chunk.
  const sortKey = (n: string) => { const k = key(n).split(' '); return kind === 'authors' ? `${k.at(-1)} ${k.join(' ')}` : k.join(' '); };
  const sorted = [...names].sort((a, b) => sortKey(a.name).localeCompare(sortKey(b.name)));
  const known = new Set(names.map((n) => n.name));
  const used = new Set<string>();
  const out: NameGroup[] = [];
  let anyAnswer = false;
  for (let i = 0; i < sorted.length; i += AI_NAMES_CHUNK) {
    const chunk = sorted.slice(i, i + AI_NAMES_CHUNK);
    const inChunk = new Set(chunk.map((n) => n.name));
    const res = await ctx.ai!.groupNames!({ kind, names: chunk, found: found.filter((g) => g.variants.every((v) => inChunk.has(v))), language: language ?? undefined });
    if (!res) continue;
    anyAnswer = true;
    for (const g of res) {
      const canonical = g.canonical.replace(/\s+/g, ' ').trim();
      const variants = [...new Set(g.variants)].filter((v) => known.has(v) && !used.has(v));
      if (!canonical || canonical.length > 200 || !variants.length) continue;
      if (variants.length === 1 && variants[0] === canonical) continue;
      // A one-name "group" must stay recognisably the same name: no translating or swapping people.
      if (variants.length === 1 && fold(canonical).replace(/ /g, '').length < 2) continue;
      variants.forEach((v) => used.add(v));
      out.push({ canonical, variants });
    }
  }
  return anyAnswer ? out : null;
}

function requireSuggestion(ctx: AppContext, libraryId: string, id: string): SuggestionRow {
  const r = ctx.db.prepare('SELECT * FROM cleanup_suggestions WHERE id = ? AND library_id = ?').get(id, libraryId) as SuggestionRow | undefined;
  if (!r) throw notFound('Suggestion not found');
  return r;
}

export interface ApplyOptions {
  /** Name groups: the spelling to use instead of the suggested one. */
  canonical?: string;
  /** Name groups: which spellings to replace (default all). */
  variants?: string[];
  /** Book suggestions: which fields to change (default all). */
  fields?: MetadataField[];
  /** Book suggestions: use the found cover (default true). */
  cover?: boolean;
}

/** Make the change. Fields a person edited by hand, or that changed since the scan, are left alone. Returns how many books changed. */
export async function applySuggestion(ctx: AppContext, libraryId: string, id: string, opts: ApplyOptions = {}): Promise<number> {
  const r = requireSuggestion(ctx, libraryId, id);
  let changed = 0;
  if (r.kind === 'authors' || r.kind === 'series') {
    const p = JSON.parse(r.payload) as NamePayload;
    const canonical = (opts.canonical ?? p.canonical).replace(/\s+/g, ' ').trim();
    if (!canonical || canonical.length > 200) throw badRequest('Name must be 1–200 characters.');
    const all = p.variants.map((v) => v.name);
    const variants = new Set(opts.variants ?? all);
    if ([...variants].some((v) => !all.includes(v))) throw badRequest('That value does not look right.');
    ctx.db.transaction(() => {
      for (const b of libraryBooks(ctx, libraryId)) {
        const md = JSON.parse(b.metadata) as BookMetadata;
        const sources = JSON.parse(b.sources) as Sources;
        if (sources[r.kind as 'authors' | 'series'] === 'user') continue;
        if (r.kind === 'authors') {
          if (!md.authors?.some((a) => variants.has(a))) continue;
          const next = [...new Set(md.authors.map((a) => (variants.has(a) ? canonical : a)))];
          if (same(next, md.authors)) continue;
          md.authors = next;
        } else {
          if (!md.series || !variants.has(md.series) || md.series === canonical) continue;
          md.series = canonical;
        }
        writeMetadata(ctx.db, b.id, md, sources, JSON.parse(b.needs_review) as MetadataField[]);
        changed++;
      }
      ctx.db.prepare('DELETE FROM cleanup_suggestions WHERE id = ?').run(id);
    })();
    return changed;
  }

  const p = JSON.parse(r.payload) as BookPayload;
  const b = ctx.db.prepare('SELECT * FROM books WHERE id = ?').get(r.book_id) as BookRow | undefined;
  if (!b) throw notFound('Book not found');
  const md = JSON.parse(b.metadata) as BookMetadata;
  const sources = JSON.parse(b.sources) as Sources;
  let review = JSON.parse(b.needs_review) as MetadataField[];
  const fields = new Set(opts.fields ?? p.changes.map((c) => c.field));
  for (const c of p.changes) {
    if (!fields.has(c.field)) continue;
    // Edited by hand or changed since the scan: leave it.
    if (sources[c.field] === 'user' || !same(md[c.field], c.from)) continue;
    if (isEmpty(c.to)) delete md[c.field];
    else (md as Record<string, unknown>)[c.field] = c.to;
    sources[c.field] = c.source;
    // Someone looked at it here, so it doesn't need a second review on the book page.
    review = review.filter((f) => f !== c.field);
    changed = 1;
  }
  if (!md.title) md.title = b.file_name;
  if (changed) writeMetadata(ctx.db, b.id, md, sources, review);
  if (p.cover && opts.cover !== false && !b.has_cover) {
    const candidates = [...new Set([...(JSON.parse(b.cover_candidates) as string[]), p.cover])];
    ctx.db.prepare('UPDATE books SET cover_candidates = ? WHERE id = ?').run(JSON.stringify(candidates), b.id);
    const img = await downloadImage(ctx, p.cover);
    if (img && (await saveCover(ctx, b.id, img))) {
      ctx.db.prepare('UPDATE books SET has_cover = 1, cover_version = cover_version + 1 WHERE id = ?').run(b.id);
      changed = 1;
    }
  }
  ctx.db.prepare('DELETE FROM cleanup_suggestions WHERE id = ?').run(id);
  return changed;
}

/** Turn a suggestion down; the same suggestion won't come back in later scans. */
export function dismissSuggestion(ctx: AppContext, libraryId: string, id: string) {
  const r = requireSuggestion(ctx, libraryId, id);
  const signatures = r.kind === 'book'
    ? [...(JSON.parse(r.payload) as BookPayload).changes.map((c) => changeSignature(r.book_id!, c)), ...((JSON.parse(r.payload) as BookPayload).cover ? [coverSignature(r.book_id!)] : [])]
    : [r.signature];
  ctx.db.transaction(() => {
    for (const s of signatures) ctx.db.prepare('INSERT OR IGNORE INTO cleanup_dismissed (library_id, signature) VALUES (?, ?)').run(libraryId, s);
    ctx.db.prepare('DELETE FROM cleanup_suggestions WHERE id = ?').run(id);
  })();
}

/** Apply every open suggestion as suggested. Returns how many books changed. */
export async function applyAll(ctx: AppContext, libraryId: string): Promise<number> {
  if (running.has(libraryId)) throw badRequest('A cleanup is already running for this library.');
  const ids = (ctx.db.prepare(`SELECT id FROM cleanup_suggestions WHERE library_id = ? ORDER BY CASE kind WHEN 'book' THEN 1 ELSE 0 END, rowid`).all(libraryId) as { id: string }[]).map((r) => r.id);
  let n = 0;
  for (const id of ids) n += await applySuggestion(ctx, libraryId, id);
  return n;
}
