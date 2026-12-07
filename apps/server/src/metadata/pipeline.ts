import fs from 'node:fs';
import path from 'node:path';
import type { BookFormat, BookKind, BookMetadata, MessagePart, MetadataField, MetadataSource, ProviderId, UploadJob, UploadStatus } from '@quire/shared';
import { EN_MESSAGES, formatMessage } from '@quire/shared';
import type { AppContext } from '../context.js';
import { sha256File } from '../lib/hash.js';
import { newId } from '../lib/ids.js';
import { getSettings } from '../services/settings.js';
import { titleSort, writeMetadata, type BookRow } from '../services/books.js';
import { readEpub, isEpub } from './epub.js';
import { extractCbr, parseComicFileName, readCbz } from './comic.js';
import { detectLanguage } from './language.js';
import { comicVine, googleBooks, metron, openLibrary, type LookupQuery, type ProviderResult } from './providers.js';
import { coverJpegForAi, downloadImage, saveCover } from './cover.js';

export function detectFormat(fileName: string): BookFormat | null {
  const ext = path.extname(fileName).toLowerCase();
  if (ext === '.epub') return 'epub';
  if (ext === '.pdf') return 'pdf';
  if (ext === '.cbz') return 'cbz';
  if (ext === '.cbr') return 'cbr';
  return null;
}

const MAIN_FIELDS: MetadataField[] = ['title', 'authors', 'description', 'publishedYear', 'subjects', 'publisher', 'isbn', 'language'];

interface Extracted {
  kind: BookKind;
  metadata: BookMetadata;
  cover: Buffer | null;
  sampleText: string;
  pageCount: number | null;
}

async function extract(ctx: AppContext, format: BookFormat, file: string, bookId: string): Promise<Extracted> {
  if (format === 'epub') {
    const e = await readEpub(file);
    return { kind: 'book', metadata: e.metadata, cover: e.cover, sampleText: e.sampleText, pageCount: null };
  }
  if (format === 'cbz' || format === 'cbr') {
    const c = format === 'cbz' ? await readCbz(file) : await extractCbr(file, ctx.storage.comicDir(bookId));
    return { kind: 'comic', metadata: { ...c.metadata }, cover: c.cover, sampleText: '', pageCount: c.pages.length };
  }
  return { kind: 'book', metadata: {}, cover: null, sampleText: '', pageCount: null };
}

const isEmpty = (v: unknown) => v === undefined || v === null || v === '' || (Array.isArray(v) && v.length === 0);

/** Fill only fields that are still empty, remembering where each came from. */
function merge(target: BookMetadata, sources: Partial<Record<MetadataField, MetadataSource>>, incoming: BookMetadata, source: MetadataSource): MetadataField[] {
  const filled: MetadataField[] = [];
  for (const [k, v] of Object.entries(incoming) as [MetadataField, unknown][]) {
    if (isEmpty(v) || !isEmpty(target[k])) continue;
    (target as Record<string, unknown>)[k] = v;
    sources[k] = source;
    filled.push(k);
  }
  return filled;
}

export interface Enriched {
  metadata: BookMetadata;
  sources: Partial<Record<MetadataField, MetadataSource>>;
  needsReview: MetadataField[];
  covers: string[];
  matched: ProviderResult | null;
  usedAi: boolean;
}

/**
 * Run the metadata chain in the uploader's order:
 * file → catalogues (Open Library, Google Books for books; ComicVine, Metron for comics) → AI fallback.
 * Fields edited by a person (`keep`) are never overwritten.
 */
