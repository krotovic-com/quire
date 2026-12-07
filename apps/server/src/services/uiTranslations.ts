import {
  BUNDLED_UI_LANGUAGES, EN_MESSAGES, formatMessage, isBundledUiLanguage, placeholders, translationSources,
  type MessageKey, type MessageVars, type Messages, type UiMessagesResponse,
} from '@quire/shared';
import type { AppContext } from '../context.js';

/** Stored per language: each key's translation and the English text it was made from. */
type Stored = Record<string, { src: string; text: string }>;

const CHUNK = 80;
const PARALLEL = 3;
/** After a failed run, wait this long before trying again on the next request. */
const RETRY_AFTER_MS = 10 * 60_000;

export function englishName(code: string): string {
  try { return new Intl.DisplayNames(['en'], { type: 'language' }).of(code) ?? code; } catch { return code; }
}

/**
 * App UI strings for languages Quire doesn't ship, translated by AI and cached in the database.
 * Only keys that are new or whose English text changed since the last run are sent again.
 */
export class UiTranslations {
  private running = new Map<string, Promise<void>>();

  constructor(private ctx: AppContext) {}

  private load(lang: string): { stored: Stored; status: string; updatedAt: string } | null {
    const r = this.ctx.db.prepare('SELECT json, status, updated_at FROM ui_translations WHERE language = ?').get(lang) as { json: string; status: string; updated_at: string } | undefined;
    return r ? { stored: JSON.parse(r.json) as Stored, status: r.status, updatedAt: r.updated_at } : null;
  }

  private save(lang: string, stored: Stored, status: string, message = '') {
    this.ctx.db.prepare(`INSERT INTO ui_translations (language, json, status, message, updated_at) VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(language) DO UPDATE SET json = excluded.json, status = excluded.status, message = excluded.message, updated_at = excluded.updated_at`)
      .run(lang, JSON.stringify(stored), status, message, new Date().toISOString());
  }

  /** Current messages for `lang`, without starting any work. */
  messages(lang: string): { messages: Messages; missing: ReturnType<typeof translationSources> } {
    if (isBundledUiLanguage(lang)) return { messages: BUNDLED_UI_LANGUAGES[lang]!, missing: [] };
    const stored = this.load(lang)?.stored ?? {};
    const messages: Messages = {};
    const missing: ReturnType<typeof translationSources> = [];
    for (const s of translationSources(lang)) {
      const e = stored[s.key];
      if (e && e.src === s.source) messages[s.key] = e.text;
      else missing.push(s);
    }
    return { messages, missing };
  }

  /** Messages plus status; starts a translation run when strings are missing and AI is available. */
  get(lang: string): UiMessagesResponse {
    if (isBundledUiLanguage(lang)) return { language: lang, status: 'bundled', messages: BUNDLED_UI_LANGUAGES[lang]!, missing: 0 };
    const { messages, missing } = this.messages(lang);
    if (!missing.length) return { language: lang, status: 'ready', messages, missing: 0 };
    const status = this.ensure(lang);
    return { language: lang, status, messages, missing: missing.length };
  }

  /** Start translating `lang` in the background if it needs it. */
  ensure(lang: string): 'pending' | 'failed' | 'unavailable' | 'ready' | 'bundled' {
    if (isBundledUiLanguage(lang)) return 'bundled';
    if (this.running.has(lang)) return 'pending';
    if (!this.ctx.ai?.translateUi || this.ctx.config.offline) return 'unavailable';
    const { missing } = this.messages(lang);
    if (!missing.length) return 'ready';
    const row = this.load(lang);
    if (row?.status === 'failed' && Date.now() - Date.parse(row.updatedAt) < RETRY_AFTER_MS) return 'failed';
    const job = this.run(lang, missing).catch((err: Error) => {
      console.warn(`UI translation into ${lang} failed: ${err.message}`);
      this.save(lang, this.load(lang)?.stored ?? {}, 'failed', err.message);
    }).finally(() => this.running.delete(lang));
    this.running.set(lang, job);
    return 'pending';
  }

  /** Wait for a running translation (tests, shutdown). */
  async idle(lang?: string) {
    await Promise.all(lang ? [this.running.get(lang)] : [...this.running.values()]);
  }

  private async run(lang: string, todo: ReturnType<typeof translationSources>) {
    const ai = this.ctx.ai!;
    const languageName = englishName(lang);
    const stored: Stored = this.load(lang)?.stored ?? {};
    this.save(lang, stored, 'pending');
    const chunks: (typeof todo)[] = [];
    for (let i = 0; i < todo.length; i += CHUNK) chunks.push(todo.slice(i, i + CHUNK));
    let failed = 0;

    const translateChunk = async (items: typeof todo, glossary?: Record<string, string>) => {
      const out = await ai.translateUi!({ to: lang, languageName, items, glossary });
      if (!out) { failed++; return; }
      for (const item of items) {
        const text = out[item.key]?.trim();
        // A translation that lost or invented a placeholder would break the UI: keep English for it.
        // Plural forms may spell the number out ("one book"), so {count} is optional there.
        const vars = (t: string) => placeholders(t).filter((p) => !(item.plural && p === 'count')).join();
        if (!text || vars(text) !== vars(item.source)) continue;
        stored[item.key] = { src: item.source, text };
      }
      this.save(lang, stored, 'pending');
    };

    // The first chunk holds the common words and navigation; later chunks reuse its terms.
    await translateChunk(chunks[0]!);
    const glossary = Object.fromEntries(chunks[0]!.filter((i) => stored[i.key] && !i.plural).slice(0, 60).map((i) => [i.source, stored[i.key]!.text]));
    const rest = chunks.slice(1);
    for (let i = 0; i < rest.length; i += PARALLEL) {
      await Promise.all(rest.slice(i, i + PARALLEL).map((c) => translateChunk(c, glossary)));
    }
    this.save(lang, stored, failed ? 'failed' : 'ready', failed ? `${failed} of ${chunks.length} requests failed` : '');
  }

  /** One UI string in `lang`, for text the server writes (such as the first library's name). */
  text(lang: string, key: MessageKey, vars?: MessageVars): string {
    const { messages } = this.messages(lang);
    return formatMessage(lang, [messages, EN_MESSAGES], key, vars);
  }
}
