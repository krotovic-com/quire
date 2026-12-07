import Anthropic from '@anthropic-ai/sdk';
import { betaZodOutputFormat } from '@anthropic-ai/sdk/helpers/beta/zod';
import { z } from 'zod';
import { languageName, normalizeLanguage, type BookKind, type BookMetadata, type DictionarySense } from '@quire/shared';

export interface AiClient {
  /** `outputLanguage` (ISO 639-1) is the language the description and subjects are written in; English when absent. */
  suggestMetadata(input: { fileName: string; kind: BookKind; sampleText: string; coverJpeg?: Buffer | null; known: BookMetadata; outputLanguage?: string }): Promise<BookMetadata | null>;
  /** Rewrite a description and subject tags into `to`. Returns null when the request fails. */
  localizeMetadata(input: { description?: string; subjects?: string[]; to: string }): Promise<{ description?: string; subjects?: string[] } | null>;
  translate(input: { word: string; sentence: string | null; from: string; to: string }): Promise<{ text: string; inContext: string | null } | null>;
  define(input: { word: string; sentence: string | null; language: string }): Promise<DictionarySense[] | null>;
  /**
   * Translate app UI strings from English. `languageName` is the target in English ("Polish").
   * Items with `plural` are the form for that CLDR plural category. `glossary` holds earlier
   * translations to stay consistent with. Returns key → text, or null when the request fails.
   */
  translateUi?(input: UiTranslationRequest): Promise<Record<string, string> | null>;
  /**
   * Find spellings of the same author (or series) in a library's list of names, and the one
   * spelling to keep for each. `language` is the library's metadata language (ISO 639-1).
   * Returns only groups that need a change, or null when the request fails.
   */
  groupNames?(input: NameGroupingRequest): Promise<{ canonical: string; variants: string[] }[] | null>;
}

export interface NameGroupingRequest {
  kind: 'authors' | 'series';
  names: { name: string; books: number }[];
  /** Groups simple rules already found; to confirm, extend or correct. */
  found: { canonical: string; variants: string[] }[];
  language?: string;
}

export interface UiTranslationRequest {
  to: string;
  languageName: string;
  items: { key: string; source: string; plural: string | null }[];
  glossary?: Record<string, string>;
}

const metadataSchema = z.object({
  title: z.string().nullable(),
  authors: z.array(z.string()),
  series: z.string().nullable(),
  seriesIndex: z.string().nullable(),
  publishedYear: z.string().nullable(),
  language: z.string().nullable().describe('ISO 639-1 code of the main text'),
  description: z.string().nullable().describe('2-4 sentence neutral description, no spoilers, in the requested output language'),
  subjects: z.array(z.string()).describe('up to 5 short genre/subject tags, in the requested output language'),
});

const localizeSchema = z.object({
  description: z.string().nullable(),
  subjects: z.array(z.string()),
});

const translationSchema = z.object({
  translation: z.string().describe('dictionary-style translation(s) of the word, comma separated'),
  inContext: z.string().nullable().describe('translation of the short phrase around the word as used in the sentence'),
});

const uiSchema = z.object({
  translations: z.array(z.object({ key: z.string(), text: z.string() })),
});

const groupSchema = z.object({
  groups: z.array(z.object({
    canonical: z.string().describe('the one spelling to keep'),
    variants: z.array(z.string()).describe('names from the list, copied exactly, that are this same person or series'),
  })),
});

const defineSchema = z.object({
  senses: z.array(z.object({ partOfSpeech: z.string(), definitions: z.array(z.string()) })),
});

/** Claude-backed helper for metadata fallback, translation with context, and definitions. */
export class AnthropicAi implements AiClient {
  private client: Anthropic;
  /** Without `apiKey` the SDK reads ANTHROPIC_API_KEY / ANTHROPIC_AUTH_TOKEN from the environment. */
  constructor(private model: string, apiKey?: string) {
    this.client = new Anthropic(apiKey ? { apiKey } : {});
  }

  private async parse<T extends z.ZodType>(schema: T, system: string, content: Anthropic.Beta.BetaContentBlockParam[], effort: 'low' | 'medium' = 'low', maxTokens = 4000): Promise<z.infer<T> | null> {
    try {
      const res = await this.client.beta.messages.parse({
        model: this.model,
        max_tokens: maxTokens,
        betas: ['server-side-fallback-2026-07-01'],
        fallbacks: 'default',
        system,
        messages: [{ role: 'user', content }],
        output_config: { effort, format: betaZodOutputFormat(schema) },
      });
      if (res.stop_reason === 'refusal') return null;
      return (res.parsed_output ?? null) as z.infer<T> | null;
    } catch (err) {
      if (err instanceof Anthropic.APIError) {
        console.warn(`AI request failed (${err.status}): ${err.message}`);
        return null;
      }
      throw err;
    }
  }

