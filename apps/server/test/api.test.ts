import { afterEach, describe, expect, it } from 'vitest';
import { Client, makeCbz, makeEpub, png, setup, stubAi } from './helpers.js';

let env: Awaited<ReturnType<typeof setup>>;
afterEach(async () => env?.cleanup());

async function signup(c: Client, username: string, invite?: string) {
  const r = await c.post('/api/auth/register', { username, password: 'correct horse', invite });
  return r;
}

describe('accounts', () => {
  it('first account is admin, later ones need an invite when registration is closed', async () => {
    env = await setup();
    const a = new Client(env.app);
    expect((await a.get('/api/info')).body.needsSetup).toBe(true);
    const r = await signup(a, 'lukas');
    expect(r.status).toBe(200);
    expect(r.body.isAdmin).toBe(true);
    const libs = (await a.get('/api/libraries')).body;
    expect(libs).toHaveLength(1);
    expect(libs[0]).toMatchObject({ name: 'My books', role: 'owner' });

    const b = new Client(env.app);
    expect((await signup(b, 'jana')).status).toBe(403);

    const shelf = (await a.post('/api/libraries', { name: 'Family shelf' })).body;
    const invite = (await a.post(`/api/libraries/${shelf.id}/invites`, { role: 'editor' })).body;
    expect((await b.get(`/api/invites/${invite.token}`)).body).toMatchObject({ libraryName: 'Family shelf', role: 'editor' });
    const rb = await signup(b, 'jana', invite.token);
    expect(rb.status).toBe(200);
    expect(rb.body.isAdmin).toBe(false);
    const bl = (await b.get('/api/libraries')).body;
    expect(bl.map((l: { name: string; role: string }) => `${l.name}:${l.role}`).sort()).toEqual(['Family shelf:editor', 'My books:owner']);
  });

  it('logs in and out', async () => {
    env = await setup();
    const a = new Client(env.app);
    await signup(a, 'lukas');
    await a.post('/api/auth/logout');
    expect((await a.get('/api/auth/me')).status).toBe(401);
    expect((await a.post('/api/auth/login', { login: 'lukas', password: 'nope nope' })).status).toBe(401);
    expect((await a.post('/api/auth/login', { login: 'LUKAS', password: 'correct horse' })).status).toBe(200);
    expect((await a.get('/api/auth/me')).body.username).toBe('lukas');
  });

  it('creates default presets and settings (translate into Czech)', async () => {
    env = await setup();
    const a = new Client(env.app);
    await signup(a, 'lukas');
    const presets = (await a.get('/api/presets')).body;
    expect(presets.map((p: { name: string }) => p.name)).toEqual(['Night serif', 'Commute', 'Sunday sepia', 'Comics']);
    const s = (await a.get('/api/settings')).body;
    expect(s.translateInto).toBe('cs');
    expect(s.defaultPresetId).toBe(presets[0].id);
    expect(s.comicsPresetId).toBe(presets[3].id);
  });
});

