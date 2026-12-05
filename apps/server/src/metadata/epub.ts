import path from 'node:path';
import { XMLParser } from 'fast-xml-parser';
import { normalizeLanguage, type BookMetadata } from '@quire/shared';
import { listZip, readZipEntries, readZipEntry } from './zip.js';

const parser = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: '@', removeNSPrefix: true, textNodeName: '#text', isArray: () => false });

type Node = string | number | { '#text'?: string | number; [k: string]: unknown } | undefined;
const arr = <T>(v: T | T[] | undefined): T[] => (v === undefined ? [] : Array.isArray(v) ? v : [v]);
const text = (n: Node): string | undefined => {
  if (n === undefined || n === null) return undefined;
  if (typeof n === 'string' || typeof n === 'number') return String(n).trim() || undefined;
  const t = n['#text'];
  return t === undefined ? undefined : String(t).trim() || undefined;
};
const attr = (n: unknown, a: string): string | undefined => (n && typeof n === 'object' ? ((n as Record<string, unknown>)[`@${a}`] as string | undefined) : undefined);

export interface EpubInfo {
  metadata: BookMetadata;
  cover: Buffer | null;
  /** Plain text of the first spine documents, for language detection and AI fallback. */
  sampleText: string;
}

export function stripHtml(html: string): string {
  return html
    .replace(/<(script|style|head)[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|h\d|li)>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, d: string) => String.fromCodePoint(Number(d)))
    .replace(/[ \t]+/g, ' ')
    .replace(/\n\s*\n+/g, '\n')
    .trim();
}

export function extractIsbn(values: string[]): string | undefined {
  for (const v of values) {
    const digits = v.replace(/^urn:isbn:/i, '').replace(/[^0-9Xx]/g, '');
    if (digits.length === 13 && /^97[89]/.test(digits)) return digits;
    if (digits.length === 10) return digits.toUpperCase();
  }
  return undefined;
}

export async function readEpub(file: string, sampleChars = 12000): Promise<EpubInfo> {
  const container = await readZipEntry(file, 'META-INF/container.xml');
  if (!container) throw new Error('Not a valid EPUB: META-INF/container.xml is missing.');
  const c = parser.parse(container.toString('utf8'));
  const rootfile = arr(c?.container?.rootfiles?.rootfile)[0];
  const opfPath = attr(rootfile, 'full-path');
  if (!opfPath) throw new Error('Not a valid EPUB: no OPF package file.');
  const opfBuf = await readZipEntry(file, opfPath);
  if (!opfBuf) throw new Error('Not a valid EPUB: OPF package file is missing.');
  const opf = parser.parse(opfBuf.toString('utf8'))?.package ?? {};
  const md = opf.metadata ?? {};
  const base = path.posix.dirname(opfPath);
  const resolve = (href: string) => (base === '.' ? href : path.posix.join(base, decodeURIComponent(href)));

  const metas = arr(md.meta) as Record<string, string>[];
  const metaByName = (name: string) => metas.find((m) => m['@name'] === name)?.['@content'];
  const metaByProp = (prop: string) => metas.filter((m) => m['@property'] === prop).map((m) => text(m as Node)).filter(Boolean) as string[];

  const identifiers = arr(md.identifier as Node | Node[]).map(text).filter(Boolean) as string[];
  const subjects = arr(md.subject as Node | Node[]).map(text).filter(Boolean) as string[];
  const authors = arr(md.creator as Node | Node[]).map(text).filter(Boolean) as string[];
  const date = text(arr(md.date as Node | Node[])[0]);
  const description = text(md.description as Node);
  const series = metaByName('calibre:series') ?? metaByProp('belongs-to-collection')[0];
  const seriesIndex = metaByName('calibre:series_index') ?? metaByProp('group-position')[0];

  const metadata: BookMetadata = {
    title: text(arr(md.title as Node | Node[])[0]),
    authors: authors.length ? authors : undefined,
    language: normalizeLanguage(text(arr(md.language as Node | Node[])[0])),
    isbn: extractIsbn(identifiers),
    publisher: text(md.publisher as Node),
    publishedYear: date?.match(/\d{4}/)?.[0],
    description: description ? stripHtml(description) : undefined,
    subjects: subjects.length ? subjects : undefined,
    series: series || undefined,
    seriesIndex: seriesIndex ? String(Number(seriesIndex) || seriesIndex) : undefined,
  };

  // Manifest and cover
  const items = arr(opf.manifest?.item) as Record<string, string>[];
  const byId = new Map(items.map((i) => [i['@id'], i]));
  let coverHref: string | undefined = items.find((i) => (i['@properties'] ?? '').split(/\s+/).includes('cover-image'))?.['@href'];
  if (!coverHref) {
    const coverId = metaByName('cover');
    if (coverId) coverHref = byId.get(coverId)?.['@href'];
  }
  if (!coverHref) coverHref = items.find((i) => /^image\//.test(i['@media-type'] ?? '') && /cover/i.test(`${i['@id']} ${i['@href']}`))?.['@href'];

  const spine = (arr(opf.spine?.itemref) as Record<string, string>[]).map((r) => byId.get(r['@idref'])?.['@href']).filter(Boolean) as string[];
  const toRead = [...(coverHref ? [resolve(coverHref)] : []), ...spine.slice(0, 12).map(resolve)];
  const data = await readZipEntries(file, toRead);
  const cover = coverHref ? data.get(resolve(coverHref)) ?? null : null;

  let sample = '';
  for (const href of spine.slice(0, 12)) {
    const buf = data.get(resolve(href));
    if (!buf) continue;
    sample += stripHtml(buf.toString('utf8')) + '\n';
    if (sample.length > sampleChars) break;
  }
  return { metadata, cover, sampleText: sample.slice(0, sampleChars) };
}

export async function isEpub(file: string): Promise<boolean> {
  try {
    const entries = await listZip(file);
    return entries.some((e) => e.name === 'META-INF/container.xml');
  } catch {
    return false;
  }
}
