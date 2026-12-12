import type {
  AdminSettings, UiMessagesResponse, CleanupCheck, CleanupState, MetadataField, ManagedUser, ServiceConfig, UserGroup, Permission,
  DictPack, DictPacksInfo, ReadingDevice, ReadingPosition, Highlight, HighlightColor, HighlightWithBook, SessionInfo, StorageInfo,
  Book, BookGroup, BookMetadata, GroupBy, MetadataValues, Library, LibraryInvite, LibraryMember, LibraryRole, LookupResult, Preset, PresetSettings, ServerInfo, UploadJob, User, UserSettings,
} from '@quire/shared';

export class ApiError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

async function req<T>(method: string, url: string, body?: unknown): Promise<T> {
  const init: RequestInit = { method, credentials: 'same-origin', headers: {} };
  if (body instanceof FormData) init.body = body;
  else if (body !== undefined) {
    init.body = JSON.stringify(body);
    (init.headers as Record<string, string>)['Content-Type'] = 'application/json';
  }
  const res = await fetch(url, init);
  const text = await res.text();
  const data = text ? (() => { try { return JSON.parse(text); } catch { return null; } })() : null;
  if (!res.ok) throw new ApiError(res.status, (data as { error?: string } | null)?.error ?? `Request failed (${res.status})`);
  return data as T;
}

export interface BookQuery { libraryId?: string; q?: string; kind?: 'book' | 'comic'; status?: 'unread' | 'reading' | 'finished'; language?: string; sort?: 'added' | 'title' | 'author' | 'recent'; limit?: number; author?: string; series?: string; without?: 'author' | 'series' }
export interface WordEntry { id: string; bookId: string | null; word: string; language: string; sentence: string | null; translation: string | null; createdAt: string }

const qs = (o: object) => {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(o)) if (v !== undefined && v !== '' && v !== null) p.set(k, String(v));
  const s = p.toString();
  return s ? `?${s}` : '';
};

