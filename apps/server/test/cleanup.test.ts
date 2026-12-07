import { afterEach, describe, expect, it } from 'vitest';
import type { BookMetadata, CleanupState } from '@quire/shared';
import { groupNames, tidyBook, tidyPersonName } from '../src/metadata/names.js';
import { cleanupIdle } from '../src/services/cleanup.js';
import type { AiClient } from '../src/metadata/ai.js';
import { Client, makeEpub, setup, stubAi } from './helpers.js';

let env: Awaited<ReturnType<typeof setup>>;
afterEach(async () => env?.cleanup());

const signup = (c: Client, username: string, invite?: string) => c.post('/api/auth/register', { username, password: 'correct horse', invite });

/** An administrator with a library holding the given books (epub options → file name). */
async function libraryWith(books: Record<string, Parameters<typeof makeEpub>[0]>, opts: Parameters<typeof setup>[0] = {}) {
  env = await setup(opts);
  const admin = new Client(env.app);
  await signup(admin, 'lukas');
  const lib = (await admin.get('/api/libraries')).body[0];
  const files = await Promise.all(Object.entries(books).map(async ([name, o]) => ({ name, data: await makeEpub(o) })));
  expect((await admin.upload(`/api/uploads?libraryId=${lib.id}`, files)).status).toBe(200);
  await env.queue.onIdle();
  const list = (await admin.get(`/api/books?libraryId=${lib.id}&limit=100`)).body.items as { id: string; fileName: string; metadata: BookMetadata }[];
  const byFile = Object.fromEntries(list.map((b) => [b.fileName, b]));
  return { admin, lib, byFile };
}

async function scan(c: Client, libraryId: string, checks: string[], useAi = true): Promise<CleanupState> {
  const r = await c.post(`/api/libraries/${libraryId}/cleanup/scan`, { checks, useAi });
  expect(r.status, JSON.stringify(r.body)).toBe(200);
  await cleanupIdle(libraryId);
  return (await c.get(`/api/libraries/${libraryId}/cleanup`)).body;
}

describe('name rules', () => {
  it('writes names given-names first with spaced initials', () => {
    expect(tidyPersonName('Tolkien, J.R.R.')).toBe('J. R. R. Tolkien');
    expect(tidyPersonName('ČAPEK, KAREL')).toBe('Karel Čapek');
    expect(tidyPersonName('ludwig van beethoven')).toBe('Ludwig van Beethoven');
    expect(tidyPersonName('Martin Luther King, Jr.')).toBe('Martin Luther King, Jr.');
  });

  it('groups spellings that differ in case, accents, punctuation and order', () => {
    const groups = groupNames('authors', [
      { name: 'Tolkien, J.R.R.', books: 1 }, { name: 'J. R. R. Tolkien', books: 3 }, { name: 'J.R.R. TOLKIEN', books: 1 },
      { name: 'Karel Capek', books: 1 }, { name: 'Karel Čapek', books: 1 }, { name: 'Terry Pratchett', books: 4 },
    ]);
    expect(groups).toEqual(expect.arrayContaining([
      { canonical: 'J. R. R. Tolkien', variants: expect.arrayContaining(['Tolkien, J.R.R.', 'J. R. R. Tolkien', 'J.R.R. TOLKIEN']) },
      // Same count: the spelling with diacritics wins.
      { canonical: 'Karel Čapek', variants: expect.arrayContaining(['Karel Capek', 'Karel Čapek']) },
    ]));
    expect(groups).toHaveLength(2);
  });

  it('joins initials to a full name only when one person fits', () => {
    expect(groupNames('authors', [{ name: 'J. Smith', books: 1 }, { name: 'John Smith', books: 2 }]))
      .toEqual([{ canonical: 'John Smith', variants: ['John Smith', 'J. Smith'] }]);
    expect(groupNames('authors', [{ name: 'J. Smith', books: 1 }, { name: 'John Smith', books: 2 }, { name: 'Jane Smith', books: 2 }])).toEqual([]);
  });

  it('matches series with and without the article or the word "series"', () => {
    expect(groupNames('series', [{ name: 'The Expanse', books: 3 }, { name: 'Expanse Series', books: 1 }, { name: 'Discworld', books: 2 }]))
      .toEqual([{ canonical: 'The Expanse', variants: ['The Expanse', 'Expanse Series'] }]);
  });

  it('tidies titles, years, ISBNs, HTML and genres', () => {
    expect(tidyBook({
      title: 'MOBY DICK OR THE WHALE', publishedYear: '1851-10-18', isbn: '978-0-14-243724-7', language: 'en-US',
      description: '<p>Call me <b>Ishmael</b> &amp; friends.</p><p>Second.</p>', subjects: ['Sea', 'sea ', 'Whales'],
    }, 'moby.epub')).toEqual({
      title: 'Moby Dick or the Whale', publishedYear: '1851', isbn: '9780142437247', language: 'en',
      description: 'Call me Ishmael & friends.\nSecond.', subjects: ['Sea', 'Whales'],
    });
    // Czech titles use sentence case.
    expect(tidyBook({ title: 'VÁLKA S MLOKY', language: 'cs' }, 'x.epub').title).toBe('Válka s mloky');
    expect(tidyBook({ title: 'war_and_peace.epub' }, 'war_and_peace.epub').title).toBe('War and Peace');
    expect(tidyBook({ title: 'Dune', publishedYear: '1965' }, 'dune.epub')).toEqual({});
  });
});

