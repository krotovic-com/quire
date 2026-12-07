import type { BookKind, BookMetadata, MessagePart, MetadataSource } from '@quire/shared';
import { normalizeLanguage } from '@quire/shared';
import type { AppContext, FetchFn } from '../context.js';
import { stripHtml } from './epub.js';
import { serviceKeys } from '../services/serviceSettings.js';

export interface LookupQuery {
  kind: BookKind;
  isbn?: string;
  title?: string;
  authors?: string[];
  series?: string;
  seriesIndex?: string;
  year?: string;
}

export interface ProviderResult {
  source: MetadataSource;
  metadata: BookMetadata;
  covers: string[];
  /** How the match was made, shown in the upload queue (a UI message key). */
  matchedBy: MessagePart;
}

export const USER_AGENT = 'Quire/0.1 (self-hosted ebook library)';

export async function fetchJson<T>(fetchFn: FetchFn, url: string, init: RequestInit = {}, timeoutMs = 12000): Promise<T | null> {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetchFn(url, { ...init, headers: { 'User-Agent': USER_AGENT, Accept: 'application/json', ...(init.headers ?? {}) }, signal: ctrl.signal });
    if (!res.ok) return null;
    return (await res.json()) as T;
  } catch {
    return null;
  } finally {
    clearTimeout(t);
  }
}

const norm = (s: string) => s.toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim();

/** Rough title similarity (token overlap), 0..1. */
export function titleSimilarity(a: string, b: string): number {
  const ta = new Set(norm(a).split(' ').filter((w) => w.length > 1));
  const tb = new Set(norm(b).split(' ').filter((w) => w.length > 1));
  if (!ta.size || !tb.size) return 0;
  let common = 0;
  for (const w of ta) if (tb.has(w)) common++;
  return common / Math.min(ta.size, tb.size);
}

const authorMatches = (wanted: string[] | undefined, got: string[] | undefined) => {
  if (!wanted?.length || !got?.length) return true;
  const surnames = (xs: string[]) => xs.map((x) => norm(x).split(' ').pop() ?? '');
  const g = new Set(surnames(got));
  return surnames(wanted).some((s) => g.has(s));
};

// ---------------- Open Library ----------------

interface OlDoc {
  key: string; title: string; subtitle?: string; author_name?: string[]; first_publish_year?: number; isbn?: string[];
  publisher?: string[]; language?: string[]; subject?: string[]; cover_i?: number; number_of_pages_median?: number;
}

export async function openLibrary(ctx: AppContext, q: LookupQuery): Promise<ProviderResult | null> {
  const fields = 'key,title,subtitle,author_name,first_publish_year,isbn,publisher,language,subject,cover_i,number_of_pages_median';
  let url: string;
  let matchedBy: MessagePart;
  if (q.isbn) {
    url = `https://openlibrary.org/search.json?isbn=${encodeURIComponent(q.isbn)}&fields=${fields}&limit=1`;
    matchedBy = { key: 'upload.msg.byIsbn', vars: { isbn: q.isbn } };
  } else if (q.title) {
    url = `https://openlibrary.org/search.json?title=${encodeURIComponent(q.title)}${q.authors?.[0] ? `&author=${encodeURIComponent(q.authors[0])}` : ''}&fields=${fields}&limit=5`;
    matchedBy = { key: q.authors?.length ? 'upload.msg.byTitleAuthor' : 'upload.msg.byTitle' };
  } else return null;
  const res = await fetchJson<{ docs: OlDoc[] }>(ctx.fetch, url);
  const doc = res?.docs.find((d) => q.isbn || (titleSimilarity(d.title, q.title!) >= 0.6 && authorMatches(q.authors, d.author_name)));
  if (!doc) return null;
  const work = await fetchJson<{ description?: string | { value: string } }>(ctx.fetch, `https://openlibrary.org${doc.key}.json`);
  const description = typeof work?.description === 'string' ? work.description : work?.description?.value;
  const covers: string[] = [];
  if (doc.cover_i) covers.push(`https://covers.openlibrary.org/b/id/${doc.cover_i}-L.jpg`);
  const isbn = q.isbn ?? doc.isbn?.find((i) => i.length === 13) ?? doc.isbn?.[0];
  if (isbn && !doc.cover_i) covers.push(`https://covers.openlibrary.org/b/isbn/${isbn}-L.jpg?default=false`);
  return {
    source: 'openlibrary',
    matchedBy,
    covers,
    metadata: {
      title: doc.title,
      subtitle: doc.subtitle,
      authors: doc.author_name,
      publishedYear: doc.first_publish_year ? String(doc.first_publish_year) : undefined,
      isbn,
      publisher: doc.publisher?.[0],
      language: doc.language?.length === 1 ? normalizeLanguage(doc.language[0]) : undefined,
      subjects: doc.subject?.slice(0, 8),
      description: description?.replace(/\r\n/g, '\n').split(/\n-{3,}\n/)[0]?.trim(),
      pageCount: doc.number_of_pages_median,
    },
  };
}