describe('sharing', () => {
  it('enforces Owner / Can edit / Can read', async () => {
    env = await setup({ openRegistration: true });
    const owner = new Client(env.app);
    const reader = new Client(env.app);
    const editor = new Client(env.app);
    await signup(owner, 'owner');
    await signup(reader, 'reader');
    await signup(editor, 'editor');
    const lib = (await owner.post('/api/libraries', { name: 'Family shelf' })).body;
    await owner.post(`/api/libraries/${lib.id}/members`, { login: 'reader', role: 'reader' });
    const members = (await owner.post(`/api/libraries/${lib.id}/members`, { login: 'editor', role: 'editor' })).body;
    expect(members.map((m: { username: string; role: string }) => `${m.username}:${m.role}`)).toEqual(['owner:owner', 'editor:editor', 'reader:reader']);

    const epub = await makeEpub({ title: 'Dracula', author: 'Bram Stoker', lang: 'en' });
    expect((await reader.upload(`/api/uploads?libraryId=${lib.id}`, [{ name: 'dracula.epub', data: epub }])).status).toBe(403);
    expect((await editor.upload(`/api/uploads?libraryId=${lib.id}`, [{ name: 'dracula.epub', data: epub }])).status).toBe(200);
    await env.queue.onIdle();

    const books = (await reader.get(`/api/books?libraryId=${lib.id}`)).body.items;
    expect(books).toHaveLength(1);
    expect(books[0].canEdit).toBe(false);
    expect((await reader.patch(`/api/books/${books[0].id}`, { metadata: { title: 'X' } })).status).toBe(403);
    expect((await editor.patch(`/api/books/${books[0].id}`, { metadata: { title: 'Dracula (1897)' } })).body.metadata.title).toBe('Dracula (1897)');
    expect((await editor.post(`/api/libraries/${lib.id}/members`, { login: 'reader', role: 'editor' })).status).toBe(403);
    expect((await reader.del(`/api/libraries/${lib.id}`)).status).toBe(403);

    // Progress stays private
    await reader.put(`/api/books/${books[0].id}/progress`, { percent: 0.5, location: 'epubcfi(/6/2)' });
    expect((await reader.get(`/api/books/${books[0].id}`)).body.progress.percent).toBe(0.5);
    expect((await editor.get(`/api/books/${books[0].id}`)).body.progress).toBeNull();

    // Outsiders see nothing
    const outsider = new Client(env.app);
    await signup(outsider, 'outsider');
    expect((await outsider.get(`/api/books/${books[0].id}`)).status).toBe(404);
    expect((await outsider.get(`/api/books/${books[0].id}/file`)).status).toBe(404);

    // Last owner cannot leave
    const ownerId = members[0].userId;
    expect((await owner.del(`/api/libraries/${lib.id}/members/${ownerId}`)).status).toBe(400);
    // Reader can leave
    const readerId = members[2].userId;
    expect((await reader.del(`/api/libraries/${lib.id}/members/${readerId}`)).status).toBe(200);
    expect((await reader.get(`/api/books/${books[0].id}`)).status).toBe(404);
  });
});