export const api = {
  info: () => req<ServerInfo>('GET', '/api/info'),
  me: () => req<User>('GET', '/api/auth/me'),
  login: (login: string, password: string) => req<User>('POST', '/api/auth/login', { login, password }),
  register: (b: { username: string; password: string; displayName?: string; email?: string; invite?: string }) => req<User>('POST', '/api/auth/register', b),
  logout: () => req<{ ok: true }>('POST', '/api/auth/logout'),
  changePassword: (current: string, next: string) => req('POST', '/api/auth/password', { current, next }),

  libraries: () => req<Library[]>('GET', '/api/libraries'),
  createLibrary: (name: string) => req<Library>('POST', '/api/libraries', { name }),
  updateLibrary: (id: string, patch: { name?: string; color?: string; language?: string | null }) => req<Library>('PATCH', `/api/libraries/${id}`, patch),
  deleteLibrary: (id: string) => req('DELETE', `/api/libraries/${id}`),
  members: (id: string) => req<LibraryMember[]>('GET', `/api/libraries/${id}/members`),
  addMember: (id: string, login: string, role: LibraryRole) => req<LibraryMember[]>('POST', `/api/libraries/${id}/members`, { login, role }),
  setRole: (id: string, userId: string, role: LibraryRole) => req<LibraryMember[]>('PATCH', `/api/libraries/${id}/members/${userId}`, { role }),
  removeMember: (id: string, userId: string) => req('DELETE', `/api/libraries/${id}/members/${userId}`),
  createInvite: (id: string, role: 'editor' | 'reader') => req<LibraryInvite>('POST', `/api/libraries/${id}/invites`, { role }),
  invite: (token: string) => req<{ libraryName: string; role: LibraryRole; expiresAt: string }>('GET', `/api/invites/${token}`),
  acceptInvite: (token: string) => req<Library>('POST', `/api/invites/${token}/accept`),

  books: (q: BookQuery) => req<{ items: Book[]; total: number; languages: string[] }>('GET', `/api/books${qs(q)}`),
  bookGroups: (by: GroupBy, q: BookQuery) => req<{ groups: BookGroup[]; total: number }>('GET', `/api/books/groups${qs({ ...q, by })}`),
  metadataValues: (libraryId?: string) => req<MetadataValues>('GET', `/api/books/metadata-values${qs({ libraryId })}`),
  book: (id: string) => req<Book>('GET', `/api/books/${id}`),
  editBook: (id: string, metadata: Partial<Record<keyof BookMetadata, unknown>>) => req<Book>('PATCH', `/api/books/${id}`, { metadata }),
  acceptReview: (id: string) => req<Book>('POST', `/api/books/${id}/accept-review`),
  refreshBook: (id: string) => req<Book>('POST', `/api/books/${id}/refresh`),
  pickCover: (id: string, url: string) => req<Book>('POST', `/api/books/${id}/cover`, { url }),
  uploadCover: (id: string, file: File) => { const f = new FormData(); f.append('cover', file); return req<Book>('PUT', `/api/books/${id}/cover`, f); },
  addToLibrary: (id: string, libraryId: string) => req<Book>('POST', `/api/books/${id}/libraries`, { libraryId }),
  removeFromLibrary: (id: string, libraryId: string) => req<{ deleted: boolean }>('DELETE', `/api/books/${id}/libraries/${libraryId}`),
  positions: (id: string) => req<ReadingPosition[]>('GET', `/api/books/${id}/positions`),
  readingDevices: () => req<ReadingDevice[]>('GET', '/api/reading-devices'),
  renameReadingDevice: (id: string, name: string | null) => req<ReadingDevice>('PATCH', `/api/reading-devices/${encodeURIComponent(id)}`, { name }),
  forgetReadingDevice: (id: string) => req<{ ok: true }>('DELETE', `/api/reading-devices/${encodeURIComponent(id)}`),
  setBookPreset: (id: string, presetId: string | null) => req<Book>('PUT', `/api/books/${id}/preset`, { presetId }),
  pageCount: (id: string) => req<{ count: number }>('GET', `/api/books/${id}/pages`),

  upload: (libraryId: string, files: File[], onProgress?: (fraction: number) => void) =>
    new Promise<{ jobs: (UploadJob | { fileName: string; error: string })[] }>((resolve, reject) => {
      const form = new FormData();
      for (const f of files) form.append('files', f, f.name);
      const x = new XMLHttpRequest();
      x.open('POST', `/api/uploads${qs({ libraryId })}`);
      x.upload.onprogress = (e) => e.lengthComputable && onProgress?.(e.loaded / e.total);
      x.onload = () => {
        const data = (() => { try { return JSON.parse(x.responseText); } catch { return null; } })();
        if (x.status >= 200 && x.status < 300) resolve(data);
        else reject(new ApiError(x.status, data?.error ?? 'Upload failed'));
      };
      x.onerror = () => reject(new ApiError(0, 'Upload failed. Check your connection.'));
      x.send(form);
    }),
  cleanup: (libraryId: string) => req<CleanupState>('GET', `/api/libraries/${libraryId}/cleanup`),
  startCleanup: (libraryId: string, checks: CleanupCheck[], useAi: boolean) => req<CleanupState>('POST', `/api/libraries/${libraryId}/cleanup/scan`, { checks, useAi }),
  applyCleanup: (libraryId: string, id: string, opts: { canonical?: string; variants?: string[]; fields?: MetadataField[]; cover?: boolean } = {}) =>
    req<{ changed: number; state: CleanupState }>('POST', `/api/libraries/${libraryId}/cleanup/suggestions/${id}/apply`, opts),
  dismissCleanup: (libraryId: string, id: string) => req<CleanupState>('POST', `/api/libraries/${libraryId}/cleanup/suggestions/${id}/dismiss`),
  applyAllCleanup: (libraryId: string) => req<{ changed: number; state: CleanupState }>('POST', `/api/libraries/${libraryId}/cleanup/apply-all`),

  uploads: () => req<UploadJob[]>('GET', '/api/uploads'),
  keepUpload: (id: string) => req<UploadJob>('POST', `/api/uploads/${id}/keep`),
  dismissUpload: (id: string) => req('DELETE', `/api/uploads/${id}`),
  clearUploads: () => req('DELETE', '/api/uploads'),

  uiMessages: (lang: string) => req<UiMessagesResponse>('GET', `/api/i18n/${encodeURIComponent(lang)}`),
  adminSettings: () => req<AdminSettings>('GET', '/api/admin/settings'),
  saveAdminSettings: (patch: Partial<AdminSettings>) => req<AdminSettings>('PATCH', '/api/admin/settings', patch),
  adminUsers: () => req<ManagedUser[]>('GET', '/api/admin/users'),
  createUser: (b: { username: string; password: string; displayName?: string; email?: string | null; groupIds: string[] }) => req<ManagedUser>('POST', '/api/admin/users', b),
  updateUser: (id: string, patch: { displayName?: string; email?: string | null; groupIds?: string[]; password?: string }) => req<ManagedUser>('PATCH', `/api/admin/users/${id}`, patch),
  deleteUser: (id: string) => req('DELETE', `/api/admin/users/${id}`),
  groups: () => req<UserGroup[]>('GET', '/api/admin/groups'),
  createGroup: (b: { name: string; description?: string; permissions: Permission[] }) => req<UserGroup>('POST', '/api/admin/groups', b),
  updateGroup: (id: string, patch: { name?: string; description?: string; permissions?: Permission[] }) => req<UserGroup>('PATCH', `/api/admin/groups/${id}`, patch),
  deleteGroup: (id: string) => req('DELETE', `/api/admin/groups/${id}`),
  services: () => req<ServiceConfig[]>('GET', '/api/admin/services'),
  saveService: (id: string, patch: Record<string, string | null>) => req<ServiceConfig>('PATCH', `/api/admin/services/${id}`, patch),

  settings: () => req<UserSettings>('GET', '/api/settings'),
  saveSettings: (patch: Partial<UserSettings>) => req<UserSettings>('PATCH', '/api/settings', patch),
  presets: () => req<Preset[]>('GET', '/api/presets'),
  createPreset: (name: string, settings: PresetSettings, tag: string | null = null) => req<Preset>('POST', '/api/presets', { name, settings, tag }),
  updatePreset: (id: string, patch: { name?: string; tag?: string | null; settings?: PresetSettings }) => req<Preset>('PATCH', `/api/presets/${id}`, patch),
  deletePreset: (id: string) => req('DELETE', `/api/presets/${id}`),

  lookup: (word: string, sentence: string | null, language: string) => req<LookupResult>('POST', '/api/lookup', { word, sentence, language }),
  words: () => req<WordEntry[]>('GET', '/api/words'),
  saveWord: (w: Omit<WordEntry, 'id' | 'createdAt'>) => req<{ id: string }>('POST', '/api/words', w),
  deleteWord: (id: string) => req('DELETE', `/api/words/${id}`),

  highlights: (bookId: string) => req<Highlight[]>('GET', `/api/books/${bookId}/highlights`),
  allHighlights: () => req<HighlightWithBook[]>('GET', '/api/highlights'),
  addHighlight: (bookId: string, h: { cfi: string; text: string; color: HighlightColor; note?: string | null; chapter?: string | null; percent?: number | null }) =>
    req<Highlight>('POST', `/api/books/${bookId}/highlights`, h),
  updateHighlight: (id: string, patch: { color?: HighlightColor; note?: string | null }) => req<Highlight>('PATCH', `/api/highlights/${id}`, patch),
  deleteHighlight: (id: string) => req('DELETE', `/api/highlights/${id}`),

  sessions: () => req<SessionInfo[]>('GET', '/api/sessions'),
  revokeSession: (id: string) => req('DELETE', `/api/sessions/${id}`),
  revokeOtherSessions: () => req<{ revoked: number }>('POST', '/api/sessions/revoke-others'),
  storage: () => req<StorageInfo>('GET', '/api/storage'),

  dictionaries: () => req<DictPacksInfo>('GET', '/api/dictionaries'),
  downloadDictionary: (lang: string, url?: string) => req<DictPack[]>('POST', `/api/dictionaries/${lang}/download`, url ? { url } : {}),
  uploadDictionary: (lang: string, file: File) => { const f = new FormData(); f.append('pack', file, file.name); return req<DictPack[]>('POST', `/api/dictionaries/${lang}/upload`, f); },
  removeDictionary: (lang: string) => req<DictPack[]>('DELETE', `/api/dictionaries/${lang}`),
};

export const highlightsExportUrl = (bookId: string) => `/api/books/${bookId}/highlights.md`;

export const coverUrl = (b: Pick<Book, 'id' | 'coverVersion'>, thumb = false) => `/api/books/${b.id}/cover?v=${b.coverVersion}${thumb ? '&thumb=1' : ''}`;
export const fileUrl = (id: string, download = false) => `/api/books/${id}/file${download ? '?download=1' : ''}`;
export const pageUrl = (id: string, n: number) => `/api/books/${id}/pages/${n}`;
