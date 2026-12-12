import { beforeEach, describe, expect, it } from 'vitest';
import type { ReadingPosition } from '@quire/shared';
import { decideStart, deviceId, localProgress, newerElsewhere, pendingProgress, pushProgress, recordProgress, setProgressUser } from '../lib/progress';

const pos = (deviceId: string, percent: number, updatedAt: string, location: string | null = `cfi-${percent}`): ReadingPosition =>
  ({ deviceId, deviceName: null, userAgent: null, percent, location, updatedAt });

describe('where a book opens', () => {
  const me = 'this-device';
  it('uses this device’s own position and offers a newer one from elsewhere', () => {
    const local = { percent: 0.3, location: 'cfi-0.3', updatedAt: '2026-12-12T10:00:00.000Z', synced: true };
    const d = decideStart(local, [pos('phone', 0.5, '2026-12-12T11:00:00.000Z'), pos(me, 0.3, '2026-12-12T10:00:00.000Z')], me);
    expect(d.start).toMatchObject({ percent: 0.3 });
    expect(d.newer).toMatchObject({ deviceId: 'phone', percent: 0.5 });
  });
  it('does not offer older or same-place positions', () => {
    const local = { percent: 0.5, location: 'x', updatedAt: '2026-12-12T12:00:00.000Z', synced: false };
    expect(decideStart(local, [pos('phone', 0.4, '2026-12-12T11:00:00.000Z')], me).newer).toBeNull();
    expect(newerElsewhere({ percent: 0.5, location: 'a', updatedAt: '2026-12-12T10:00:00.000Z' }, [pos('phone', 0.5005, '2026-12-12T11:00:00.000Z', 'b')])).toBeNull();
  });
  it('prefers the unsynced local copy over the server’s older copy of this device', () => {
    const local = { percent: 0.6, location: 'l', updatedAt: '2026-12-12T12:00:00.000Z', synced: false };
    expect(decideStart(local, [pos(me, 0.4, '2026-12-12T11:00:00.000Z')], me).start).toMatchObject({ percent: 0.6 });
  });
  it('opens a book new to this device at the newest position anywhere, without asking', () => {
    const d = decideStart(null, [pos('laptop', 0.2, '2026-12-12T09:00:00.000Z'), pos('phone', 0.5, '2026-12-12T11:00:00.000Z')], me);
    expect(d).toEqual({ start: { percent: 0.5, location: 'cfi-0.5', updatedAt: '2026-12-12T11:00:00.000Z' }, newer: null });
  });
  it('falls back to the book’s progress when offline with nothing saved here', () => {
    const fb = { percent: 0.1, location: 'f', updatedAt: '2026-12-01T00:00:00.000Z' };
    expect(decideStart(null, null, me, fb).start).toEqual(fb);
  });
});

describe('offline-first saving', () => {
  beforeEach(() => { localStorage.clear(); setProgressUser('u1'); });

  it('keeps positions per user and pushes them, marking only what was sent', async () => {
    recordProgress('b1', 0.25, 'cfi-a', new Date('2026-12-12T10:00:00.000Z'));
    setProgressUser('u2');
    expect(pendingProgress()).toEqual([]);
    setProgressUser('u1');
    expect(pendingProgress()).toEqual([{ bookId: 'b1', percent: 0.25, location: 'cfi-a', updatedAt: '2026-12-12T10:00:00.000Z' }]);

    let sent: unknown = null;
    const fakeFetch = (async (_url: string, init: RequestInit) => {
      sent = JSON.parse(init.body as string);
      // A newer page turn lands while the request is in flight.
      recordProgress('b1', 0.3, 'cfi-b', new Date('2026-12-12T10:01:00.000Z'));
      return new Response(JSON.stringify({ results: [{ bookId: 'b1', updatedAt: '2026-12-12T10:00:00.000Z', status: 'applied' }] }));
    }) as typeof fetch;
    await pushProgress(fakeFetch);
    expect(sent).toMatchObject({ deviceId: deviceId(), items: [{ bookId: 'b1', percent: 0.25 }] });
    expect(localProgress('b1')).toMatchObject({ percent: 0.3, synced: false });
  });

  it('keeps positions when the network fails, and drops books that are gone', async () => {
    recordProgress('b1', 0.4, 'x', new Date('2026-12-12T10:00:00.000Z'));
    recordProgress('b2', 0.1, 'y', new Date('2026-12-12T10:00:00.000Z'));
    await pushProgress((async () => { throw new TypeError('offline'); }) as typeof fetch);
    expect(pendingProgress()).toHaveLength(2);
    await pushProgress((async () => new Response(JSON.stringify({ results: [
      { bookId: 'b1', updatedAt: '2026-12-12T10:00:00.000Z', status: 'stale' },
      { bookId: 'b2', updatedAt: '2026-12-12T10:00:00.000Z', status: 'gone' },
    ] }))) as typeof fetch);
    expect(pendingProgress()).toEqual([]);
    expect(localProgress('b1')).toMatchObject({ synced: true });
    expect(localProgress('b2')).toBeNull();
  });

  it('gives this browser a stable device id', () => {
    expect(deviceId()).toBe(deviceId());
    expect(deviceId()).toMatch(/^[A-Za-z0-9_-]+$/);
  });
});
