import { normalizeLanguage, type BookMetadata, type MetadataField } from '@quire/shared';

/** Lower case, no diacritics, punctuation turned into spaces. */
export function fold(s: string): string {
  return s.normalize('NFKD').replace(/\p{M}+/gu, '').toLowerCase().replace(/&/g, ' and ').replace(/[^\p{L}\p{N}]+/gu, ' ').trim().replace(/\s+/g, ' ');
}

const SUFFIX = /^(jr|sr|ii|iii|iv|phd|md)\.?$/i;

/** "Tolkien, J.R.R." → "J.R.R. Tolkien". Leaves "Smith, Jr." and names with several commas alone. */
function flipComma(name: string): string {
  const parts = name.split(',').map((p) => p.trim());
  if (parts.length !== 2 || !parts[0] || !parts[1] || SUFFIX.test(parts[1])) return name;
  return `${parts[1]} ${parts[0]}`;
}

const hasLetters = (s: string) => /\p{L}/u.test(s);
const isAllCaps = (s: string) => hasLetters(s) && s === s.toUpperCase() && s !== s.toLowerCase() && s.replace(/[^\p{L}]/gu, '').length > 3;
const isAllLower = (s: string) => hasLetters(s) && s === s.toLowerCase() && s !== s.toUpperCase();

const capWord = (w: string) => w.replace(/^(\P{L}*)(\p{L})(.*)$/u, (_, a: string, b: string, c: string) => a + b.toUpperCase() + c.toLowerCase());
/** Capitalise each part of a person's name, keeping "van", "de", "von"… lower case. */
function nameCase(s: string): string {
  const particles = new Set(['van', 'von', 'de', 'der', 'den', 'da', 'di', 'du', 'la', 'le', 'y', 'of']);
  return s.split(/(\s+|-)/).map((w, i) => (i > 0 && particles.has(w.toLowerCase()) ? w.toLowerCase() : capWord(w))).join('');
}

/** How a person's name should be written: given names first, initials spaced, no shouting. */
export function tidyPersonName(name: string): string {
  let n = name.replace(/\s+/g, ' ').trim();
  n = flipComma(n);
  // "J.R.R. Tolkien" → "J. R. R. Tolkien"
  n = n.replace(/\b(\p{Lu})\.(?=\p{Lu}\b)/gu, '$1. ').replace(/\s+/g, ' ');
  if (isAllCaps(n) || isAllLower(n)) n = nameCase(n);
  return n;
}

/** Comparison key for a person: diacritics, punctuation, order and case don't matter. */
export function personKey(name: string): string {
  return fold(flipComma(name));
}

const SERIES_NOISE = /\b(the|series|saga|cycle|trilogy|serie|serien|cyklus)\b/g;
/** Comparison key for a series: "The Expanse Series" and "Expanse" match. */
export function seriesKey(name: string): string {
  const k = fold(name.replace(/\([^)]*\)/g, ' ')).replace(SERIES_NOISE, ' ').replace(/\s+/g, ' ').trim();
  return k || fold(name);
}

export function tidySeriesName(name: string): string {
  const n = name.replace(/\s+/g, ' ').trim();
  return isAllCaps(n) || isAllLower(n) ? n.split(' ').map(capWord).join(' ') : n;
}

/** Initials-aware match of given names: "j r r" ~ "john ronald reuel". */
function givenCompatible(a: string[], b: string[]): boolean {
  if (a.length !== b.length || !a.length) return false;
  return a.every((x, i) => {
    const y = b[i]!;
    if (x === y) return true;
    if (x.length === 1) return y.startsWith(x);
    if (y.length === 1) return x.startsWith(y);
    return false;
  });
}

export interface NameCount { name: string; books: number }
export interface NameGroup { canonical: string; variants: string[] }

const diacritics = (s: string) => s.normalize('NFKD').length - s.length;

/** The spelling to keep: the one most books use, then with diacritics, then the fuller form, then given-names-first. */
export function pickCanonical(variants: NameCount[], tidy: (s: string) => string): string {
  const sorted = [...variants].sort((a, b) =>
    b.books - a.books || diacritics(b.name) - diacritics(a.name) || b.name.replace(/\W/g, '').length - a.name.replace(/\W/g, '').length
    || Number(a.name.includes(',')) - Number(b.name.includes(',')) || a.name.localeCompare(b.name));
  return tidy(sorted[0]!.name);
}

/**
 * Group spellings that are clearly the same author or series without asking anyone:
 * differences only in case, diacritics, punctuation or "Last, First" order. For people, an
 * initialled name also joins a fuller one ("J. Smith" → "John Smith") when only one fits.
 * Single names that only need tidying come back as groups of one.
 */
