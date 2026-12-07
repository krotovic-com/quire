import { afterEach, describe, expect, it } from 'vitest';
import { Client, makeEpub, setup } from './helpers.js';

let env: Awaited<ReturnType<typeof setup>>;
afterEach(async () => env?.cleanup());

const BOOKS = [
  { title: 'Guards! Guards!', authors: ['Terry Pratchett'], series: 'Discworld', seriesIndex: '8', publisher: 'Gollancz', subjects: ['Fantasy', 'Humour'] },
  { title: 'The Colour of Magic', authors: ['Terry Pratchett'], series: 'Discworld', seriesIndex: '1', publisher: 'Colin Smythe', subjects: ['Fantasy'] },
  { title: 'Good Omens', authors: ['Terry Pratchett', 'Neil Gaiman'], series: null, publisher: 'Gollancz', subjects: ['Fantasy'] },
  { title: 'Anonymous diary', authors: null, series: null, publisher: null, subjects: null },
];

async function library() {
  env = await setup();
  const a = new Client(env.app);
  await a.post('/api/auth/register', { username: 'lukas', password: 'correct horse' });
  const lib = (await a.get('/api/libraries')).body[0];
  const ids: string[] = [];
  for (const [i, b] of BOOKS.entries()) {
    await a.upload(`/api/uploads?libraryId=${lib.id}`, [{ name: `b${i}.epub`, data: await makeEpub({ title: `Book ${i}`, body: `Unique body text number ${i}.` }) }]);
    await env.queue.onIdle();
    const id = (await a.get('/api/uploads')).body.find((j: { fileName: string }) => j.fileName === `b${i}.epub`).bookId;
    const r = await a.patch(`/api/books/${id}`, { metadata: { ...b, isbn: null } });
    expect(r.status).toBe(200);
    ids.push(id);
  }
  return { a, lib, ids };
}

describe('library grouping', () => {
  it('groups by author (books with several authors in each) and by series', async () => {
    const { a, lib } = await library();
    const byAuthor = (await a.get(`/api/books/groups?by=author&libraryId=${lib.id}`)).body;
    expect(byAuthor.total).toBe(4);
    const counts = Object.fromEntries(byAuthor.groups.map((g: { name: string | null; count: number }) => [g.name, g.count]));
    expect(counts).toEqual({ 'Terry Pratchett': 3, 'Neil Gaiman': 1, null: 1 });
    expect(byAuthor.groups.find((g: { name: string }) => g.name === 'Terry Pratchett').books).toHaveLength(3);

    const bySeries = (await a.get('/api/books/groups?by=series')).body;
    expect(Object.fromEntries(bySeries.groups.map((g: { name: string | null; count: number }) => [g.name, g.count]))).toEqual({ Discworld: 2, null: 2 });

    expect((await a.get('/api/books/groups?by=publisher')).status).toBe(400);
  });

  it('counts finished books per group and respects filters', async () => {
    const { a, ids } = await library();
    await a.put(`/api/books/${ids[0]}/progress`, { percent: 1, location: null });
    const g = (await a.get('/api/books/groups?by=series')).body.groups.find((x: { name: string }) => x.name === 'Discworld');
    expect(g.finished).toBe(1);
    const filtered = (await a.get('/api/books/groups?by=author&q=Omens')).body;
    expect(filtered.groups.map((x: { name: string }) => x.name).sort()).toEqual(['Neil Gaiman', 'Terry Pratchett']);
  });

  it('lists the books of one author or series, series in reading order', async () => {
    const { a } = await library();
    const series = (await a.get(`/api/books?series=${encodeURIComponent('Discworld')}&sort=added`)).body.items;
    expect(series.map((b: { metadata: { title: string } }) => b.metadata.title)).toEqual(['The Colour of Magic', 'Guards! Guards!']);
    const gaiman = (await a.get(`/api/books?author=${encodeURIComponent('Neil Gaiman')}`)).body;
    expect(gaiman.total).toBe(1);
    expect((await a.get('/api/books?without=author')).body.items.map((b: { metadata: { title: string } }) => b.metadata.title)).toEqual(['Anonymous diary']);
    expect((await a.get('/api/books?without=series')).body.total).toBe(2);
  });
});

describe('metadata suggestions', () => {
  it('returns values used in other books, most used first', async () => {
    const { a } = await library();
    const v = (await a.get('/api/books/metadata-values')).body;
    expect(v.authors).toEqual(['Terry Pratchett', 'Neil Gaiman']);
    expect(v.series).toEqual(['Discworld']);
    expect(v.publisher).toEqual(['Gollancz', 'Colin Smythe']);
    expect(v.subjects).toEqual(['Fantasy', 'Humour']);

    const other = new Client(env.app);
    expect((await other.get('/api/books/metadata-values')).status).toBe(401);
  });
});
