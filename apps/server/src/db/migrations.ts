/** Append-only list of SQL migrations. Never edit an existing entry. */
export const MIGRATIONS: string[] = [
  `
  CREATE TABLE users (
    id TEXT PRIMARY KEY,
    username TEXT NOT NULL UNIQUE COLLATE NOCASE,
    email TEXT UNIQUE COLLATE NOCASE,
    display_name TEXT NOT NULL,
    password_hash TEXT NOT NULL,
    is_admin INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
  );
  CREATE TABLE sessions (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    expires_at TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
  );
  CREATE TABLE user_settings (
    user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    json TEXT NOT NULL
  );
  CREATE TABLE libraries (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    color TEXT NOT NULL,
    created_by TEXT NOT NULL REFERENCES users(id),
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
  );
  CREATE TABLE library_members (
    library_id TEXT NOT NULL REFERENCES libraries(id) ON DELETE CASCADE,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    role TEXT NOT NULL CHECK (role IN ('owner','editor','reader')),
    added_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
    PRIMARY KEY (library_id, user_id)
  );
  CREATE TABLE library_invites (
    token TEXT PRIMARY KEY,
    library_id TEXT NOT NULL REFERENCES libraries(id) ON DELETE CASCADE,
    role TEXT NOT NULL CHECK (role IN ('editor','reader')),
    created_by TEXT NOT NULL REFERENCES users(id),
    expires_at TEXT NOT NULL
  );
  CREATE TABLE books (
    id TEXT PRIMARY KEY,
    kind TEXT NOT NULL,
    format TEXT NOT NULL,
    file_name TEXT NOT NULL,
    file_size INTEGER NOT NULL,
    file_hash TEXT NOT NULL,
    storage_path TEXT NOT NULL,
    has_cover INTEGER NOT NULL DEFAULT 0,
    cover_version INTEGER NOT NULL DEFAULT 0,
    metadata TEXT NOT NULL DEFAULT '{}',
    sources TEXT NOT NULL DEFAULT '{}',
    needs_review TEXT NOT NULL DEFAULT '[]',
    cover_candidates TEXT NOT NULL DEFAULT '[]',
    page_count INTEGER,
    title_sort TEXT NOT NULL DEFAULT '',
    language TEXT,
    isbn TEXT,
    added_by TEXT NOT NULL REFERENCES users(id),
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
  );
  CREATE INDEX books_hash ON books(file_hash);
  CREATE INDEX books_isbn ON books(isbn);
  CREATE TABLE library_books (
    library_id TEXT NOT NULL REFERENCES libraries(id) ON DELETE CASCADE,
    book_id TEXT NOT NULL REFERENCES books(id) ON DELETE CASCADE,
    added_by TEXT NOT NULL REFERENCES users(id),
    added_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
    PRIMARY KEY (library_id, book_id)
  );
  CREATE TABLE reading_progress (
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    book_id TEXT NOT NULL REFERENCES books(id) ON DELETE CASCADE,
    location TEXT,
    percent REAL NOT NULL DEFAULT 0,
    updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
    PRIMARY KEY (user_id, book_id)
  );
  CREATE TABLE presets (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    tag TEXT,
    settings TEXT NOT NULL,
    position INTEGER NOT NULL DEFAULT 0,
    updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
  );
  CREATE TABLE book_preset_overrides (
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    book_id TEXT NOT NULL REFERENCES books(id) ON DELETE CASCADE,
    preset_id TEXT NOT NULL REFERENCES presets(id) ON DELETE CASCADE,
    PRIMARY KEY (user_id, book_id)
  );
  CREATE TABLE upload_jobs (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    library_id TEXT NOT NULL REFERENCES libraries(id) ON DELETE CASCADE,
    file_name TEXT NOT NULL,
    file_size INTEGER NOT NULL,
    temp_path TEXT,
    status TEXT NOT NULL,
    message TEXT NOT NULL DEFAULT '',
    matched_by TEXT,
    book_id TEXT REFERENCES books(id) ON DELETE SET NULL,
    duplicate_of TEXT REFERENCES books(id) ON DELETE SET NULL,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
  );
  CREATE TABLE word_list (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    book_id TEXT REFERENCES books(id) ON DELETE SET NULL,
    word TEXT NOT NULL,
    language TEXT NOT NULL,
    sentence TEXT,
    translation TEXT,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
  );
  CREATE TABLE lookup_cache (
    key TEXT PRIMARY KEY,
    json TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
  );
  `,
  `
  ALTER TABLE sessions ADD COLUMN user_agent TEXT;
  ALTER TABLE sessions ADD COLUMN last_seen_at TEXT;
  CREATE TABLE highlights (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    book_id TEXT NOT NULL REFERENCES books(id) ON DELETE CASCADE,
    cfi TEXT NOT NULL,
    text TEXT NOT NULL,
    color TEXT NOT NULL,
    note TEXT,
    chapter TEXT,
    percent REAL,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
    updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
  );
  CREATE INDEX highlights_user_book ON highlights(user_id, book_id);
  CREATE TABLE dict_packs (
    language TEXT PRIMARY KEY,
    status TEXT NOT NULL,
    entries INTEGER NOT NULL DEFAULT 0,
    source TEXT NOT NULL,
    message TEXT NOT NULL DEFAULT '',
    updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
  );
  CREATE TABLE dict_entries (
    language TEXT NOT NULL,
    key TEXT NOT NULL,
    word TEXT NOT NULL,
    json TEXT NOT NULL
  );
  CREATE INDEX dict_entries_lookup ON dict_entries(language, key);
  `,
  `
  ALTER TABLE libraries ADD COLUMN language TEXT;
  `,
  `
  CREATE TABLE app_settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );
  CREATE TABLE ui_translations (
    language TEXT PRIMARY KEY,
    json TEXT NOT NULL DEFAULT '{}',
    status TEXT NOT NULL DEFAULT 'pending',
    message TEXT NOT NULL DEFAULT '',
    updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
  );
  ALTER TABLE upload_jobs ADD COLUMN message_parts TEXT;
  `,
  `
  CREATE TABLE user_groups (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL UNIQUE COLLATE NOCASE,
    description TEXT NOT NULL DEFAULT '',
    permissions TEXT NOT NULL DEFAULT '[]',
    builtin INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
  );
  CREATE TABLE user_group_members (
    group_id TEXT NOT NULL REFERENCES user_groups(id) ON DELETE CASCADE,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    PRIMARY KEY (group_id, user_id)
  );
  CREATE INDEX user_group_members_user ON user_group_members(user_id);
  INSERT INTO user_groups (id, name, description, permissions, builtin) VALUES ('admin', 'Admin', '', '["*"]', 1);
  -- Everyone who has an account today becomes an administrator.
  INSERT INTO user_group_members (group_id, user_id) SELECT 'admin', id FROM users;
  ALTER TABLE users DROP COLUMN is_admin;
  `,
  `
  CREATE TABLE cleanup_runs (
    library_id TEXT PRIMARY KEY REFERENCES libraries(id) ON DELETE CASCADE,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    status TEXT NOT NULL,
    checks TEXT NOT NULL DEFAULT '[]',
    used_ai INTEGER NOT NULL DEFAULT 0,
    books_checked INTEGER NOT NULL DEFAULT 0,
    books_left INTEGER NOT NULL DEFAULT 0,
    message_parts TEXT,
    started_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
    finished_at TEXT
  );
  CREATE TABLE cleanup_suggestions (
    id TEXT PRIMARY KEY,
    library_id TEXT NOT NULL REFERENCES libraries(id) ON DELETE CASCADE,
    kind TEXT NOT NULL,
    book_id TEXT REFERENCES books(id) ON DELETE CASCADE,
    signature TEXT NOT NULL,
    payload TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
  );
  CREATE INDEX cleanup_suggestions_library ON cleanup_suggestions(library_id);
  -- Suggestions someone turned down, so later scans don't bring them back.
  CREATE TABLE cleanup_dismissed (
    library_id TEXT NOT NULL REFERENCES libraries(id) ON DELETE CASCADE,
    signature TEXT NOT NULL,
    PRIMARY KEY (library_id, signature)
  );
  -- When a book's details were last looked up by a cleanup, so long libraries are worked through in batches.
  CREATE TABLE cleanup_checked (
    book_id TEXT PRIMARY KEY REFERENCES books(id) ON DELETE CASCADE,
    checked_at TEXT NOT NULL
  );
  `,
  `
  -- Reading progress per device, so devices can read offline and sync later.
  -- reading_progress stays as the newest position across devices (used by lists and sorting).
  CREATE TABLE reading_devices (
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    id TEXT NOT NULL,
    name TEXT,
    user_agent TEXT,
    last_sync_at TEXT NOT NULL,
    PRIMARY KEY (user_id, id)
  );
  CREATE TABLE reading_positions (
    user_id TEXT NOT NULL,
    book_id TEXT NOT NULL REFERENCES books(id) ON DELETE CASCADE,
    device_id TEXT NOT NULL,
    percent REAL NOT NULL,
    location TEXT,
    updated_at TEXT NOT NULL,
    received_at TEXT NOT NULL,
    PRIMARY KEY (user_id, book_id, device_id),
    FOREIGN KEY (user_id, device_id) REFERENCES reading_devices(user_id, id) ON DELETE CASCADE
  );
  -- Progress saved before devices were tracked belongs to one "earlier" device.
  INSERT INTO reading_devices (user_id, id, name, user_agent, last_sync_at)
    SELECT user_id, 'legacy', NULL, NULL, MAX(updated_at) FROM reading_progress GROUP BY user_id;
  INSERT INTO reading_positions (user_id, book_id, device_id, percent, location, updated_at, received_at)
    SELECT user_id, book_id, 'legacy', percent, location, updated_at, updated_at FROM reading_progress;
  `,
];
