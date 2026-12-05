import fs from 'node:fs';
import sharp from 'sharp';
import type { AppContext } from '../context.js';
import { USER_AGENT } from './providers.js';

/** Normalise any image to a JPEG cover plus a small thumbnail. Returns false if the image is unusable. */
export async function saveCover(ctx: AppContext, bookId: string, image: Buffer): Promise<boolean> {
  try {
    const img = sharp(image, { failOn: 'none' }).rotate();
    const meta = await img.metadata();
    if (!meta.width || !meta.height || meta.width < 40 || meta.height < 40) return false;
    await img.clone().resize({ height: 1400, withoutEnlargement: true }).jpeg({ quality: 85, mozjpeg: true }).toFile(ctx.storage.coverPath(bookId));
    await img.clone().resize({ width: 360, withoutEnlargement: true }).jpeg({ quality: 78, mozjpeg: true }).toFile(ctx.storage.coverThumbPath(bookId));
    return true;
  } catch {
    return false;
  }
}

export async function downloadImage(ctx: AppContext, url: string, maxBytes = 15 * 1024 * 1024): Promise<Buffer | null> {
  if (ctx.config.offline || !/^https:\/\//.test(url)) return null;
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), 15000);
  try {
    const res = await ctx.fetch(url, { headers: { 'User-Agent': USER_AGENT }, signal: ctrl.signal, redirect: 'follow' });
    if (!res.ok || !(res.headers.get('content-type') ?? '').startsWith('image/')) return null;
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length < 1024 || buf.length > maxBytes) return null;
    return buf;
  } catch {
    return null;
  } finally {
    clearTimeout(t);
  }
}

export async function coverJpegForAi(ctx: AppContext, bookId: string): Promise<Buffer | null> {
  try {
    return await sharp(ctx.storage.coverPath(bookId)).resize({ width: 600, withoutEnlargement: true }).jpeg({ quality: 80 }).toBuffer();
  } catch {
    return null;
  }
}

export const hasFile = (p: string) => fs.existsSync(p);
