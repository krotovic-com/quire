import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { readEpub, extractIsbn } from '../src/metadata/epub.js';
import { parseComicFileName, parseComicInfo, readCbz } from '../src/metadata/comic.js';
import { detectLanguage } from '../src/metadata/language.js';
import { titleSimilarity } from '../src/metadata/providers.js';
import { phraseAround } from '../src/services/lookup.js';
import { makeCbz, makeEpub } from './helpers.js';

const tmp = (name: string, data: Buffer) => {
  const p = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'quire-p-')), name);
  fs.writeFileSync(p, data);
  return p;
};

describe('EPUB parsing', () => {
  it('reads OPF metadata, ISBN, language and cover', async () => {
    const file = tmp('a.epub', await makeEpub({ title: 'Moby-Dick', author: 'Herman Melville', lang: 'en-US', isbn: '978-0-14-243724-7', cover: true }));
    const e = await readEpub(file);
    expect(e.metadata.title).toBe('Moby-Dick');
    expect(e.metadata.authors).toEqual(['Herman Melville']);
    expect(e.metadata.language).toBe('en');
    expect(e.metadata.isbn).toBe('9780142437247');
    expect(e.cover?.length).toBeGreaterThan(100);
    expect(e.sampleText).toContain('Call me Ishmael');
  });

  it('rejects files that are not EPUBs', async () => {
    const file = tmp('b.epub', await makeCbz());
    await expect(readEpub(file)).rejects.toThrow(/Not a valid EPUB/);
  });

  it('ignores non-ISBN identifiers', () => {
    expect(extractIsbn(['urn:uuid:1234-5678'])).toBeUndefined();
    expect(extractIsbn(['0-14-243724-7'])).toBe('0142437247');
  });
});

describe('Comics', () => {
  it('reads ComicInfo.xml and orders pages naturally', async () => {
    const file = tmp('k.cbz', await makeCbz({
      pages: 12,
      comicInfo: '<?xml version="1.0"?><ComicInfo><Series>Krazy Kat</Series><Number>3</Number><Year>1917</Year><Writer>George Herriman</Writer><Penciller>George Herriman</Penciller><LanguageISO>en</LanguageISO></ComicInfo>',
    }));
    const c = await readCbz(file);
    expect(c.metadata.series).toBe('Krazy Kat');
    expect(c.metadata.title).toBe('Krazy Kat #3');
    expect(c.metadata.authors).toEqual(['George Herriman']);
    expect(c.metadata.language).toBe('en');
    expect(c.pages.slice(0, 3)).toEqual(['page1.png', 'page2.png', 'page3.png']);
    expect(c.pages.at(-1)).toBe('page12.png');
  });

  it('guesses series and issue from file names', () => {
    expect(parseComicFileName('Little_Nemo_012 (1906).cbz')).toMatchObject({ series: 'Little Nemo', seriesIndex: '12', publishedYear: '1906' });
    expect(parseComicFileName('krazy_kat_1917.cbz')).toMatchObject({ title: 'krazy kat 1917', publishedYear: '1917' });
  });

  it('parses ComicInfo GTIN as ISBN', () => {
    expect(parseComicInfo('<ComicInfo><Title>X</Title><GTIN>978-1-60706-706-7</GTIN></ComicInfo>').isbn).toBe('9781607067067');
  });
});

describe('helpers', () => {
  it('detects language from text', () => {
    expect(detectLanguage('Byl pozdní večer, první máj, večerní máj, byl lásky čas. Hrdliččin zval ku lásce hlas, kde borový zaváněl háj. O lásce šeptal tichý mech; květoucí strom lhal lásky žel.')).toBe('cs');
    expect(detectLanguage('It was the best of times, it was the worst of times, it was the age of wisdom, it was the age of foolishness, it was the epoch of belief.')).toBe('en');
    expect(detectLanguage('short')).toBeUndefined();
  });
  it('compares titles loosely', () => {
    expect(titleSimilarity('Moby-Dick; or, The Whale', 'Moby Dick')).toBe(1);
    expect(titleSimilarity('Dracula', 'Frankenstein')).toBe(0);
  });
  it('finds the phrase around a word', () => {
    expect(phraseAround('It is a way I have of driving off the spleen and regulating the circulation.', 'spleen', 2)).toBe('off the spleen and regulating');
  });
});
