/** Roles a user can hold in a library. Progress, highlights and presets are always private. */
export type LibraryRole = 'owner' | 'editor' | 'reader';

export const ROLE_LABEL: Record<LibraryRole, string> = {
  owner: 'Owner',
  editor: 'Can edit',
  reader: 'Can read',
};

export type BookFormat = 'epub' | 'pdf' | 'cbz' | 'cbr';
export type BookKind = 'book' | 'comic';

/** Where a metadata field came from. Shown as a badge next to each field. */
export type MetadataSource = 'file' | 'openlibrary' | 'googlebooks' | 'comicvine' | 'metron' | 'ai' | 'user' | 'detected';

export const SOURCE_LABEL: Record<MetadataSource, string> = {
  file: 'From file',
  openlibrary: 'Open Library',
  googlebooks: 'Google Books',
  comicvine: 'ComicVine',
  metron: 'Metron',
  ai: 'AI · review',
  user: 'Edited',
  detected: 'Detected',
};

export type ProviderId = 'file' | 'openlibrary' | 'googlebooks' | 'comicvine' | 'metron' | 'ai';

export const PROVIDERS: { id: ProviderId; name: string; desc: string }[] = [
  { id: 'file', name: 'From the file itself', desc: 'EPUB OPF, embedded cover, ComicInfo.xml' },
  { id: 'openlibrary', name: 'Open Library', desc: 'ISBN and title search, free Covers API' },
  { id: 'googlebooks', name: 'Google Books', desc: 'Descriptions, subjects, more editions' },
  { id: 'comicvine', name: 'ComicVine', desc: 'Series, issues, creators for comics' },
  { id: 'metron', name: 'Metron', desc: 'Series, issues, creators for comics' },
  { id: 'ai', name: 'AI fallback', desc: 'Reads the first pages and suggests fields' },
];

export interface BookMetadata {
  title?: string;
  subtitle?: string;
  authors?: string[];
  series?: string;
  seriesIndex?: string;
  isbn?: string;
  publisher?: string;
  publishedYear?: string;
  language?: string;
  description?: string;
  subjects?: string[];
  pageCount?: number;
}

export type MetadataField = keyof BookMetadata;

/** Library view grouping. */
export type GroupBy = 'author' | 'series';

export interface BookGroup {
  /** Author or series name; null for books without one. */
  name: string | null;
  count: number;
  /** Books in the group the user has finished. */
  finished: number;
  /** Up to three books for the group's cover stack. */
  books: Book[];
}

/** Values already used in other books, most used first, for autocomplete. */
export interface MetadataValues {
  authors: string[];
  series: string[];
  publisher: string[];
  subjects: string[];
}

export interface Book {
  id: string;
  kind: BookKind;
  format: BookFormat;
  fileName: string;
  fileSize: number;
  hasCover: boolean;
  coverVersion: number;
  metadata: BookMetadata;
  sources: Partial<Record<MetadataField, MetadataSource>>;
  needsReview: MetadataField[];
  coverCandidates: string[];
  pageCount: number | null;
  addedBy: string;
  addedByName: string;
  createdAt: string;
  libraries: { id: string; name: string }[];
  /** Your own progress, never shared. */
  progress: { percent: number; location: string | null; updatedAt: string } | null;
  /** Your per-book preset override, if any. */
  presetId: string | null;
  canEdit: boolean;
}

export type UploadStatus = 'queued' | 'processing' | 'matched' | 'review' | 'duplicate' | 'failed';

/** A translatable piece of server-made text: a UI message key and its placeholder values. */
export interface MessagePart {
  key: string;
  vars?: Record<string, string | number>;
}

export interface UploadJob {
  id: string;
  libraryId: string;
  fileName: string;
  fileSize: number;
  status: UploadStatus;
  /** English status text. */
  message: string;
  /** The same message as UI keys, joined with " · " when shown. Null for jobs from older versions. */
  messageParts: MessagePart[] | null;
  matchedBy: MetadataSource | null;
  bookId: string | null;
  duplicateOf: string | null;
  createdAt: string;
}

export interface Library {
  id: string;
  name: string;
  color: string;
  /** ISO 639-1 code AI-written metadata (description, genres) uses; null lets it default to English. */
  language: string | null;
  role: LibraryRole;
  bookCount: number;
  memberCount: number;
}

export interface LibraryMember {
  userId: string;
  username: string;
  displayName: string;
  role: LibraryRole;
  addedAt: string;
}

