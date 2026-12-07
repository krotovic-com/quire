import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import { afterEach, describe, expect, it } from 'vitest';
import { PERMISSIONS } from '@quire/shared';
import { migrate } from '../src/db/index.js';
import { MIGRATIONS } from '../src/db/migrations.js';
import { comicVine } from '../src/metadata/providers.js';
import { serviceKeys } from '../src/services/serviceSettings.js';
import { Client, setup, stubAi } from './helpers.js';

let env: Awaited<ReturnType<typeof setup>>;
afterEach(async () => env?.cleanup());

const signup = (c: Client, username: string, invite?: string) => c.post('/api/auth/register', { username, password: 'correct horse', invite });

/** An admin and a second person who joined through an invite. */
async function twoUsers(opts: Parameters<typeof setup>[0] = {}) {
  env = await setup(opts);
  const admin = new Client(env.app);
  await signup(admin, 'lukas');
  const shelf = (await admin.post('/api/libraries', { name: 'Shelf' })).body;
  const invite = (await admin.post(`/api/libraries/${shelf.id}/invites`, { role: 'reader' })).body;
  const jana = new Client(env.app);
  const janaUser = (await signup(jana, 'jana', invite.token)).body;
  return { admin, jana, janaId: janaUser.id as string };
}

describe('users and groups', () => {
  it('makes the first account an administrator and later ones plain users', async () => {
    const { admin, jana } = await twoUsers();
    expect((await admin.get('/api/auth/me')).body).toMatchObject({ isAdmin: true, permissions: [...PERMISSIONS] });
    expect((await jana.get('/api/auth/me')).body).toMatchObject({ isAdmin: false, permissions: [] });
    expect((await jana.get('/api/admin/users')).status).toBe(403);
    expect((await jana.get('/api/admin/services')).status).toBe(403);
    expect((await jana.get('/api/dictionaries')).body.canManage).toBe(false);
  });

  it('lets administrators create, edit and delete users', async () => {
    const { admin } = await twoUsers();
    const groups = (await admin.get('/api/admin/groups')).body;
    expect(groups).toEqual([expect.objectContaining({ id: 'admin', builtin: true, memberCount: 1, permissions: [...PERMISSIONS] })]);

    const created = await admin.post('/api/admin/users', { username: 'petr', password: 'long enough', displayName: 'Petr', groupIds: ['admin'] });
    expect(created.status).toBe(200);
    expect(created.body).toMatchObject({ username: 'petr', isAdmin: true, groupIds: ['admin'], lastSeenAt: null });
    expect((await admin.post('/api/admin/users', { username: 'x1', password: 'long enough', groupIds: ['nope'] })).body.error).toBe('Unknown group.');

    const petr = new Client(env.app);
    expect((await petr.post('/api/auth/login', { login: 'petr', password: 'long enough' })).status).toBe(200);
    expect((await petr.get('/api/libraries')).body).toHaveLength(1);

    // Resetting the password signs them out.
    const edited = await admin.patch(`/api/admin/users/${created.body.id}`, { displayName: 'Petr N.', groupIds: [], password: 'another one' });
    expect(edited.body).toMatchObject({ displayName: 'Petr N.', isAdmin: false, permissions: [] });
    expect((await petr.get('/api/auth/me')).status).toBe(401);

    expect((await admin.get('/api/admin/users')).body.map((u: { username: string }) => u.username)).toEqual(['jana', 'lukas', 'petr']);
    expect((await admin.del(`/api/admin/users/${created.body.id}`)).status).toBe(200);
    expect((await admin.get('/api/admin/users')).body).toHaveLength(2);
  });

  it('always keeps one administrator and never deletes yourself', async () => {
    const { admin, janaId } = await twoUsers();
    const me = (await admin.get('/api/auth/me')).body;
    expect((await admin.patch(`/api/admin/users/${me.id}`, { groupIds: [] })).body.error).toBe('Quire needs at least one administrator.');
    expect((await admin.patch('/api/admin/groups/admin', { memberIds: [] })).status).toBe(400);
    expect((await admin.del(`/api/admin/users/${me.id}`)).status).toBe(400);
    expect((await admin.patch('/api/admin/groups/admin', { permissions: [] })).status).toBe(400);
    expect((await admin.del('/api/admin/groups/admin')).status).toBe(400);
    // With a second admin, the first may step down.
    await admin.patch(`/api/admin/users/${janaId}`, { groupIds: ['admin'] });
    expect((await admin.patch(`/api/admin/users/${me.id}`, { groupIds: [] })).status).toBe(200);
    expect((await admin.get('/api/admin/users')).status).toBe(403);
  });

  it('gives group permissions to members', async () => {
    const { admin, jana, janaId } = await twoUsers();
    const g = (await admin.post('/api/admin/groups', { name: 'Librarians', description: 'Keep dictionaries', permissions: ['dictionaries.manage'] })).body;
    expect(g).toMatchObject({ name: 'Librarians', builtin: false, memberCount: 0, permissions: ['dictionaries.manage'] });
    expect((await admin.post('/api/admin/groups', { name: 'librarians' })).status).toBe(409);
    expect((await admin.post('/api/admin/groups', { name: 'X', permissions: ['root'] })).status).toBe(400);

    await admin.patch(`/api/admin/users/${janaId}`, { groupIds: [g.id] });
    expect((await jana.get('/api/auth/me')).body.permissions).toEqual(['dictionaries.manage']);
    expect((await jana.get('/api/dictionaries')).body.canManage).toBe(true);
    expect((await jana.get('/api/admin/users')).status).toBe(403);

    await admin.patch(`/api/admin/groups/${g.id}`, { permissions: ['users.manage'] });
    expect((await jana.get('/api/admin/users')).status).toBe(200);
    expect((await admin.del(`/api/admin/groups/${g.id}`)).status).toBe(200);
    expect((await jana.get('/api/auth/me')).body.permissions).toEqual([]);
  });

  it('hands libraries only the deleted person owned to the administrator', async () => {
    const { admin, jana, janaId } = await twoUsers();
    const own = (await jana.post('/api/libraries', { name: 'Jana private' })).body;
    expect((await admin.get(`/api/libraries/${own.id}`)).status).toBe(404);
    await admin.del(`/api/admin/users/${janaId}`);
    const lib = (await admin.get(`/api/libraries/${own.id}`)).body;
    expect(lib).toMatchObject({ name: 'Jana private', role: 'owner' });
  });
});

