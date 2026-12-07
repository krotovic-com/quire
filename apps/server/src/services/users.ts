import crypto from 'node:crypto';
import { ADMIN_GROUP_ID, PERMISSIONS, type Permission, type SessionInfo, type User } from '@quire/shared';
import type { DB } from '../db/index.js';
import { newId, newToken } from '../lib/ids.js';
import { hashPassword, verifyPassword } from '../lib/password.js';
import { badRequest, HttpError } from '../lib/errors.js';
import { seedUserDefaults } from './presets.js';

export interface UserRow { id: string; username: string; email: string | null; display_name: string; password_hash: string; created_at: string }

/** Group ids and permissions of one user. "*" (the Admin group) stands for every permission. */
export function userAccess(db: DB, userId: string): { groupIds: string[]; isAdmin: boolean; permissions: Permission[] } {
  const rows = db.prepare('SELECT g.id, g.permissions FROM user_group_members m JOIN user_groups g ON g.id = m.group_id WHERE m.user_id = ?').all(userId) as { id: string; permissions: string }[];
  const granted = new Set<string>(rows.flatMap((r) => JSON.parse(r.permissions) as string[]));
  return {
    groupIds: rows.map((r) => r.id),
    isAdmin: rows.some((r) => r.id === ADMIN_GROUP_ID),
    permissions: PERMISSIONS.filter((p) => granted.has('*') || granted.has(p)),
  };
}

export function toUser(db: DB, r: UserRow): User {
  const { isAdmin, permissions } = userAccess(db, r.id);
  return { id: r.id, username: r.username, email: r.email, displayName: r.display_name, isAdmin, permissions };
}

export const SESSION_DAYS = 60;

export function userCount(db: DB): number {
  return (db.prepare('SELECT COUNT(*) AS n FROM users').get() as { n: number }).n;
}

/** The very first account joins the Admin group; `groupIds` is for accounts an administrator creates. */
export async function createUser(db: DB, input: { username: string; password: string; displayName?: string; email?: string | null; groupIds?: string[] }): Promise<User> {
  const username = input.username.trim();
  if (!/^[\p{L}\p{N}._-]{2,40}$/u.test(username)) throw badRequest('Username must be 2–40 letters, numbers, dots, dashes or underscores.');
  if (input.password.length < 8) throw badRequest('Password must be at least 8 characters.');
  const email = input.email?.trim() || null;
  if (email && !/^[^@\s]+@[^@\s]+$/.test(email)) throw badRequest('That email address does not look right.');
  const exists = db.prepare('SELECT 1 FROM users WHERE username = ? OR (email IS NOT NULL AND email = ?)').get(username, email);
  if (exists) throw new HttpError(409, 'That username or email is already taken.');
  const id = newId();
  const groups = userCount(db) === 0 ? [ADMIN_GROUP_ID] : input.groupIds ?? [];
  const hash = await hashPassword(input.password);
  db.transaction(() => {
    db.prepare('INSERT INTO users (id, username, email, display_name, password_hash) VALUES (?, ?, ?, ?, ?)')
      .run(id, username, email, input.displayName?.trim() || username, hash);
    const add = db.prepare('INSERT OR IGNORE INTO user_group_members (group_id, user_id) SELECT id, ? FROM user_groups WHERE id = ?');
    for (const g of groups) add.run(id, g);
    seedUserDefaults(db, id);
  })();
  return getUser(db, id)!;
}

export function getUser(db: DB, id: string): User | null {
  const r = db.prepare('SELECT * FROM users WHERE id = ?').get(id) as UserRow | undefined;
  return r ? toUser(db, r) : null;
}

export function findUserByLogin(db: DB, login: string): User | null {
  const r = db.prepare('SELECT * FROM users WHERE username = ? OR email = ?').get(login.trim(), login.trim()) as UserRow | undefined;
  return r ? toUser(db, r) : null;
}

export async function checkLogin(db: DB, login: string, password: string): Promise<User | null> {
  const r = db.prepare('SELECT * FROM users WHERE username = ? OR email = ?').get(login.trim(), login.trim()) as UserRow | undefined;
  if (!r) return null;
  return (await verifyPassword(password, r.password_hash)) ? toUser(db, r) : null;
}

export function createSession(db: DB, userId: string, userAgent: string | null = null): { id: string; expiresAt: Date } {
  const id = newToken();
  const expiresAt = new Date(Date.now() + SESSION_DAYS * 86400_000);
  db.prepare('INSERT INTO sessions (id, user_id, expires_at, user_agent, last_seen_at) VALUES (?, ?, ?, ?, ?)')
    .run(id, userId, expiresAt.toISOString(), userAgent?.slice(0, 300) ?? null, new Date().toISOString());
  return { id, expiresAt };
}

const SEEN_EVERY_MS = 5 * 60_000;

export function userForSession(db: DB, sessionId: string): User | null {
  const now = new Date();
  const r = db.prepare(`SELECT u.*, s.last_seen_at AS s_seen FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.id = ? AND s.expires_at > ?`)
    .get(sessionId, now.toISOString()) as (UserRow & { s_seen: string | null }) | undefined;
  if (!r) return null;
  if (!r.s_seen || now.getTime() - Date.parse(r.s_seen) > SEEN_EVERY_MS) {
    db.prepare('UPDATE sessions SET last_seen_at = ? WHERE id = ?').run(now.toISOString(), sessionId);
  }
  return toUser(db, r);
}

export function listSessions(db: DB, userId: string, currentId: string | null): SessionInfo[] {
  const rows = db.prepare(`SELECT id, user_agent, created_at, last_seen_at FROM sessions WHERE user_id = ? AND expires_at > ? ORDER BY COALESCE(last_seen_at, created_at) DESC`)
    .all(userId, new Date().toISOString()) as { id: string; user_agent: string | null; created_at: string; last_seen_at: string | null }[];
  // Never hand out the token itself: the id we expose is a hash of it.
  return rows.map((r) => ({ id: sessionKey(r.id), userAgent: r.user_agent, createdAt: r.created_at, lastSeenAt: r.last_seen_at, current: r.id === currentId }));
}

export function sessionKey(token: string) {
  return crypto.createHash('sha256').update(token).digest('hex').slice(0, 16);
}

export function revokeSession(db: DB, userId: string, key: string): boolean {
  const rows = db.prepare('SELECT id FROM sessions WHERE user_id = ?').all(userId) as { id: string }[];
  const hit = rows.find((r) => sessionKey(r.id) === key);
  if (!hit) return false;
  db.prepare('DELETE FROM sessions WHERE id = ?').run(hit.id);
  return true;
}

export function revokeOtherSessions(db: DB, userId: string, keepId: string | null): number {
  return db.prepare('DELETE FROM sessions WHERE user_id = ? AND id != ?').run(userId, keepId ?? '').changes;
}

export function deleteSession(db: DB, sessionId: string) {
  db.prepare('DELETE FROM sessions WHERE id = ?').run(sessionId);
}

export async function changePassword(db: DB, userId: string, current: string, next: string) {
  const r = db.prepare('SELECT * FROM users WHERE id = ?').get(userId) as UserRow;
  if (!(await verifyPassword(current, r.password_hash))) throw badRequest('Current password is wrong.');
  if (next.length < 8) throw badRequest('Password must be at least 8 characters.');
  db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(await hashPassword(next), userId);
}
