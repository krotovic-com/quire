import type { ServiceConfig, ServiceField, ServiceId } from '@quire/shared';
import type { AppContext } from '../context.js';
import { DEFAULT_AI_MODEL, type Config } from '../config.js';
import { badRequest } from '../lib/errors.js';

/** Credentials in effect: saved in Settings when present, otherwise from the environment. */
export interface ServiceKeys {
  anthropicApiKey: string | undefined;
  /** ANTHROPIC_API_KEY or ANTHROPIC_AUTH_TOKEN is set; the SDK reads it from the environment itself. */
  anthropicEnv: boolean;
  aiModel: string;
  googleBooks: string | undefined;
  comicVine: string | undefined;
  metronUser: string | undefined;
  metronPassword: string | undefined;
  deepl: string | undefined;
  libreTranslateUrl: string | undefined;
  libreTranslateKey: string | undefined;
}

interface FieldDef {
  name: string;
  secret: boolean;
  env: string;
  fromEnv: (c: Config) => string | undefined;
  default?: string;
  validate?: (v: string) => boolean;
}

const isUrl = (v: string) => { try { return /^https?:$/.test(new URL(v).protocol); } catch { return false; } };

export const SERVICES: { id: ServiceId; optional: boolean; fields: FieldDef[]; ready: (k: ServiceKeys) => boolean }[] = [
  {
    id: 'anthropic', optional: false, ready: (k) => !!k.anthropicApiKey || k.anthropicEnv,
    fields: [
      { name: 'apiKey', secret: true, env: 'ANTHROPIC_API_KEY', fromEnv: (c) => c.keys.anthropicApiKey },
      { name: 'model', secret: false, env: 'QUIRE_AI_MODEL', fromEnv: (c) => (c.anthropicModel !== DEFAULT_AI_MODEL ? c.anthropicModel : undefined), default: DEFAULT_AI_MODEL, validate: (v) => /^[\w.:@/-]{2,100}$/.test(v) },
    ],
  },
  {
    id: 'googlebooks', optional: true, ready: () => true,
    fields: [{ name: 'apiKey', secret: true, env: 'GOOGLE_BOOKS_API_KEY', fromEnv: (c) => c.keys.googleBooks }],
  },
  {
    id: 'comicvine', optional: false, ready: (k) => !!k.comicVine,
    fields: [{ name: 'apiKey', secret: true, env: 'COMICVINE_API_KEY', fromEnv: (c) => c.keys.comicVine }],
  },
  {
    id: 'metron', optional: false, ready: (k) => !!(k.metronUser && k.metronPassword),
    fields: [
      { name: 'username', secret: false, env: 'METRON_USERNAME', fromEnv: (c) => c.keys.metronUser },
      { name: 'password', secret: true, env: 'METRON_PASSWORD', fromEnv: (c) => c.keys.metronPassword },
    ],
  },
  {
    id: 'deepl', optional: false, ready: (k) => !!k.deepl,
    fields: [{ name: 'apiKey', secret: true, env: 'DEEPL_API_KEY', fromEnv: (c) => c.keys.deepl }],
  },
  {
    id: 'libretranslate', optional: false, ready: (k) => !!k.libreTranslateUrl,
    fields: [
      { name: 'url', secret: false, env: 'LIBRETRANSLATE_URL', fromEnv: (c) => c.keys.libreTranslateUrl, validate: isUrl },
      { name: 'apiKey', secret: true, env: 'LIBRETRANSLATE_API_KEY', fromEnv: (c) => c.keys.libreTranslateKey },
    ],
  },
];

const settingKey = (service: ServiceId, field: string) => `service.${service}.${field}`;

/** Saved value of one field, decrypted. */
function saved(ctx: AppContext, service: ServiceId, f: FieldDef): string | undefined {
  const r = ctx.db.prepare('SELECT value FROM app_settings WHERE key = ?').get(settingKey(service, f.name)) as { value: string } | undefined;
  if (!r) return undefined;
  if (!f.secret) return r.value;
  const plain = ctx.secrets.open(r.value);
  if (plain === null) console.warn(`The saved ${service} ${f.name} can't be decrypted (the secret key changed?). Save it again in Settings.`);
  return plain ?? undefined;
}

function effective(ctx: AppContext, service: ServiceId, f: FieldDef): { value: string | undefined; source: ServiceField['source'] } {
  const s = saved(ctx, service, f);
  if (s) return { value: s, source: 'settings' };
  const e = f.fromEnv(ctx.config);
  if (e) return { value: e, source: 'env' };
  if (f.default) return { value: f.default, source: 'default' };
  return { value: undefined, source: null };
}

const cache = new WeakMap<AppContext, ServiceKeys>();

/** The credentials every provider should use right now. */
export function serviceKeys(ctx: AppContext): ServiceKeys {
  const hit = cache.get(ctx);
  if (hit) return hit;
  const v = (id: ServiceId, name: string) => effective(ctx, id, SERVICES.find((s) => s.id === id)!.fields.find((f) => f.name === name)!).value;
  const keys: ServiceKeys = {
    anthropicApiKey: v('anthropic', 'apiKey'),
    anthropicEnv: ctx.config.keys.anthropic,
    aiModel: v('anthropic', 'model') ?? DEFAULT_AI_MODEL,
    googleBooks: v('googlebooks', 'apiKey'),
    comicVine: v('comicvine', 'apiKey'),
    metronUser: v('metron', 'username'),
    metronPassword: v('metron', 'password'),
    deepl: v('deepl', 'apiKey'),
    libreTranslateUrl: v('libretranslate', 'url'),
    libreTranslateKey: v('libretranslate', 'apiKey'),
  };
  cache.set(ctx, keys);
  return keys;
}

const hint = (v: string) => (v.length >= 12 ? `…${v.slice(-4)}` : null);

/** What administrators see: never a secret in full. */
export function listServices(ctx: AppContext): ServiceConfig[] {
  const keys = serviceKeys(ctx);
  return SERVICES.map((s) => ({
    id: s.id,
    optional: s.optional,
    ready: s.ready(keys),
    fields: s.fields.map((f) => {
      const e = effective(ctx, s.id, f);
      return {
        name: f.name,
        secret: f.secret,
        env: f.env,
        source: e.source ?? (s.id === 'anthropic' && f.name === 'apiKey' && keys.anthropicEnv ? 'env' : null),
        value: f.secret ? null : e.value ?? null,
        hint: f.secret && e.value ? hint(e.value) : null,
      };
    }),
  }));
}

/** Save fields of one service. A value of null or "" removes the saved value, so the environment applies again. */
export function saveService(ctx: AppContext, id: string, patch: Record<string, string | null>): ServiceConfig {
  const service = SERVICES.find((s) => s.id === id);
  if (!service) throw badRequest('Unknown service.');
  ctx.db.transaction(() => {
    for (const [name, raw] of Object.entries(patch)) {
      const f = service.fields.find((x) => x.name === name);
      if (!f) throw badRequest('Unknown setting.');
      const value = raw?.trim() ?? '';
      const key = settingKey(service.id, f.name);
      if (!value) {
        ctx.db.prepare('DELETE FROM app_settings WHERE key = ?').run(key);
        continue;
      }
      if (value.length > 2000 || (f.validate && !f.validate(value))) throw badRequest('That value does not look right.');
      ctx.db.prepare('INSERT INTO app_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
        .run(key, f.secret ? ctx.secrets.seal(value) : value);
    }
  })();
  cache.delete(ctx);
  return listServices(ctx).find((s) => s.id === service.id)!;
}
