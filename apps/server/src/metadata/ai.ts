import Anthropic from '@anthropic-ai/sdk';
import { betaZodOutputFormat } from '@anthropic-ai/sdk/helpers/beta/zod';
import { z } from 'zod';
import { languageName, normalizeLanguage, type BookKind, type BookMetadata, type DictionarySense } from '@quire/shared';

export interface AiClient {
  suggestMetadata(input: { fileName: string; kind: BookKind; sampleText: string; coverJpeg?: Buffer | null; known: BookMetadata }): Promise<BookMetadata | null>;
  translate(input: { word: string; sentence: string | null; from: string; to: string }): Promise<{ text: string; inContext: string | null } | null>;
  define(input: { word: string; sentence: string | null; language: string }): Promise<DictionarySense[] | null>;
}

const metadataSchema = z.object({
  title: z.string().nullable(),
  authors: z.array(z.string()),
  series: z.string().nullable(),
  seriesIndex: z.string().nullable(),
  publishedYear: z.string().nullable(),
  language: z.string().nullable().describe('ISO 639-1 code of the main text'),
  description: z.string().nullable().describe('2-4 sentence neutral description, no spoilers'),
  subjects: z.array(z.string()).describe('up to 5 short genre/subject tags'),
});

const translationSchema = z.object({
  translation: z.string().describe('dictionary-style translation(s) of the word, comma separated'),
  inContext: z.string().nullable().describe('translation of the short phrase around the word as used in the sentence'),
});

const defineSchema = z.object({
  senses: z.array(z.object({ partOfSpeech: z.string(), definitions: z.array(z.string()) })),
});

/** Claude-backed helper for metadata fallback, translation with context, and definitions. */
export class AnthropicAi implements AiClient {
  private client = new Anthropic();
  constructor(private model: string) {}

  private async parse<T extends z.ZodType>(schema: T, system: string, content: Anthropic.Beta.BetaContentBlockParam[], effort: 'low' | 'medium' = 'low'): Promise<z.infer<T> | null> {
    try {
      const res = await this.client.beta.messages.parse({
        model: this.model,
        max_tokens: 4000,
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

  async suggestMetadata(input: { fileName: string; kind: BookKind; sampleText: string; coverJpeg?: Buffer | null; known: BookMetadata }) {
    const content: Anthropic.Beta.BetaContentBlockParam[] = [];
    if (input.coverJpeg) content.push({ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: input.coverJpeg.toString('base64') } });
    content.push({
      type: 'text',
      text: `File name: ${input.fileName}\nKind: ${input.kind}\nAlready known (may be incomplete or wrong): ${JSON.stringify(input.known)}\n\n` +
        (input.sampleText ? `First pages of the text:\n<text>\n${input.sampleText.slice(0, 10000)}\n</text>` : 'No text was extractable; use the cover image and file name.'),
    });
    const out = await this.parse(metadataSchema,
      'You identify books and comics for a personal library catalogue. Fill the fields only from evidence in the provided material and well-known facts about the identified work. Use null when unsure; never invent ISBNs.',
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
}
