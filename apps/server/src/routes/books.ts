import fs from 'node:fs';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { AppContext } from '../context.js';
import { requireUser } from '../lib/auth.js';
import { badRequest, notFound } from '../lib/errors.js';
import { sendFile } from '../lib/sendFile.js';
import { acceptReview, addToLibrary, editMetadata, getBook, listBooks, listGroups, metadataValues, removeFromLibrary, type ListQuery, requireBook } from '../services/books.js';
import { setBookOverride } from '../services/presets.js';
import { deviceIdSchema, LEGACY_DEVICE, syncProgress } from '../services/progress.js';
import { requireRole } from '../services/libraries.js';
import { refreshBook } from '../metadata/pipeline.js';
import { downloadImage, saveCover } from '../metadata/cover.js';
import { cbzPage, imageMime, listCbzPages, listDirPages } from '../metadata/comic.js';

type IdParams = { id: string };
const MIME: Record<string, string> = { epub: 'application/epub+zip', pdf: 'application/pdf', cbz: 'application/vnd.comicbook+zip', cbr: 'application/vnd.comicbook-rar' };

const metadataPatch = z.object({
  title: z.string().max(500).nullable(),
  subtitle: z.string().max(500).nullable(),
  authors: z.array(z.string().max(200)).max(30).nullable(),
  series: z.string().max(300).nullable(),
  seriesIndex: z.string().max(20).nullable(),
  isbn: z.string().max(20).nullable(),
  publisher: z.string().max(300).nullable(),
  publishedYear: z.string().max(10).nullable(),
  language: z.string().max(8).nullable(),
  description: z.string().max(20000).nullable(),
  subjects: z.array(z.string().max(100)).max(50).nullable(),
  pageCount: z.number().int().positive().nullable(),
}).partial();

