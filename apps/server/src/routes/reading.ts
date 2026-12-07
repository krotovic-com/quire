import fs from 'node:fs';
import { pipeline } from 'node:stream/promises';
import type { FastifyInstance } from 'fastify';
import type { DictPacksInfo, StorageInfo } from '@quire/shared';
import type { AppContext } from '../context.js';
import { requireUser } from '../lib/auth.js';
import { badRequest, forbidden } from '../lib/errors.js';
import { newId } from '../lib/ids.js';
import { requireBook } from '../services/books.js';
import {
  createHighlight, deleteHighlight, highlightPatchSchema, highlightsMarkdown, listAllHighlights, listHighlights, newHighlightSchema, updateHighlight,
} from '../services/highlights.js';
import type { DictionaryPacks } from '../services/dictionaries.js';

/** Highlights, storage use and offline dictionary packs. */
export function readingRoutes(app: FastifyInstance, ctx: AppContext, dict: DictionaryPacks) {
  const { db } = ctx;

  // ---- Highlights & notes (always private to the reader) ----
  app.get<{ Params: { id: string } }>('/api/books/:id/highlights', async (req) => listHighlights(db, requireUser(req).id, req.params.id));
  app.post<{ Params: { id: string } }>('/api/books/:id/highlights', async (req) =>
    createHighlight(db, requireUser(req).id, req.params.id, newHighlightSchema.parse(req.body)));
  app.get<{ Params: { id: string } }>('/api/books/:id/highlights.md', async (req, reply) => {
    const u = requireUser(req);
    const { row } = requireBook(db, u.id, req.params.id);
    const meta = JSON.parse(row.metadata) as { title?: string; authors?: string[] };
    const title = meta.title ?? row.file_name;
    const md = highlightsMarkdown(title, meta.authors ?? [], listHighlights(db, u.id, row.id));
    const fname = `${title.replace(/[^\p{L}\p{N} _-]+/gu, '').trim().slice(0, 80) || 'highlights'} – highlights.md`;
    return reply
      .type('text/markdown; charset=utf-8')
      .header('Content-Disposition', `attachment; filename="highlights.md"; filename*=UTF-8''${encodeURIComponent(fname)}`)
      .send(md);
  });
  app.get('/api/highlights', async (req) => listAllHighlights(db, requireUser(req).id));
  app.patch<{ Params: { id: string } }>('/api/highlights/:id', async (req) => updateHighlight(db, requireUser(req).id, req.params.id, highlightPatchSchema.parse(req.body)));
  app.delete<{ Params: { id: string } }>('/api/highlights/:id', async (req) => {
    deleteHighlight(db, requireUser(req).id, req.params.id);
    return { ok: true };
  });

  // ---- Storage ----
  app.get('/api/storage', async (req): Promise<StorageInfo> => {
    const u = requireUser(req);
    const libraries = db.prepare(`SELECT l.id, l.name, l.color, COUNT(b.id) AS books, COALESCE(SUM(b.file_size), 0) AS bytes
      FROM library_members m JOIN libraries l ON l.id = m.library_id
      LEFT JOIN library_books lb ON lb.library_id = l.id LEFT JOIN books b ON b.id = lb.book_id
      WHERE m.user_id = ? GROUP BY l.id ORDER BY l.created_at`).all(u.id) as StorageInfo['libraries'];
    const addedByYou = db.prepare('SELECT COUNT(*) AS books, COALESCE(SUM(file_size), 0) AS bytes FROM books WHERE added_by = ?').get(u.id) as StorageInfo['addedByYou'];
    let server: StorageInfo['server'] = null;
    if (u.permissions.includes('server.view')) {
      const all = db.prepare('SELECT COUNT(*) AS books, COALESCE(SUM(file_size), 0) AS bytes FROM books').get() as { books: number; bytes: number };
      let diskFree: number | null = null;
      let diskTotal: number | null = null;
      try {
        const s = await fs.promises.statfs(ctx.config.dataDir);
        diskFree = s.bavail * s.bsize;
        diskTotal = s.blocks * s.bsize;
      } catch { /* not supported */ }
      server = { ...all, diskFree, diskTotal, dictionaryEntries: dict.entryCount() };
    }
    return { libraries, addedByYou, server };
  });

  // ---- Offline dictionary packs (server-wide; admins manage them) ----
  const requireAdmin = (req: Parameters<typeof requireUser>[0]) => {
    const u = requireUser(req);
    if (!u.permissions.includes('dictionaries.manage')) throw forbidden('Only an administrator can manage dictionaries.');
    return u;
  };
  app.get('/api/dictionaries', async (req): Promise<DictPacksInfo> => {
    const u = requireUser(req);
    return { packs: dict.list(), canManage: u.permissions.includes('dictionaries.manage'), downloadTemplate: ctx.config.offline ? null : dict.template };
  });
  app.post<{ Params: { lang: string } }>('/api/dictionaries/:lang/download', async (req) => {
    requireAdmin(req);
    const body = (req.body ?? {}) as { url?: unknown };
    const url = typeof body.url === 'string' && body.url.trim() ? body.url.trim() : undefined;
    void dict.installFromUrl(req.params.lang, url);
    return dict.list();
  });
  app.post<{ Params: { lang: string } }>('/api/dictionaries/:lang/upload', async (req) => {
    requireAdmin(req);
    const part = await req.file();
    if (!part) throw badRequest('Attach a .jsonl or .jsonl.gz file.');
    const tmp = ctx.storage.tmpPath(`dict-${newId()}`);
    await pipeline(part.file, fs.createWriteStream(tmp));
    if (part.file.truncated) { fs.rmSync(tmp, { force: true }); throw badRequest('File is too large.'); }
    try {
      void dict.installFromFile(req.params.lang, tmp, part.filename || 'pack.jsonl');
    } catch (e) {
      fs.rmSync(tmp, { force: true });
      throw e;
    }
    return dict.list();
  });
  app.delete<{ Params: { lang: string } }>('/api/dictionaries/:lang', async (req) => {
    requireAdmin(req);
    dict.remove(req.params.lang);
    return dict.list();
  });
}