export async function enrich(ctx: AppContext, opts: {
  userId: string; bookId: string; kind: BookKind; fileName: string; fileMetadata: BookMetadata; sampleText: string;
  keep?: { metadata: BookMetadata; sources: Partial<Record<MetadataField, MetadataSource>> };
  /** Weak hints (from the file name) used only to search catalogues. */
  hints?: BookMetadata;
  /** The library's preferred language (ISO 639-1) for descriptions and subjects. */
  outputLanguage?: string | null;
}): Promise<Enriched> {
  const hints = opts.hints ?? {};
  const settings = getSettings(ctx.db, opts.userId);
  const metadata: BookMetadata = { ...(opts.keep?.metadata ?? {}) };
  const sources: Partial<Record<MetadataField, MetadataSource>> = { ...(opts.keep?.sources ?? {}) };
  const needsReview: MetadataField[] = [];
  const covers: string[] = [];
  let matched: ProviderResult | null = null;
  let usedAi = false;
  const enabled = (p: ProviderId) => !settings.disabledSources.includes(p);

  for (const step of settings.sourceOrder) {
    if (!enabled(step)) continue;
    if (step === 'file') {
      merge(metadata, sources, opts.fileMetadata, 'file');
      continue;
    }
    if (step === 'ai') {
      const missingCore = !metadata.title || !metadata.authors?.length;
      if (matched && !missingCore) continue;
      if (!ctx.ai || ctx.config.offline) continue;
      const coverJpeg = await coverJpegForAi(ctx, opts.bookId);
      const known = { ...opts.fileMetadata, ...metadata };
      const ai = await ctx.ai.suggestMetadata({ fileName: opts.fileName, kind: opts.kind, sampleText: opts.sampleText, coverJpeg, known, outputLanguage: opts.outputLanguage ?? undefined });
      if (ai) {
        const filled = merge(metadata, sources, ai, 'ai');
        if (filled.length) usedAi = true;
        if (settings.aiReviewRequired) needsReview.push(...filled);
      }
      continue;
    }
    if (ctx.config.offline) continue;
    const forKind = opts.kind === 'comic' ? ['comicvine', 'metron'] : ['openlibrary', 'googlebooks'];
    if (!forKind.includes(step)) continue;
    if (MAIN_FIELDS.every((f) => !isEmpty(metadata[f])) && covers.length) continue;
    const q: LookupQuery = {
      kind: opts.kind,
      isbn: metadata.isbn ?? opts.fileMetadata.isbn,
      title: metadata.title ?? opts.fileMetadata.title ?? hints.title,
      authors: metadata.authors ?? opts.fileMetadata.authors,
      series: metadata.series ?? opts.fileMetadata.series ?? hints.series,
      seriesIndex: metadata.seriesIndex ?? opts.fileMetadata.seriesIndex ?? hints.seriesIndex,
    };
    const fn = { openlibrary: openLibrary, googlebooks: googleBooks, comicvine: comicVine, metron }[step as 'openlibrary'];
    let res = await fn(ctx, q);
    // An ISBN miss can still match by title.
    if (!res && q.isbn && q.title) res = await fn(ctx, { ...q, isbn: undefined });
    if (!res) continue;
    // Language from a catalogue is only a hint; the file and the text are better evidence.
    const { language: _ignored, ...rest } = res.metadata;
    merge(metadata, sources, rest, res.source);
    covers.push(...res.covers);
    matched ??= res;
  }

  if (opts.outputLanguage && ctx.ai && !ctx.config.offline && enabled('ai')) {
    const filled = await localize(ctx.ai, metadata, sources, opts.outputLanguage);
    if (filled.length) {
      usedAi = true;
      if (settings.aiReviewRequired) needsReview.push(...filled.filter((f) => !needsReview.includes(f)));
    }
  }
  return { metadata, sources, needsReview, covers: [...new Set(covers)], matched, usedAi };
}

const CATALOGUES: MetadataSource[] = ['openlibrary', 'googlebooks', 'comicvine', 'metron'];

/** Whether a field still needs rewriting into `lang`: people's edits and AI output already in `lang` stay. */
function needsLocalizing(text: string, source: MetadataSource | undefined, lang: string): boolean {
  if (source === 'user' || source === 'ai') return false;
  // Catalogue entries are written in English; skip the round trip when English is wanted.
  if (lang === 'en' && source && CATALOGUES.includes(source)) return false;
  return detectLanguage(text) !== lang;
}

/**
 * Rewrite the description and subjects from the file or a catalogue into the library's language.
 * Returns the fields that changed; they are marked as AI-written.
 */
async function localize(ai: NonNullable<AppContext['ai']>, metadata: BookMetadata, sources: Partial<Record<MetadataField, MetadataSource>>, lang: string): Promise<MetadataField[]> {
  const description = metadata.description && needsLocalizing(metadata.description, sources.description, lang) ? metadata.description : undefined;
  const subjects = metadata.subjects?.length && needsLocalizing(metadata.subjects.join(', '), sources.subjects, lang) ? metadata.subjects : undefined;
  if (!description && !subjects) return [];
  const out = await ai.localizeMetadata({ description, subjects, to: lang });
  if (!out) return [];
  const changed: MetadataField[] = [];
  if (description && out.description) { metadata.description = out.description; sources.description = 'ai'; changed.push('description'); }
  if (subjects && out.subjects?.length) { metadata.subjects = out.subjects; sources.subjects = 'ai'; changed.push('subjects'); }
  return changed;
}