export interface LibraryInvite {
  token: string;
  role: LibraryRole;
  expiresAt: string;
}

export interface User {
  id: string;
  username: string;
  displayName: string;
  email: string | null;
  /** Member of the built-in Admin group, which has every permission. */
  isAdmin: boolean;
  /** Everything this person may do, from all their groups. */
  permissions: Permission[];
}

/** Things a group can allow. The built-in Admin group always has all of them. */
export const PERMISSIONS = ['users.manage', 'settings.manage', 'dictionaries.manage', 'server.view', 'library.cleanup'] as const;
export type Permission = (typeof PERMISSIONS)[number];
export const ADMIN_GROUP_ID = 'admin';

export const can = (user: Pick<User, 'permissions'> | null | undefined, p: Permission) => !!user?.permissions.includes(p);

export interface UserGroup {
  id: string;
  name: string;
  description: string;
  permissions: Permission[];
  /** The Admin group: can't be deleted and always has every permission. */
  builtin: boolean;
  memberCount: number;
}

/** A user as administrators see them in Settings. */
export interface ManagedUser extends User {
  groupIds: string[];
  createdAt: string;
  lastSeenAt: string | null;
}

/** Services Quire can be given credentials for, in Settings or through environment variables. */
export type ServiceId = 'anthropic' | 'googlebooks' | 'comicvine' | 'metron' | 'deepl' | 'libretranslate';

export interface ServiceField {
  name: string;
  /** Secrets are never sent back in full: only whether they are set, and their last characters. */
  secret: boolean;
  /** Non-secret value in effect (from Settings, the environment or the built-in default). */
  value: string | null;
  /** Where the value in effect comes from. */
  source: 'settings' | 'env' | 'default' | null;
  /** For secrets: "…a1b2", so admins can tell keys apart. */
  hint: string | null;
  /** Environment variable that is used when nothing is saved in Settings. */
  env: string;
}

export interface ServiceConfig {
  id: ServiceId;
  /** Has everything it needs to be used. */
  ready: boolean;
  /** Works without any settings (Google Books: the key only raises the quota). */
  optional: boolean;
  fields: ServiceField[];
}

export type LookupMode = 'auto' | 'dictionary' | 'translation';
export type TranslationEngine = 'ai' | 'deepl' | 'libretranslate';

export interface UserSettings {
  translateInto: string;
  knownLanguages: string[];
  lookupMode: LookupMode;
  translationEngine: TranslationEngine;
  sourceOrder: ProviderId[];
  disabledSources: ProviderId[];
  aiReviewRequired: boolean;
  defaultPresetId: string | null;
  comicsPresetId: string | null;
  /** Language of the app itself (BCP 47, e.g. "cs"); null follows the server default. */
  uiLanguage: string | null;
}

export interface DictionarySense {
  partOfSpeech: string;
  definitions: { text: string; examples: string[] }[];
}

export interface LookupResult {
  word: string;
  language: string;
  dictionary: { senses: DictionarySense[]; source: string; pronunciation?: string | null } | null;
  translation: { text: string; inContext: string | null; source: string } | null;
  defaultTab: 'dictionary' | 'translation';
}

export interface ServerInfo {
  registrationOpen: boolean;
  needsSetup: boolean;
  providers: Record<ProviderId, boolean>;
  translationEngines: Record<TranslationEngine, boolean>;
  /** App language for everyone who hasn't picked their own. */
  defaultLanguage: string;
  /** The server can translate the app into languages Quire doesn't ship (needs an AI key). */
  aiUiTranslation: boolean;
}

/** Server-wide settings only administrators change. */
export interface AdminSettings {
  defaultLanguage: string;
}

export type UiTranslationStatus = 'bundled' | 'ready' | 'pending' | 'failed' | 'unavailable';

export interface UiMessagesResponse {
  language: string;
  status: UiTranslationStatus;
  /** Translated messages; keys that are missing fall back to English. */
  messages: Record<string, string>;
  /** How many UI strings are still untranslated. */
  missing: number;
}

export type HighlightColor = 'marigold' | 'indigo' | 'green' | 'rose';
export const HIGHLIGHT_COLORS: Record<HighlightColor, { label: string; fill: string; swatch: string }> = {
  marigold: { label: 'Marigold', fill: '#F2A93B', swatch: '#F2A93B' },
  indigo: { label: 'Indigo', fill: '#6366F1', swatch: '#4338CA' },
  green: { label: 'Green', fill: '#34D399', swatch: '#10B981' },
  rose: { label: 'Rose', fill: '#FB7185', swatch: '#E11D48' },
};

