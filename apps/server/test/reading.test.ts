import zlib from 'node:zlib';
import { afterEach, describe, expect, it } from 'vitest';
import { Client, makeEpub, setup } from './helpers.js';
import { packUrl, parsePackLine } from '../src/services/dictionaries.js';
import { compareCfi } from '../src/services/highlights.js';

let env: Awaited<ReturnType<typeof setup>>;
afterEach(async () => env?.cleanup());

const signup = (c: Client, username: string, invite?: string) => c.post('/api/auth/register', { username, password: 'correct horse', invite });

async function waitFor<T>(fn: () => Promise<T>, ok: (v: T) => boolean): Promise<T> {
  for (let i = 0; i < 100; i++) {
    const v = await fn();
    if (ok(v)) return v;
    await new Promise((r) => setTimeout(r, 20));
  }
  throw new Error('timed out');
}

async function bookIn(a: Client) {
  const lib = (await a.get('/api/libraries')).body[0];
  const epub = await makeEpub({ title: 'Moby-Dick', author: 'Herman Melville', lang: 'en' });
  await a.upload(`/api/uploads?libraryId=${lib.id}`, [{ name: 'moby.epub', data: epub }]);
  await env.queue.onIdle();
  return { lib, bookId: (await a.get('/api/uploads')).body[0].bookId as string };
}

describe('highlights', () => {
  it('are private to each reader, editable and exportable', async () => {
    env = await setup();
    const a = new Client(env.app);
    await signup(a, 'lukas');
    const { lib, bookId } = await bookIn(a);
    const h1 = (await a.post(`/api/books/${bookId}/highlights`, { cfi: 'epubcfi(/6/4!/4/2,/1:0,/1:20)', text: 'Call me Ishmael.', color: 'marigold', chapter: 'Loomings', percent: 0.01 })).body;
    expect(h1).toMatchObject({ text: 'Call me Ishmael.', color: 'marigold', note: null });
    await a.post(`/api/books/${bookId}/highlights`, { cfi: 'epubcfi(/6/4!/4/4,/1:0,/1:10)', text: 'spleen', color: 'rose', note: 'melancholy', chapter: 'Loomings', percent: 0.02 });
    expect((await a.post(`/api/books/${bookId}/highlights`, { cfi: 'x', text: 'y', color: 'purple' })).status).toBe(400);

    const upd = (await a.patch(`/api/highlights/${h1.id}`, { color: 'indigo', note: '  first line ' })).body;
    expect(upd).toMatchObject({ color: 'indigo', note: 'first line' });
    expect((await a.get(`/api/books/${bookId}/highlights`)).body.map((h: { text: string }) => h.text)).toEqual(['Call me Ishmael.', 'spleen']);
    expect((await a.get('/api/highlights')).body[0]).toMatchObject({ bookTitle: 'Moby-Dick', bookAuthors: ['Herman Melville'] });

    const md = await a.get(`/api/books/${bookId}/highlights.md`);
    const text = md.raw.toString('utf8');
    expect(text).toContain('# Moby-Dick');
    expect(text).toContain('## Loomings');
    expect(text).toContain('> Call me Ishmael.\n\nfirst line');

    // Someone else in the same library sees none of them and cannot touch them.
    const invite = (await a.post(`/api/libraries/${lib.id}/invites`, { role: 'reader' })).body;
    const b = new Client(env.app);
    await signup(b, 'jana', invite.token);
    expect((await b.get(`/api/books/${bookId}/highlights`)).body).toEqual([]);
    expect((await b.patch(`/api/highlights/${h1.id}`, { note: 'mine' })).status).toBe(404);
    expect((await b.req('DELETE', `/api/highlights/${h1.id}`)).status).toBe(404);
    // and nobody outside the library can add one
    const c = new Client(env.app);
    await signup(c, 'eve', (await a.post(`/api/libraries/${(await a.post('/api/libraries', { name: 'Other' })).body.id}/invites`, { role: 'reader' })).body.token);
    expect((await c.post(`/api/books/${bookId}/highlights`, { cfi: 'x', text: 'y' })).status).toBe(404);

    expect((await a.req('DELETE', `/api/highlights/${h1.id}`)).status).toBe(200);
    expect((await a.get(`/api/books/${bookId}/highlights`)).body).toHaveLength(1);
  });
});