export function bookRoutes(app: FastifyInstance, ctx: AppContext) {
  const { db } = ctx;
  const pageCache = new Map<string, string[]>();

  const listQuery = (q: Record<string, string | undefined>): ListQuery => ({
    libraryId: q.libraryId || undefined,
    q: q.q,
    kind: q.kind === 'book' || q.kind === 'comic' ? q.kind : undefined,
    status: q.status === 'unread' || q.status === 'reading' || q.status === 'finished' ? q.status : undefined,
    language: q.language || undefined,
    sort: (['added', 'title', 'author', 'recent'] as const).find((s) => s === q.sort),
    limit: q.limit ? Number(q.limit) : undefined,
    offset: q.offset ? Number(q.offset) : undefined,
    author: q.author,
    series: q.series,
    without: q.without === 'author' || q.without === 'series' ? q.without : undefined,
  });

  app.get<{ Querystring: Record<string, string | undefined> }>('/api/books', async (req) => listBooks(db, requireUser(req).id, listQuery(req.query)));

  app.get<{ Querystring: Record<string, string | undefined> }>('/api/books/groups', async (req) => {
    const by = req.query.by;
    if (by !== 'author' && by !== 'series') throw badRequest('Unknown grouping.');
    return listGroups(db, requireUser(req).id, by, listQuery(req.query));
  });

  app.get<{ Querystring: { libraryId?: string } }>('/api/books/metadata-values', async (req) =>
    metadataValues(db, requireUser(req).id, req.query.libraryId || undefined));

  app.get<{ Params: IdParams }>('/api/books/:id', async (req) => getBook(db, requireUser(req).id, req.params.id));

  app.patch<{ Params: IdParams }>('/api/books/:id', async (req) => {
    const b = z.object({ metadata: metadataPatch }).parse(req.body);
    return editMetadata(db, requireUser(req).id, req.params.id, b.metadata as Record<string, never>);
  });

  app.post<{ Params: IdParams }>('/api/books/:id/accept-review', async (req) => acceptReview(db, requireUser(req).id, req.params.id));

  app.post<{ Params: IdParams }>('/api/books/:id/refresh', async (req) => {
    const u = requireUser(req);
    requireBook(db, u.id, req.params.id, true);
    const b = z.object({ libraryId: z.string().optional() }).parse(req.body ?? {});
    if (b.libraryId) requireRole(db, u.id, b.libraryId, 'reader');
    await refreshBook(ctx, u.id, req.params.id, b.libraryId);
    return getBook(db, u.id, req.params.id);
  });

  app.post<{ Params: IdParams }>('/api/books/:id/libraries', async (req) => {
    const u = requireUser(req);
    const b = z.object({ libraryId: z.string() }).parse(req.body);
    addToLibrary(db, u.id, req.params.id, b.libraryId);
    return getBook(db, u.id, req.params.id);
  });

  app.delete<{ Params: IdParams & { libraryId: string } }>('/api/books/:id/libraries/:libraryId', async (req) => {
    const deleted = removeFromLibrary(db, requireUser(req).id, req.params.id, req.params.libraryId);
    if (deleted) await ctx.storage.removeBook(req.params.id);
    return { ok: true, deleted };
  });

  // Older clients: one position, stamped now. Current clients sync through /api/progress/sync.
  app.put<{ Params: IdParams }>('/api/books/:id/progress', async (req) => {
    const u = requireUser(req);
    const b = z.object({ percent: z.number().min(0).max(1), location: z.string().max(2000).nullable(), deviceId: deviceIdSchema.optional() }).parse(req.body);
    requireBook(db, u.id, req.params.id);
    syncProgress(db, u.id, b.deviceId ?? LEGACY_DEVICE, req.headers['user-agent'] ?? null, [{ bookId: req.params.id, percent: b.percent, location: b.location, updatedAt: new Date().toISOString() }]);
    return { ok: true };
  });

  app.put<{ Params: IdParams }>('/api/books/:id/preset', async (req) => {
    const u = requireUser(req);
    requireBook(db, u.id, req.params.id);
    const b = z.object({ presetId: z.string().nullable() }).parse(req.body);
    setBookOverride(db, u.id, req.params.id, b.presetId);
    return getBook(db, u.id, req.params.id);
  });

  app.get<{ Params: IdParams; Querystring: { thumb?: string } }>('/api/books/:id/cover', async (req, reply) => {
    const { row } = requireBook(db, requireUser(req).id, req.params.id);
    if (!row.has_cover) throw notFound('No cover');
    const file = req.query.thumb ? ctx.storage.coverThumbPath(row.id) : ctx.storage.coverPath(row.id);
    return sendFile(req, reply, file, 'image/jpeg', { maxAge: 86400 * 30 });
  });

  app.post<{ Params: IdParams }>('/api/books/:id/cover', async (req) => {
    const u = requireUser(req);
    const { row } = requireBook(db, u.id, req.params.id, true);
    const b = z.object({ url: z.string().url() }).parse(req.body);
    const candidates = JSON.parse(row.cover_candidates) as string[];
    if (!candidates.includes(b.url)) throw badRequest('Pick one of the covers that were found.');
    const img = await downloadImage(ctx, b.url);
    if (!img || !(await saveCover(ctx, row.id, img))) throw badRequest('That cover could not be downloaded.');
    db.prepare('UPDATE books SET has_cover = 1, cover_version = cover_version + 1 WHERE id = ?').run(row.id);
    return getBook(db, u.id, row.id);
  });

  app.put<{ Params: IdParams }>('/api/books/:id/cover', async (req) => {
    const u = requireUser(req);
    const { row } = requireBook(db, u.id, req.params.id, true);
    const file = await req.file();
    if (!file) throw badRequest('Attach an image.');
    const buf = await file.toBuffer();
    if (!(await saveCover(ctx, row.id, buf))) throw badRequest('That image could not be used as a cover.');
    db.prepare('UPDATE books SET has_cover = 1, cover_version = cover_version + 1 WHERE id = ?').run(row.id);
    return getBook(db, u.id, row.id);
  });

  app.get<{ Params: IdParams; Querystring: { download?: string } }>('/api/books/:id/file', async (req, reply) => {
    const { row } = requireBook(db, requireUser(req).id, req.params.id);
    return sendFile(req, reply, ctx.storage.abs(row.storage_path), MIME[row.format] ?? 'application/octet-stream', {
      downloadName: req.query.download ? row.file_name : undefined,
      maxAge: 3600,
    });
  });

  const comicPages = async (row: { id: string; format: string; storage_path: string }) => {
    const hit = pageCache.get(row.id);
    if (hit) return hit;
    const pages = row.format === 'cbz' ? await listCbzPages(ctx.storage.abs(row.storage_path)) : await listDirPages(ctx.storage.comicDir(row.id));
    pageCache.set(row.id, pages);
    if (pageCache.size > 200) pageCache.delete(pageCache.keys().next().value!);
    return pages;
  };

  app.get<{ Params: IdParams }>('/api/books/:id/pages', async (req) => {
    const { row } = requireBook(db, requireUser(req).id, req.params.id);
    if (row.kind !== 'comic') throw badRequest('Not a comic');
    return { count: (await comicPages(row)).length };
  });

  app.get<{ Params: IdParams & { n: string } }>('/api/books/:id/pages/:n', async (req, reply) => {
    const { row } = requireBook(db, requireUser(req).id, req.params.id);
    if (row.kind !== 'comic') throw badRequest('Not a comic');
    const pages = await comicPages(row);
    const n = Number(req.params.n);
    if (!Number.isInteger(n) || n < 0 || n >= pages.length) throw notFound('No such page');
    reply.header('Cache-Control', 'private, max-age=31536000, immutable');
    if (row.format === 'cbz') {
      const p = await cbzPage(ctx.storage.abs(row.storage_path), pages, n);
      if (!p) throw notFound('No such page');
      return reply.type(p.mime).send(p.data);
    }
    const file = path.join(ctx.storage.comicDir(row.id), path.basename(pages[n]!));
    return reply.type(imageMime(file)).send(fs.createReadStream(file));
  });
}