// ---------------- Google Books ----------------

interface GbVolume {
  volumeInfo: {
    title: string; subtitle?: string; authors?: string[]; publisher?: string; publishedDate?: string; description?: string;
    industryIdentifiers?: { type: string; identifier: string }[]; pageCount?: number; categories?: string[]; language?: string;
    imageLinks?: { thumbnail?: string; smallThumbnail?: string };
  };
}

export async function googleBooks(ctx: AppContext, q: LookupQuery): Promise<ProviderResult | null> {
  let query: string;
  let matchedBy: MessagePart;
  if (q.isbn) { query = `isbn:${q.isbn}`; matchedBy = { key: 'upload.msg.byIsbn', vars: { isbn: q.isbn } }; }
  else if (q.title) { query = `intitle:${q.title}${q.authors?.[0] ? ` inauthor:${q.authors[0]}` : ''}`; matchedBy = { key: q.authors?.length ? 'upload.msg.byTitleAuthor' : 'upload.msg.byTitle' }; }
  else return null;
  const gbKey = serviceKeys(ctx).googleBooks;
  const key = gbKey ? `&key=${encodeURIComponent(gbKey)}` : '';
  const res = await fetchJson<{ items?: GbVolume[] }>(ctx.fetch, `https://www.googleapis.com/books/v1/volumes?q=${encodeURIComponent(query)}&maxResults=5${key}`);
  const v = res?.items?.find((i) => q.isbn || (titleSimilarity(i.volumeInfo.title, q.title!) >= 0.6 && authorMatches(q.authors, i.volumeInfo.authors)))?.volumeInfo;
  if (!v) return null;
  const thumb = v.imageLinks?.thumbnail ?? v.imageLinks?.smallThumbnail;
  const isbn = v.industryIdentifiers?.find((i) => i.type === 'ISBN_13')?.identifier ?? v.industryIdentifiers?.find((i) => i.type === 'ISBN_10')?.identifier;
  return {
    source: 'googlebooks',
    matchedBy,
    covers: thumb ? [thumb.replace(/^http:/, 'https:').replace('&edge=curl', '').replace('zoom=1', 'zoom=0')] : [],
    metadata: {
      title: v.title,
      subtitle: v.subtitle,
      authors: v.authors,
      publisher: v.publisher,
      publishedYear: v.publishedDate?.slice(0, 4),
      description: v.description ? stripHtml(v.description) : undefined,
      isbn,
      pageCount: v.pageCount,
      subjects: v.categories,
      language: normalizeLanguage(v.language),
    },
  };
}

// ---------------- ComicVine ----------------

interface CvIssue {
  name?: string | null; issue_number?: string; cover_date?: string; deck?: string | null; description?: string | null;
  volume?: { name?: string }; image?: { original_url?: string; super_url?: string };
}

