import type { Book } from '@quire/shared';
import { coverUrl, fileUrl, pageUrl } from './api';

/** Books saved for reading without a connection. Files go into the same caches the service worker reads from. */
const BOOKS = 'quire-books';
const IMAGES = 'quire-images';
const MANIFEST = 'quire.offline';

export interface OfflineEntry { id: string; title: string; format: string; bytes: number; savedAt: string }

export const offlineSupported = () => typeof caches !== 'undefined';

export function offlineList(): OfflineEntry[] {
  try { return JSON.parse(localStorage.getItem(MANIFEST) ?? '[]') as OfflineEntry[]; } catch { return []; }
}
const writeList = (l: OfflineEntry[]) => localStorage.setItem(MANIFEST, JSON.stringify(l));
export const isOffline = (id: string) => offlineList().some((e) => e.id === id);

async function store(cache: Cache, url: string): Promise<number> {
  const res = await fetch(url, { credentials: 'same-origin' });
  if (!res.ok) throw new Error(`Download failed (${res.status})`);
  const size = Number(res.headers.get('content-length')) || 0;
  await cache.put(url, res);
  return size;
}

export async function saveOffline(book: Book, pageCount: number | null, onProgress?: (f: number) => void): Promise<OfflineEntry> {
  if (!offlineSupported()) throw new Error('This browser cannot keep books offline.');
  void navigator.storage?.persist?.();
  const images = await caches.open(IMAGES);
  let bytes = 0;
  if (book.hasCover) {
    await store(images, coverUrl(book)).catch(() => 0);
    await store(images, coverUrl(book, true)).catch(() => 0);
  }
  if (book.kind === 'comic' && pageCount) {
    for (let n = 0; n < pageCount; n++) {
      bytes += await store(images, pageUrl(book.id, n));
      onProgress?.((n + 1) / pageCount);
    }
  } else {
    bytes += await store(await caches.open(BOOKS), fileUrl(book.id));
    onProgress?.(1);
  }
  const entry: OfflineEntry = { id: book.id, title: book.metadata.title ?? book.fileName, format: book.format, bytes: bytes || book.fileSize, savedAt: new Date().toISOString() };
  writeList([...offlineList().filter((e) => e.id !== book.id), entry]);
  return entry;
}

export async function removeOffline(id: string) {
  if (offlineSupported()) {
    const books = await caches.open(BOOKS);
    for (const k of await books.keys()) if (new URL(k.url).pathname.startsWith(`/api/books/${id}/`)) await books.delete(k);
    const images = await caches.open(IMAGES);
    for (const k of await images.keys()) if (new URL(k.url).pathname.startsWith(`/api/books/${id}/pages/`)) await images.delete(k);
  }
  writeList(offlineList().filter((e) => e.id !== id));
}

export async function clearOffline() {
  for (const e of offlineList()) await removeOffline(e.id);
  if (offlineSupported()) {
    await caches.delete(BOOKS);
    await caches.delete(IMAGES);
  }
}

export async function deviceUsage(): Promise<{ usage: number; quota: number; persisted: boolean } | null> {
  if (!navigator.storage?.estimate) return null;
  const e = await navigator.storage.estimate();
  return { usage: e.usage ?? 0, quota: e.quota ?? 0, persisted: (await navigator.storage.persisted?.()) ?? false };
}