/** The language a book's metadata should be written in: the given library's, else the first of the person's libraries holding it that has one. */
export function libraryLanguage(ctx: AppContext, userId: string, bookId: string, libraryId?: string): string | null {
  if (libraryId) {
    const r = ctx.db.prepare('SELECT language FROM libraries WHERE id = ?').get(libraryId) as { language: string | null } | undefined;
    return r?.language ?? null;
  }
  const r = ctx.db.prepare(`SELECT l.language FROM library_books lb JOIN libraries l ON l.id = lb.library_id
    JOIN library_members m ON m.library_id = lb.library_id AND m.user_id = ?
    WHERE lb.book_id = ? AND l.language IS NOT NULL ORDER BY lb.added_at LIMIT 1`).get(userId, bookId) as { language: string } | undefined;
  return r?.language ?? null;
}

// ---------------------------------------------------------------------------
// Upload jobs

interface JobRow {
  id: string; user_id: string; library_id: string; file_name: string; file_size: number; temp_path: string | null; status: UploadStatus;
  message: string; message_parts: string | null; matched_by: MetadataSource | null; book_id: string | null; duplicate_of: string | null; created_at: string;
}

export const toJob = (r: JobRow): UploadJob => ({
  id: r.id, libraryId: r.library_id, fileName: r.file_name, fileSize: r.file_size, status: r.status, message: r.message,
  messageParts: r.message_parts ? (JSON.parse(r.message_parts) as MessagePart[]) : null,
  matchedBy: r.matched_by, bookId: r.book_id, duplicateOf: r.duplicate_of, createdAt: r.created_at,
});

/** A job status message: English text for logs and old clients, plus message keys the UI translates. */
export function jobMessage(...parts: MessagePart[]): Pick<JobRow, 'message' | 'message_parts'> {
  return {
    message: parts.map((p) => formatMessage('en', [EN_MESSAGES], p.key, p.vars)).join(' · '),
    message_parts: JSON.stringify(parts),
  };
}

function setJob(ctx: AppContext, id: string, patch: Partial<Pick<JobRow, 'status' | 'message' | 'message_parts' | 'matched_by' | 'book_id' | 'duplicate_of' | 'temp_path'>>) {
  const keys = Object.keys(patch) as (keyof typeof patch)[];
  if (!keys.length) return;
  ctx.db.prepare(`UPDATE upload_jobs SET ${keys.map((k) => `${k} = ?`).join(', ')} WHERE id = ?`).run(...keys.map((k) => patch[k] ?? null), id);
}