describe('upload and metadata pipeline', () => {
  it('matches by ISBN on Open Library, keeps file language and the embedded cover', async () => {
    env = await setup({
      routes: {
        'openlibrary.org/search.json': { docs: [{ key: '/works/OL1W', title: 'Moby Dick', author_name: ['Herman Melville'], first_publish_year: 1851, publisher: ['Penguin Classics'], cover_i: 42, subject: ['Whaling', 'Sea stories'], language: ['fre'] }] },
        'openlibrary.org/works/OL1W.json': { description: 'The narrative of Ishmael.' },
        'googleapis.com/books': { items: [{ volumeInfo: { title: 'Moby-Dick', authors: ['Herman Melville'], description: '<p>From Google</p>', pageCount: 625 } }] },
      },
    });
    const a = new Client(env.app);
    await signup(a, 'lukas');
    const lib = (await a.get('/api/libraries')).body[0];
    const epub = await makeEpub({ title: 'Moby-Dick', author: 'Herman Melville', lang: 'en', isbn: '9780142437247', cover: true });
    const up = await a.upload(`/api/uploads?libraryId=${lib.id}`, [{ name: 'moby.epub', data: epub }, { name: 'notes.txt', data: Buffer.from('x') }]);
    expect(up.body.jobs[1].error).toMatch(/Unsupported/);
    await env.queue.onIdle();
    const jobs = (await a.get('/api/uploads')).body;
    expect(jobs[0]).toMatchObject({ status: 'matched', matchedBy: 'openlibrary' });
    expect(jobs[0].message).toContain('ISBN 9780142437247');
    const book = (await a.get(`/api/books/${jobs[0].bookId}`)).body;
    expect(book.metadata).toMatchObject({ title: 'Moby-Dick', language: 'en', publishedYear: '1851', description: 'The narrative of Ishmael.' });
    expect(book.sources).toMatchObject({ title: 'file', language: 'file', description: 'openlibrary', subjects: 'openlibrary' });
    // Google Books is skipped once every main field is known
    expect(env.calls.some((c) => c.includes('googleapis'))).toBe(false);
    expect(book.hasCover).toBe(true);
    expect(book.coverCandidates).toContain('https://covers.openlibrary.org/b/id/42-L.jpg');
    const cover = await a.get(`/api/books/${book.id}/cover?thumb=1`);
    expect(cover.status).toBe(200);
    expect(cover.headers['content-type']).toBe('image/jpeg');
    // file download with range
    const range = await a.req('GET', `/api/books/${book.id}/file`, undefined, { headers: { range: 'bytes=0-1' } });
    expect(range.status).toBe(206);
    expect(range.raw.toString()).toBe('PK');
  });

  it('flags duplicates by hash and lets you keep both', async () => {
    env = await setup();
    const a = new Client(env.app);
    await signup(a, 'lukas');
    const lib = (await a.get('/api/libraries')).body[0];
    const epub = await makeEpub({ title: 'Frankenstein', lang: 'en' });
    await a.upload(`/api/uploads?libraryId=${lib.id}`, [{ name: 'frankenstein.epub', data: epub }]);
    await env.queue.onIdle();
    await a.upload(`/api/uploads?libraryId=${lib.id}`, [{ name: 'frankenstein(1).epub', data: epub }]);
    await env.queue.onIdle();
    let jobs = (await a.get('/api/uploads')).body;
    expect(jobs[0]).toMatchObject({ status: 'duplicate', fileName: 'frankenstein(1).epub' });
    expect(jobs[0].message).toBe('Same file already in My books');
    await a.post(`/api/uploads/${jobs[0].id}/keep`);
    await env.queue.onIdle();
    jobs = (await a.get('/api/uploads')).body;
    expect(jobs[0].status).toBe('matched');
    expect((await a.get('/api/books')).body.total).toBe(2);

    // Same file into another library links the existing book instead of storing it twice
    const other = (await a.post('/api/libraries', { name: 'Other' })).body;
    await a.upload(`/api/uploads?libraryId=${other.id}`, [{ name: 'f.epub', data: epub }]);
    await env.queue.onIdle();
    jobs = (await a.get('/api/uploads')).body;
    expect(jobs[0].message).toMatch(/added here too/);
    expect((await a.get(`/api/books/${jobs[0].bookId}`)).body.libraries).toHaveLength(2);
  });

  it('falls back to AI with review and detects language from the text', async () => {
    env = await setup({
      ai: stubAi({ suggestMetadata: async () => ({ title: 'Máj', authors: ['Karel Hynek Mácha'], description: 'Lyricko-epická báseň.', publishedYear: '1836' }) }),
    });
    const a = new Client(env.app);
    await signup(a, 'lukas');
    const lib = (await a.get('/api/libraries')).body[0];
    const epub = await makeEpub({ body: 'Byl pozdní večer, první máj, večerní máj, byl lásky čas. Hrdliččin zval ku lásce hlas, kde borový zaváněl háj. O lásce šeptal tichý mech; květoucí strom lhal lásky žel.' });
    await a.upload(`/api/uploads?libraryId=${lib.id}`, [{ name: 'scan_0412.epub', data: epub }]);
    await env.queue.onIdle();
    const job = (await a.get('/api/uploads')).body[0];
    expect(job.status).toBe('review');
    expect(job.message).toContain('No catalogue match');
    const book = (await a.get(`/api/books/${job.bookId}`)).body;
    expect(book.metadata.language).toBe('cs');
    expect(book.sources.language).toBe('detected');
    expect(book.sources.title).toBe('ai');
    expect(book.needsReview.sort()).toEqual(['authors', 'description', 'publishedYear', 'title']);
    const edited = (await a.patch(`/api/books/${book.id}`, { metadata: { title: 'Máj (1836)' } })).body;
    expect(edited.sources.title).toBe('user');
    expect(edited.needsReview).not.toContain('title');
    expect((await a.post(`/api/books/${book.id}/accept-review`)).body.needsReview).toEqual([]);
    const langs = (await a.get('/api/books')).body.languages;
    expect(langs).toEqual(['cs']);
    expect((await a.get('/api/books?language=en')).body.total).toBe(0);
  });

  it('writes AI metadata in the library language and localises catalogue text', async () => {
    let suggestArgs: { outputLanguage?: string } | null = null;
    const localizeCalls: { description?: string; subjects?: string[]; to: string }[] = [];
    env = await setup({
      routes: {
        'openlibrary.org/search.json': { docs: [{ key: '/works/OL1W', title: 'Moby Dick', author_name: ['Herman Melville'], first_publish_year: 1851, subject: ['Whaling', 'Sea stories'] }] },
        'openlibrary.org/works/OL1W.json': { description: 'The narrative of Ishmael, a sailor who joins the whaling ship Pequod and its captain Ahab, obsessed with hunting the white whale.' },
      },
      ai: stubAi({
        suggestMetadata: async (i) => { suggestArgs = i; return { title: 'Máj', authors: ['Karel Hynek Mácha'], description: 'Lyricko-epická báseň o lásce a smrti.', subjects: ['poezie'] }; },
        localizeMetadata: async (i) => { localizeCalls.push(i); return { description: 'Vyprávění Izmaela, námořníka na velrybářské lodi Pequod.', subjects: ['Velrybářství', 'Námořní příběhy'] }; },
      }),
    });
    const a = new Client(env.app);
    await signup(a, 'lukas');
    const lib = (await a.get('/api/libraries')).body[0];
    expect(lib.language).toBeNull();
    expect((await a.patch(`/api/libraries/${lib.id}`, { language: 'xx' })).status).toBe(400);
    const updated = (await a.patch(`/api/libraries/${lib.id}`, { language: 'cs' })).body;
    expect(updated.language).toBe('cs');

    // AI fallback is asked to write in the library language
    await a.upload(`/api/uploads?libraryId=${lib.id}`, [{ name: 'scan_0412.epub', data: await makeEpub({ body: 'Byl pozdní večer, první máj, večerní máj, byl lásky čas. Hrdliččin zval ku lásce hlas, kde borový zaváněl háj.' }) }]);
    await env.queue.onIdle();
    expect(suggestArgs!.outputLanguage).toBe('cs');
    // AI text is already in Czech, so it is not sent for localising again
    expect(localizeCalls).toHaveLength(0);

    // A catalogue match in English is rewritten into Czech and marked as AI for review
    await a.upload(`/api/uploads?libraryId=${lib.id}`, [{ name: 'moby.epub', data: await makeEpub({ title: 'Moby-Dick', author: 'Herman Melville', lang: 'en', isbn: '9780142437247' }) }]);
    await env.queue.onIdle();
    const job = (await a.get('/api/uploads')).body[0];
    const book = (await a.get(`/api/books/${job.bookId}`)).body;
    expect(localizeCalls).toEqual([{ description: expect.stringContaining('Ishmael'), subjects: ['Whaling', 'Sea stories'], to: 'cs' }]);
    expect(book.metadata).toMatchObject({ title: 'Moby-Dick', description: expect.stringContaining('Izmaela'), subjects: ['Velrybářství', 'Námořní příběhy'] });
    expect(book.sources).toMatchObject({ title: 'file', description: 'ai', subjects: 'ai' });
    expect(book.needsReview.sort()).toEqual(['description', 'subjects']);

    // People's edits are never rewritten on refresh
    await a.patch(`/api/books/${book.id}`, { metadata: { description: 'Můj vlastní popis.' } });
    localizeCalls.length = 0;
    const refreshed = (await a.post(`/api/books/${book.id}/refresh`, {})).body;
    expect(refreshed.metadata.description).toBe('Můj vlastní popis.');
    expect(localizeCalls).toEqual([{ description: undefined, subjects: ['Whaling', 'Sea stories'], to: 'cs' }]);

    // Clearing the language goes back to the old behaviour
    expect((await a.patch(`/api/libraries/${lib.id}`, { language: null })).body.language).toBeNull();
    localizeCalls.length = 0;
    await a.post(`/api/books/${book.id}/refresh`, {});
    expect(localizeCalls).toHaveLength(0);
  });

  it('imports comics with ComicInfo and serves pages', async () => {
    env = await setup();
    const a = new Client(env.app);
    await signup(a, 'lukas');
    const lib = (await a.get('/api/libraries')).body[0];
    const cbz = await makeCbz({ pages: 4, comicInfo: '<ComicInfo><Series>Little Nemo</Series><Number>1</Number><Writer>Winsor McCay</Writer></ComicInfo>' });
    await a.upload(`/api/uploads?libraryId=${lib.id}`, [{ name: 'nemo.cbz', data: cbz }]);
    await env.queue.onIdle();
    const job = (await a.get('/api/uploads')).body[0];
    const book = (await a.get(`/api/books/${job.bookId}`)).body;
    expect(book).toMatchObject({ kind: 'comic', format: 'cbz', pageCount: 4, hasCover: true });
    expect(book.metadata.title).toBe('Little Nemo #1');
    expect((await a.get(`/api/books/${book.id}/pages`)).body.count).toBe(4);
    const page = await a.get(`/api/books/${book.id}/pages/2`);
    expect(page.status).toBe(200);
    expect(page.headers['content-type']).toBe('image/png');
    expect((await a.get(`/api/books/${book.id}/pages/9`)).status).toBe(404);
    expect((await a.get('/api/books?kind=comic')).body.total).toBe(1);
    expect((await a.get('/api/books?kind=book')).body.total).toBe(0);
  });

  it('uses the comics preset by default and per-book overrides', async () => {
    env = await setup();
    const a = new Client(env.app);
    await signup(a, 'lukas');
    const lib = (await a.get('/api/libraries')).body[0];
    await a.upload(`/api/uploads?libraryId=${lib.id}`, [{ name: 'x.epub', data: await makeEpub({ title: 'X', lang: 'en' }) }]);
    await env.queue.onIdle();
    const book = (await a.get('/api/books')).body.items[0];
    const presets = (await a.get('/api/presets')).body;
    expect((await a.put(`/api/books/${book.id}/preset`, { presetId: presets[2].id })).body.presetId).toBe(presets[2].id);
    // Updating a preset applies everywhere
    const upd = (await a.patch(`/api/presets/${presets[2].id}`, { settings: { ...presets[2].settings, fontSize: 24 } })).body;
    expect(upd.settings.fontSize).toBe(24);
    expect((await a.post('/api/presets', { name: 'Bad', settings: { ...presets[0].settings, font: 'Comic Sans' } })).status).toBe(400);
    await a.del(`/api/presets/${presets[2].id}`);
    expect((await a.get(`/api/books/${book.id}`)).body.presetId).toBeNull();
  });
});