export async function comicVine(ctx: AppContext, q: LookupQuery): Promise<ProviderResult | null> {
  const key = serviceKeys(ctx).comicVine;
  const name = q.series ?? q.title;
  if (!key || !name) return null;
  const query = `${name}${q.seriesIndex ? ` ${q.seriesIndex}` : ''}`;
  const res = await fetchJson<{ results?: CvIssue[] }>(ctx.fetch,
    `https://comicvine.gamespot.com/api/search/?api_key=${encodeURIComponent(key)}&format=json&resources=issue&limit=10&query=${encodeURIComponent(query)}&field_list=name,issue_number,cover_date,deck,description,volume,image`);
  const hit = res?.results?.find((r) => titleSimilarity(r.volume?.name ?? '', name) >= 0.6 && (!q.seriesIndex || String(Number(r.issue_number)) === q.seriesIndex));
  if (!hit) return null;
  const series = hit.volume?.name;
  const cover = hit.image?.super_url ?? hit.image?.original_url;
  return {
    source: 'comicvine',
    matchedBy: q.seriesIndex ? { key: 'upload.msg.bySeriesIssue', vars: { issue: q.seriesIndex } } : { key: 'upload.msg.bySeries' },
    covers: cover ? [cover] : [],
    metadata: {
      title: hit.name ? `${series}: ${hit.name}` : `${series}${hit.issue_number ? ` #${hit.issue_number}` : ''}`,
      series,
      seriesIndex: hit.issue_number,
      publishedYear: hit.cover_date?.slice(0, 4),
      description: hit.deck ?? (hit.description ? stripHtml(hit.description) : undefined),
    },
  };
}

// ---------------- Metron ----------------

interface MetronList { results?: { id: number; issue: string; cover_date?: string; image?: string }[] }
interface MetronIssue {
  series?: { name?: string }; number?: string; title?: string; name?: string[]; cover_date?: string; desc?: string; image?: string;
  publisher?: { name?: string }; credits?: { creator?: string; role?: { name?: string }[] }[]; isbn?: string; page?: number;
}

export async function metron(ctx: AppContext, q: LookupQuery): Promise<ProviderResult | null> {
  const { metronUser, metronPassword } = serviceKeys(ctx);
  const series = q.series ?? q.title;
  if (!metronUser || !metronPassword || !series) return null;
  const headers = { Authorization: `Basic ${Buffer.from(`${metronUser}:${metronPassword}`).toString('base64')}` };
  const list = await fetchJson<MetronList>(ctx.fetch, `https://metron.cloud/api/issue/?series_name=${encodeURIComponent(series)}${q.seriesIndex ? `&number=${encodeURIComponent(q.seriesIndex)}` : ''}`, { headers });
  const first = list?.results?.[0];
  if (!first) return null;
  const issue = await fetchJson<MetronIssue>(ctx.fetch, `https://metron.cloud/api/issue/${first.id}/`, { headers });
  if (!issue) return null;
  const creators = (issue.credits ?? []).filter((c) => c.role?.some((r) => /writer|artist|penciller|script/i.test(r.name ?? ''))).map((c) => c.creator!).filter(Boolean);
  const seriesName = issue.series?.name ?? series;
  return {
    source: 'metron',
    matchedBy: q.seriesIndex ? { key: 'upload.msg.bySeriesIssue', vars: { issue: q.seriesIndex } } : { key: 'upload.msg.bySeries' },
    covers: issue.image ? [issue.image] : [],
    metadata: {
      title: issue.title || issue.name?.[0] ? `${seriesName}: ${issue.title || issue.name?.[0]}` : `${seriesName} #${issue.number}`,
      series: seriesName,
      seriesIndex: issue.number,
      authors: creators.length ? creators : undefined,
      publisher: issue.publisher?.name,
      publishedYear: issue.cover_date?.slice(0, 4),
      description: issue.desc,
      isbn: issue.isbn || undefined,
      pageCount: issue.page,
    },
  };
}
