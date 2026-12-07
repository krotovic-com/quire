import crypto from 'node:crypto';
import type { DictionarySense, LookupResult, TranslationEngine } from '@quire/shared';
import { languageName } from '@quire/shared';
import type { AppContext } from '../context.js';
import { stripHtml } from '../metadata/epub.js';
import { fetchJson } from '../metadata/providers.js';
import { getSettings } from './settings.js';
import { serviceKeys } from './serviceSettings.js';

function cached<T>(ctx: AppContext, key: string, compute: () => Promise<T | null>): Promise<T | null> {
  const k = crypto.createHash('sha256').update(key).digest('hex');
  const hit = ctx.db.prepare('SELECT json FROM lookup_cache WHERE key = ?').get(k) as { json: string } | undefined;
  if (hit) return Promise.resolve(JSON.parse(hit.json) as T);
  return compute().then((v) => {
    if (v !== null) ctx.db.prepare('INSERT OR REPLACE INTO lookup_cache (key, json) VALUES (?, ?)').run(k, JSON.stringify(v));
    return v;
  });
}

interface WiktDef { partOfSpeech: string; language: string; definitions: { definition: string; examples?: string[]; parsedExamples?: { example: string }[] }[] }

export async function wiktionary(ctx: AppContext, word: string, language: string): Promise<DictionarySense[] | null> {
  if (ctx.config.offline) return null;
  for (const w of [word, word.toLowerCase()].filter((x, i, a) => a.indexOf(x) === i)) {
    const res = await fetchJson<Record<string, WiktDef[]>>(ctx.fetch, `https://en.wiktionary.org/api/rest_v1/page/definition/${encodeURIComponent(w)}`);
    const entries = res?.[language];
    if (!entries?.length) continue;
    const senses = entries.map((e) => ({
      partOfSpeech: e.partOfSpeech,
      definitions: e.definitions
        .map((d) => ({ text: stripHtml(d.definition), examples: (d.parsedExamples?.map((x) => x.example) ?? d.examples ?? []).map(stripHtml).slice(0, 2) }))
        .filter((d) => d.text),
    })).filter((s) => s.definitions.length);
    if (senses.length) return senses.slice(0, 4);
  }
  return null;
}

async function deepl(ctx: AppContext, text: string, context: string | null, from: string, to: string): Promise<string | null> {
  const key = serviceKeys(ctx).deepl;
  if (!key || ctx.config.offline) return null;
  const host = key.endsWith(':fx') ? 'api-free.deepl.com' : 'api.deepl.com';
  const res = await fetchJson<{ translations: { text: string }[] }>(ctx.fetch, `https://${host}/v2/translate`, {
    method: 'POST',
    headers: { Authorization: `DeepL-Auth-Key ${key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ text: [text], source_lang: from.toUpperCase(), target_lang: to.toUpperCase(), ...(context ? { context } : {}) }),
  });
  return res?.translations[0]?.text ?? null;
}

async function libreTranslate(ctx: AppContext, text: string, from: string, to: string): Promise<string | null> {
  const { libreTranslateUrl: url, libreTranslateKey } = serviceKeys(ctx);
  if (!url || ctx.config.offline) return null;
  const res = await fetchJson<{ translatedText: string }>(ctx.fetch, `${url.replace(/\/$/, '')}/translate`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ q: text, source: from, target: to, format: 'text', ...(libreTranslateKey ? { api_key: libreTranslateKey } : {}) }),
  });
  return res?.translatedText ?? null;
}

/** The phrase of a few words around the looked-up word, for "In this sentence". */
export function phraseAround(sentence: string, word: string, radius = 3): string | null {
  const words = sentence.split(/\s+/);
  const i = words.findIndex((w) => w.replace(/[^\p{L}\p{N}'-]/gu, '').toLowerCase() === word.toLowerCase());
  if (i < 0) return null;
  return words.slice(Math.max(0, i - radius), i + radius + 1).join(' ').replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '');
}

export function availableEngines(ctx: AppContext): Record<TranslationEngine, boolean> {
  const k = serviceKeys(ctx);
  return { ai: !!ctx.ai, deepl: !!k.deepl, libretranslate: !!k.libreTranslateUrl };
}

export async function lookup(ctx: AppContext, userId: string, input: { word: string; sentence: string | null; language: string }): Promise<LookupResult> {
  const s = getSettings(ctx.db, userId);
  const word = input.word.trim().replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '');
  const from = input.language;
  const to = s.translateInto;
  const sentence = input.sentence?.slice(0, 600) ?? null;

  const offlineHit = ctx.dict?.lookup(from, word) ?? null;
  const dictionaryP = offlineHit
    ? Promise.resolve({ senses: offlineHit.senses, pronunciation: offlineHit.pronunciation, source: `${languageName(from)} dictionary · Wiktionary (offline pack)` })
    : cached(ctx, `dict:${from}:${word}`, async () => {
    const senses = await wiktionary(ctx, word, from);
    if (senses) return { senses, source: `${languageName(from)} dictionary · Wiktionary` };
    if (ctx.ai && !ctx.config.offline) {
      const ai = await ctx.ai.define({ word, sentence, language: from });
      if (ai?.length) return { senses: ai, source: `${languageName(from)} dictionary · AI` };
    }
    return null;
  });

  const sameLang = from === to;
  const engines = availableEngines(ctx);
  const engine: TranslationEngine = engines[s.translationEngine] ? s.translationEngine : (Object.keys(engines) as TranslationEngine[]).find((e) => engines[e]) ?? 'ai';
  const translationP = sameLang ? Promise.resolve(null) : cached(ctx, `tr:${engine}:${from}:${to}:${word}:${sentence ?? ''}`, async () => {
    const label = `${languageName(from)} → ${languageName(to)}`;
    if (engine === 'ai' && ctx.ai && !ctx.config.offline) {
      const r = await ctx.ai.translate({ word, sentence, from, to });
      return r ? { text: r.text, inContext: r.inContext, source: `${label} · translated with context by AI` } : null;
    }
    if (engine === 'deepl') {
      const text = await deepl(ctx, word, sentence, from, to);
      const phrase = sentence ? phraseAround(sentence, word) : null;
      const inContext = phrase ? await deepl(ctx, phrase, sentence, from, to) : null;
      return text ? { text, inContext, source: `${label} · DeepL` } : null;
    }
    if (engine === 'libretranslate') {
      const text = await libreTranslate(ctx, word, from, to);
      const phrase = sentence ? phraseAround(sentence, word) : null;
      const inContext = phrase ? await libreTranslate(ctx, phrase, from, to) : null;
      return text ? { text, inContext, source: `${label} · LibreTranslate` } : null;
    }
    return null;
  });

  const [dictionary, translation] = await Promise.all([dictionaryP, translationP]);
  const reads = s.knownLanguages.includes(from) || sameLang;
  const defaultTab = s.lookupMode === 'dictionary' ? 'dictionary' : s.lookupMode === 'translation' ? 'translation' : reads ? 'dictionary' : 'translation';
  return { word, language: from, dictionary, translation, defaultTab: defaultTab === 'translation' && !translation && dictionary ? 'dictionary' : defaultTab };
}
