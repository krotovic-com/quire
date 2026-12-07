import { en } from './en.js';
import { cs } from './cs.js';

/**
 * UI message catalogs.
 *
 * Keys are flat ("library.empty"). Plural messages use one key per CLDR plural
 * category, suffixed with "#": "upload.files#one", "upload.files#few", "upload.files#other".
 * Callers pass the base key and a numeric `count`; see {@link formatMessage}.
 * Placeholders are written {name}.
 */
export type Messages = Record<string, string>;
export type MessageVars = Record<string, string | number>;

type BaseKey<K> = K extends `${infer B}#${string}` ? B : K;
/** Every key the UI may ask for (plural keys without their "#category" suffix). */
export type MessageKey = BaseKey<keyof typeof en>;

export { en as EN_MESSAGES, cs as CS_MESSAGES };

/** Languages whose UI strings ship with Quire. Anything else is translated by AI on the server. */
export const BUNDLED_UI_LANGUAGES: Record<string, Messages> = { en, cs };

export const isBundledUiLanguage = (code: string) => Object.hasOwn(BUNDLED_UI_LANGUAGES, code);

/** Accepts "cs", "pt-BR", "zh-Hant"… */
export const UI_LANGUAGE_RE = /^[a-z]{2,3}(-[A-Za-z0-9]{2,8})?$/;

export const PLURAL_SEP = '#';

export function pluralCategories(lang: string): Intl.LDMLPluralRule[] {
  try { return new Intl.PluralRules(lang).resolvedOptions().pluralCategories; } catch { return ['one', 'other']; }
}

const pluralRules = new Map<string, Intl.PluralRules>();
function pluralCategory(lang: string, n: number): string {
  let r = pluralRules.get(lang);
  if (!r) {
    try { r = new Intl.PluralRules(lang); } catch { r = new Intl.PluralRules('en'); }
    pluralRules.set(lang, r);
  }
  return r.select(n);
}

/** Names of the {placeholders} in a message, sorted. */
export function placeholders(text: string): string[] {
  return [...new Set([...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1]!))].sort();
}

function interpolate(text: string, vars: MessageVars | undefined, lang: string): string {
  if (!vars) return text;
  return text.replace(/\{(\w+)\}/g, (all, name: string) => {
    const v = vars[name];
    if (v === undefined) return all;
    return typeof v === 'number' ? v.toLocaleString(lang) : v;
  });
}

/**
 * Look a key up in `catalogs` (first wins, so pass the user's language first and English last)
 * and fill in its placeholders. With a numeric `count` it picks the plural form for `lang`.
 */
export function formatMessage(lang: string, catalogs: Messages[], key: string, vars?: MessageVars): string {
  const count = vars?.count;
  for (const c of catalogs) {
    let text: string | undefined;
    if (typeof count === 'number') {
      // Each catalog is matched against its own language's rules; English is always last.
      const catLang = c === en ? 'en' : lang;
      text = c[`${key}${PLURAL_SEP}${pluralCategory(catLang, count)}`] ?? c[`${key}${PLURAL_SEP}other`];
    }
    text ??= c[key];
    if (text !== undefined) return interpolate(text, vars, c === en ? 'en' : lang);
  }
  return key;
}

/**
 * The work list for translating the English catalog into `lang`: one entry per key the
 * target needs, with the English text it is based on. Plural keys are expanded into the
 * target language's categories (Czech needs one/few/many/other, Japanese only other).
 */
export function translationSources(lang: string): { key: string; source: string; plural: string | null }[] {
  const out: { key: string; source: string; plural: string | null }[] = [];
  const seenPlural = new Set<string>();
  const cats = pluralCategories(lang);
  for (const [key, text] of Object.entries(en as Messages)) {
    const i = key.indexOf(PLURAL_SEP);
    if (i < 0) { out.push({ key, source: text, plural: null }); continue; }
    const base = key.slice(0, i);
    if (seenPlural.has(base)) continue;
    seenPlural.add(base);
    const one = (en as Messages)[`${base}${PLURAL_SEP}one`];
    const other = (en as Messages)[`${base}${PLURAL_SEP}other`]!;
    for (const cat of cats) {
      out.push({ key: `${base}${PLURAL_SEP}${cat}`, source: cat === 'one' && one ? one : other, plural: cat });
    }
  }
  return out;
}

/** English server error text → message key, so the client can show server errors translated. */
export const SERVER_ERROR_KEYS: Record<string, MessageKey> = Object.fromEntries(
  Object.entries(en as Messages).filter(([k]) => k.startsWith('serverError.')).map(([k, v]) => [v, k as MessageKey]),
);
