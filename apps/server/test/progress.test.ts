import Database from 'better-sqlite3';
import { afterEach, describe, expect, it } from 'vitest';
import { Client, makeEpub, setup } from './helpers.js';
import { MIGRATIONS } from '../src/db/migrations.js';
import { migrate } from '../src/db/index.js';

let env: Awaited<ReturnType<typeof setup>>;
afterEach(async () => env?.cleanup());

const signup = (c: Client, username: string, invite?: string) => c.post('/api/auth/register', { username, password: 'correct horse', invite });

async function bookIn(a: Client) {
  const lib = (await a.get('/api/libraries')).body[0];
  await a.upload(`/api/uploads?libraryId=${lib.id}`, [{ name: 'moby.epub', data: await makeEpub({ title: 'Moby-Dick' }) }]);
  await env.queue.onIdle();
  return (await a.get('/api/uploads')).body[0].bookId as string;
}

const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();

describe('reading progress sync', () => {
  it('keeps a position per device and the newest one as the book progress', async () => {
    env = await setup();
    const a = new Client(env.app);
    await signup(a, 'lukas');
    const bookId = await bookIn(a);

    const phone = await a.post('/api/progress/sync', { deviceId: 'phone-1', items: [{ bookId, percent: 0.4, location: 'epubcfi(/6/2!/4/40)', updatedAt: ago(10) }] });
    expect(phone.body.results).toEqual([{ bookId, updatedAt: expect.any(String), status: 'applied' }]);
    await a.post('/api/progress/sync', { deviceId: 'laptop-1', items: [{ bookId, percent: 0.2, location: 'epubcfi(/6/2!/4/20)', updatedAt: ago(30) }] });

    // The laptop synced later, but read earlier: the phone's position stays the book's progress.
    expect((await a.get(`/api/books/${bookId}`)).body.progress).toMatchObject({ percent: 0.4, location: 'epubcfi(/6/2!/4/40)' });
    const positions = (await a.get(`/api/books/${bookId}/positions`)).body;
    expect(positions.map((p: { deviceId: string }) => p.deviceId)).toEqual(['phone-1', 'laptop-1']);
    expect(positions[0]).toMatchObject({ percent: 0.4, deviceName: null });
  });

  it('never moves a device backwards when an older save arrives late', async () => {
    env = await setup();
    const a = new Client(env.app);
    await signup(a, 'lukas');
    const bookId = await bookIn(a);
    await a.post('/api/progress/sync', { deviceId: 'phone-1', items: [{ bookId, percent: 0.5, location: 'b', updatedAt: ago(1) }] });
    const late = await a.post('/api/progress/sync', { deviceId: 'phone-1', items: [{ bookId, percent: 0.3, location: 'a', updatedAt: ago(5) }] });
    expect(late.body.results[0].status).toBe('stale');
    expect((await a.get(`/api/books/${bookId}`)).body.progress.percent).toBe(0.5);
  });

  it('clamps future times, reports deleted books and validates input', async () => {
    env = await setup();
    const a = new Client(env.app);
    await signup(a, 'lukas');
    const bookId = await bookIn(a);
    const future = new Date(Date.now() + 3_600_000).toISOString();
    const r = await a.post('/api/progress/sync', { deviceId: 'fast-clock', items: [{ bookId, percent: 0.1, location: null, updatedAt: future }, { bookId: 'nope', percent: 0.2, location: null, updatedAt: ago(1) }] });
    expect(r.body.results.map((x: { status: string }) => x.status)).toEqual(['applied', 'gone']);
    expect(new Date((await a.get(`/api/books/${bookId}`)).body.progress.updatedAt).getTime()).toBeLessThanOrEqual(Date.now());
    expect((await a.post('/api/progress/sync', { deviceId: 'bad id!', items: [] })).status).toBe(400);
    expect((await a.post('/api/progress/sync', { deviceId: 'x', items: [{ bookId, percent: 2, location: null, updatedAt: ago(1) }] })).status).toBe(400);
  });

  it('keeps positions private to each reader', async () => {
    env = await setup();
    const a = new Client(env.app);
    await signup(a, 'lukas');
    const bookId = await bookIn(a);
    await a.post('/api/progress/sync', { deviceId: 'phone-1', items: [{ bookId, percent: 0.5, location: 'b', updatedAt: ago(1) }] });
    const b = new Client(env.app);
    // Eve is a member of another library only, so she cannot see the book.
    await signup(b, 'eve', (await a.post(`/api/libraries/${(await a.post('/api/libraries', { name: 'Other' })).body.id}/invites`, { role: 'reader' })).body.token);
    expect((await b.get(`/api/books/${bookId}/positions`)).status).toBe(404);
    expect((await b.post('/api/progress/sync', { deviceId: 'phone-1', items: [{ bookId, percent: 0.9, location: 'z', updatedAt: ago(0) }] })).body.results[0].status).toBe('gone');
    expect((await a.get(`/api/books/${bookId}`)).body.progress.percent).toBe(0.5);
    expect((await b.get('/api/reading-devices')).body).toMatchObject([{ id: 'phone-1', books: 0 }]);
    expect((await a.get('/api/reading-devices')).body).toMatchObject([{ id: 'phone-1', books: 1 }]);
  });

  it('names and forgets devices; the book falls back to the remaining devices', async () => {
    env = await setup();
    const a = new Client(env.app);
    await signup(a, 'lukas');
    const bookId = await bookIn(a);
    await a.post('/api/progress/sync', { deviceId: 'phone-1', items: [{ bookId, percent: 0.6, location: 'p', updatedAt: ago(1) }] });
    await a.post('/api/progress/sync', { deviceId: 'laptop-1', items: [{ bookId, percent: 0.2, location: 'l', updatedAt: ago(20) }] });
    expect((await a.patch('/api/reading-devices/phone-1', { name: '  Pixel  ' })).body).toMatchObject({ id: 'phone-1', name: 'Pixel', books: 1 });
    expect((await a.get(`/api/books/${bookId}/positions`)).body[0].deviceName).toBe('Pixel');
    expect((await a.get('/api/reading-devices')).body).toHaveLength(2);

    expect((await a.del('/api/reading-devices/phone-1')).status).toBe(200);
    expect((await a.get(`/api/books/${bookId}`)).body.progress).toMatchObject({ percent: 0.2, location: 'l' });
    await a.del('/api/reading-devices/laptop-1');
    expect((await a.get(`/api/books/${bookId}`)).body.progress).toBeNull();
    expect((await a.del('/api/reading-devices/laptop-1')).status).toBe(404);
  });

  it('files saves from the old endpoint under a device', async () => {
    env = await setup();
    const a = new Client(env.app);
    await signup(a, 'lukas');
    const bookId = await bookIn(a);
    await a.put(`/api/books/${bookId}/progress`, { percent: 0.3, location: 'x' });
    await a.put(`/api/books/${bookId}/progress`, { percent: 0.35, location: 'y', deviceId: 'tablet' });
    const positions = (await a.get(`/api/books/${bookId}/positions`)).body;
    expect(positions.map((p: { deviceId: string }) => p.deviceId).sort()).toEqual(['legacy', 'tablet']);
  });
});

