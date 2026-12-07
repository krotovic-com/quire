import { LANGUAGES, normalizeLanguage, type Library, type LibraryInvite, type LibraryMember, type LibraryRole } from '@quire/shared';
import type { DB } from '../db/index.js';
import { newId, newToken } from '../lib/ids.js';
import { badRequest, forbidden, HttpError, notFound } from '../lib/errors.js';
import { findUserByLogin } from './users.js';

const RANK: Record<LibraryRole, number> = { reader: 1, editor: 2, owner: 3 };
export const LIBRARY_COLORS = ['#4338CA', '#0F766E', '#F2A93B', '#5B5F6B', '#B4232C', '#7A1E2C', '#1E3A5F', '#B45309'];

export function roleIn(db: DB, userId: string, libraryId: string): LibraryRole | null {
  const r = db.prepare('SELECT role FROM library_members WHERE library_id = ? AND user_id = ?').get(libraryId, userId) as { role: LibraryRole } | undefined;
  return r?.role ?? null;
}

export function requireRole(db: DB, userId: string, libraryId: string, min: LibraryRole): LibraryRole {
  const exists = db.prepare('SELECT 1 FROM libraries WHERE id = ?').get(libraryId);
  if (!exists) throw notFound('Library not found');
  const role = roleIn(db, userId, libraryId);
  if (!role) throw notFound('Library not found');
  if (RANK[role] < RANK[min]) throw forbidden(min === 'owner' ? 'Only owners can do this.' : 'You can only read this library.');
  return role;
}

export function listLibraries(db: DB, userId: string): Library[] {
  return db.prepare(`
    SELECT l.id, l.name, l.color, l.language, m.role,
      (SELECT COUNT(*) FROM library_books lb WHERE lb.library_id = l.id) AS bookCount,
      (SELECT COUNT(*) FROM library_members mm WHERE mm.library_id = l.id) AS memberCount
    FROM libraries l JOIN library_members m ON m.library_id = l.id AND m.user_id = ?
    ORDER BY l.created_at`).all(userId) as Library[];
}

export function getLibrary(db: DB, userId: string, id: string): Library {
  const lib = listLibraries(db, userId).find((l) => l.id === id);
  if (!lib) throw notFound('Library not found');
  return lib;
}

/** Validates a library language: a supported ISO 639-1 code, or null/empty to clear it. */
function parseLibraryLanguage(input: string | null): string | null {
  if (input === null || input.trim() === '') return null;
  const code = normalizeLanguage(input);
  if (!code || !LANGUAGES[code]) throw badRequest('Unsupported language.');
  return code;
}

export function createLibrary(db: DB, userId: string, name: string, color?: string, language?: string | null): Library {
  const n = name.trim();
  if (!n || n.length > 80) throw badRequest('Library name must be 1–80 characters.');
  const id = newId();
  const count = (db.prepare('SELECT COUNT(*) AS n FROM library_members WHERE user_id = ?').get(userId) as { n: number }).n;
  db.transaction(() => {
    db.prepare('INSERT INTO libraries (id, name, color, language, created_by) VALUES (?, ?, ?, ?, ?)')
      .run(id, n, color ?? LIBRARY_COLORS[count % LIBRARY_COLORS.length], parseLibraryLanguage(language ?? null), userId);
    db.prepare("INSERT INTO library_members (library_id, user_id, role) VALUES (?, ?, 'owner')").run(id, userId);
  })();
  return getLibrary(db, userId, id);
}

