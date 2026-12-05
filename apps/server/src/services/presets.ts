import { DEFAULT_PRESETS, type Preset, type PresetSettings, type UserSettings, READER_FONTS } from '@quire/shared';
import { z } from 'zod';
import type { DB } from '../db/index.js';
import { newId, nowIso } from '../lib/ids.js';
import { notFound } from '../lib/errors.js';
import { getSettings, saveSettings } from './settings.js';

export const presetSettingsSchema = z.object({
  theme: z.enum(['light', 'sepia', 'dark']),
  font: z.string().refine((f) => (READER_FONTS as readonly string[]).includes(f), 'Unknown font'),
  fontSize: z.number().min(10).max(40),
  lineHeight: z.number().min(1).max(2.5),
  measure: z.number().min(320).max(1200),
  align: z.enum(['left', 'justify']),
  overridePublisher: z.boolean(),
  comicFit: z.enum(['width', 'page']),
});

interface Row { id: string; name: string; tag: string | null; settings: string; updated_at: string }
const toPreset = (r: Row): Preset => ({ id: r.id, name: r.name, tag: r.tag, settings: JSON.parse(r.settings) as PresetSettings, updatedAt: r.updated_at });

export function seedUserDefaults(db: DB, userId: string) {
  const ids: string[] = [];
  DEFAULT_PRESETS.forEach((p, i) => {
    const id = newId();
    ids.push(id);
    db.prepare('INSERT INTO presets (id, user_id, name, tag, settings, position) VALUES (?, ?, ?, ?, ?, ?)')
      .run(id, userId, p.name, p.tag, JSON.stringify(p.settings), i);
  });
  const s = getSettings(db, userId);
  saveSettings(db, userId, { ...s, defaultPresetId: ids[0] ?? null, comicsPresetId: ids[3] ?? null });
}

export function listPresets(db: DB, userId: string): Preset[] {
  return (db.prepare('SELECT * FROM presets WHERE user_id = ? ORDER BY position, name').all(userId) as Row[]).map(toPreset);
}

export function getPreset(db: DB, userId: string, id: string): Preset {
  const r = db.prepare('SELECT * FROM presets WHERE id = ? AND user_id = ?').get(id, userId) as Row | undefined;
  if (!r) throw notFound('Preset not found');
  return toPreset(r);
}

export function createPreset(db: DB, userId: string, name: string, settings: PresetSettings, tag: string | null = null): Preset {
  const id = newId();
  const pos = (db.prepare('SELECT COALESCE(MAX(position), -1) + 1 AS p FROM presets WHERE user_id = ?').get(userId) as { p: number }).p;
  db.prepare('INSERT INTO presets (id, user_id, name, tag, settings, position) VALUES (?, ?, ?, ?, ?, ?)').run(id, userId, name, tag, JSON.stringify(settings), pos);
  return getPreset(db, userId, id);
}

export function updatePreset(db: DB, userId: string, id: string, patch: { name?: string; tag?: string | null; settings?: PresetSettings }): Preset {
  const p = getPreset(db, userId, id);
  db.prepare('UPDATE presets SET name = ?, tag = ?, settings = ?, updated_at = ? WHERE id = ?')
    .run(patch.name ?? p.name, patch.tag === undefined ? p.tag : patch.tag, JSON.stringify(patch.settings ?? p.settings), nowIso(), id);
  return getPreset(db, userId, id);
}

export function deletePreset(db: DB, userId: string, id: string) {
  getPreset(db, userId, id);
  db.prepare('DELETE FROM presets WHERE id = ?').run(id);
  const s: UserSettings = getSettings(db, userId);
  const rest = listPresets(db, userId);
  saveSettings(db, userId, {
    ...s,
    defaultPresetId: s.defaultPresetId === id ? rest[0]?.id ?? null : s.defaultPresetId,
    comicsPresetId: s.comicsPresetId === id ? null : s.comicsPresetId,
  });
}

/** Which preset applies for a book: per-book override, else comics default, else default. */
export function effectivePresetId(db: DB, userId: string, bookId: string, kind: 'book' | 'comic'): string | null {
  const o = db.prepare('SELECT preset_id FROM book_preset_overrides WHERE user_id = ? AND book_id = ?').get(userId, bookId) as { preset_id: string } | undefined;
  if (o) return o.preset_id;
  const s = getSettings(db, userId);
  return (kind === 'comic' ? s.comicsPresetId : null) ?? s.defaultPresetId;
}

export function setBookOverride(db: DB, userId: string, bookId: string, presetId: string | null) {
  if (presetId === null) {
    db.prepare('DELETE FROM book_preset_overrides WHERE user_id = ? AND book_id = ?').run(userId, bookId);
    return;
  }
  getPreset(db, userId, presetId);
  db.prepare('INSERT INTO book_preset_overrides (user_id, book_id, preset_id) VALUES (?, ?, ?) ON CONFLICT(user_id, book_id) DO UPDATE SET preset_id = excluded.preset_id')
    .run(userId, bookId, presetId);
}