describe('dictionary and translation', () => {
  it('uses Wiktionary for definitions and AI for translation in context', async () => {
    let translateArgs: unknown = null;
    env = await setup({
      routes: {
        'wiktionary.org/api/rest_v1/page/definition/spleen': {
          en: [{ partOfSpeech: 'Noun', language: 'English', definitions: [{ definition: 'An <a>organ</a> near the stomach.' }, { definition: '(archaic) Bad temper or low spirits; melancholy.', examples: ['driving off the <b>spleen</b>'] }] }],
        },
      },
      ai: stubAi({ translate: async (i) => { translateArgs = i; return { text: 'splín, chmury; slezina', inContext: 'zahánět chmury' }; } }),
    });
    const a = new Client(env.app);
    await signup(a, 'lukas');
    await a.patch('/api/settings', { knownLanguages: ['cs'] });
    const r = (await a.post('/api/lookup', { word: 'spleen,', sentence: 'It is a way I have of driving off the spleen and regulating the circulation.', language: 'en' })).body;
    expect(r.word).toBe('spleen');
    expect(r.dictionary.senses[0].definitions[0].text).toBe('An organ near the stomach.');
    expect(r.dictionary.senses[0].definitions[1].examples[0]).toBe('driving off the spleen');
    expect(r.translation).toMatchObject({ text: 'splín, chmury; slezina', inContext: 'zahánět chmury' });
    expect(translateArgs).toMatchObject({ from: 'en', to: 'cs' });
    expect(r.defaultTab).toBe('translation');
    await a.patch('/api/settings', { knownLanguages: ['cs', 'en'] });
    const again = (await a.post('/api/lookup', { word: 'spleen', sentence: 'It is a way I have of driving off the spleen and regulating the circulation.', language: 'en' })).body;
    expect(again.defaultTab).toBe('dictionary');
    // cached: Wiktionary called only once
    expect(env.calls.filter((c) => c.includes('wiktionary')).length).toBe(1);
  });
});
