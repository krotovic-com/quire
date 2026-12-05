import { franc } from 'franc-min';
import { normalizeLanguage } from '@quire/shared';

/** Detect the language of a text sample. Returns an ISO 639-1 code or undefined. */
export function detectLanguage(sample: string): string | undefined {
  const text = sample.replace(/\s+/g, ' ').slice(0, 6000);
  if (text.length < 80) return undefined;
  const code = franc(text, { minLength: 80 });
  if (code === 'und') return undefined;
  return normalizeLanguage(code);
}
