import type { AdminSettings } from '@quire/shared';
import type { AppContext } from '../context.js';

function get(ctx: AppContext, key: string): string | null {
  const r = ctx.db.prepare('SELECT value FROM app_settings WHERE key = ?').get(key) as { value: string } | undefined;
  return r?.value ?? null;
}

function set(ctx: AppContext, key: string, value: string) {
  ctx.db.prepare('INSERT INTO app_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(key, value);
}

/** The app language for everyone who hasn't chosen one: set by an admin, else QUIRE_DEFAULT_LANGUAGE, else English. */
export const defaultLanguage = (ctx: AppContext) => get(ctx, 'defaultLanguage') ?? ctx.config.defaultLanguage;

export const getAdminSettings = (ctx: AppContext): AdminSettings => ({ defaultLanguage: defaultLanguage(ctx) });

export function saveAdminSettings(ctx: AppContext, patch: Partial<AdminSettings>): AdminSettings {
  if (patch.defaultLanguage) set(ctx, 'defaultLanguage', patch.defaultLanguage);
  return getAdminSettings(ctx);
}
