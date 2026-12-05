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

export interface UploadJob {
  id: string;
  libraryId: string;
  fileName: string;
  fileSize: number;
  status: UploadStatus;
  message: string;
  matchedBy: MetadataSource | null;
  bookId: string | null;
  duplicateOf: string | null;
  createdAt: string;
}

export interface Library {
  id: string;
  name: string;
  color: string;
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
}

export interface DictionarySense {
  partOfSpeech: string;
  definitions: { text: string; examples: string[] }[];
}

export interface LookupResult {
  word: string;
  language: string;
  dictionary: { senses: DictionarySense[]; source: string } | null;
  translation: { text: string; inContext: string | null; source: string } | null;
  defaultTab: 'dictionary' | 'translation';
}

export interface ServerInfo {
  registrationOpen: boolean;
  needsSetup: boolean;
  providers: Record<ProviderId, boolean>;
  translationEngines: Record<TranslationEngine, boolean>;
}