describe('library cleanup', () => {
  it('needs the permission and edit rights in the library', async () => {
    const { admin, lib } = await libraryWith({});
    const invite = (await admin.post(`/api/libraries/${lib.id}/invites`, { role: 'reader' })).body;
    const jana = new Client(env.app);
    await signup(jana, 'jana', invite.token);
    expect((await jana.get(`/api/libraries/${lib.id}/cleanup`)).body.error).toBe('You are not allowed to clean up libraries.');

    // A group with the permission is not enough in a library she can only read.
    const group = (await admin.post('/api/admin/groups', { name: 'Librarians', permissions: ['library.cleanup'] })).body;
    const janaId = (await jana.get('/api/auth/me')).body.id;
    await admin.patch(`/api/admin/users/${janaId}`, { groupIds: [group.id] });
    expect((await jana.get('/api/auth/me')).body.permissions).toEqual(['library.cleanup']);
    expect((await jana.get(`/api/libraries/${lib.id}/cleanup`)).status).toBe(403);
    const own = (await jana.get('/api/libraries')).body.find((l: { role: string }) => l.role === 'owner');
    expect((await jana.get(`/api/libraries/${own.id}/cleanup`)).body).toEqual({ run: null, suggestions: [], aiAvailable: true });
  });

  it('merges author spellings but leaves books whose authors were edited by hand', async () => {
    const { admin, lib, byFile } = await libraryWith({
      'hobbit.epub': { title: 'The Hobbit', author: 'Tolkien, J.R.R.' },
      'lotr.epub': { title: 'The Lord of the Rings', author: 'J. R. R. Tolkien' },
      'silm.epub': { title: 'The Silmarillion', author: 'J.R.R. TOLKIEN' },
      'tales.epub': { title: 'Unfinished Tales', author: 'J.R.R. Tolkien' },
    });
    // Someone typed this spelling on purpose.
    await admin.patch(`/api/books/${byFile['tales.epub']!.id}`, { metadata: { authors: ['J.R.R. Tolkien'] } });

    const st = await scan(admin, lib.id, ['authors']);
    expect(st.run).toMatchObject({ status: 'done', checks: ['authors'], usedAi: false });
    expect(st.suggestions).toHaveLength(1);
    const s = st.suggestions[0]!;
    expect(s).toMatchObject({ kind: 'authors', canonical: 'J. R. R. Tolkien', byAi: false });
    if (s.kind === 'book') throw new Error('unexpected');
    expect(s.variants.find((v) => v.name === 'J.R.R. Tolkien')).toEqual({ name: 'J.R.R. Tolkien', books: 1, locked: 1 });

    const applied = await admin.post(`/api/libraries/${lib.id}/cleanup/suggestions/${s.id}/apply`, {});
    expect(applied.body.changed).toBe(2);
    expect(applied.body.state.suggestions).toEqual([]);
    const authors = async (f: string) => (await admin.get(`/api/books/${byFile[f]!.id}`)).body.metadata.authors;
    expect(await authors('hobbit.epub')).toEqual(['J. R. R. Tolkien']);
    expect(await authors('silm.epub')).toEqual(['J. R. R. Tolkien']);
    expect(await authors('tales.epub')).toEqual(['J.R.R. Tolkien']);
  });

  it('asks Claude about names, in the library language, and lets a person pick another spelling', async () => {
    const asked: unknown[] = [];
    const ai: AiClient = stubAi({
      groupNames: async (req) => {
        asked.push(req);
        return req.kind === 'authors'
          ? [{ canonical: 'Fjodor Michajlovič Dostojevskij', variants: ['Fyodor Dostoevsky', 'F. M. Dostojevskij', 'Somebody Else Entirely'] }]
          : [];
      },
    });
    const { admin, lib, byFile } = await libraryWith({
      'idiot.epub': { title: 'The Idiot', author: 'Fyodor Dostoevsky' },
      'bratri.epub': { title: 'Bratři Karamazovi', author: 'F. M. Dostojevskij' },
    }, { ai });
    await admin.patch(`/api/libraries/${lib.id}`, { language: 'cs' });

    const st = await scan(admin, lib.id, ['authors', 'series']);
    expect(asked).toHaveLength(1);
    expect(asked[0]).toMatchObject({ kind: 'authors', language: 'cs' });
    expect(st.run?.usedAi).toBe(true);
    expect(st.suggestions).toHaveLength(1);
    const s = st.suggestions[0]!;
    if (s.kind === 'book') throw new Error('unexpected');
    // Names that are not in the library are ignored.
    expect(s.variants.map((v) => v.name).sort()).toEqual(['F. M. Dostojevskij', 'Fyodor Dostoevsky']);
    expect(s.byAi).toBe(true);

    const r = await admin.post(`/api/libraries/${lib.id}/cleanup/suggestions/${s.id}/apply`, { canonical: 'Fjodor M. Dostojevskij', variants: ['Fyodor Dostoevsky'] });
    expect(r.body.changed).toBe(1);
    expect((await admin.get(`/api/books/${byFile['idiot.epub']!.id}`)).body.metadata.authors).toEqual(['Fjodor M. Dostojevskij']);
    expect((await admin.get(`/api/books/${byFile['bratri.epub']!.id}`)).body.metadata.authors).toEqual(['F. M. Dostojevskij']);
    expect((await admin.post(`/api/libraries/${lib.id}/cleanup/suggestions/${s.id}/apply`, {})).body.error).toBe('Suggestion not found');
  });

  it('works without AI when it is turned off', async () => {
    let asked = 0;
    const { admin, lib } = await libraryWith({ 'a.epub': { title: 'A', author: 'Karel Capek' }, 'b.epub': { title: 'B', author: 'Karel Čapek' } },
      { ai: stubAi({ groupNames: async () => { asked++; return []; } }) });
    const st = await scan(admin, lib.id, ['authors'], false);
    expect(asked).toBe(0);
    expect(st.suggestions).toMatchObject([{ kind: 'authors', canonical: 'Karel Čapek', byAi: false }]);
  });

  it('fills missing details in the library language and tidies fields, never touching edited ones', async () => {
    let online = false;
    const ai = stubAi({
      suggestMetadata: async () => (online ? { description: 'Kapitán Achab honí velrybu.', subjects: ['Dobrodružné'], publishedYear: '1851' } : null),
    });
    const { admin, lib, byFile } = await libraryWith({
      'moby.epub': { title: 'MOBY DICK', author: 'Herman Melville', lang: 'en' },
      'dune.epub': { title: 'DUNE', author: 'Frank Herbert', lang: 'en' },
    }, { ai });
    await admin.patch(`/api/libraries/${lib.id}`, { language: 'cs' });
    const dune = byFile['dune.epub']!.id;
    await admin.patch(`/api/books/${dune}`, { metadata: { title: 'DUNE', description: 'My own words.' } });
    online = true;

    const st = await scan(admin, lib.id, ['metadata', 'tidy']);
    expect(st.run).toMatchObject({ status: 'done', booksChecked: 2, booksLeft: 0, usedAi: true });
    const moby = st.suggestions.find((s) => s.kind === 'book' && s.book.id === byFile['moby.epub']!.id);
    if (moby?.kind !== 'book') throw new Error('no suggestion for Moby Dick');
    expect(moby.changes).toEqual(expect.arrayContaining([
      { field: 'title', from: 'MOBY DICK', to: 'Moby Dick', source: 'file', reason: 'tidy' },
      { field: 'description', from: null, to: 'Kapitán Achab honí velrybu.', source: 'ai', reason: 'missing' },
      { field: 'publishedYear', from: null, to: '1851', source: 'ai', reason: 'missing' },
    ]));
    const duneS = st.suggestions.find((s) => s.kind === 'book' && s.book.id === dune);
    if (duneS?.kind !== 'book') throw new Error('no suggestion for Dune');
    expect(duneS.changes.map((c) => c.field)).not.toContain('title');
    expect(duneS.changes.map((c) => c.field)).not.toContain('description');

    // Only some fields, and one edited by hand after the scan stays as it is.
    await admin.patch(`/api/books/${moby.book.id}`, { metadata: { publishedYear: '1850' } });
    const r = await admin.post(`/api/libraries/${lib.id}/cleanup/suggestions/${moby.id}/apply`, { fields: ['title', 'description', 'publishedYear'] });
    expect(r.status).toBe(200);
    const after = (await admin.get(`/api/books/${moby.book.id}`)).body;
    expect(after.metadata).toMatchObject({ title: 'Moby Dick', description: 'Kapitán Achab honí velrybu.', publishedYear: '1850' });
    expect(after.metadata.subjects).toBeUndefined();
    expect(after.sources).toMatchObject({ title: 'file', description: 'ai', publishedYear: 'user' });
    expect(after.needsReview).toEqual([]);
  });

  it('does not bring back dismissed suggestions, and looks books up again only after a while', async () => {
    let lookups = 0;
    const ai = stubAi({ suggestMetadata: async () => { lookups++; return null; } });
    const { admin, lib } = await libraryWith({ 'moby.epub': { title: 'MOBY DICK', author: 'Herman Melville' } }, { ai });
    lookups = 0;
    let st = await scan(admin, lib.id, ['tidy', 'metadata']);
    expect(lookups).toBe(1);
    expect(st.suggestions).toHaveLength(1);
    st = (await admin.post(`/api/libraries/${lib.id}/cleanup/suggestions/${st.suggestions[0]!.id}/dismiss`)).body;
    expect(st.suggestions).toEqual([]);
    st = await scan(admin, lib.id, ['tidy', 'metadata']);
    expect(st.suggestions).toEqual([]);
    expect(lookups).toBe(1);
  });

  it('applies everything at once and refuses a second scan while one runs', async () => {
    let release = () => {};
    const gate = new Promise<void>((r) => { release = r; });
    const { admin, lib, byFile } = await libraryWith({
      'a.epub': { title: 'A', author: 'Karel Capek' }, 'b.epub': { title: 'B', author: 'Karel Čapek' }, 'c.epub': { title: 'WAR OF THE NEWTS', author: 'Karel Čapek' },
    }, { ai: stubAi({ groupNames: async () => { await gate; return null; } }) });
    const first = await admin.post(`/api/libraries/${lib.id}/cleanup/scan`, { checks: ['authors', 'tidy'] });
    expect(first.body.run.status).toBe('running');
    expect((await admin.post(`/api/libraries/${lib.id}/cleanup/scan`, { checks: ['authors'] })).body.error).toBe('A cleanup is already running for this library.');
    expect((await admin.post(`/api/libraries/${lib.id}/cleanup/apply-all`)).status).toBe(400);
    release();
    await cleanupIdle(lib.id);
    expect((await admin.post(`/api/libraries/${lib.id}/cleanup/scan`, { checks: [] })).body.error).toBe('Pick at least one thing to look for.');
    const r = await admin.post(`/api/libraries/${lib.id}/cleanup/apply-all`);
    expect(r.body.changed).toBe(2);
    expect(r.body.state.suggestions).toEqual([]);
    expect((await admin.get(`/api/books/${byFile['a.epub']!.id}`)).body.metadata.authors).toEqual(['Karel Čapek']);
    expect((await admin.get(`/api/books/${byFile['c.epub']!.id}`)).body.metadata.title).toBe('War of the Newts');
  });
});
