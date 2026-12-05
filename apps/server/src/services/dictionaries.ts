import fs from 'node:fs';
import { Readable } from 'node:stream';
import { StringDecoder } from 'node:string_decoder';
import zlib from 'node:zlib';
import type { DictPack, DictionarySense } from '@quire/shared';
import { LANGUAGES } from '@quire/shared';
import type { AppContext } from '../context.js';
import { badRequest } from '../lib/errors.js';
import { nowIso } from '../lib/ids.js';

/**
 * Offline dictionary packs: Wiktionary entries (as extracted by wiktextract / kaikki.org)
 * imported into the local database, so look-ups don't need Wiktionary at all.
 * Each line of a pack is one JSON object: { word, pos, lang_code?, senses: [{ glosses, examples }], sounds: [{ ipa }] }.
 */

export const DEFAULT_PACK_URL = 'https://kaikki.org/dictionary/{Language}/kaikki.org-dictionary-{Language}.jsonl';

/** kaikki.org spells a few language names differently from ours. */
const PACK_NAMES: Record<string, string> = { nb: 'Norwegian Bokmål', el: 'Greek' };

export function packUrl(template: string, lang: string): string {
  const name = PACK_NAMES[lang] ?? LANGUAGES[lang]?.name ?? lang;
  return template.replaceAll('{Language}', encodeURIComponent(name)).replaceAll('{code}', lang);
}

interface StoredEntry { pos: string; defs: { text: string; examples: string[] }[]; ipa: string | null }
interface PackLine {
  word?: string; pos?: string; lang_code?: string;
  senses?: { glosses?: string[]; examples?: { text?: string }[]; tags?: string[] }[];
  sounds?: { ipa?: string }[];
}

const POS: Record<string, string> = { noun: 'Noun', verb: 'Verb', adj: 'Adjective', adv: 'Adverb', pron: 'Pronoun', prep: 'Preposition', conj: 'Conjunction', intj: 'Interjection', num: 'Numeral', name: 'Proper noun', det: 'Determiner', particle: 'Particle', phrase: 'Phrase' };

export function parsePackLine(line: string, lang: string): { key: string; word: string; entry: StoredEntry } | null {
  if (!line.trim()) return null;
  let o: PackLine;
  try { o = JSON.parse(line) as PackLine; } catch { return null; }
  if (!o.word || !o.senses?.length) return null;
  if (o.lang_code && o.lang_code !== lang) return null;
  const defs = o.senses
    .filter((s) => s.glosses?.length && !s.tags?.includes('no-gloss'))
    .map((s) => ({ text: s.glosses!.join('; ').slice(0, 500), examples: (s.examples ?? []).map((e) => e.text ?? '').filter(Boolean).slice(0, 1).map((t) => t.slice(0, 300)) }))
    .slice(0, 6);
  if (!defs.length) return null;
  const ipa = o.sounds?.find((s) => s.ipa)?.ipa ?? null;
  return { key: o.word.toLowerCase(), word: o.word, entry: { pos: POS[o.pos ?? ''] ?? (o.pos ? o.pos[0]!.toUpperCase() + o.pos.slice(1) : 'Word'), defs, ipa } };
}

async function* gunzipIfNeeded(src: AsyncIterable<Buffer | Uint8Array>): AsyncGenerator<Buffer> {
  const it = src[Symbol.asyncIterator]();
  const first = await it.next();
  if (first.done) return;
  const head = Buffer.from(first.value);
  const all = (async function* () {
    yield head;
    for (;;) { const n = await it.next(); if (n.done) return; yield Buffer.from(n.value); }
  })();
  if (head[0] === 0x1f && head[1] === 0x8b) yield* Readable.from(all).pipe(zlib.createGunzip()) as AsyncIterable<Buffer>;
  else yield* all;
}

async function* lines(src: AsyncIterable<Buffer>): AsyncGenerator<string> {
  const dec = new StringDecoder('utf8');
  let buf = '';
  for await (const chunk of src) {
    buf += dec.write(chunk);
    let i: number;
    while ((i = buf.indexOf('\n')) >= 0) { yield buf.slice(0, i); buf = buf.slice(i + 1); }
  }
  buf += dec.end();
  if (buf.trim()) yield buf;
}

export class DictionaryPacks {
  private running = new Map<string, AbortController>();
  constructor(private ctx: AppContext) {
    // A pack left "installing" by a restart will never finish.
    ctx.db.prepare(`UPDATE dict_packs SET status = 'failed', message = 'Interrupted by a server restart. Install it again.' WHERE status = 'installing'`).run();
    ctx.db.prepare(`DELETE FROM dict_entries WHERE language LIKE '%~new'`).run();
  }

  get template(): string | null { return this.ctx.config.dictPackUrl; }

  list(): DictPack[] {
    return (this.ctx.db.prepare('SELECT language, status, entries, source, message, updated_at AS updatedAt FROM dict_packs ORDER BY language').all() as DictPack[]);
  }

  has(lang: string): boolean {
    return !!this.ctx.db.prepare(`SELECT 1 FROM dict_packs WHERE language = ? AND status = 'ready'`).get(lang);
  }