  async suggestMetadata(input: { fileName: string; kind: BookKind; sampleText: string; coverJpeg?: Buffer | null; known: BookMetadata; outputLanguage?: string }) {
    const outLang = languageName(input.outputLanguage ?? 'en');
    const content: Anthropic.Beta.BetaContentBlockParam[] = [];
    if (input.coverJpeg) content.push({ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: input.coverJpeg.toString('base64') } });
    content.push({
      type: 'text',
      text: `File name: ${input.fileName}\nKind: ${input.kind}\nAlready known (may be incomplete or wrong): ${JSON.stringify(input.known)}\n\n` +
        (input.sampleText ? `First pages of the text:\n<text>\n${input.sampleText.slice(0, 10000)}\n</text>` : 'No text was extractable; use the cover image and file name.'),
    });
    const out = await this.parse(metadataSchema,
      'You identify books and comics for a personal library catalogue. Fill the fields only from evidence in the provided material and well-known facts about the identified work. Use null when unsure; never invent ISBNs. ' +
        `Write the description and the subject tags in ${outLang}, whatever language the book is in. ` +
        'Keep the title, author names and series name as published in this edition; do not translate them. The language field is the language of the book text, not of your answer.',
      content, 'medium');
    if (!out) return null;
    return {
      title: out.title ?? undefined,
      authors: out.authors.length ? out.authors : undefined,
      series: out.series ?? undefined,
      seriesIndex: out.seriesIndex ?? undefined,
      publishedYear: out.publishedYear ?? undefined,
      language: normalizeLanguage(out.language),
      description: out.description ?? undefined,
      subjects: out.subjects.length ? out.subjects.slice(0, 5) : undefined,
    };
  }

  async localizeMetadata(input: { description?: string; subjects?: string[]; to: string }) {
    const out = await this.parse(localizeSchema,
      `You localise book catalogue entries. Translate the description and the genre/subject tags into ${languageName(input.to)}. ` +
        'Keep the meaning, names and titles; use natural, commonly used genre names in that language; drop duplicate tags. Return text that is already in that language unchanged. Use null for a missing description.',
      [{ type: 'text', text: JSON.stringify({ description: input.description ?? null, subjects: input.subjects ?? [] }) }]);
    if (!out) return null;
    return { description: out.description ?? undefined, subjects: out.subjects.length ? out.subjects.slice(0, 5) : undefined };
  }

  async translate(input: { word: string; sentence: string | null; from: string; to: string }) {
    const out = await this.parse(translationSchema,
      `You are a bilingual dictionary. Translate from ${languageName(input.from)} into ${languageName(input.to)}. Answer in ${languageName(input.to)}. Keep it short.`,
      [{ type: 'text', text: `Word: ${input.word}${input.sentence ? `\nSentence: ${input.sentence}` : ''}` }]);
    return out ? { text: out.translation, inContext: out.inContext } : null;
  }

  async define(input: { word: string; sentence: string | null; language: string }) {
    const out = await this.parse(defineSchema,
      `You are a concise monolingual ${languageName(input.language)} dictionary. Give up to 3 senses, the one used in the sentence first. Write definitions in ${languageName(input.language)}.`,
      [{ type: 'text', text: `Word: ${input.word}${input.sentence ? `\nSentence: ${input.sentence}` : ''}` }]);
    return out ? out.senses.map((s) => ({ partOfSpeech: s.partOfSpeech, definitions: s.definitions.map((d) => ({ text: d, examples: [] })) })) : null;
  }

  async translateUi(input: UiTranslationRequest) {
    const glossary = input.glossary && Object.keys(input.glossary).length
      ? `\n\nTerms already translated elsewhere in the app; reuse them for consistency:\n${JSON.stringify(input.glossary)}`
      : '';
    const out = await this.parse(uiSchema,
      `You translate the user interface of Quire, a self-hosted web app for managing and reading ebooks and comics, from English into ${input.languageName} (language code ${input.to}). ` +
        'Write natural, concise UI text a native speaker would expect in a modern app, with consistent terminology, and the informal or formal address that is usual for apps in that language. ' +
        'Keep every {placeholder} exactly as written, including the braces; you may move it within the sentence. ' +
        'Keep product and format names as they are: Quire, Claude, Open Library, Google Books, ComicVine, Metron, Wiktionary, kaikki.org, DeepL, LibreTranslate, EPUB, PDF, CBZ, CBR, OPF, ComicInfo.xml, JSONL, ISBN, Markdown, AI. ' +
        'Keep symbols such as ·, …, →, % and #, and use the quotation marks that are standard in the target language. ' +
        'An item with a "plural" field is the form used for that CLDR plural category in the target language, for the number in {count}. ' +
        'Return one translation for every key you were given, and nothing else.',
      [{ type: 'text', text: JSON.stringify(input.items.map((i) => (i.plural ? { key: i.key, english: i.source, plural: i.plural } : { key: i.key, english: i.source }))) + glossary }],
      'low', 16000);
    if (!out) return null;
    return Object.fromEntries(out.translations.map((t) => [t.key, t.text]));
  }

  async groupNames(input: NameGroupingRequest) {
    const what = input.kind === 'authors' ? 'author' : 'series';
    const lang = languageName(input.language ?? 'en');
    const out = await this.parse(groupSchema,
      `You clean up the ${what} names of a personal ebook and comic library. You get every ${what} name used in the library with how many books use it, and groups simple rules already found. ` +
        `Return the groups of names that refer to the same ${input.kind === 'authors' ? 'real person' : 'series'}: spelling and transliteration variants, initials versus full given names, "Last, First" order, missing or extra diacritics, typos, ` +
        (input.kind === 'authors' ? 'pen names only when they are written as the same name. Never join different people who share a surname, and never join co-authors written as one name. ' : 'a series name with and without a leading article or a word like "series" or "saga". Never join a series with its spin-off or sub-series. ') +
        `For each group pick the canonical spelling: the commonly used form, with correct diacritics and capitalisation, given names first, initials written "J. R. R.". The library's metadata language is ${lang}; when the variants are transliterations, prefer the established ${lang} form if one of them is it. ` +
        'Do not translate names that have only one spelling in the list. A group may hold a single name only when that name is clearly badly written (all capitals, "Last, First", unspaced initials). ' +
        'Copy variants exactly as listed. Leave out names that need no change. Drop any of the given groups that are wrong.',
      [{ type: 'text', text: JSON.stringify({ names: input.names, found: input.found }) }],
      'medium', 16000);
    return out ? out.groups : null;
  }
}