describe('highlight order', () => {
  it('sorts CFIs by position in the book', () => {
    const list = ['epubcfi(/6/4!/4/10,/1:0,/1:5)', 'epubcfi(/6/2!/4/6,/1:0,/1:76)', 'epubcfi(/6/2!/4/2,/1:0,/1:16)', 'epubcfi(/6/4!/4/2/1:3)', 'epubcfi(/6/2!/4/2,/1:20,/1:30)'];
    expect([...list].sort(compareCfi)).toEqual(['epubcfi(/6/2!/4/2,/1:0,/1:16)', 'epubcfi(/6/2!/4/2,/1:20,/1:30)', 'epubcfi(/6/2!/4/6,/1:0,/1:76)', 'epubcfi(/6/4!/4/2/1:3)', 'epubcfi(/6/4!/4/10,/1:0,/1:5)']);
  });
});

describe('devices and storage', () => {
  it('lists sessions and signs out other devices', async () => {
    env = await setup();
    const a = new Client(env.app);
    await signup(a, 'lukas');
    const phone = new Client(env.app);
    await phone.req('POST', '/api/auth/login', { login: 'lukas', password: 'correct horse' }, { headers: { 'user-agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)' } });
    const list = (await a.get('/api/sessions')).body;
    expect(list).toHaveLength(2);
    expect(list.filter((s: { current: boolean }) => s.current)).toHaveLength(1);
    expect(JSON.stringify(list)).not.toContain(a.cookie.split('=')[1]);
    const other = list.find((s: { current: boolean }) => !s.current);
    expect(other.userAgent).toContain('iPhone');
    expect((await a.req('DELETE', `/api/sessions/${other.id}`)).status).toBe(200);
    expect((await phone.get('/api/auth/me')).status).toBe(401);

    const phone2 = new Client(env.app);
    await phone2.post('/api/auth/login', { login: 'lukas', password: 'correct horse' });
    expect((await a.post('/api/sessions/revoke-others')).body.revoked).toBe(1);
    expect((await phone2.get('/api/auth/me')).status).toBe(401);
    expect((await a.get('/api/auth/me')).status).toBe(200);
  });

  it('reports storage per library, and server totals to admins only', async () => {
    env = await setup();
    const a = new Client(env.app);
    await signup(a, 'lukas');
    const { lib } = await bookIn(a);
    const s = (await a.get('/api/storage')).body;
    expect(s.libraries[0]).toMatchObject({ id: lib.id, books: 1 });
    expect(s.libraries[0].bytes).toBeGreaterThan(100);
    expect(s.addedByYou.books).toBe(1);
    expect(s.server.books).toBe(1);
    const invite = (await a.post(`/api/libraries/${lib.id}/invites`, { role: 'reader' })).body;
    const b = new Client(env.app);
    await signup(b, 'jana', invite.token);
    const sb = (await b.get('/api/storage')).body;
    expect(sb.server).toBeNull();
    expect(sb.addedByYou.books).toBe(0);
  });
});

const PACK = [
  { word: 'spleen', pos: 'noun', lang_code: 'en', senses: [{ glosses: ['An organ near the stomach that filters blood.'] }, { glosses: ['Bad temper or low spirits; melancholy.'], tags: ['archaic'], examples: [{ text: 'driving off the spleen' }] }], sounds: [{ ipa: '/spliːn/' }] },
  { word: 'spleen', pos: 'verb', lang_code: 'en', senses: [{ glosses: ['To remove the spleen of.'] }] },
  { word: 'Ishmael', pos: 'name', lang_code: 'en', senses: [{ glosses: ['A male given name.'] }] },
  { word: 'chmury', pos: 'noun', lang_code: 'cs', senses: [{ glosses: ['clouds'] }] },
  { word: 'nothing', pos: 'noun', lang_code: 'en', senses: [{ tags: ['no-gloss'] }] },
].map((o) => JSON.stringify(o)).join('\n') + '\nnot json\n';

