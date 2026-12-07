import type { Config } from './config.js';
import type { DB } from './db/index.js';
import type { Storage } from './lib/storage.js';
import type { SecretBox } from './lib/secrets.js';
import type { AiClient } from './metadata/ai.js';
import type { DictionaryPacks } from './services/dictionaries.js';
import type { UiTranslations } from './services/uiTranslations.js';

export type FetchFn = typeof fetch;

export interface AppContext {
  db: DB;
  config: Config;
  storage: Storage;
  secrets: SecretBox;
  fetch: FetchFn;
  /** Claude client for the credentials in effect right now (they can change in Settings); null without a key. */
  readonly ai: AiClient | null;
  /** Set by buildApp. */
  dict?: DictionaryPacks;
  /** Set by buildApp. */
  ui?: UiTranslations;
}