export interface Highlight {
  id: string;
  bookId: string;
  cfi: string;
  text: string;
  color: HighlightColor;
  note: string | null;
  chapter: string | null;
  percent: number | null;
  createdAt: string;
  updatedAt: string;
}

export interface HighlightWithBook extends Highlight {
  bookTitle: string | null;
  bookAuthors: string[];
}

export interface SessionInfo { id: string; userAgent: string | null; createdAt: string; lastSeenAt: string | null; current: boolean }

export interface StorageInfo {
  libraries: { id: string; name: string; color: string; books: number; bytes: number }[];
  addedByYou: { books: number; bytes: number };
  /** Whole server, admins only. */
  server: { books: number; bytes: number; diskFree: number | null; diskTotal: number | null; dictionaryEntries: number } | null;
}

export type DictPackStatus = 'installing' | 'ready' | 'failed';
export interface DictPack { language: string; status: DictPackStatus; entries: number; source: string; message: string; updatedAt: string }
export interface DictPacksInfo { packs: DictPack[]; canManage: boolean; downloadTemplate: string | null }

/** What a library cleanup looks for. */
export const CLEANUP_CHECKS = ['authors', 'series', 'metadata', 'tidy'] as const;
export type CleanupCheck = (typeof CLEANUP_CHECKS)[number];

/** One name (author or series) as it is written on books in the library. */
export interface CleanupNameVariant {
  name: string;
  /** Books in the library that use this spelling. */
  books: number;
  /** Of those, books whose field a person edited by hand: they are left alone. */
  locked: number;
}

/** A change to one field of one book. */
export interface CleanupFieldChange {
  field: MetadataField;
  from: BookMetadata[MetadataField] | null;
  to: BookMetadata[MetadataField] | null;
  /** Where the new value comes from; it becomes the field's source when applied. */
  source: MetadataSource;
  /** missing: the field was empty; tidy: formatting fix; language: rewritten into the library's language. */
  reason: 'missing' | 'tidy' | 'language';
}

export type CleanupSuggestion =
  | { id: string; kind: 'authors' | 'series'; canonical: string; variants: CleanupNameVariant[]; byAi: boolean; createdAt: string }
  | {
    id: string; kind: 'book'; createdAt: string;
    book: { id: string; title: string; authors: string[]; kind: BookKind; hasCover: boolean; coverVersion: number };
    changes: CleanupFieldChange[];
    /** A cover found for a book that has none. */
    cover: string | null;
  };

export type CleanupRunStatus = 'running' | 'done' | 'failed';

export interface CleanupRun {
  status: CleanupRunStatus;
  checks: CleanupCheck[];
  usedAi: boolean;
  /** Books whose details were looked up in this run. */
  booksChecked: number;
  /** Books with missing details still waiting for a later run. */
  booksLeft: number;
  /** Translatable reason when the run failed. */
  message: MessagePart | null;
  startedAt: string;
  finishedAt: string | null;
}

export interface CleanupState {
  run: CleanupRun | null;
  suggestions: CleanupSuggestion[];
  /** Claude can be used here: a key is set, the server is online, and the person hasn't turned AI off. */
  aiAvailable: boolean;
}

/** One device's last reading position in a book. Positions are private to their reader. */
export interface ReadingPosition {
  deviceId: string;
  /** The name you gave the device, if any. Show describeDevice(userAgent) otherwise. */
  deviceName: string | null;
  userAgent: string | null;
  percent: number;
  /** EPUB CFI, or the page index for comics. */
  location: string | null;
  /** When the device was at this position (device clock, never later than the server's). */
  updatedAt: string;
}

/** A position a device recorded, possibly while offline, waiting to reach the server. */
export interface ProgressItem { bookId: string; percent: number; location: string | null; updatedAt: string }
export interface ProgressSyncRequest { deviceId: string; items: ProgressItem[] }
/** applied: now stored; stale: the server already had a newer position from this device; gone: the book is deleted or no longer yours. */
export interface ProgressSyncResponse { results: { bookId: string; updatedAt: string; status: 'applied' | 'stale' | 'gone' }[] }

/** A browser or app that has synced reading progress. */
export interface ReadingDevice { id: string; name: string | null; userAgent: string | null; lastSyncAt: string; books: number }