describe('migration to groups', () => {
  it('puts every existing user into the Admin group', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'quire-mig-'));
    const db = new Database(path.join(dir, 'q.db'));
    db.pragma('foreign_keys = ON');
    db.exec('CREATE TABLE schema_version (version INTEGER NOT NULL); INSERT INTO schema_version VALUES (4);');
    for (const sql of MIGRATIONS.slice(0, 4)) db.exec(sql);
    db.prepare("INSERT INTO users (id, username, display_name, password_hash, is_admin) VALUES ('a', 'a', 'A', 'x', 1), ('b', 'b', 'B', 'x', 0)").run();
    migrate(db);
    expect(db.prepare("SELECT user_id FROM user_group_members WHERE group_id = 'admin' ORDER BY user_id").all()).toEqual([{ user_id: 'a' }, { user_id: 'b' }]);
    expect(db.prepare("SELECT name FROM pragma_table_info('users') WHERE name = 'is_admin'").get()).toBeUndefined();
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
});

describe('service credentials', () => {
  it('uses keys saved in Settings over the environment and never returns them in full', async () => {
    const { admin } = await twoUsers({ config: { keys: { anthropic: false, anthropicApiKey: undefined, googleBooks: undefined, comicVine: 'env-comicvine-key-1234', metronUser: undefined, metronPassword: undefined, deepl: undefined, libreTranslateUrl: undefined, libreTranslateKey: undefined } } });
    let services = (await admin.get('/api/admin/services')).body;
    const cv = services.find((s: { id: string }) => s.id === 'comicvine');
    expect(cv).toMatchObject({ ready: true, fields: [{ name: 'apiKey', secret: true, source: 'env', hint: '…1234', value: null, env: 'COMICVINE_API_KEY' }] });
    expect(services.find((s: { id: string }) => s.id === 'deepl').ready).toBe(false);
    expect((await admin.get('/api/info')).body.translationEngines.deepl).toBe(false);

    const saved = await admin.patch('/api/admin/services/comicvine', { apiKey: 'saved-comicvine-key-9876' });
    expect(saved.body.fields[0]).toMatchObject({ source: 'settings', hint: '…9876' });
    expect(JSON.stringify(saved.body)).not.toContain('saved-comicvine');
    await admin.patch('/api/admin/services/deepl', { apiKey: 'deepl-secret-key:fx' });
    await admin.patch('/api/admin/services/libretranslate', { url: 'https://translate.example.org', apiKey: 'lt' });
    services = (await admin.get('/api/admin/services')).body;
    expect(JSON.stringify(services)).not.toMatch(/saved-comicvine|deepl-secret/);
    expect(services.find((s: { id: string }) => s.id === 'libretranslate').fields).toEqual([
      expect.objectContaining({ name: 'url', value: 'https://translate.example.org', source: 'settings' }),
      expect.objectContaining({ name: 'apiKey', value: null, hint: null, source: 'settings' }),
    ]);
    expect((await admin.get('/api/info')).body.translationEngines).toMatchObject({ deepl: true, libretranslate: true });

    // Stored encrypted, with the key in the data directory.
    const raw = env.ctx.db.prepare("SELECT value FROM app_settings WHERE key = 'service.comicvine.apiKey'").get() as { value: string };
    expect(raw.value).toMatch(/^enc:v1:/);
    expect(raw.value).not.toContain('saved-comicvine');
    expect(fs.existsSync(path.join(env.dataDir, 'secret.key'))).toBe(true);

    // Providers pick up the saved key right away.
    await comicVine(env.ctx, { kind: 'comic', series: 'Saga', seriesIndex: '1' });
    expect(env.calls.at(-1)).toContain('api_key=saved-comicvine-key-9876');

    // Clearing goes back to the environment.
    await admin.patch('/api/admin/services/comicvine', { apiKey: null });
    expect(serviceKeys(env.ctx).comicVine).toBe('env-comicvine-key-1234');

    expect((await admin.patch('/api/admin/services/libretranslate', { url: 'not a url' })).status).toBe(400);
    expect((await admin.patch('/api/admin/services/nope', { apiKey: 'x' })).status).toBe(400);
    expect((await admin.patch('/api/admin/services/deepl', { other: 'x' })).status).toBe(400);
  });

  it('starts using Claude as soon as a key is saved', async () => {
    const made: { model: string; apiKey: string | undefined }[] = [];
    const { admin } = await twoUsers({ aiFactory: (model, apiKey) => { made.push({ model, apiKey }); return stubAi(); } });
    expect((await admin.get('/api/info')).body.providers.ai).toBe(false);
    await admin.patch('/api/admin/services/anthropic', { apiKey: 'sk-ant-test-key-abcd', model: 'claude-sonnet-5-5' });
    expect((await admin.get('/api/info')).body.providers.ai).toBe(true);
    expect(made).toEqual([{ model: 'claude-sonnet-5-5', apiKey: 'sk-ant-test-key-abcd' }]);
    const anthropic = (await admin.get('/api/admin/services')).body.find((s: { id: string }) => s.id === 'anthropic');
    expect(anthropic.fields).toEqual([
      expect.objectContaining({ name: 'apiKey', source: 'settings', hint: '…abcd', value: null }),
      expect.objectContaining({ name: 'model', source: 'settings', value: 'claude-sonnet-5-5' }),
    ]);
    await admin.patch('/api/admin/services/anthropic', { apiKey: null, model: '' });
    expect((await admin.get('/api/info')).body.providers.ai).toBe(false);
  });
});
