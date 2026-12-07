import type { UserSettings } from '@quire/shared';
import { z } from 'zod';
import { UI_LANGUAGE_RE } from '@quire/shared';
import type { DB } from '../db/index.js';

export const DEFAULT_SETTINGS: UserSettings = {
  translateInto: 'cs',
  knownLanguages: ['cs', 'en'],
  lookupMode: 'auto',
  translationEngine: 'ai',
  sourceOrder: ['file', 'openlibrary', 'googlebooks', 'comicvine', 'metron', 'ai'],
  disabledSources: [],
  aiReviewRequired: true,
  defaultPresetId: null,
  comicsPresetId: null,
  uiLanguage: null,
};

const provider = z.enum(['file', 'openlibrary', 'googlebooks', 'comicvine', 'metron', 'ai']);
export const settingsPatchSchema = z.object({
  translateInto: z.string().min(2).max(8),
  knownLanguages: z.array(z.string().min(2).max(8)).max(30),
  lookupMode: z.enum(['auto', 'dictionary', 'translation']),
  translationEngine: z.enum(['ai', 'deepl', 'libretranslate']),
  sourceOrder: z.array(provider),
  disabledSources: z.array(provider),
  aiReviewRequired: z.boolean(),
  defaultPresetId: z.string().nullable(),
  comicsPresetId: z.string().nullable(),
  uiLanguage: z.string().regex(UI_LANGUAGE_RE).nullable(),
}).partial();

export function getSettings(db: DB, userId: string): UserSettings {
  const r = db.prepare('SELECT json FROM user_settings WHERE user_id = ?').get(userId) as { json: string } | undefined;
  const stored = r ? (JSON.parse(r.json) as Partial<UserSettings>) : {};
  const merged = { ...DEFAULT_SETTINGS, ...stored };
  // Make sure new providers appear in the order even for old settings.
  for (const p of DEFAULT_SETTINGS.sourceOrder) if (!merged.sourceOrder.includes(p)) merged.sourceOrder.push(p);
  return merged;
}

export function saveSettings(db: DB, userId: string, s: UserSettings) {
  db.prepare('INSERT INTO user_settings (user_id, json) VALUES (?, ?) ON CONFLICT(user_id) DO UPDATE SET json = excluded.json').run(userId, JSON.stringify(s));
}