describe('offline dictionary packs', () => {
  it('builds kaikki.org addresses and parses entries', () => {
    expect(packUrl('https://kaikki.org/dictionary/{Language}/kaikki.org-dictionary-{Language}.jsonl', 'cs')).toBe('https://kaikki.org/dictionary/Czech/kaikki.org-dictionary-Czech.jsonl');
    expect(packUrl('https://x/{code}.jsonl.gz', 'nb')).toBe('https://x/nb.jsonl.gz');
    expect(packUrl('https://x/{Language}', 'nb')).toBe('https://x/Norwegian%20Bokm%C3%A5l');
    expect(parsePackLine(PACK.split('\n')[0]!, 'en')).toMatchObject({ key: 'spleen', entry: { pos: 'Noun', ipa: '/spliːn/' } });
    expect(parsePackLine(PACK.split('\n')[3]!, 'en')).toBeNull();
  });

  it('downloads a gzipped pack and answers look-ups from it without Wiktionary', async () => {
    env = await setup({ routes: { 'kaikki.org/dictionary/English/': zlib.gzipSync(Buffer.from(PACK)) } });
    const a = new Client(env.app);
    await signup(a, 'lukas');
    expect((await a.get('/api/dictionaries')).body).toMatchObject({ packs: [], canManage: true });
    await a.post('/api/dictionaries/en/download');
    const info = await waitFor(() => a.get('/api/dictionaries').then((r) => r.body), (b) => b.packs[0]?.status !== 'installing');
    expect(info.packs[0]).toMatchObject({ language: 'en', status: 'ready', entries: 3 });
    expect(env.calls.some((c) => c === 'https://kaikki.org/dictionary/English/kaikki.org-dictionary-English.jsonl')).toBe(true);

    const r = (await a.post('/api/lookup', { word: 'Spleen', sentence: null, language: 'en' })).body;
    expect(r.dictionary.source).toContain('offline pack');
    expect(r.dictionary.pronunciation).toBe('/spliːn/');
    expect(r.dictionary.senses.map((s: { partOfSpeech: string }) => s.partOfSpeech)).toEqual(['Noun', 'Verb']);
    expect(r.dictionary.senses[0].definitions[1]).toEqual({ text: 'Bad temper or low spirits; melancholy.', examples: ['driving off the spleen'] });
    expect(env.calls.some((c) => c.includes('wiktionary'))).toBe(false);

    // Non-admins can see packs but not change them.
    const lib = (await a.get('/api/libraries')).body[0];
    const invite = (await a.post(`/api/libraries/${lib.id}/invites`, { role: 'reader' })).body;
    const b = new Client(env.app);
    await signup(b, 'jana', invite.token);
    expect((await b.get('/api/dictionaries')).body.canManage).toBe(false);
    expect((await b.req('DELETE', '/api/dictionaries/en')).status).toBe(403);

    expect((await a.req('DELETE', '/api/dictionaries/en')).body).toEqual([]);
    const after = (await a.post('/api/lookup', { word: 'spleen', sentence: null, language: 'en' })).body;
    expect(after.dictionary).toBeNull();
  });

  it('imports an uploaded pack file and reports failures', async () => {
    env = await setup({ routes: { 'kaikki.org': Buffer.from('nothing useful here') } });
    const a = new Client(env.app);
    await signup(a, 'lukas');
    await a.upload('/api/dictionaries/cs/upload', [{ name: 'cs.jsonl', data: Buffer.from(PACK) }]);
    const ok = await waitFor(() => a.get('/api/dictionaries').then((r) => r.body), (b) => b.packs[0]?.status !== 'installing');
    expect(ok.packs[0]).toMatchObject({ language: 'cs', status: 'ready', entries: 1 });
    expect((await a.post('/api/lookup', { word: 'chmury', sentence: null, language: 'cs' })).body.dictionary.senses[0].definitions[0].text).toBe('clouds');

    await a.post('/api/dictionaries/de/download');
    const bad = await waitFor(() => a.get('/api/dictionaries').then((r) => r.body), (b) => b.packs.find((p: { language: string }) => p.language === 'de')?.status !== 'installing');
    expect(bad.packs.find((p: { language: string }) => p.language === 'de')).toMatchObject({ status: 'failed' });
    expect(bad.packs.find((p: { language: string }) => p.language === 'de').message).toMatch(/No dictionary entries/);
  });
});
