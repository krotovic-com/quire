import type { Highlight, HighlightColor, HighlightWithBook } from '@quire/shared';
import { HIGHLIGHT_COLORS, compareCfi } from '@quire/shared';

export { compareCfi };
import { z } from 'zod';
import type { DB } from '../db/index.js';
import { newId, nowIso } from '../lib/ids.js';
import { notFound } from '../lib/errors.js';
import { requireBook } from './books.js';

const colors = Object.keys(HIGHLIGHT_COLORS) as [HighlightColor, ...HighlightColor[]];

export const newHighlightSchema = z.object({
  cfi: z.string().min(1).max(2000),
  text: z.string().min(1).max(5000),
  color: z.enum(colors).default('marigold'),
  note: z.string().max(5000).nullish(),
  chapter: z.string().max(300).nullish(),
  percent: z.number().min(0).max(1).nullish(),
});
export const highlightPatchSchema = z.object({ color: z.enum(colors).optional(), note: z.string().max(5000).nullable().optional() });

interface Row { id: string; book_id: string; cfi: string; text: string; color: HighlightColor; note: string | null; chapter: string | null; percent: number | null; created_at: string; updated_at: string }

const toHighlight = (r: Row): Highlight => ({
  id: r.id, bookId: r.book_id, cfi: r.cfi, text: r.text, color: r.color, note: r.note, chapter: r.chapter, percent: r.percent, createdAt: r.created_at, updatedAt: r.updated_at,
});

/** Highlights are private: every query is scoped to the user. */
export function listHighlights(db: DB, userId: string, bookId: string): Highlight[] {
  requireBook(db, userId, bookId);
  const rows = db.prepare('SELECT * FROM highlights WHERE user_id = ? AND book_id = ? ORDER BY created_at').all(userId, bookId) as Row[];
  return rows.sort((a, b) => compareCfi(a.cfi, b.cfi)).map(toHighlight);
}

export function listAllHighlights(db: DB, userId: string): HighlightWithBook[] {
  const rows = db.prepare(`SELECT h.*, b.metadata AS book_meta FROM highlights h JOIN books b ON b.id = h.book_id
    WHERE h.user_id = ? ORDER BY h.created_at DESC LIMIT 1000`).all(userId) as (Row & { book_meta: string })[];
  return rows.map((r) => {
    const m = JSON.parse(r.book_meta) as { title?: string; authors?: string[] };
    return { ...toHighlight(r), bookTitle: m.title ?? null, bookAuthors: m.authors ?? [] };
  });
}

export function createHighlight(db: DB, userId: string, bookId: string, input: z.infer<typeof newHighlightSchema>): Highlight {
  requireBook(db, userId, bookId);
  const id = newId();
  db.prepare('INSERT INTO highlights (id, user_id, book_id, cfi, text, color, note, chapter, percent) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .run(id, userId, bookId, input.cfi, input.text.trim(), input.color, input.note?.trim() || null, input.chapter ?? null, input.percent ?? null);
  return toHighlight(db.prepare('SELECT * FROM highlights WHERE id = ?').get(id) as Row);
}

export function updateHighlight(db: DB, userId: string, id: string, patch: z.infer<typeof highlightPatchSchema>): Highlight {
  const row = db.prepare('SELECT * FROM highlights WHERE id = ? AND user_id = ?').get(id, userId) as Row | undefined;
  if (!row) throw notFound('Highlight not found');
  const next = { color: patch.color ?? row.color, note: patch.note === undefined ? row.note : patch.note?.trim() || null };
  db.prepare('UPDATE highlights SET color = ?, note = ?, updated_at = ? WHERE id = ?').run(next.color, next.note, nowIso(), id);
  return toHighlight(db.prepare('SELECT * FROM highlights WHERE id = ?').get(id) as Row);
}

export function deleteHighlight(db: DB, userId: string, id: string) {
  if (!db.prepare('DELETE FROM highlights WHERE id = ? AND user_id = ?').run(id, userId).changes) throw notFound('Highlight not found');
}

/** Markdown export of one book's highlights and notes. */
export function highlightsMarkdown(title: string, authors: string[], items: Highlight[]): string {
  const out = [`# ${title}`, ''];
  if (authors.length) out.push(`*${authors.join(', ')}*`, '');
  let chapter: string | null | undefined;
  for (const h of items) {
    if (h.chapter !== chapter) {
      chapter = h.chapter;
      if (chapter) out.push(`## ${chapter}`, '');
    }
    out.push(...h.text.split('\n').map((l) => `> ${l}`));
    if (h.note) out.push('', h.note);
    out.push('');
  }
  return out.join('\n');
}