export function createJob(ctx: AppContext, userId: string, libraryId: string, fileName: string, fileSize: number, tempPath: string): UploadJob {
  const id = newId();
  const msg = jobMessage({ key: 'upload.msg.waiting' });
  ctx.db.prepare('INSERT INTO upload_jobs (id, user_id, library_id, file_name, file_size, temp_path, status, message, message_parts) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .run(id, userId, libraryId, fileName, fileSize, tempPath, 'queued', msg.message, msg.message_parts);
  return toJob(ctx.db.prepare('SELECT * FROM upload_jobs WHERE id = ?').get(id) as JobRow);
}

export function getJobRow(ctx: AppContext, id: string): JobRow | undefined {
  return ctx.db.prepare('SELECT * FROM upload_jobs WHERE id = ?').get(id) as JobRow | undefined;
}

export async function processJob(ctx: AppContext, jobId: string, opts: { force?: boolean } = {}): Promise<void> {
  const job = getJobRow(ctx, jobId);
  if (!job || !job.temp_path) return;
  const tmp = job.temp_path;
  const fail = async (...parts: MessagePart[]) => {
    setJob(ctx, jobId, { status: 'failed', ...jobMessage(...parts), temp_path: null });
    await fs.promises.rm(tmp, { force: true });
  };
  try {
    setJob(ctx, jobId, { status: 'processing', ...jobMessage({ key: 'upload.msg.reading' }) });
    let format = detectFormat(job.file_name);
    if (!format) return await fail({ key: 'upload.msg.unsupported' });
    if (format === 'cbz' && (await isEpub(tmp))) format = 'epub';
    const hash = await sha256File(tmp);

    // Same file already somewhere?
    const sameFile = ctx.db.prepare('SELECT * FROM books WHERE file_hash = ?').all(hash) as BookRow[];
    if (!opts.force && sameFile.length) {
      const inTarget = sameFile.find((b) => ctx.db.prepare('SELECT 1 FROM library_books WHERE library_id = ? AND book_id = ?').get(job.library_id, b.id));
      if (inTarget) {
        const lib = ctx.db.prepare('SELECT name FROM libraries WHERE id = ?').get(job.library_id) as { name: string };
        setJob(ctx, jobId, { status: 'duplicate', ...jobMessage({ key: 'upload.msg.sameFile', vars: { library: lib.name } }), duplicate_of: inTarget.id });
        return;
      }
      const accessible = sameFile.find((b) => ctx.db.prepare(`SELECT 1 FROM library_books lb JOIN library_members m ON m.library_id = lb.library_id AND m.user_id = ? WHERE lb.book_id = ?`).get(job.user_id, b.id));
      if (accessible) {
        ctx.db.prepare('INSERT OR IGNORE INTO library_books (library_id, book_id, added_by) VALUES (?, ?, ?)').run(job.library_id, accessible.id, job.user_id);
        setJob(ctx, jobId, { status: 'matched', ...jobMessage({ key: 'upload.msg.alsoAdded' }), book_id: accessible.id, matched_by: 'file', temp_path: null });
        await fs.promises.rm(tmp, { force: true });
        return;
      }
    }

    const bookId = newId();
    let ex: Extracted;
    try {
      ex = await extract(ctx, format, tmp, bookId);
    } catch (e) {
      await ctx.storage.removeBook(bookId);
      return await fail({ key: 'upload.msg.unreadable', vars: { detail: (e as Error).message } });
    }
    const nameGuess = ex.kind === 'comic' ? parseComicFileName(job.file_name) : { title: path.basename(job.file_name, path.extname(job.file_name)).replace(/[_]+/g, ' ').trim() };

    // ISBN duplicate inside the target library
    if (!opts.force && ex.metadata.isbn) {
      const dup = ctx.db.prepare('SELECT b.id FROM books b JOIN library_books lb ON lb.book_id = b.id WHERE lb.library_id = ? AND b.isbn = ?').get(job.library_id, ex.metadata.isbn) as { id: string } | undefined;
      if (dup) {
        await ctx.storage.removeBook(bookId);
        setJob(ctx, jobId, { status: 'duplicate', ...jobMessage({ key: 'upload.msg.sameIsbn', vars: { isbn: ex.metadata.isbn } }), duplicate_of: dup.id });
        return;
      }
    }

    let coverSaved = ex.cover ? await saveCover(ctx, bookId, ex.cover) : false;
    setJob(ctx, jobId, jobMessage({ key: 'upload.msg.lookingUp' }));

    const fileMetadata: BookMetadata = { ...ex.metadata };
    const sourcesPre: Partial<Record<MetadataField, MetadataSource>> = {};
    if (!fileMetadata.language && ex.sampleText) {
      const lang = detectLanguage(ex.sampleText);
      if (lang) { fileMetadata.language = lang; sourcesPre.language = 'detected'; }
    }
    const enriched = await enrich(ctx, { userId: job.user_id, bookId, kind: ex.kind, fileName: job.file_name, fileMetadata, sampleText: ex.sampleText, hints: nameGuess,
      outputLanguage: libraryLanguage(ctx, job.user_id, bookId, job.library_id) });
    if (sourcesPre.language && enriched.sources.language === 'file') enriched.sources.language = 'detected';
    if (!enriched.metadata.title) merge(enriched.metadata, enriched.sources, nameGuess, 'file');
    if (!coverSaved) {
      for (const url of enriched.covers) {
        const img = await downloadImage(ctx, url);
        if (img && (await saveCover(ctx, bookId, img))) { coverSaved = true; break; }
      }
    }

    const storagePath = await ctx.storage.moveIntoBook(bookId, tmp, job.file_name);
    ctx.db.transaction(() => {
      ctx.db.prepare(`INSERT INTO books (id, kind, format, file_name, file_size, file_hash, storage_path, has_cover, cover_version, page_count, cover_candidates, title_sort, added_by)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
        .run(bookId, ex.kind, format, job.file_name, job.file_size, hash, storagePath, coverSaved ? 1 : 0, coverSaved ? 1 : 0, ex.pageCount, JSON.stringify(enriched.covers), titleSort(enriched.metadata.title), job.user_id);
      writeMetadata(ctx.db, bookId, enriched.metadata, enriched.sources, enriched.needsReview);
      ctx.db.prepare('INSERT INTO library_books (library_id, book_id, added_by) VALUES (?, ?, ?)').run(job.library_id, bookId, job.user_id);
    })();

    const m = enriched.matched;
    const coverNote: MessagePart[] = enriched.covers.length > 1 ? [{ key: 'upload.msg.coversFound', vars: { count: enriched.covers.length } }] : [];
    if (enriched.needsReview.length) {
      setJob(ctx, jobId, { status: 'review', ...jobMessage(m ? m.matchedBy : { key: 'upload.msg.noMatch' }, { key: 'upload.msg.aiSuggested', vars: { count: enriched.needsReview.length } }), matched_by: 'ai', book_id: bookId, temp_path: null });
    } else if (m) {
      setJob(ctx, jobId, { status: 'matched', ...jobMessage(m.matchedBy, ...coverNote), matched_by: m.source, book_id: bookId, temp_path: null });
    } else {
      setJob(ctx, jobId, { status: 'matched', ...jobMessage({ key: Object.keys(fileMetadata).length ? 'upload.msg.fromFile' : 'upload.msg.fileNameOnly' }), matched_by: 'file', book_id: bookId, temp_path: null });
    }
  } catch (e) {
    await fail({ key: 'upload.msg.error', vars: { detail: (e as Error).message } });
  }
}

/** Re-run catalogue lookups for an existing book. Fields a person edited stay. */
export async function refreshBook(ctx: AppContext, userId: string, bookId: string, libraryId?: string): Promise<void> {
  const row = ctx.db.prepare('SELECT * FROM books WHERE id = ?').get(bookId) as BookRow;
  const oldMd = JSON.parse(row.metadata) as BookMetadata;
  const oldSources = JSON.parse(row.sources) as Partial<Record<MetadataField, MetadataSource>>;
  const keepMd: BookMetadata = {};
  const keepSources: Partial<Record<MetadataField, MetadataSource>> = {};
  for (const [k, s] of Object.entries(oldSources) as [MetadataField, MetadataSource][]) {
    if (s === 'user') { (keepMd as Record<string, unknown>)[k] = oldMd[k]; keepSources[k] = s; }
  }
  const res = await lookupBook(ctx, userId, row, { metadata: keepMd, sources: keepSources }, libraryLanguage(ctx, userId, bookId, libraryId));
  writeMetadata(ctx.db, bookId, res.metadata, res.sources, res.needsReview);
  const candidates = [...new Set([...(JSON.parse(row.cover_candidates) as string[]), ...res.covers])];
  ctx.db.prepare('UPDATE books SET cover_candidates = ? WHERE id = ?').run(JSON.stringify(candidates), bookId);
  if (!row.has_cover) {
    for (const url of candidates) {
      const img = await downloadImage(ctx, url);
      if (img && (await saveCover(ctx, bookId, img))) {
        ctx.db.prepare('UPDATE books SET has_cover = 1, cover_version = cover_version + 1 WHERE id = ?').run(bookId);
        break;
      }
    }
  }
}

/**
 * Run the metadata chain for a book that is already in the library, without saving anything.
 * `keep` is what must stay as it is; only the other fields are looked up.
 */
export async function lookupBook(ctx: AppContext, userId: string, row: BookRow,
  keep: { metadata: BookMetadata; sources: Partial<Record<MetadataField, MetadataSource>> }, outputLanguage: string | null): Promise<Enriched> {
  const file = ctx.storage.abs(row.storage_path);
  const oldMd = JSON.parse(row.metadata) as BookMetadata;
  let fileMetadata: BookMetadata = {};
  let sampleText = '';
  try {
    if (row.format === 'epub') { const e = await readEpub(file); fileMetadata = e.metadata; sampleText = e.sampleText; }
    else if (row.format === 'cbz') fileMetadata = (await readCbz(file)).metadata;
  } catch { /* keep going with catalogues */ }
  if (!fileMetadata.language && oldMd.language) fileMetadata.language = oldMd.language;
  if (!fileMetadata.title) fileMetadata.title = oldMd.title;
  if (!fileMetadata.authors) fileMetadata.authors = oldMd.authors;
  return enrich(ctx, { userId, bookId: row.id, kind: row.kind, fileName: row.file_name, fileMetadata, sampleText, keep, outputLanguage });
}

/** Simple serial queue so lookups stay gentle on public APIs. */
export class JobQueue {
  private queue: { id: string; force: boolean }[] = [];
  private running = false;
  private idleWaiters: (() => void)[] = [];
  constructor(private ctx: AppContext) {}
  push(id: string, force = false) {
    this.queue.push({ id, force });
    void this.run();
  }
  resume() {
    const rows = this.ctx.db.prepare("SELECT id FROM upload_jobs WHERE status IN ('queued','processing') ORDER BY created_at").all() as { id: string }[];
    for (const r of rows) this.push(r.id);
  }
  onIdle(): Promise<void> {
    if (!this.running && !this.queue.length) return Promise.resolve();
    return new Promise((r) => this.idleWaiters.push(r));
  }
  private async run() {
    if (this.running) return;
    this.running = true;
    while (this.queue.length) {
      const next = this.queue.shift()!;
      await processJob(this.ctx, next.id, { force: next.force });
    }
    this.running = false;
    this.idleWaiters.splice(0).forEach((r) => r());
  }
}
