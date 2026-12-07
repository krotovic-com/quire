# Quire

A self-hosted ebook and comic library you can share, with a reader that remembers how you like to read.

Quire is a PWA (installable on desktop and phones) with a TypeScript backend and frontend.

## Features

- **Shared libraries.** Invite people as *Owner*, *Can edit* or *Can read*. Reading progress, word lists and formatting presets stay private to each person.
- **Upload queue.** Drop EPUB, PDF, CBZ or CBR files. Each one goes through a match queue that shows what was found and where.
- **Metadata pipeline** with a source badge on every field:
  1. the file itself (EPUB OPF, ComicInfo.xml)
  2. Open Library
  3. Google Books
  4. ComicVine / Metron for comics
  5. AI fallback (Claude), flagged *needs review*
- **Book language** from the EPUB, or detected from the text when it's missing.
- **EPUB reader** with account-level formatting presets (theme, font, size, spacing, measure) that you reuse across books, plus per-book overrides.
- **Comic reader** with fit-width / fit-page and swipe.
- **Long-press a word** for a dictionary definition (Wiktionary) or a translation with sentence context. The translate-into language is set in Settings and defaults to Czech. Looked-up words are saved to a word list.
- **Highlights and notes.** Select text (or long-press a word and choose Highlight) to mark it in one of four colours and add a note. Browse them per book or across your library, jump back into the text, and export a book's highlights as Markdown. Private to you, even in shared libraries.
- **Search inside a book**, with results grouped by chapter and previous/next between matches.
- **Offline dictionaries.** An admin can install Wiktionary packs per language (downloaded from kaikki.org or uploaded as JSONL). Look-ups then come from the server's own copy, with pronunciation.
- **Keep books offline** on a device (EPUBs, PDFs and comic pages), and see storage use and signed-in devices in Settings, with sign-out for other devices.
- **Settings** for profile, presets, metadata source order, dictionary and translation engine, and libraries.

## Run with Docker

Images are published to GitHub Container Registry on every push to `main` and on `v*` tags.

```sh
docker run -d --name quire -p 3000:3000 -v quire-data:/data \
  -e QUIRE_SECURE_COOKIES=false \
  ghcr.io/krotovic-com/quire:latest
```

Or use the included `docker-compose.yml`. Open http://localhost:3000. The first account you create joins the Admin group.

Behind HTTPS (a reverse proxy), leave `QUIRE_SECURE_COOKIES` unset or set it to `true`.

`/data` can be a named volume or a host folder (`-v /path/on/host:/data`). It may start empty: on first start Quire creates the folder, the SQLite database and its tables. The container starts as root only long enough to give `/data` to the user it runs as (`PUID`/`PGID`, default `1000:1000`), then drops to that user. On a NAS, set `PUID`/`PGID` to the owner of your share. If you run it with `--user`, that user must already be able to write to `/data`.

## Configuration

| Variable | Default | Purpose |
|---|---|---|
| `PORT`, `HOST` | `3000`, `0.0.0.0` | Where the server listens |
| `QUIRE_DATA_DIR` | `./data` (`/data` in Docker) | Database, book files and covers. Created on first start |
| `PUID`, `PGID` | `1000` | Docker only: the user and group that own `/data` and run the server |
| `QUIRE_OPEN_REGISTRATION` | `false` | Let anyone register. Otherwise people join via invite links |
| `QUIRE_SECURE_COOKIES` | `true` in production | Set `false` when serving plain HTTP on a LAN |
| `QUIRE_MAX_UPLOAD_MB` | `2048` | Upload size limit |
| `QUIRE_DEFAULT_LANGUAGE` | `en` | App language for everyone who hasn't picked one, until an admin changes it in Settings → Profile |
| `ANTHROPIC_API_KEY` | | Enables the AI metadata fallback, AI definitions, AI translation, and app languages beyond English and Czech |
| `QUIRE_AI_MODEL` | `claude-opus-5-5` | Claude model used for AI features |
| `GOOGLE_BOOKS_API_KEY` | | Google Books lookups (works without a key at a low rate limit) |
| `COMICVINE_API_KEY` | | ComicVine lookups for comics |
| `METRON_USERNAME`, `METRON_PASSWORD` | | Metron lookups for comics |
| `DEEPL_API_KEY` | | DeepL translation |
| `QUIRE_DICT_PACK_URL` | kaikki.org per-language extract | Where offline dictionary packs are downloaded from. `{Language}` (English name) and `{code}` are replaced. Set to `off` to allow uploads only |
| `LIBRETRANSLATE_URL`, `LIBRETRANSLATE_API_KEY` | | LibreTranslate translation |
| `QUIRE_SECRET_KEY` | key file in the data directory | Encrypts service keys saved in Settings. Without it Quire creates `secret.key` next to the database; keep that file with your backups |

The service keys and the AI model can also be set in Settings → Metadata & translation services. A value saved there takes precedence over the environment variable; clearing it goes back to the variable. Keys are encrypted in the database and Settings only ever shows their last four characters. Providers without a key are skipped, and Settings shows which ones are available.

## Users and groups

Administrators manage accounts in Settings → Users: add people (useful when registration is closed), edit them, reset a password (which signs that person out everywhere) or delete an account. Deleting keeps the books the person added, and any library only they owned passes to the administrator who deleted them.

Groups (Settings → Groups) grant permissions: managing users and groups, managing server settings and service keys, managing offline dictionaries, and seeing the whole server's storage. The built-in Admin group always has every permission and must keep at least one member. Upgrading from a version without groups puts every existing account into Admin.

## Languages

Quire's interface ships in English and Czech. Each person picks their app language in Settings → Profile; anyone who hasn't follows the server default, which an administrator sets there too (and which the sign-in page uses). Picking another language, with `ANTHROPIC_API_KEY` set, has Claude translate the interface once; the result is stored in the database and reused for everyone, and after an upgrade only new or changed strings are translated again. English shows until a translation is ready.

UI strings live in `packages/shared/src/i18n/` (`en.ts` is the source; `cs.ts` must have every key, which the type checker enforces).

## Development

Requires Node 22 and pnpm 10 (`corepack enable`).

```sh
pnpm install
pnpm dev          # server on :3000 (tsx watch) + Vite on :5173 with /api proxied
pnpm typecheck
pnpm test
pnpm build && pnpm start
```

Layout:

- `packages/shared`: types, presets and language helpers used by both sides
- `apps/server`: Fastify 5 + SQLite (better-sqlite3), upload queue, metadata pipeline, lookups
- `apps/web`: React 19 + Vite PWA, epub.js reader

`pnpm --filter @quire/server samples` writes a few sample books for manual testing.

## CI

- **CI** (`.github/workflows/ci.yml`) runs typecheck, tests and build on pull requests.
- **Docker image** (`.github/workflows/docker.yml`) builds and pushes `ghcr.io/krotovic-com/quire` on pushes to `main` and `v*` tags (`latest`, short SHA, and semver tags).