export function updateLibrary(db: DB, userId: string, id: string, patch: { name?: string; color?: string; language?: string | null }): Library {
  requireRole(db, userId, id, 'owner');
  if (patch.name !== undefined) {
    const n = patch.name.trim();
    if (!n || n.length > 80) throw badRequest('Library name must be 1–80 characters.');
    db.prepare('UPDATE libraries SET name = ? WHERE id = ?').run(n, id);
  }
  if (patch.color !== undefined) {
    if (!/^#[0-9a-fA-F]{6}$/.test(patch.color)) throw badRequest('Color must be a hex value.');
    db.prepare('UPDATE libraries SET color = ? WHERE id = ?').run(patch.color, id);
  }
  if (patch.language !== undefined) db.prepare('UPDATE libraries SET language = ? WHERE id = ?').run(parseLibraryLanguage(patch.language), id);
  return getLibrary(db, userId, id);
}

/** Deletes the library. Books that are in no other library are returned so their files can be removed. */
export function deleteLibrary(db: DB, userId: string, id: string): string[] {
  requireRole(db, userId, id, 'owner');
  const orphans = db.prepare(`SELECT book_id FROM library_books lb WHERE library_id = ?
    AND NOT EXISTS (SELECT 1 FROM library_books o WHERE o.book_id = lb.book_id AND o.library_id != lb.library_id)`).all(id) as { book_id: string }[];
  db.transaction(() => {
    db.prepare('DELETE FROM libraries WHERE id = ?').run(id);
    for (const o of orphans) db.prepare('DELETE FROM books WHERE id = ?').run(o.book_id);
  })();
  return orphans.map((o) => o.book_id);
}

export function listMembers(db: DB, userId: string, libraryId: string): LibraryMember[] {
  requireRole(db, userId, libraryId, 'reader');
  return db.prepare(`SELECT u.id AS userId, u.username, u.display_name AS displayName, m.role, m.added_at AS addedAt
    FROM library_members m JOIN users u ON u.id = m.user_id WHERE m.library_id = ?
    ORDER BY CASE m.role WHEN 'owner' THEN 0 WHEN 'editor' THEN 1 ELSE 2 END, m.added_at`).all(libraryId) as LibraryMember[];
}

export function addMember(db: DB, userId: string, libraryId: string, login: string, role: LibraryRole): LibraryMember[] {
  requireRole(db, userId, libraryId, 'owner');
  const u = findUserByLogin(db, login);
  if (!u) throw notFound('No Quire account with that username or email. Send them an invite link instead.');
  if (roleIn(db, u.id, libraryId)) throw new HttpError(409, `${u.displayName} is already in this library.`);
  db.prepare('INSERT INTO library_members (library_id, user_id, role) VALUES (?, ?, ?)').run(libraryId, u.id, role);
  return listMembers(db, userId, libraryId);
}

function ownerCount(db: DB, libraryId: string) {
  return (db.prepare("SELECT COUNT(*) AS n FROM library_members WHERE library_id = ? AND role = 'owner'").get(libraryId) as { n: number }).n;
}

export function setMemberRole(db: DB, userId: string, libraryId: string, memberId: string, role: LibraryRole): LibraryMember[] {
  requireRole(db, userId, libraryId, 'owner');
  const current = roleIn(db, memberId, libraryId);
  if (!current) throw notFound('Member not found');
  if (current === 'owner' && role !== 'owner' && ownerCount(db, libraryId) <= 1) throw badRequest('A library needs at least one owner.');
  db.prepare('UPDATE library_members SET role = ? WHERE library_id = ? AND user_id = ?').run(role, libraryId, memberId);
  return listMembers(db, userId, libraryId);
}

/** Owners can remove anyone; anyone can leave. */
export function removeMember(db: DB, userId: string, libraryId: string, memberId: string) {
  if (memberId !== userId) requireRole(db, userId, libraryId, 'owner');
  const current = roleIn(db, memberId, libraryId);
  if (!current) throw notFound('Member not found');
  if (current === 'owner' && ownerCount(db, libraryId) <= 1) throw badRequest('A library needs at least one owner. Delete it or make someone else owner first.');
  db.prepare('DELETE FROM library_members WHERE library_id = ? AND user_id = ?').run(libraryId, memberId);
}

export function createInvite(db: DB, userId: string, libraryId: string, role: 'editor' | 'reader', days = 7): LibraryInvite {
  requireRole(db, userId, libraryId, 'owner');
  const token = newToken(18);
  const expiresAt = new Date(Date.now() + days * 86400_000).toISOString();
  db.prepare('INSERT INTO library_invites (token, library_id, role, created_by, expires_at) VALUES (?, ?, ?, ?, ?)').run(token, libraryId, role, userId, expiresAt);
  return { token, role, expiresAt };
}

export function inviteInfo(db: DB, token: string): { libraryName: string; role: LibraryRole; expiresAt: string; libraryId: string } {
  const r = db.prepare(`SELECT i.role, i.expires_at AS expiresAt, l.name AS libraryName, l.id AS libraryId FROM library_invites i JOIN libraries l ON l.id = i.library_id
    WHERE i.token = ? AND i.expires_at > ?`).get(token, new Date().toISOString()) as { libraryName: string; role: LibraryRole; expiresAt: string; libraryId: string } | undefined;
  if (!r) throw notFound('This invite link has expired or does not exist.');
  return r;
}

export function acceptInvite(db: DB, userId: string, token: string): Library {
  const info = inviteInfo(db, token);
  const existing = roleIn(db, userId, info.libraryId);
  if (!existing) db.prepare('INSERT INTO library_members (library_id, user_id, role) VALUES (?, ?, ?)').run(info.libraryId, userId, info.role);
  else if (RANK[existing] < RANK[info.role]) db.prepare('UPDATE library_members SET role = ? WHERE library_id = ? AND user_id = ?').run(info.role, info.libraryId, userId);
  return getLibrary(db, userId, info.libraryId);
}