export function groupNames(kind: 'authors' | 'series', names: NameCount[]): NameGroup[] {
  const keyOf = kind === 'authors' ? personKey : seriesKey;
  const tidy = kind === 'authors' ? tidyPersonName : tidySeriesName;
  const byKey = new Map<string, NameCount[]>();
  for (const n of names) {
    const k = keyOf(n.name);
    if (!k) continue;
    byKey.set(k, [...(byKey.get(k) ?? []), n]);
  }
  if (kind === 'authors') {
    // Join initialled forms to the single fuller form with the same surname.
    const keys = [...byKey.keys()];
    const split = new Map(keys.map((k) => [k, k.split(' ')] as const));
    for (const k of keys) {
      const parts = split.get(k)!;
      if (parts.length < 2 || !parts.slice(0, -1).some((p) => p.length === 1)) continue;
      const matches = keys.filter((o) => {
        if (o === k || !byKey.has(o)) return false;
        const op = split.get(o)!;
        return op.at(-1) === parts.at(-1) && givenCompatible(parts.slice(0, -1), op.slice(0, -1));
      });
      const fuller = matches.filter((o) => split.get(o)!.join('').length > parts.join('').length);
      if (fuller.length !== 1 || matches.length !== 1) continue;
      byKey.set(fuller[0]!, [...byKey.get(fuller[0]!)!, ...byKey.get(k)!]);
      byKey.delete(k);
    }
  }
  const groups: NameGroup[] = [];
  for (const variants of byKey.values()) {
    const canonical = pickCanonical(variants, tidy);
    if (variants.length > 1 || canonical !== variants[0]!.name) groups.push({ canonical, variants: variants.map((v) => v.name) });
  }
  return groups;
}

const CAPS_SMALL = new Set(['a', 'an', 'the', 'and', 'but', 'or', 'nor', 'for', 'of', 'on', 'in', 'at', 'to', 'by', 'up', 'as', 'is']);
function titleCase(s: string, lang: string | undefined): string {
  const lower = s.toLowerCase();
  if (lang && lang !== 'en') return lower.replace(/^(\P{L}*)(\p{L})/u, (_, a: string, b: string) => a + b.toUpperCase());
  return lower.split(' ').map((w, i, all) => (i > 0 && i < all.length - 1 && CAPS_SMALL.has(w) ? w : capWord(w))).join(' ');
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', mdash: '—', ndash: '–', hellip: '…', rsquo: '’', lsquo: '‘', rdquo: '”', ldquo: '“' };
export function stripHtml(s: string): string {
  return s
    .replace(/<\s*(br|\/p|\/div|\/li|\/h\d)\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&(#\d+|#x[0-9a-f]+|\w+);/gi, (all, e: string) => {
      if (e[0] === '#') { const n = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10); return Number.isFinite(n) ? String.fromCodePoint(n) : all; }
      return ENTITIES[e.toLowerCase()] ?? all;
    })
    .replace(/[ \t]+/g, ' ')
    .replace(/ *\n */g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/**
 * Formatting fixes for one book's fields: titles that are file names or in capitals, dates
 * instead of years, hyphenated ISBNs, HTML in descriptions, duplicate genres, odd language
 * codes. Authors and series are left to the name groups. Returns only the fields that change.
 */
export function tidyBook(md: BookMetadata, fileName: string): Partial<BookMetadata> {
  const out: Partial<BookMetadata> = {};
  const lang = normalizeLanguage(md.language);
  if (md.title) {
    let t = md.title.trim();
    const base = fileName.replace(/\.[a-z0-9]{2,4}$/i, '');
    if (t === fileName || t === base || /\.(epub|pdf|cbz|cbr)$/i.test(t)) t = t.replace(/\.(epub|pdf|cbz|cbr)$/i, '').replace(/[_]+/g, ' ');
    t = t.replace(/\s+/g, ' ').trim();
    if (isAllCaps(t) || (isAllLower(t) && t.length > 3)) t = titleCase(t, lang);
    if (t && t !== md.title) out.title = t;
  }
  if (md.subtitle && isAllCaps(md.subtitle)) out.subtitle = titleCase(md.subtitle, lang);
  if (md.publishedYear && !/^\d{4}$/.test(md.publishedYear)) {
    const y = md.publishedYear.match(/\b(1[5-9]\d\d|20\d\d)\b/)?.[1];
    if (y) out.publishedYear = y;
  }
  if (md.isbn) {
    const i = md.isbn.replace(/[^0-9Xx]/g, '').toUpperCase();
    if ((i.length === 10 || i.length === 13) && i !== md.isbn) out.isbn = i;
  }
  if (md.description && /<[a-z/][^>]*>|&[#\w]+;/i.test(md.description)) {
    const d = stripHtml(md.description);
    if (d && d !== md.description) out.description = d;
  }
  if (md.subjects?.length) {
    const seen = new Set<string>();
    const subjects = md.subjects.map((s) => s.replace(/\s+/g, ' ').trim()).filter((s) => {
      const k = fold(s);
      if (!k || seen.has(k)) return false;
      seen.add(k);
      return true;
    });
    if (subjects.join('\n') !== md.subjects.join('\n')) out.subjects = subjects;
  }
  if (md.language && lang && lang !== md.language) out.language = lang;
  return out;
}

export const TIDY_FIELDS: MetadataField[] = ['title', 'subtitle', 'publishedYear', 'isbn', 'description', 'subjects', 'language'];
