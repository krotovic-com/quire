import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { AppContext } from '../context.js';
import { requireUser } from '../lib/auth.js';
import { newId } from '../lib/ids.js';
import { notFound } from '../lib/errors.js';
import { getSettings, saveSettings, settingsPatchSchema } from '../services/settings.js';
import { createPreset, deletePreset, getPreset, listPresets, presetSettingsSchema, updatePreset } from '../services/presets.js';
import { lookup } from '../services/lookup.js';
import { requireBook } from '../services/books.js';

export function meRoutes(app: FastifyInstance, ctx: AppContext) {
  const { db } = ctx;

  app.get('/api/settings', async (req) => getSettings(db, requireUser(req).id));
  app.patch('/api/settings', async (req) => {
    const u = requireUser(req);
    const patch = settingsPatchSchema.parse(req.body);
    if (patch.defaultPresetId) getPreset(db, u.id, patch.defaultPresetId);
    if (patch.comicsPresetId) getPreset(db, u.id, patch.comicsPresetId);
    const next = { ...getSettings(db, u.id), ...patch };
    saveSettings(db, u.id, next);
    // Start translating a newly chosen app language right away.
    if (patch.uiLanguage) ctx.ui?.ensure(patch.uiLanguage);
    return next;
  });

  app.get('/api/presets', async (req) => listPresets(db, requireUser(req).id));
  app.post('/api/presets', async (req) => {
    const b = z.object({ name: z.string().min(1).max(60), tag: z.string().max(30).nullable().optional(), settings: presetSettingsSchema }).parse(req.body);
    return createPreset(db, requireUser(req).id, b.name, b.settings, b.tag ?? null);
  });
  app.patch<{ Params: { id: string } }>('/api/presets/:id', async (req) => {
    const b = z.object({ name: z.string().min(1).max(60).optional(), tag: z.string().max(30).nullable().optional(), settings: presetSettingsSchema.optional() }).parse(req.body);
    return updatePreset(db, requireUser(req).id, req.params.id, b);
  });
  app.delete<{ Params: { id: string } }>('/api/presets/:id', async (req) => {
    deletePreset(db, requireUser(req).id, req.params.id);
    return { ok: true };
  });

  app.post('/api/lookup', { config: { rateLimit: { max: 60, timeWindow: '1 minute' } } }, async (req) => {
    const u = requireUser(req);
    const b = z.object({ word: z.string().min(1).max(80), sentence: z.string().max(2000).nullable().optional(), language: z.string().min(2).max(8) }).parse(req.body);
    return lookup(ctx, u.id, { word: b.word, sentence: b.sentence ?? null, language: b.language });
  });

  app.get('/api/words', async (req) => {
    const u = requireUser(req);
    return db.prepare('SELECT id, book_id AS bookId, word, language, sentence, translation, created_at AS createdAt FROM word_list WHERE user_id = ? ORDER BY created_at DESC LIMIT 500').all(u.id);
  });
  app.post('/api/words', async (req) => {
    const u = requireUser(req);
    const b = z.object({ bookId: z.string().nullable(), word: z.string().min(1).max(80), language: z.string().max(8), sentence: z.string().max(2000).nullable(), translation: z.string().max(500).nullable() }).parse(req.body);
    if (b.bookId) requireBook(db, u.id, b.bookId);
    const id = newId();
    db.prepare('INSERT INTO word_list (id, user_id, book_id, word, language, sentence, translation) VALUES (?, ?, ?, ?, ?, ?, ?)').run(id, u.id, b.bookId, b.word, b.language, b.sentence, b.translation);
    return { id };
  });
  app.delete<{ Params: { id: string } }>('/api/words/:id', async (req) => {
    const u = requireUser(req);
    const r = db.prepare('DELETE FROM word_list WHERE id = ? AND user_id = ?').run(req.params.id, u.id);
    if (!r.changes) throw notFound();
    return { ok: true };
  });
}
