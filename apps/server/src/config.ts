import { DEFAULT_PACK_URL } from './services/dictionaries.js';
import path from 'node:path';
import { UI_LANGUAGE_RE } from '@quire/shared';

export interface Config {
  port: number;
  host: string;
  dataDir: string;
  /** Allow anyone to register. The very first account can always register and becomes admin. */
  openRegistration: boolean;
  secureCookies: boolean;
  maxUploadBytes: number;
  webDist: string | null;
  anthropicModel: string;
  /** App language until an administrator picks one in Settings (QUIRE_DEFAULT_LANGUAGE). */
  defaultLanguage: string;
  /** URL template for offline dictionary packs ({Language}, {code}); null disables downloads. */
  dictPackUrl: string | null;
  /** Encrypts credentials saved in Settings; a key file in the data directory is used when unset. */
  secretKey: string | undefined;
  /** Credentials from the environment. Settings saved by an administrator take precedence (see services/serviceSettings). */
  keys: {
    anthropic: boolean;
    anthropicApiKey: string | undefined;
    googleBooks: string | undefined;
    comicVine: string | undefined;
    metronUser: string | undefined;
    metronPassword: string | undefined;
    deepl: string | undefined;
    libreTranslateUrl: string | undefined;
    libreTranslateKey: string | undefined;
  };
  /** Disable outbound calls (tests). */
  offline: boolean;
}

export const DEFAULT_AI_MODEL = 'claude-opus-5-5';

const bool = (v: string | undefined, d: boolean) => (v === undefined ? d : ['1', 'true', 'yes', 'on'].includes(v.toLowerCase()));

export function loadConfig(env: NodeJS.ProcessEnv = process.env, overrides: Partial<Config> = {}): Config {
  const dataDir = path.resolve(env.QUIRE_DATA_DIR ?? './data');
  return {
    port: Number(env.PORT ?? 3000),
    host: env.HOST ?? '0.0.0.0',
    dataDir,
    openRegistration: bool(env.QUIRE_OPEN_REGISTRATION, false),
    secureCookies: bool(env.QUIRE_SECURE_COOKIES, env.NODE_ENV === 'production'),
    maxUploadBytes: Number(env.QUIRE_MAX_UPLOAD_MB ?? 2048) * 1024 * 1024,
    webDist: env.QUIRE_WEB_DIST ?? null,
    anthropicModel: env.QUIRE_AI_MODEL || DEFAULT_AI_MODEL,
    defaultLanguage: UI_LANGUAGE_RE.test(env.QUIRE_DEFAULT_LANGUAGE ?? '') ? env.QUIRE_DEFAULT_LANGUAGE! : 'en',
    dictPackUrl: env.QUIRE_DICT_PACK_URL === undefined ? DEFAULT_PACK_URL : env.QUIRE_DICT_PACK_URL.trim() && env.QUIRE_DICT_PACK_URL !== 'off' ? env.QUIRE_DICT_PACK_URL.trim() : null,
    secretKey: env.QUIRE_SECRET_KEY || undefined,
    keys: {
      anthropic: Boolean(env.ANTHROPIC_API_KEY || env.ANTHROPIC_AUTH_TOKEN),
      anthropicApiKey: env.ANTHROPIC_API_KEY || undefined,
      googleBooks: env.GOOGLE_BOOKS_API_KEY,
      comicVine: env.COMICVINE_API_KEY,
      metronUser: env.METRON_USERNAME,
      metronPassword: env.METRON_PASSWORD,
      deepl: env.DEEPL_API_KEY,
      libreTranslateUrl: env.LIBRETRANSLATE_URL,
      libreTranslateKey: env.LIBRETRANSLATE_API_KEY,
    },
    offline: bool(env.QUIRE_OFFLINE, false),
    ...overrides,
  };
}
