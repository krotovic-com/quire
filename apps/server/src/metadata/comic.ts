import fs from 'node:fs';
import path from 'node:path';
import { XMLParser } from 'fast-xml-parser';
import { createExtractorFromFile } from 'node-unrar-js';
import { normalizeLanguage, type BookMetadata } from '@quire/shared';
import { listZip, naturalSort, readZipEntry } from './zip.js';

const IMAGE = /\.(jpe?g|png|webp|gif|avif)$/i;
const parser = new XMLParser({ ignoreAttributes: true, parseTagValue: false });

export const imageMime = (name: string) => {
  const ext = path.extname(name).toLowerCase();
  return ext === '.png' ? 'image/png' : ext === '.webp' ? 'image/webp' : ext === '.gif' ? 'image/gif' : ext === '.avif' ? 'image/avif' : 'image/jpeg';
};

export function parseComicInfo(xml: string): BookMetadata & { pageCount?: number } {
  const ci = parser.parse(xml)?.ComicInfo ?? {};
  const s = (k: string) => (ci[k] === undefined || ci[k] === '' ? undefined : String(ci[k]).trim());
  const people = ['Writer', 'Penciller', 'Artist', 'Inker', 'Colorist']
    .flatMap((k) => (s(k) ?? '').split(',').map((x) => x.trim()))
    .filter((x, i, a) => x && a.indexOf(x) === i);
  const series = s('Series');
  const num = s('Number');
  const title = s('Title') ?? (series ? `${series}${num ? ` #${num}` : ''}` : undefined);
  return {
    title,
    authors: people.length ? people : undefined,
    series,
    seriesIndex: num,
    publisher: s('Publisher'),
    publishedYear: s('Year'),
    description: s('Summary'),
    language: normalizeLanguage(s('LanguageISO')),
    subjects: s('Genre')?.split(',').map((g) => g.trim()).filter(Boolean),
    isbn: s('GTIN')?.replace(/[^0-9X]/gi, '') || undefined,
    pageCount: s('PageCount') ? Number(s('PageCount')) : undefined,
  };
}

/** Guess series / number / year from names like "Krazy Kat 1917 #03 (1917).cbz". */
export function parseComicFileName(fileName: string): BookMetadata {
  const base = path.basename(fileName).replace(/\.(cbz|cbr|zip|rar|pdf|epub)$/i, '').replace(/[_.]+/g, ' ').trim();
  const year = base.match(/\((\d{4})\)/)?.[1];
  const cleaned = base.replace(/\([^)]*\)|\[[^\]]*\]/g, '').trim();
  const m = cleaned.match(/^(.*?)\s*(?:#|No\.?\s*|v(?:ol)?\.?\s*)?(\d{1,4})\s*$/i);
  if (m && m[1] && !/^\d{4}$/.test(m[2]!)) return { title: cleaned, series: m[1].trim(), seriesIndex: String(Number(m[2])), publishedYear: year };
  return { title: cleaned || base, publishedYear: year ?? cleaned.match(/\b(1[89]\d\d|20\d\d)\b/)?.[1] };
}

export interface ComicInfo {
  metadata: BookMetadata;
  pages: string[];
  cover: Buffer | null;
}

export async function readCbz(file: string): Promise<ComicInfo> {
  const entries = await listZip(file);
  const pages = entries.map((e) => e.name).filter((n) => IMAGE.test(n) && !/(^|\/)(__MACOSX|\.)/.test(n)).sort(naturalSort);
  if (!pages.length) throw new Error('No images found in this comic archive.');
  const infoName = entries.find((e) => /(^|\/)comicinfo\.xml$/i.test(e.name))?.name;
  const info = infoName ? parseComicInfo((await readZipEntry(file, infoName))!.toString('utf8')) : {};
  const cover = await readZipEntry(file, pages[0]!);
  return { metadata: info, pages, cover };
}

export async function cbzPage(file: string, pages: string[], index: number): Promise<{ data: Buffer; mime: string } | null> {
  const name = pages[index];
  if (!name) return null;
  const data = await readZipEntry(file, name);
  return data ? { data, mime: imageMime(name) } : null;
}

export async function listCbzPages(file: string): Promise<string[]> {
  return (await listZip(file)).map((e) => e.name).filter((n) => IMAGE.test(n) && !/(^|\/)(__MACOSX|\.)/.test(n)).sort(naturalSort);
}

/** CBR (RAR) archives are extracted once into a folder, since RAR has no cheap random access. */
export async function extractCbr(file: string, targetDir: string): Promise<ComicInfo> {
  await fs.promises.mkdir(targetDir, { recursive: true });
  const extractor = await createExtractorFromFile({
    filepath: file,
    targetPath: targetDir,
    filenameTransform: (n) => n.replace(/[\\/]+/g, '__').replace(/^\.+/, '_'),
  });
  const { files } = extractor.extract({ files: (h) => !h.flags.directory && (IMAGE.test(h.name) || /comicinfo\.xml$/i.test(h.name)) });
  for (const _ of files) { /* drain generator to extract */ }
  return readComicDir(targetDir);
}

export async function listDirPages(dir: string): Promise<string[]> {
  const names = await fs.promises.readdir(dir).catch(() => [] as string[]);
  return names.filter((n) => IMAGE.test(n)).sort(naturalSort);
}

export async function readComicDir(dir: string): Promise<ComicInfo> {
  const names = await fs.promises.readdir(dir);
  const pages = names.filter((n) => IMAGE.test(n)).sort(naturalSort);
  if (!pages.length) throw new Error('No images found in this comic archive.');
  const infoName = names.find((n) => /comicinfo\.xml$/i.test(n));
  const metadata = infoName ? parseComicInfo(await fs.promises.readFile(path.join(dir, infoName), 'utf8')) : {};
  const cover = await fs.promises.readFile(path.join(dir, pages[0]!));
  return { metadata, pages, cover };
}
