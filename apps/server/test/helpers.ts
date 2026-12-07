import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import JSZip from 'jszip';
import sharp from 'sharp';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../src/app.js';
import { loadConfig, type Config } from '../src/config.js';
import type { AiClient } from '../src/metadata/ai.js';
import type { FetchFn } from '../src/context.js';

export async function png(w = 200, h = 300, color = '#4338CA'): Promise<Buffer> {
  return sharp({ create: { width: w, height: h, channels: 3, background: color } }).png().toBuffer();
}

export async function makeEpub(opts: { title?: string; author?: string; lang?: string; isbn?: string; body?: string; cover?: boolean } = {}): Promise<Buffer> {
  const zip = new JSZip();
  zip.file('mimetype', 'application/epub+zip', { compression: 'STORE' });
  zip.file('META-INF/container.xml', `<?xml version="1.0"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>`);
  const md = [
    opts.title ? `<dc:title>${opts.title}</dc:title>` : '',
    opts.author ? `<dc:creator opf:role="aut">${opts.author}</dc:creator>` : '',
    opts.lang ? `<dc:language>${opts.lang}</dc:language>` : '',
    opts.isbn ? `<dc:identifier opf:scheme="ISBN">urn:isbn:${opts.isbn}</dc:identifier>` : '<dc:identifier id="uid">urn:uuid:1234</dc:identifier>',
    opts.cover ? '<meta name="cover" content="cover-img"/>' : '',
  ].join('');
  zip.file('OEBPS/content.opf', `<?xml version="1.0"?><package xmlns="http://www.idpf.org/2007/opf" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:opf="http://www.idpf.org/2007/opf" version="2.0" unique-identifier="uid">
<metadata>${md}</metadata>
<manifest><item id="ch1" href="ch1.xhtml" media-type="application/xhtml+xml"/>${opts.cover ? '<item id="cover-img" href="images/cover.png" media-type="image/png"/>' : ''}</manifest>
<spine><itemref idref="ch1"/></spine></package>`);
  zip.file('OEBPS/ch1.xhtml', `<html xmlns="http://www.w3.org/1999/xhtml"><head><title>c</title></head><body><p>${opts.body ?? 'Call me Ishmael. Some years ago, never mind how long precisely, having little or no money in my purse, and nothing particular to interest me on shore, I thought I would sail about a little and see the watery part of the world.'}</p></body></html>`);
  if (opts.cover) zip.file('OEBPS/images/cover.png', await png());
  return zip.generateAsync({ type: 'nodebuffer' });
}

export async function makeCbz(opts: { comicInfo?: string; pages?: number } = {}): Promise<Buffer> {
  const zip = new JSZip();
  for (let i = 1; i <= (opts.pages ?? 3); i++) zip.file(`page${i}.png`, await png(300, 450, i % 2 ? '#F2A93B' : '#15161A'));
  if (opts.comicInfo) zip.file('ComicInfo.xml', opts.comicInfo);
  return zip.generateAsync({ type: 'nodebuffer' });
}

export function multipart(files: { name: string; data: Buffer }[]): { payload: Buffer; headers: Record<string, string> } {
  const boundary = '----quiretest' + Math.random().toString(16).slice(2);
  const parts: Buffer[] = [];
  for (const f of files) {
    parts.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="files"; filename="${f.name}"\r\nContent-Type: application/octet-stream\r\n\r\n`));
    parts.push(f.data, Buffer.from('\r\n'));
  }
  parts.push(Buffer.from(`--${boundary}--\r\n`));
  return { payload: Buffer.concat(parts), headers: { 'content-type': `multipart/form-data; boundary=${boundary}` } };
}

export type Routes = Record<string, unknown | ((url: URL, init?: RequestInit) => unknown)>;

/** Fetch stub: match by URL substring; unmatched calls return 404. Records calls. */
export function fakeFetch(routes: Routes) {
  const calls: string[] = [];
  const fn: FetchFn = async (input, init) => {
    const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
    calls.push(url.href);
    for (const [k, v] of Object.entries(routes)) {
      if (!url.href.includes(k)) continue;
      const body = typeof v === 'function' ? (v as (u: URL, i?: RequestInit) => unknown)(url, init) : v;
      if (Buffer.isBuffer(body)) return new Response(new Uint8Array(body), { status: 200, headers: { 'content-type': 'image/png' } });
      return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    return new Response('not found', { status: 404 });
  };
  return { fn, calls };
}

export const stubAi = (overrides: Partial<AiClient> = {}): AiClient => ({
  suggestMetadata: async () => null,
  localizeMetadata: async () => null,
  translate: async () => null,
  define: async () => null,
  ...overrides,
});

export async function setup(opts: { routes?: Routes; ai?: AiClient | null; aiFactory?: (model: string, apiKey: string | undefined) => AiClient; openRegistration?: boolean; config?: Partial<Config> } = {}) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'quire-test-'));
  const config = loadConfig({}, { dataDir, openRegistration: opts.openRegistration ?? false, webDist: null, ...opts.config });
  const ff = fakeFetch(opts.routes ?? {});
  const built = await buildApp({ config, fetch: ff.fn, ...(opts.aiFactory ? { aiFactory: opts.aiFactory } : { ai: opts.ai === undefined ? stubAi() : opts.ai }) });
  return { ...built, calls: ff.calls, dataDir, cleanup: async () => { await built.app.close(); fs.rmSync(dataDir, { recursive: true, force: true }); } };
}

export class Client {
  cookie = '';
  constructor(private app: FastifyInstance) {}
  async req<T = any>(method: string, url: string, body?: unknown, extra: { headers?: Record<string, string>; payload?: Buffer } = {}): Promise<{ status: number; body: T; raw: Buffer; headers: Record<string, unknown> }> {
    const res = await this.app.inject({
      method: method as 'GET',
      url,
      headers: { ...(this.cookie ? { cookie: this.cookie } : {}), ...(extra.headers ?? {}) },
      ...(extra.payload ? { payload: extra.payload } : body !== undefined ? { payload: body as object } : {}),
    });
    const set = res.headers['set-cookie'];
    const c = Array.isArray(set) ? set[0] : set;
    if (c) this.cookie = c.split(';')[0]!;
    let parsed: unknown = null;
    try { parsed = res.json(); } catch { parsed = null; }
    return { status: res.statusCode, body: parsed as T, raw: res.rawPayload, headers: res.headers };
  }
  get<T = any>(url: string) { return this.req<T>('GET', url); }
  post<T = any>(url: string, body: unknown = {}) { return this.req<T>('POST', url, body); }
  patch<T = any>(url: string, body: unknown) { return this.req<T>('PATCH', url, body); }
  put<T = any>(url: string, body: unknown) { return this.req<T>('PUT', url, body); }
  del<T = any>(url: string) { return this.req<T>('DELETE', url); }
  upload<T = any>(url: string, files: { name: string; data: Buffer }[]) {
    const m = multipart(files);
    return this.req<T>('POST', url, undefined, { headers: m.headers, payload: m.payload });
  }
}