  lookup(lang: string, word: string): { senses: DictionarySense[]; pronunciation: string | null } | null {
    if (!this.has(lang)) return null;
    const rows = this.ctx.db.prepare('SELECT word, json FROM dict_entries WHERE language = ? AND key = ? LIMIT 12').all(lang, word.toLowerCase()) as { word: string; json: string }[];
    if (!rows.length) return null;
    // Prefer the exact spelling (e.g. "Bank" vs "bank" in German).
    rows.sort((a, b) => Number(b.word === word) - Number(a.word === word));
    const senses: DictionarySense[] = [];
    let ipa: string | null = null;
    for (const r of rows) {
      const e = JSON.parse(r.json) as StoredEntry;
      ipa ??= e.ipa;
      const same = senses.find((s) => s.partOfSpeech === e.pos);
      if (same) same.definitions.push(...e.defs);
      else senses.push({ partOfSpeech: e.pos, definitions: [...e.defs] });
    }
    return { senses: senses.slice(0, 4).map((s) => ({ ...s, definitions: s.definitions.slice(0, 6) })), pronunciation: ipa };
  }

  private begin(lang: string, source: string): AbortController {
    if (!LANGUAGES[lang]) throw badRequest('Unknown language.');
    if (this.running.has(lang)) throw badRequest('This dictionary is already being installed.');
    const ac = new AbortController();
    this.running.set(lang, ac);
    this.ctx.db.prepare(`INSERT INTO dict_packs (language, status, entries, source, message, updated_at) VALUES (?, 'installing', 0, ?, 'Starting…', ?)
      ON CONFLICT(language) DO UPDATE SET status = 'installing', entries = 0, source = excluded.source, message = 'Starting…', updated_at = excluded.updated_at`).run(lang, source, nowIso());
    return ac;
  }

  /** Download a pack. Resolves when the import has finished (callers may not wait). */
  installFromUrl(lang: string, url?: string): Promise<void> {
    if (this.ctx.config.offline) throw badRequest('The server is in offline mode. Upload a pack file instead.');
    const target = url ?? (this.template ? packUrl(this.template, lang) : null);
    if (!target || !/^https?:\/\//.test(target)) throw badRequest('No download address is configured. Upload a pack file instead.');
    const ac = this.begin(lang, target);
    return this.run(lang, ac, async () => {
      const res = await this.ctx.fetch(target, { signal: ac.signal, headers: { 'User-Agent': 'Quire (self-hosted ebook library)' } });
      if (!res.ok || !res.body) throw new Error(`Download failed (${res.status}).`);
      return Readable.fromWeb(res.body as never) as AsyncIterable<Buffer>;
    });
  }

  installFromFile(lang: string, filePath: string, label: string): Promise<void> {
    const ac = this.begin(lang, `Uploaded file · ${label}`);
    return this.run(lang, ac, async () => fs.createReadStream(filePath), () => fs.rmSync(filePath, { force: true }));
  }

  private async run(lang: string, ac: AbortController, open: () => Promise<AsyncIterable<Buffer>>, cleanup?: () => void) {
    const { db } = this.ctx;
    const staging = `${lang}~new`;
    const insert = db.prepare('INSERT INTO dict_entries (language, key, word, json) VALUES (?, ?, ?, ?)');
    const progress = db.prepare(`UPDATE dict_packs SET entries = ?, message = ?, updated_at = ? WHERE language = ?`);
    let count = 0;
    let batch: { key: string; word: string; entry: StoredEntry }[] = [];
    const flush = db.transaction((items: typeof batch) => { for (const i of items) insert.run(staging, i.key, i.word, JSON.stringify(i.entry)); });
    try {
      db.prepare('DELETE FROM dict_entries WHERE language = ?').run(staging);
      for await (const line of lines(gunzipIfNeeded(await open()))) {
        if (ac.signal.aborted) throw new Error('Cancelled.');
        const p = parsePackLine(line, lang);
        if (!p) continue;
        batch.push(p);
        if (batch.length >= 5000) {
          flush(batch);
          count += batch.length;
          batch = [];
          progress.run(count, `Imported ${count.toLocaleString('en')} entries…`, nowIso(), lang);
          await new Promise((r) => setImmediate(r)); // keep the server responsive
        }
      }
      flush(batch);
      count += batch.length;
      if (!count) throw new Error('No dictionary entries were found in this file. Use a Wiktionary JSONL extract (kaikki.org).');
      db.transaction(() => {
        db.prepare('DELETE FROM dict_entries WHERE language = ?').run(lang);
        db.prepare('UPDATE dict_entries SET language = ? WHERE language = ?').run(lang, staging);
        db.prepare(`UPDATE dict_packs SET status = 'ready', entries = ?, message = '', updated_at = ? WHERE language = ?`).run(count, nowIso(), lang);
      })();
    } catch (e) {
      db.prepare('DELETE FROM dict_entries WHERE language = ?').run(staging);
      db.prepare(`UPDATE dict_packs SET status = 'failed', message = ?, updated_at = ? WHERE language = ?`).run((e as Error).message.slice(0, 300), nowIso(), lang);
    } finally {
      this.running.delete(lang);
      cleanup?.();
    }
  }

  remove(lang: string) {
    this.running.get(lang)?.abort();
    this.ctx.db.transaction(() => {
      this.ctx.db.prepare('DELETE FROM dict_entries WHERE language = ? OR language = ?').run(lang, `${lang}~new`);
      this.ctx.db.prepare('DELETE FROM dict_packs WHERE language = ?').run(lang);
    })();
  }

  entryCount(): number {
    return (this.ctx.db.prepare('SELECT COUNT(*) AS n FROM dict_entries').get() as { n: number }).n;
  }
}
