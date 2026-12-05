import type { User } from '@quire/shared';
import type { DB } from '../db/index.js';
import { newId, newToken } from '../lib/ids.js';
import { hashPassword, verifyPassword } from '../lib/password.js';
import { badRequest, HttpError } from '../lib/errors.js';
import { seedUserDefaults } from './presets.js';

interface UserRow { id: string; username: string; email: string | null; display_name: string; password_hash: string; is_admin: number }

export const toUser = (r: UserRow): User => ({ id: r.id, username: r.username, email: r.email, displayName: r.display_name, isAdmin: !!r.is_admin });

export const SESSION_DAYS = 60;

export function userCount(db: DB): number {
  return (db.prepare('SELECT COUNT(*) AS n FROM users').get() as { n: number }).n;
}

export async function createUser(db: DB, input: { username: string; password: string; displayName?: string; email?: string | null }): Promise<User> {
  const username = input.username.trim();
  if (!/^[\p{L}\p{N}._-]{2,40}$/u.test(username)) throw badRequest('Username must be 2–40 letters, numbers, dots, dashes or underscores.');
  if (input.password.length < 8) throw badRequest('Password must be at least 8 characters.');
  const email = input.email?.trim() || null;
  if (email && !/^[^@\s]+@[^@\s]+$/.test(email)) throw badRequest('That email address does not look right.');
  const exists = db.prepare('SELECT 1 FROM users WHERE username = ? OR (email IS NOT NULL AND email = ?)').get(username, email);
  if (exists) throw new HttpError(409, 'That username or email is already taken.');
  const id = newId();
  const isAdmin = userCount(db) === 0 ? 1 : 0;
  const hash = await hashPassword(input.password);
  db.prepare('INSERT INTO users (id, username, email, display_name, password_hash, is_admin) VALUES (?, ?, ?, ?, ?, ?)')
    .run(id, username, email, input.displayName?.trim() || username, hash, isAdmin);
  seedUserDefaults(db, id);
  return getUser(db, id)!;
}

export function getUser(db: DB, id: string): User | null {
  const r = db.prepare('SELECT * FROM users WHERE id = ?').get(id) as UserRow | undefined;
  return r ? toUser(r) : null;
}

export function findUserByLogin(db: DB, login: string): User | null {
  const r = db.prepare('SELECT * FROM users WHERE username = ? OR email = ?').get(login.trim(), login.trim()) as UserRow | undefined;
  return r ? toUser(r) : null;
}

export async function checkLogin(db: DB, login: string, password: string): Promise<User | null> {
  const r = db.prepare('SELECT * FROM users WHERE username = ? OR email = ?').get(login.trim(), login.trim()) as UserRow | undefined;
  if (!r) return null;
  return (await verifyPassword(password, r.password_hash)) ? toUser(r) : null;
}

export function createSession(db: DB, userId: string): { id: string; expiresAt: Date } {
  const id = newToken();
  const expiresAt = new Date(Date.now() + SESSION_DAYS * 86400_000);
  db.prepare('INSERT INTO sessions (id, user_id, expires_at) VALUES (?, ?, ?)').run(id, userId, expiresAt.toISOString());
  return { id, expiresAt };
}

export function userForSession(db: DB, sessionId: string): User | null {
  const r = db.prepare(`SELECT u.* FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.id = ? AND s.expires_at > ?`)
    .get(sessionId, new Date().toISOString()) as UserRow | undefined;
  return r ? toUser(r) : null;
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