describe('progress migration', () => {
  it('moves existing progress to an "earlier" device', () => {
    const db = new Database(':memory:');
    db.pragma('foreign_keys = ON');
    db.exec('CREATE TABLE schema_version (version INTEGER NOT NULL); INSERT INTO schema_version VALUES (0);');
    for (const sql of MIGRATIONS.slice(0, -1)) db.exec(sql);
    db.prepare('UPDATE schema_version SET version = ?').run(MIGRATIONS.length - 1);
    db.exec(`INSERT INTO users (id, username, display_name, password_hash) VALUES ('u1', 'lukas', 'Lukas', 'x');
      INSERT INTO books (id, kind, format, file_name, file_size, file_hash, storage_path, added_by) VALUES ('b1', 'book', 'epub', 'm.epub', 1, 'h', 'p', 'u1');
      INSERT INTO reading_progress (user_id, book_id, percent, location, updated_at) VALUES ('u1', 'b1', 0.7, 'cfi', '2026-12-01T10:00:00.000Z');`);
    migrate(db);
    expect(db.prepare('SELECT device_id, percent, location, updated_at FROM reading_positions').all())
      .toEqual([{ device_id: 'legacy', percent: 0.7, location: 'cfi', updated_at: '2026-12-01T10:00:00.000Z' }]);
    expect(db.prepare('SELECT id, last_sync_at FROM reading_devices').all()).toEqual([{ id: 'legacy', last_sync_at: '2026-12-01T10:00:00.000Z' }]);
  });
});
