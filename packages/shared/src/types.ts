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
  isAdmin: boolean;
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
