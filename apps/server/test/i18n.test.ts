import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { EN_MESSAGES, SERVER_ERROR_KEYS, translationSources } from '@quire/shared';
import type { UiTranslationRequest } from '../src/metadata/ai.js';
import { Client, makeEpub, setup, stubAi } from './helpers.js';

let env: Awaited<ReturnType<typeof setup>>;
afterEach(async () => env?.cleanup());

const signup = (c: Client, username: string, invite?: string) => c.post('/api/auth/register', { username, password: 'correct horse', invite });

/** Fake AI that "translates" by prefixing, keeping placeholders, and records what it was asked. */
function fakeTranslator(opts: { breakKey?: string } = {}) {
  const calls: UiTranslationRequest[] = [];
  const ai = stubAi({
    translateUi: async (req) => {
      calls.push(req);
      return Object.fromEntries(req.items.map((i) => [i.key, i.key === opts.breakKey ? 'lost the placeholder' : `[${req.to}] ${i.source}`]));
    },
  });
  return { ai, calls };
}

describe('app languages', () => {
  it('exposes the default language and lets only admins change it', async () => {
    env = await setup();
    const admin = new Client(env.app);
    expect((await admin.get('/api/info')).body).toMatchObject({ defaultLanguage: 'en', aiUiTranslation: false });
    await signup(admin, 'lukas');
    const shelf = (await admin.post('/api/libraries', { name: 'Shelf' })).body;
    const invite = (await admin.post(`/api/libraries/${shelf.id}/invites`, { role: 'reader' })).body;
    const jana = new Client(env.app);
    await signup(jana, 'jana', invite.token);

    expect((await jana.patch('/api/admin/settings', { defaultLanguage: 'cs' })).status).toBe(403);
    expect((await admin.patch('/api/admin/settings', { defaultLanguage: 'not a language' })).status).toBe(400);
    expect((await admin.patch('/api/admin/settings', { defaultLanguage: 'cs' })).body).toEqual({ defaultLanguage: 'cs' });
    expect((await new Client(env.app).get('/api/info')).body.defaultLanguage).toBe('cs');
  });

  it('keeps a per-user app language in settings', async () => {
    env = await setup();
    const a = new Client(env.app);
    await signup(a, 'lukas');
    expect((await a.get('/api/settings')).body.uiLanguage).toBeNull();
    expect((await a.patch('/api/settings', { uiLanguage: 'cs' })).body.uiLanguage).toBe('cs');
    expect((await a.get('/api/settings')).body.uiLanguage).toBe('cs');
    expect((await a.patch('/api/settings', { uiLanguage: null })).body.uiLanguage).toBeNull();
    expect((await a.patch('/api/settings', { uiLanguage: '<script>' })).status).toBe(400);
  });

  it('names the first library in the default language', async () => {
    env = await setup({ config: { defaultLanguage: 'cs' } });
    const a = new Client(env.app);
    await signup(a, 'lukas');
    expect((await a.get('/api/libraries')).body[0].name).toBe('Moje knihy');
  });

  it('serves bundled languages without AI and only the default to signed-out visitors', async () => {
    env = await setup({ ai: null });
    const anon = new Client(env.app);
    const en = await anon.get('/api/i18n/en');
    expect(en.body).toMatchObject({ language: 'en', status: 'bundled', missing: 0 });
    expect((await anon.get('/api/i18n/cs')).status).toBe(401);
    const a = new Client(env.app);
    await signup(a, 'lukas');
    const cs = await a.get('/api/i18n/cs');
    expect(cs.body.status).toBe('bundled');
    expect(cs.body.messages['nav.settings']).toBe('Nastavení');
    // No AI key: other languages can't be made.
    expect((await a.get('/api/i18n/de')).body).toMatchObject({ status: 'unavailable', messages: {} });
  });

  it('translates other languages with AI once, caches them, and redoes only changed strings', async () => {
    const { ai, calls } = fakeTranslator({ breakKey: 'reader.pageOf' });
    env = await setup({ ai });
    const a = new Client(env.app);
    await signup(a, 'lukas');

    const first = await a.get('/api/i18n/pl');
    expect(first.body.status).toBe('pending');
    await env.ctx.ui!.idle('pl');
    const sources = translationSources('pl');
    // Polish has one/few/many/other plural forms; every one of them is asked for.
    expect(sources.some((s) => s.key === 'library.titles#few')).toBe(true);
    const asked = calls.flatMap((c) => c.items.map((i) => i.key));
    expect(new Set(asked).size).toBe(sources.length);
    expect(calls.every((c) => c.languageName === 'Polish')).toBe(true);
    expect(calls.slice(1).every((c) => c.glossary && Object.keys(c.glossary).length > 0)).toBe(true);

    const ready = (await a.get('/api/i18n/pl')).body;
    expect(ready.messages['nav.settings']).toBe('[pl] Settings');
    // The translation that dropped {page} and {total} is thrown away; English shows instead.
    expect(ready.messages['reader.pageOf']).toBeUndefined();
    expect(ready.missing).toBe(1);

    // Simulate an English string changing in a new version: only that key is sent again.
    const row = env.ctx.db.prepare("SELECT json FROM ui_translations WHERE language = 'pl'").get() as { json: string };
    const stored = JSON.parse(row.json);
    stored['nav.upload'].src = 'Old English text';
    env.ctx.db.prepare("UPDATE ui_translations SET json = ?, status = 'ready' WHERE language = 'pl'").run(JSON.stringify(stored));
    calls.length = 0;
    expect((await a.get('/api/i18n/pl')).body.status).toBe('pending');
    await env.ctx.ui!.idle('pl');
    expect(calls.flatMap((c) => c.items.map((i) => i.key)).sort()).toEqual(['nav.upload', 'reader.pageOf']);
  });

  it('lets signed-out visitors load an AI-translated default language', async () => {
    const { ai } = fakeTranslator();
    env = await setup({ ai, config: { defaultLanguage: 'de' } });
    const anon = new Client(env.app);
    expect((await anon.get('/api/i18n/de')).status).toBe(200);
    await env.ctx.ui!.idle('de');
    expect((await anon.get('/api/i18n/de')).body).toMatchObject({ status: 'ready', missing: 0 });
    expect((await anon.get('/api/i18n/fr')).status).toBe(401);
  });

  it('gives upload status lines as message keys', async () => {
    env = await setup();
    const a = new Client(env.app);
    await signup(a, 'lukas');
    const lib = (await a.get('/api/libraries')).body[0];
    await a.upload(`/api/uploads?libraryId=${lib.id}`, [{ name: 'moby.epub', data: await makeEpub({ title: 'Moby-Dick', author: 'Herman Melville' }) }]);
    let jobs: any[] = [];
    for (let i = 0; i < 50; i++) {
      jobs = (await a.get('/api/uploads')).body;
      if (jobs.every((j) => j.status !== 'queued' && j.status !== 'processing')) break;
      await new Promise((r) => setTimeout(r, 50));
    }
    expect(jobs[0].messageParts).toEqual([{ key: 'upload.msg.fromFile' }]);
    expect(jobs[0].message).toBe('Details read from the file');
  });
});

describe('server error texts', () => {
  it('every error the server can send has a UI translation key', () => {
    const files: string[] = [];
    const walk = (d: string) => { for (const f of fs.readdirSync(d, { withFileTypes: true })) f.isDirectory() ? walk(path.join(d, f.name)) : f.name.endsWith('.ts') && files.push(path.join(d, f.name)); };
    walk(path.join(import.meta.dirname, '../src'));
    const texts = new Set<string>();
    for (const f of files) {
      const src = fs.readFileSync(f, 'utf8');
      for (const m of src.matchAll(/(?:badRequest|forbidden|notFound)\((?:'([^']+)'|"([^"]+)")|HttpError\(\d+, (?:'([^']+)'|"([^"]+)")|error: '([^']+)'/g)) texts.add(m.slice(1).find((x) => x !== undefined)!);
    }
    texts.add('Not found');
    texts.add('You do not have access to this');
    expect(texts.size).toBeGreaterThan(30);
    const missing = [...texts].filter((t) => !SERVER_ERROR_KEYS[t]);
    expect(missing).toEqual([]);
    expect(Object.values(EN_MESSAGES)).toContain('Something went wrong on the server.');
  });
});
